import { additive,rankJob } from '../../discovery/matching.mjs';
import { useState,useRef,useEffect } from 'react';
import {
  Bookmark,
  Download,
  ExternalLink,
  FlaskConical,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { ATS_LABELS, TIER_LABELS } from '../data/seedSources';
import {
  AiProvider,
  AtsType,
  EmployerTier,
  JobResult,
  SearchCitation,
  SearchJobsResponse,
  SourceBreakdownItem,
} from '../types';

interface JobSearchViewProps {
  savedJobs: JobResult[];
  onToggleSaveJob: (job: JobResult) => void;
  onSendToTestBench: (job: JobResult) => void;
  onRemoveSavedJob: (id: string) => void;
}

const ATS_SEARCH_FILTERS: Array<{ value: AtsType | 'all'; label: string }> = [
  { value: 'all', label: 'All Non-API' },
  { value: AtsType.WORKDAY, label: 'Workday (16)' },
  { value: AtsType.ORACLE, label: 'Oracle HCM (5)' },
  { value: AtsType.PLAYWRIGHT, label: 'Alt Portals (41)' },
  { value: AtsType.AMAZON, label: 'Amazon (3)' },
  { value: AtsType.SUCCESSFACTORS, label: 'SuccessFactors (21)' },
  { value: AtsType.ICIMS, label: 'iCIMS' },
];

const TIER_SEARCH_FILTERS: Array<{ value: EmployerTier | 'all'; label: string }> = [
  { value: 'all', label: 'All Employers (86)' },
  { value: 'fortune500', label: 'Fortune 500 (32)' },
  { value: 'top_uk', label: 'Top UK Non-F500 (54)' },
];

const SEEN_HISTORY_KEY = 'portalkit_uk_seen_urls_v1';
const LAST_SEARCH_KEY = 'portalkit_uk_last_search_v1';

interface SeenBucket {
  urls: string[];
  lastRefreshedAt: string;
}

const FETCH_METHOD_LABELS: Record<JobResult['fetchMethod'], string> = {
  direct_json: 'Direct JSON feed',
  phenom_json: 'Phenom JSON API',
  xml_api: 'Public XML / RSS API',
  rest_v2: 'REST API v2',
  smartrecruiters: 'SmartRecruiters JSON',
  xml_sitemap: 'XML Sitemap',
  ssr_html: 'Avature SSR HTML',
  web_search: 'Grounded web search',
};

function makeSearchKey(q: string, loc: string, ats: string, tier: string): string {
  return `${q.trim().toLowerCase()}|${loc.trim().toLowerCase()}|${ats}|${tier}`;
}

function loadSeenMap(): Record<string, SeenBucket> {
  try {
    const raw = localStorage.getItem(SEEN_HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveSeenMap(map: Record<string, SeenBucket>) {
  try {
    localStorage.setItem(SEEN_HISTORY_KEY, JSON.stringify(map));
  } catch {
    // Storage quota ignored cleanly
  }
}

function loadLastSearch(): {
  query?: string;
  location?: string;
  atsFilter?: AtsType | 'all';
  tierFilter?: EmployerTier | 'all';
  results?: JobResult[];
  newUrls?: string[];
  meta?: {
    directCount: number;
    webCount: number;
    excludedFilteredCount: number;
    searchedAt: string;
    providerUsed?: string;
    sourceBreakdown?: SourceBreakdownItem[];
    cacheBypassed?: boolean;
  } | null;
} | null {
  try {
    const raw = localStorage.getItem(LAST_SEARCH_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function formatRefreshTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

type DateFilter = 'all' | '1d' | '7d' | '30d';
type SortMode = 'balanced' | 'newest';

const DATE_FILTER_OPTIONS: Array<{ value: DateFilter; label: string }> = [
  { value: 'all', label: 'Any time' },
  { value: '1d', label: 'Last 24h' },
  { value: '7d', label: 'Last 7d' },
  { value: '30d', label: 'Last 30d' },
];

function formatPostedDate(job: JobResult): string {
  if (job.postedDateIso) {
    const parsed = new Date(`${job.postedDateIso}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
    }
  }
  if (!job.postedDate || /^live$/i.test(job.postedDate)) {
    return 'Date unlisted';
  }
  return job.postedDate;
}

function isWithinDateFilter(iso: string | undefined, filter: DateFilter): boolean {
  if (filter === 'all') return true;
  if (!iso) return false;
  const parsed = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed)) return false;
  const maxDays = filter === '1d' ? 1.5 : filter === '7d' ? 7.5 : 30.5;
  const diffDays = (Date.now() - parsed) / (24 * 60 * 60 * 1000);
  return diffDays <= maxDays;
}

const QUICK_QUERIES = [
  'Software Engineer',
  'Data Analyst',
  'Product Manager',
  'Cyber Security',
  'Risk Analyst',
];

const UK_CITIES = [
  'United Kingdom',
  'London',
  'Manchester',
  'Edinburgh',
  'Glasgow',
  'Birmingham',
  'Bristol',
  'Leeds',
  'Belfast',
];

function escapeCsvCell(value: string): string {
  const safe = value.replace(/"/g, '""');
  return `"${safe}"`;
}

export default function JobSearchView({
  savedJobs,
  onToggleSaveJob,
  onSendToTestBench,
  onRemoveSavedJob,
}: JobSearchViewProps) {
  const initialSnapshot = loadLastSearch();
  const [query, setQuery] = useState(initialSnapshot?.query || 'Software Engineer');
  const [location, setLocation] = useState(initialSnapshot?.location || 'London');
  const [atsFilter, setAtsFilter] = useState<AtsType | 'all'>(initialSnapshot?.atsFilter || 'all');
  const [tierFilter, setTierFilter] = useState<EmployerTier | 'all'>(
    initialSnapshot?.tierFilter || 'all'
  );
  const [provider, setProvider] = useState<AiProvider>('groq');
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('balanced');
  const [enrichingDates, setEnrichingDates] = useState(false);
  const [activeTab, setActiveTab] = useState<'results' | 'new' | 'saved'>('results');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<JobResult[]>(initialSnapshot?.results || []);
  const [newUrlSet, setNewUrlSet] = useState<Set<string>>(
    () => new Set((initialSnapshot?.newUrls || []).map((u) => u.toLowerCase()))
  );
  const [citations, setCitations] = useState<SearchCitation[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(
    initialSnapshot?.meta?.searchedAt || null
  );
  const [meta, setMeta] = useState<{
    directCount: number;
    webCount: number;
    excludedFilteredCount: number;
    searchedAt: string;
    providerUsed?: string;
    sourceBreakdown?: SourceBreakdownItem[];
    cacheBypassed?: boolean;
  } | null>(initialSnapshot?.meta || null);

  const savedUrlSet = new Set(savedJobs.map((j) => j.applyUrl.toLowerCase()));

  const persistLastSearch = (
    nextQuery: string,
    nextLocation: string,
    nextAts: AtsType | 'all',
    nextTier: EmployerTier | 'all',
    nextResults: JobResult[],
    nextNewUrls: string[],
    nextMeta: typeof meta
  ) => {
    try {
      localStorage.setItem(
        LAST_SEARCH_KEY,
        JSON.stringify({
          query: nextQuery,
          location: nextLocation,
          atsFilter: nextAts,
          tierFilter: nextTier,
          results: nextResults,
          newUrls: nextNewUrls,
          meta: nextMeta,
        })
      );
    } catch {
      // Storage quota ignored cleanly
    }
  };

  const current=useRef<AbortController|null>(null);
  const [progress,setProgress]=useState('');
  const [running,setRunning]=useState(false);
  const [rankQuery,setRankQuery]=useState(initialSnapshot?.query||'');
  useEffect(()=>()=>current.current?.abort(),[]);
  const runSearch = async (
    overrideQuery?: string,
    overrideAts?: AtsType | 'all',
    overrideTier?: EmployerTier | 'all',
    forceRefresh = false
  ) => {
    const q = (overrideQuery ?? query).trim();
    const selectedAts = overrideAts ?? atsFilter;
    const selectedTier = overrideTier ?? tierFilter;
    if (!q) {
      setError('Enter a job title, skill, or keyword to search.');
      return;
    }

    current.current?.abort();
    const controller=current.current=new AbortController();
    const {signal}=controller;
    setProgress('');setRunning(true);setEnrichingDates(false);
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    if (!forceRefresh) {
      setActiveTab('results');
    }

    try {
      const response = await fetch('/api/search-jobs', {signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          location,
          atsFilter: selectedAts,
          tierFilter: selectedTier,
          provider,
          forceRefresh,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error || 'Job search failed.');
      }
      if(signal.aborted)return;const data = payload as SearchJobsResponse;setRankQuery(q);

      // Diff against previously seen URLs for this search key so next-day refresh highlights new roles
      const key = makeSearchKey(q, location, selectedAts, selectedTier);
      const seenMap = loadSeenMap();
      const prevBucket = seenMap[key];
      const prevUrls = new Set((prevBucket?.urls || []).map((u) => u.toLowerCase()));
      const hasBaseline = prevUrls.size > 0;

      const discoveredNew: string[] = [];
      for (const job of data.jobs) {
        const lowerUrl = job.applyUrl.toLowerCase();
        if (hasBaseline && !prevUrls.has(lowerUrl)) {
          discoveredNew.push(lowerUrl);
        }
      }

      // Order newly found roles first when refreshing so next-day additions appear immediately at the top
      const orderedJobs =
        discoveredNew.length > 0
          ? [
              ...data.jobs.filter((j) => discoveredNew.includes(j.applyUrl.toLowerCase())),
              ...data.jobs.filter((j) => !discoveredNew.includes(j.applyUrl.toLowerCase())),
            ]
          : data.jobs;

      // Update seen URLs baseline (retain up to 400 URLs per search signature)
      const mergedSeen = Array.from(
        new Set([...prevUrls, ...data.jobs.map((j) => j.applyUrl.toLowerCase())])
      ).slice(-400);
      seenMap[key] = { urls: mergedSeen, lastRefreshedAt: data.searchedAt };
      saveSeenMap(seenMap);

      const nextMeta = {
        directCount: data.directCount,
        webCount: data.webCount,
        excludedFilteredCount: data.excludedFilteredCount,
        searchedAt: data.searchedAt,
        providerUsed: data.providerUsed,
        sourceBreakdown: data.sourceBreakdown,
        cacheBypassed: data.cacheBypassed,
      };

      setResults(orderedJobs);
      void (async()=>{
        let part:number|null=0, merged=orderedJobs,dups=0,failed=0;
        while(part!==null&&!signal.aborted){
          setProgress('Checking additional employers · '+(merged.length-orderedJobs.length)+' added');
          try{
            const r=await fetch('/api/discover?'+new URLSearchParams({query:q,location,part:String(part)}),{signal:AbortSignal.any([signal,AbortSignal.timeout(32000)])});
            if(!r.ok)throw Error();
            const d=await r.json();if(signal.aborted)return;
            const extra=d.jobs.filter((j:JobResult)=>(selectedAts==='all'||j.ats===selectedAts)&&(selectedTier==='all'||j.tier===selectedTier));
            const next=additive(merged,extra);dups+=next.duplicates;failed+=d.failed.length;
            merged=next.jobs;
            setResults(curr=>additive(curr,extra).jobs);
            if(hasBaseline)setNewUrlSet(curr=>new Set([...curr,...extra.map((j:JobResult)=>j.applyUrl.toLowerCase()).filter((u:string)=>!prevUrls.has(u))]));
            part=d.next;
          }catch{if(signal.aborted)return;failed++;part=part<5?part+1:null}
        }
        if(!signal.aborted){setRunning(false);setProgress('Discovery · '+(merged.length-orderedJobs.length)+' added · '+dups+' duplicates · '+failed+' source or batch errors')}
      })();
      setNewUrlSet(new Set(discoveredNew));
      setLastRefreshedAt(data.searchedAt);
      setCitations(data.citations);
      setWarnings(data.warnings);
      setMeta(nextMeta);
      persistLastSearch(q, location, selectedAts, selectedTier, orderedJobs, discoveredNew, nextMeta);

      if (forceRefresh && discoveredNew.length > 0) {
        setActiveTab('new');
      }

      // Enrich real per-job posting dates from sitemap detail pages in the background (cached 24h on server)
      const undatedUrls = orderedJobs
        .filter((j) => !j.postedDateIso && j.applyUrl.startsWith('https://'))
        .map((j) => j.applyUrl)
        .slice(0, 30);
      if (undatedUrls.length > 0) {
        setEnrichingDates(true);
        fetch('/api/enrich-dates', {signal,
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ urls: undatedUrls }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then(
            (payload: {
              dates?: Record<string, { postedDateIso?: string; closingDate?: string }>;
            } | null) => {
              const dateMap = payload?.dates;
              if (signal.aborted || !dateMap || Object.keys(dateMap).length === 0) return;
              setResults((curr) => {
                const updated = curr.map((j) => {
                  const found = dateMap[j.applyUrl];
                  if (!found) return j;
                  return {
                    ...j,
                    postedDateIso: found.postedDateIso || j.postedDateIso,
                    postedDate: found.postedDateIso || j.postedDate,
                    closingDate: found.closingDate || j.closingDate,
                  };
                });
                persistLastSearch(
                  q,
                  location,
                  selectedAts,
                  selectedTier,
                  updated,
                  discoveredNew,
                  nextMeta
                );
                return updated;
              });
            }
          )
          .catch(() => {
            // Non-blocking background enrichment
          })
          .finally(() => {
            if(!signal.aborted)setEnrichingDates(false);
          });
      }
    } catch (err: unknown) {
      if(signal.aborted)return;
      setRunning(false);
      setError(err instanceof Error ? err.message : 'Unable to reach job search endpoint.');
      if (!forceRefresh) {
        setResults([]);
        setCitations([]);
        setMeta(null);
      }
    } finally {
      if(signal.aborted)return;
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleResetBaseline = () => {
    const key = makeSearchKey(query, location, atsFilter, tierFilter);
    const seenMap = loadSeenMap();
    seenMap[key] = {
      urls: results.map((j) => j.applyUrl.toLowerCase()),
      lastRefreshedAt: meta?.searchedAt || new Date().toISOString(),
    };
    saveSeenMap(seenMap);
    setNewUrlSet(new Set());
    if (activeTab === 'new') setActiveTab('results');
    persistLastSearch(query, location, atsFilter, tierFilter, results, [], meta);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch(undefined, undefined, undefined, false);
  };

  const applyDateAndSort = (list: JobResult[]): JobResult[] => {
    const filtered =
      activeTab === 'saved' ? list : list.filter((j) => isWithinDateFilter(j.postedDateIso, dateFilter));
    if (sortMode === 'newest') {
      return [...filtered].sort((a, b) => {
        const aTime = a.postedDateIso ? Date.parse(`${a.postedDateIso}T00:00:00Z`) : 0;
        const bTime = b.postedDateIso ? Date.parse(`${b.postedDateIso}T00:00:00Z`) : 0;
        return bTime - aTime;
      });
    }
    return activeTab==='saved'?filtered:filtered.map(j=>({j,n:rankJob(j,rankQuery)})).sort((a,b)=>b.n-a.n).map(x=>x.j);
  };

  const newOnlyJobs = results.filter((j) => newUrlSet.has(j.applyUrl.toLowerCase()));
  const baseDisplayedJobs =
    activeTab === 'saved' ? savedJobs : activeTab === 'new' ? newOnlyJobs : results;
  const displayedJobs = applyDateAndSort(baseDisplayedJobs);

  const handleExportCsv = () => {
    if (displayedJobs.length === 0) return;
    const headers = [
      'Status',
      'Title',
      'Company',
      'Employer Tier',
      'Location',
      'ATS',
      'Posted Date',
      'Closing Date',
      'Method',
      'Apply URL',
      'Snippet',
    ];
    const lines = [
      headers.join(','),
      ...displayedJobs.map((r) =>
        [
          escapeCsvCell(newUrlSet.has(r.applyUrl.toLowerCase()) ? 'New' : 'Seen'),
          escapeCsvCell(r.title),
          escapeCsvCell(r.company),
          escapeCsvCell(r.tier ? TIER_LABELS[r.tier] : 'Enterprise'),
          escapeCsvCell(r.location),
          escapeCsvCell(ATS_LABELS[r.ats] || r.ats),
          escapeCsvCell(r.postedDateIso || r.postedDate),
          escapeCsvCell(r.closingDate || ''),
          escapeCsvCell(FETCH_METHOD_LABELS[r.fetchMethod] || r.fetchMethod),
          escapeCsvCell(r.applyUrl),
          escapeCsvCell(r.snippet),
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      activeTab === 'saved'
        ? 'saved-uk-jobs.csv'
        : activeTab === 'new'
        ? 'new-uk-jobs.csv'
        : 'uk-jobs-results.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Search Console */}
      <div className="border border-[#E2E6EC] bg-white rounded-lg p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#111827]">Find Live UK Enterprise Jobs</h2>
            <p className="mt-1 text-sm text-[#526071]">
              Queries 86 live non-API UK enterprise feeds — Workday JSON (16), SuccessFactors XML Sitemaps (21 incl. EY, Wipro &amp; Atos), SmartRecruiters JSON (13 incl. Eurofins), Eightfold PCSX / GraphQL (10 incl. Microsoft, HP &amp; banks), Phenom JSON API (8 incl. NTT DATA, Thales, DHL &amp; Mastercard), Oracle Cloud HCM REST (5), Enterprise XML Sitemaps (5: Barclays, BDO, Ryanair, ARM &amp; Cognizant), Amazon Jobs JSON (3), Official XML / RSS APIs (3: Google, NHS &amp; JLR), Avature SSR HTML (Deloitte), and Netflix REST v2. Excludes Greenhouse, Lever, and Workable.
            </p>
          </div>
          <div className="flex items-center gap-0.5 p-1 bg-[#EAECEF] rounded-lg shrink-0 self-start">
            <button
              type="button"
              onClick={() => setProvider('groq')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                provider === 'groq'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#526071] hover:text-[#111827]'
              }`}
            >
              Groq (Free)
            </button>
            <button
              type="button"
              onClick={() => setProvider('gemini')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                provider === 'gemini'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#526071] hover:text-[#111827]'
              }`}
            >
              Gemini
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-[1fr_200px_auto_auto] gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Role, skill, or employer (e.g. Java Engineer, Risk Analyst)"
              className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-[#E2E6EC] rounded-lg text-[#111827] placeholder:text-[#6B7280] focus:border-[#1B365D]"
            />
          </div>

          <div className="relative">
            <MapPin className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              list="uk-cities-list"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="UK city or region"
              className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-[#E2E6EC] rounded-lg text-[#111827] placeholder:text-[#6B7280] focus:border-[#1B365D]"
            />
            <datalist id="uk-cities-list">
              {UK_CITIES.map((city) => (
                <option key={city} value={city} />
              ))}
            </datalist>
          </div>

          <button
            type="submit"
            disabled={loading || refreshing}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium bg-[#1B365D] text-white rounded-lg hover:bg-[#142947] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            {loading ? 'Searching...' : 'Search Jobs'}
          </button>

          <button
            type="button"
            disabled={loading || refreshing}
            onClick={() => runSearch(undefined, undefined, undefined, true)}
            title="Bypass cache and check for newly posted jobs since your last run"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium bg-white border border-[#E2E6EC] text-[#111827] rounded-lg hover:bg-[#F1F3F6] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </button>
        </form>
        <div role="status" className="text-xs mt-2 text-slate-600">{progress} {running&&<button type="button" className="underline ml-2" onClick={()=>{current.current?.abort();setRunning(false);setLoading(false);setRefreshing(false);setEnrichingDates(false);setProgress('Stopped · Results retained')}}>Stop search</button>}</div>

        {/* Tier & ATS segmented filters + quick keyword links */}
        <div className="space-y-2.5 pt-1">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EAECEF] rounded-lg w-fit">
              {TIER_SEARCH_FILTERS.map((opt) => {
                const active = tierFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setTierFilter(opt.value);
                      if (meta) runSearch(undefined, undefined, opt.value);
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-[#111827] shadow-xs'
                        : 'text-[#526071] hover:text-[#111827]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#526071]">
              <span>Quick search:</span>
              {QUICK_QUERIES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => {
                    setQuery(q);
                    runSearch(q);
                  }}
                  className="underline decoration-[#CBD2DC] hover:text-[#1B365D] hover:decoration-[#1B365D] whitespace-nowrap"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EAECEF] rounded-lg w-fit">
              {ATS_SEARCH_FILTERS.map((opt) => {
                const active = atsFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setAtsFilter(opt.value);
                      if (meta) runSearch(undefined, opt.value);
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-[#111827] shadow-xs'
                        : 'text-[#526071] hover:text-[#111827]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-0.5 p-1 bg-[#EAECEF] rounded-lg w-fit">
                {DATE_FILTER_OPTIONS.map((opt) => {
                  const active = dateFilter === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDateFilter(opt.value)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-white text-[#111827] shadow-xs'
                          : 'text-[#526071] hover:text-[#111827]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-0.5 p-1 bg-[#EAECEF] rounded-lg w-fit">
                <button
                  type="button"
                  onClick={() => setSortMode('balanced')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    sortMode === 'balanced'
                      ? 'bg-white text-[#111827] shadow-xs'
                      : 'text-[#526071] hover:text-[#111827]'
                  }`}
                >
                  Balanced
                </button>
                <button
                  type="button"
                  onClick={() => setSortMode('newest')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    sortMode === 'newest'
                      ? 'bg-white text-[#111827] shadow-xs'
                      : 'text-[#526071] hover:text-[#111827]'
                  }`}
                >
                  Newest
                </button>
              </div>
            </div>
          </div>
        </div>

        {error && (
          <div className="px-3.5 py-2.5 text-xs text-[#B42318] bg-[#FEF3F2] border border-[#FECDCA] rounded-lg">
            {error}
          </div>
        )}

        {warnings.length > 0 && (
          <div className="px-3.5 py-2.5 text-xs text-[#9A5B08] bg-[#FFFAEB] border border-[#FEDF89] rounded-lg space-y-1">
            {warnings.map((w, idx) => (
              <p key={idx}>{w}</p>
            ))}
          </div>
        )}

        {meta?.sourceBreakdown && meta.sourceBreakdown.length > 0 && (
          <div className="pt-3 border-t border-[#E2E6EC] flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#526071] tabular-nums">
            <span className="font-medium text-[#334155]">Live sources queried:</span>
            {meta.sourceBreakdown.map((src, idx) => (
              <span key={src.company} className="inline-flex items-center gap-1.5">
                {idx > 0 && (
                  <span aria-hidden="true" className="text-[#CBD2DC]">
                    ·
                  </span>
                )}
                <span className={src.ok ? 'text-[#334155]' : 'text-[#9A5B08]'}>
                  {src.company}:{' '}
                  <strong className="font-semibold text-[#111827]">
                    {src.ok ? src.count : 'limited'}
                  </strong>
                </span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Results toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-5 border-b sm:border-b-0 border-[#E2E6EC]">
          <button
            type="button"
            onClick={() => setActiveTab('results')}
            className={`pb-2 sm:pb-0 text-sm font-medium transition-colors tabular-nums whitespace-nowrap ${
              activeTab === 'results'
                ? 'text-[#1B365D] underline underline-offset-8 decoration-2'
                : 'text-[#526071] hover:text-[#111827]'
            }`}
          >
            All Results ({results.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('new')}
            className={`pb-2 sm:pb-0 text-sm font-medium transition-colors tabular-nums whitespace-nowrap ${
              activeTab === 'new'
                ? 'text-[#166534] underline underline-offset-8 decoration-2'
                : newOnlyJobs.length > 0
                ? 'text-[#166534] hover:text-[#14532D]'
                : 'text-[#526071] hover:text-[#111827]'
            }`}
          >
            New Since Last Check ({newOnlyJobs.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('saved')}
            className={`pb-2 sm:pb-0 text-sm font-medium transition-colors tabular-nums whitespace-nowrap ${
              activeTab === 'saved'
                ? 'text-[#1B365D] underline underline-offset-8 decoration-2'
                : 'text-[#526071] hover:text-[#111827]'
            }`}
          >
            Saved Jobs ({savedJobs.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-[#526071]">
          {meta && activeTab !== 'saved' && (
            <span className="tabular-nums">
              {lastRefreshedAt ? `Last checked ${formatRefreshTime(lastRefreshedAt)} · ` : ''}
              {meta.cacheBypassed ? 'Live uncached · ' : ''}
              {enrichingDates ? 'Checking posting dates... · ' : ''}
              {dateFilter !== 'all' ? `Showing ${displayedJobs.length}/${baseDisplayedJobs.length} · ` : ''}
              Direct: {meta.directCount}
              {meta.webCount > 0 ? ` · Web: ${meta.webCount}` : ''}
              {meta.excludedFilteredCount > 0
                ? ` · Filtered out: ${meta.excludedFilteredCount} excluded API board(s)`
                : ''}
            </span>
          )}
          {newOnlyJobs.length > 0 && (
            <button
              type="button"
              onClick={handleResetBaseline}
              className="underline decoration-[#CBD2DC] hover:text-[#111827] whitespace-nowrap"
            >
              Mark all seen
            </button>
          )}
          <button
            type="button"
            disabled={displayedJobs.length === 0}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-[#E2E6EC] text-[#111827] rounded-lg hover:bg-[#F1F3F6] disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Results list */}
      <div className="border border-[#E2E6EC] bg-white rounded-lg overflow-hidden">
        {loading ? (
          <div className="divide-y divide-[#E2E6EC]">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="px-6 py-5 space-y-2.5 animate-pulse">
                <div className="h-4 w-1/3 bg-[#EAECEF] rounded" />
                <div className="h-3 w-1/2 bg-[#F1F3F6] rounded" />
                <div className="h-3 w-5/6 bg-[#F1F3F6] rounded" />
              </div>
            ))}
          </div>
        ) : displayedJobs.length === 0 ? (
          <div className="py-14 px-6 text-center">
            <p className="text-sm font-medium text-[#111827]">
              {activeTab === 'saved'
                ? 'No saved jobs yet'
                : activeTab === 'new'
                ? 'No new postings since your last check'
                : meta
                ? 'No matching roles returned on those portals'
                : 'Ready to search live UK enterprise openings'}
            </p>
            <p className="mt-1 text-xs text-[#6B7280] max-w-md mx-auto">
              {activeTab === 'saved'
                ? 'Click Save on any job listing to bookmark it here for later review or CSV export.'
                : activeTab === 'new'
                ? 'Click Refresh tomorrow (or anytime) to bypass cached sitemaps and surface newly added roles here automatically.'
                : meta
                ? 'Try broadening your keyword, choosing United Kingdom as the location, or switching ATS filter to All Non-API.'
                : 'Enter a role and UK city above, then click Search Jobs to pull live postings across 86 non-API UK enterprise feeds.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[#E2E6EC]">
            {displayedJobs.map((job) => {
              const isSaved = savedUrlSet.has(job.applyUrl.toLowerCase());
              const isNew = newUrlSet.has(job.applyUrl.toLowerCase());
              return (
                <li
                  key={job.id}
                  className="px-6 py-4 hover:bg-[#F9FAFB] transition-colors flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={job.applyUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sm font-semibold text-[#111827] hover:text-[#1B365D] hover:underline inline-flex items-center gap-1.5"
                      >
                        <span>{job.title}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0 text-[#6B7280]" />
                      </a>
                      {isNew && (
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-[#166534]">
                          New
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#526071]">
                      <span className="font-medium text-[#334155]">{job.company}</span>
                      {job.tier && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#1B365D] font-medium">
                            {job.tier === 'fortune500' ? 'Fortune 500' : 'Top UK'}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{job.location}</span>
                      <span aria-hidden="true">·</span>
                      <span>{ATS_LABELS[job.ats] || job.ats}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums text-[#334155]">
                        {formatPostedDate(job)}
                      </span>
                      {job.closingDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums text-[#9A5B08]">
                            Closes {job.closingDate}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="text-[#6B7280]">
                        {FETCH_METHOD_LABELS[job.fetchMethod] || job.fetchMethod}
                      </span>
                    </div>

                    {job.snippet && (
                      <p className="text-xs text-[#526071] leading-relaxed max-w-3xl">
                        {job.snippet}
                      </p>
                    )}

                    <div className="font-mono text-[11px] text-[#6B7280] truncate max-w-2xl">
                      {job.applyUrl}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 lg:pt-0.5">
                    <button
                      type="button"
                      onClick={() => onSendToTestBench(job)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-[#E2E6EC] text-[#334155] rounded-lg hover:bg-[#F1F3F6] whitespace-nowrap shrink-0"
                      title="Open description in Schema Test Bench"
                    >
                      <FlaskConical className="w-3.5 h-3.5" />
                      Normalize
                    </button>

                    {activeTab === 'saved' ? (
                      <button
                        type="button"
                        onClick={() => onRemoveSavedJob(job.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-[#E2E6EC] text-[#526071] rounded-lg hover:text-[#B42318] hover:bg-[#FEF3F2] whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onToggleSaveJob(job)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                          isSaved
                            ? 'bg-[#EEF2F7] border-[#1B365D] text-[#1B365D]'
                            : 'bg-white border-[#E2E6EC] text-[#111827] hover:bg-[#F1F3F6]'
                        }`}
                      >
                        <Bookmark className={`w-3.5 h-3.5 ${isSaved ? 'fill-[#1B365D]' : ''}`} />
                        {isSaved ? 'Saved' : 'Save'}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Grounded Source Links */}
      {activeTab === 'results' && citations.length > 0 && (
        <div className="border border-[#E2E6EC] bg-white rounded-lg p-5 space-y-2.5">
          <h3 className="text-xs font-semibold text-[#111827]">
            Verified Search Source Links ({citations.length})
          </h3>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
            {citations.slice(0, 12).map((c) => (
              <li key={c.url} className="truncate">
                <a
                  href={c.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#1B365D] hover:underline inline-flex items-center gap-1 max-w-full"
                >
                  <span className="truncate">{c.title}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
