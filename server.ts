import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '1mb' }));

const ai = process.env.GEMINI_API_KEY ? new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
}) : null;

const NORMALIZED_JOB_SCHEMA = {
  type: 'object',
  properties: {
    job_title: { type: 'string', nullable: true, description: 'Clean job title without extra location suffix.' },
    company: { type: 'string', nullable: true, description: 'Employer name if stated in the posting.' },
    is_uk_based: { type: 'boolean', description: 'True if the role is located in the United Kingdom or UK-remote.' },
    city: { type: 'string', nullable: true, description: 'Primary UK city or town if specified.' },
    region: { type: 'string', nullable: true, description: 'UK nation or region (e.g. Greater London, Scotland, North West).' },
    work_mode: {
      type: 'string',
      enum: ['onsite', 'hybrid', 'remote', 'unknown'],
      description: 'Working arrangement described in the posting.',
    },
    contract_type: {
      type: 'string',
      enum: ['permanent', 'contract', 'internship', 'graduate', 'unknown'],
      description: 'Employment contract classification.',
    },
    salary_min_gbp: { type: 'number', nullable: true, description: 'Minimum annual salary in GBP if explicitly stated.' },
    salary_max_gbp: { type: 'number', nullable: true, description: 'Maximum annual salary in GBP if explicitly stated.' },
    visa_sponsorship_mentioned: {
      type: 'boolean',
      description: 'True only if the posting explicitly confirms visa sponsorship is available.',
    },
    seniority: {
      type: 'string',
      enum: ['intern', 'graduate', 'junior', 'mid', 'senior', 'lead', 'executive', 'unknown'],
      description: 'Inferred seniority tier from title and experience requirements.',
    },
    skills: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 10 concrete technical, domain, or tool skills extracted from the posting.',
    },
    summary: {
      type: 'string',
      description: 'Concise factual summary in at most 2 sentences.',
    },
    extraction_notes: {
      type: 'string',
      description: 'Brief note flagging missing fields, ambiguous compensation, or sponsorship disclaimers.',
    },
  },
  required: [
    'job_title',
    'company',
    'is_uk_based',
    'city',
    'region',
    'work_mode',
    'contract_type',
    'salary_min_gbp',
    'salary_max_gbp',
    'visa_sponsorship_mentioned',
    'seniority',
    'skills',
    'summary',
    'extraction_notes',
  ],
};

const GROQ_MODELS = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'];

async function callGroqJson(
  systemPrompt: string,
  userPrompt: string
): Promise<{ text: string; model: string }> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GROQ_API_KEY is not configured. Add your free Groq key from console.groq.com in Settings > Secrets.'
    );
  }

  let lastError = 'Groq API request failed.';
  for (const model of GROQ_MODELS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      const data = (await resp.json().catch(() => ({}))) as {
        error?: { message?: string };
        choices?: Array<{ message?: { content?: string } }>;
      };

      if (!resp.ok) {
        const msg = data?.error?.message || `Groq HTTP ${resp.status}`;
        lastError = msg;
        if (resp.status === 401 || resp.status === 403) {
          throw new Error(`Groq API key error: ${msg}`);
        }
        continue;
      }

      const content = data?.choices?.[0]?.message?.content?.trim();
      if (!content) {
        lastError = `Groq model ${model} returned empty content.`;
        continue;
      }
      return { text: content, model };
    } catch (err: unknown) {
      clearTimeout(timeout);
      const msg = err instanceof Error ? err.message : 'Groq network error.';
      if (msg.includes('Groq API key error')) throw err;
      lastError = msg;
    }
  }

  throw new Error(lastError);
}

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.get('/api/providers', (_req: Request, res: Response) => {
  const groqConfigured = Boolean(process.env.GROQ_API_KEY);
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY);
  res.json({
    groqConfigured,
    geminiConfigured,
    defaultProvider: groqConfigured ? 'groq' : geminiConfigured ? 'gemini' : 'groq',
  });
});

app.post('/api/normalize', async (req: Request, res: Response) => {
  const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const requestedProvider = req.body?.provider === 'gemini' ? 'gemini' : 'groq';

  if (!rawText) {
    res.status(400).json({ error: 'Paste a job description before running normalization.' });
    return;
  }

  if (rawText.length > 20000) {
    res.status(400).json({ error: 'Job description exceeds the 20,000 character limit.' });
    return;
  }

  const startedAt = Date.now();

  if (requestedProvider === 'groq') {
    if (!process.env.GROQ_API_KEY) {
      res.status(503).json({
        error:
          'Add your free GROQ_API_KEY (from console.groq.com/keys) in Settings > Secrets to use Groq normalization.',
      });
      return;
    }

    try {
      const systemPrompt = `You are a strict UK job-posting data extractor.
Return ONLY a valid JSON object matching these exact keys:
- "job_title": string or null
- "company": string or null
- "is_uk_based": boolean
- "city": string or null
- "region": string or null
- "work_mode": one of "onsite", "hybrid", "remote", "unknown"
- "contract_type": one of "permanent", "contract", "internship", "graduate", "unknown"
- "salary_min_gbp": number or null
- "salary_max_gbp": number or null
- "visa_sponsorship_mentioned": boolean (false if posting says sponsorship is NOT offered)
- "seniority": one of "intern", "graduate", "junior", "mid", "senior", "lead", "executive", "unknown"
- "skills": array of up to 10 strings
- "summary": concise factual summary (max 2 sentences)
- "extraction_notes": brief note flagging missing fields or disclaimers
Never fabricate salary figures or visa eligibility.`;

      const { text, model } = await callGroqJson(
        systemPrompt,
        `Extract structured UK job portal fields from this raw job posting:\n\n${rawText.slice(0, 12000)}`
      );
      const parsed = JSON.parse(text);
      res.json({
        normalized: parsed,
        latencyMs: Date.now() - startedAt,
        provider: 'groq',
        model,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Groq normalization failed.';
      res.status(message.includes('API key') ? 403 : 500).json({ error: message });
    }
    return;
  }

  // Gemini fallback path when explicitly selected
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured in Settings > Secrets. Switch provider to Groq (Free) instead.',
    });
    return;
  }

  try {
    const interaction = await ai!.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'You are a strict UK job-posting data extractor. Return strictly factual JSON grounded only in the provided text. Never fabricate salary figures or sponsorship eligibility. If a role says sponsorship is NOT offered, set visa_sponsorship_mentioned to false.',
      input: `Extract structured UK job portal fields from this raw job posting:\n\n${rawText.slice(0, 12000)}`,
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: NORMALIZED_JOB_SCHEMA,
      },
      store: false,
    });

    const outputText = interaction.output_text?.trim();
    if (!outputText) {
      res.status(502).json({ error: 'Model returned an empty response. Please try again.' });
      return;
    }

    const parsed = JSON.parse(outputText);
    res.json({
      normalized: parsed,
      latencyMs: Date.now() - startedAt,
      provider: 'gemini',
      model: 'gemini-helium',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Normalization request failed.';
    const statusMatch =
      message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED') ? 403 : 500;
    res.status(statusMatch).json({
      error:
        statusMatch === 403
          ? 'API key verification failed. Check your key in Settings > Secrets or switch to Groq (Free).'
          : message,
    });
  }
});

const EXCLUDED_DOMAINS = [
  'greenhouse.io',
  'lever.co',
  'workable.com',
];

function isExcludedUrl(urlStr: string): boolean {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return EXCLUDED_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    const lower = urlStr.toLowerCase();
    return EXCLUDED_DOMAINS.some((d) => lower.includes(d));
  }
}

function classifyAtsFromUrl(urlStr: string): string {
  const lower = urlStr.toLowerCase();
  if (lower.includes('myworkdayjobs.com')) return 'workday';
  if (lower.includes('amazon.jobs')) return 'amazon';
  if (lower.includes('oraclecloud.com') || lower.includes('candidateexperience')) return 'oracle';
  if (lower.includes('successfactors') || lower.includes('sapsf') || lower.includes('jobs2web')) {
    return 'successfactors';
  }
  if (lower.includes('icims.com')) return 'icims';
  return 'playwright';
}

function stripHtml(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function safeExtractJsonArray(text: string): Array<Record<string, unknown>> {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text.trim();
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return [];
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

type EmployerTier = 'fortune500' | 'top_uk';

interface ServerJobResult {
  id: string;
  title: string;
  company: string;
  tier: EmployerTier;
  location: string;
  ats: string;
  applyUrl: string;
  postedDate: string;
  postedDateIso?: string;
  closingDate?: string;
  snippet: string;
  fetchMethod:
    | 'direct_json'
    | 'phenom_json'
    | 'xml_api'
    | 'rest_v2'
    | 'smartrecruiters'
    | 'xml_sitemap'
    | 'ssr_html'
    | 'web_search';
}

interface SourceBreakdown {
  company: string;
  tier: EmployerTier;
  ats: string;
  count: number;
  ok: boolean;
  error?: string;
}

const UK_TERMS = [
  'united kingdom',
  'london',
  'manchester',
  'edinburgh',
  'glasgow',
  'birmingham',
  'bristol',
  'leeds',
  'liverpool',
  'cambridge',
  'oxford',
  'reading',
  'belfast',
  'cardiff',
  'newcastle',
  'nottingham',
  'sheffield',
  'milton keynes',
  'aberdeen',
  'sunbury',
  'slough',
  'hull',
  'castleford',
  'keighley',
  'bicester',
  'ipswich',
  'martlesham',
  'warrington',
  'swindon',
  'darlington',
  'doncaster',
  'southampton',
  'peterborough',
  'malvern',
  'farnborough',
  'portsmouth',
  'salisbury',
  'bracknell',
  'cumbernauld',
  'york',
  'gatwick',
  'stansted',
  'england',
  'scotland',
  'wales',
  'northern ireland',
  'gbr',
];

function isUkLocationText(loc: string): boolean {
  const lower = (loc || '').toLowerCase();
  if (!lower) return false;
  const hasExplicitUk =
    lower.includes('united kingdom') ||
    lower.includes('gbr') ||
    /\b(uk|gb)\b/i.test(loc) ||
    /--(?:eng|sct|wal|nir)\b/i.test(loc);
  if (
    !hasExplicitUk &&
    (lower.includes('united states') ||
      lower.includes('canada') ||
      lower.includes('india') ||
      /\b(new london|london,\s*(?:on|ky|ct|oh))\b/i.test(loc))
  ) {
    return false;
  }
  if (hasExplicitUk) return true;
  return UK_TERMS.some((t) => lower.includes(t));
}

function matchesKeyword(title: string, extra: string, query: string): boolean {
  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !['and', 'the', 'for', 'in', 'uk', 'of', 'to'].includes(t));
  if (tokens.length === 0) return true;
  const hay = `${title} ${extra}`.toLowerCase();
  return tokens.some((tok) => hay.includes(tok));
}

function matchesCity(locText: string, requestedLocation: string): boolean {
  const req = requestedLocation.trim().toLowerCase();
  if (!req || req === 'united kingdom' || req === 'uk' || req === 'gbr' || req === 'remote') {
    return isUkLocationText(locText);
  }
  const lower = (locText || '').toLowerCase();
  return lower.includes(req) || lower.includes('remote');
}

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function normalizeDateToIso(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  if (!s || /^live$/i.test(s) || /^recent$/i.test(s)) return undefined;

  const isoMatch = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];

  const lower = s.toLowerCase();
  const now = new Date();
  if (lower.includes('today')) {
    return now.toISOString().slice(0, 10);
  }
  if (lower.includes('yesterday')) {
    return new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }
  const daysAgoMatch = lower.match(/(\d+)\+?\s*days?\s*ago/);
  if (daysAgoMatch) {
    const days = Number(daysAgoMatch[1]);
    if (Number.isFinite(days) && days >= 0 && days <= 365) {
      return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    }
  }

  const parsed = Date.parse(s.replace(/^posted:\s*/i, ''));
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return undefined;
}

async function fetchAmazonUk(
  query: string,
  location: string,
  limit: number,
  company = 'Amazon UK',
  businessCategory?: string
): Promise<ServerJobResult[]> {
  const params = new URLSearchParams({
    'normalized_country_code[]': 'GBR',
    base_query: query,
    loc_query: location.toLowerCase() === 'united kingdom' ? '' : location,
    offset: '0',
    result_limit: String(limit),
    sort: 'recent',
  });
  if (businessCategory) {
    params.set('business_category[]', businessCategory);
  }
  const res = await fetch(`https://www.amazon.jobs/en/search.json?${params.toString()}`, {
    headers: { Accept: 'application/json', 'User-Agent': BROWSER_UA },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { jobs?: Array<Record<string, unknown>> };
  const out: ServerJobResult[] = [];
  for (const item of data.jobs ?? []) {
    const jobPath = typeof item.job_path === 'string' ? item.job_path : '';
    const applyUrl = jobPath.startsWith('http') ? jobPath : `https://www.amazon.jobs${jobPath}`;
    const rawSnippet = [item.description_short, item.basic_qualifications]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ');
    out.push({
      id: `amz-${String(item.id_icims ?? item.id ?? jobPath)}`,
      title: typeof item.title === 'string' ? item.title.trim() : 'Untitled Role',
      company,
      tier: 'fortune500',
      location: typeof item.location === 'string' ? item.location : 'United Kingdom',
      ats: 'amazon',
      applyUrl,
      postedDate: typeof item.posted_date === 'string' ? item.posted_date : 'Recent',
      postedDateIso: normalizeDateToIso(typeof item.posted_date === 'string' ? item.posted_date : undefined),
      snippet: stripHtml(rawSnippet).slice(0, 260),
      fetchMethod: 'direct_json',
    });
  }
  return out;
}

async function fetchWorkdayLive(
  company: string,
  tier: EmployerTier,
  host: string,
  tenantSite: string,
  localePath: string,
  query: string,
  location: string,
  limit = 12
): Promise<ServerJobResult[]> {
  const searchLoc =
    location.toLowerCase() === 'united kingdom' ? 'United Kingdom' : location;
  const url = `https://${host}/wday/cxs/${tenantSite}/jobs`;
  const payload = JSON.stringify({
    appliedFacets: {},
    limit: Math.max(limit, 15),
    offset: 0,
    searchText: `${query} ${searchLoc}`.trim(),
  });

  let text = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': BROWSER_UA,
      },
      body: payload,
      signal: AbortSignal.timeout(9000),
    });
    if (res.status === 429 && attempt === 0) {
      await new Promise((r) => setTimeout(r, 650));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    text = await res.text();
    if (!text.trim().startsWith('{')) {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 650));
        continue;
      }
      throw new Error('Rate-limited response');
    }
    break;
  }

  const data = JSON.parse(text) as { jobPostings?: Array<Record<string, unknown>> };
  const siteSlug = tenantSite.split('/').pop() || tenantSite;

  const out: ServerJobResult[] = [];
  for (const item of data.jobPostings ?? []) {
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const locText = typeof item.locationsText === 'string' ? item.locationsText.trim() : '';
    const extPath = typeof item.externalPath === 'string' ? item.externalPath : '';
    if (!title || !extPath) continue;
    if (!isUkLocationText(locText) && !isUkLocationText(extPath)) continue;
    if (!matchesCity(`${locText} ${extPath}`, location)) continue;

    out.push({
      id: `wd-${company.replace(/\s+/g, '').toLowerCase()}-${extPath.split('_').pop() || out.length}`,
      title,
      company,
      tier,
      location: locText || location,
      ats: 'workday',
      applyUrl: `https://${host}/${localePath}/${siteSlug}${extPath}`,
      postedDate: typeof item.postedOn === 'string' ? item.postedOn : 'Live',
      postedDateIso: normalizeDateToIso(typeof item.postedOn === 'string' ? item.postedOn : undefined),
      snippet: `Live Workday listing on ${host}.`,
      fetchMethod: 'direct_json',
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchOracleHcmLive(
  company: string,
  tier: EmployerTier,
  host: string,
  siteNumber: string,
  query: string,
  location: string,
  limit = 12
): Promise<ServerJobResult[]> {
  const kw = location.toLowerCase() === 'united kingdom' ? 'United Kingdom' : location;
  const finder = `findReqs;siteNumber=${siteNumber},limit=25,offset=0,keyword=${encodeURIComponent(kw)}`;
  const url = `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=${finder}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': BROWSER_UA },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (!text.trim().startsWith('{')) throw new Error('Non-JSON response');
  const data = JSON.parse(text) as {
    items?: Array<{ requisitionList?: Array<Record<string, unknown>> }>;
  };
  const reqs = data.items?.[0]?.requisitionList ?? [];

  const matched: ServerJobResult[] = [];
  const fallbackUk: ServerJobResult[] = [];
  for (const r of reqs) {
    const reqId = String(r.Id ?? '');
    const title = typeof r.Title === 'string' ? r.Title.trim() : '';
    const loc = typeof r.PrimaryLocation === 'string' ? r.PrimaryLocation.trim() : '';
    const country = typeof r.PrimaryLocationCountry === 'string' ? r.PrimaryLocationCountry : '';
    const desc = typeof r.ShortDescriptionStr === 'string' ? stripHtml(r.ShortDescriptionStr) : '';
    const dept = [r.JobFunction, r.Department, r.Organization]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' · ');
    if (!reqId || !title) continue;
    if (country !== 'GB' && !isUkLocationText(loc)) continue;
    if (!matchesCity(loc, location)) continue;

    const entry: ServerJobResult = {
      id: `ora-${company.replace(/\s+/g, '').toLowerCase()}-${reqId}`,
      title,
      company,
      tier,
      location: loc || 'United Kingdom',
      ats: 'oracle',
      applyUrl: `https://${host}/hcmUI/CandidateExperience/en/sites/${siteNumber}/job/${reqId}`,
      postedDate: typeof r.PostedDate === 'string' ? r.PostedDate.slice(0, 10) : 'Live',
      postedDateIso: normalizeDateToIso(typeof r.PostedDate === 'string' ? r.PostedDate : undefined),
      snippet: (desc || dept || `Live Oracle Cloud HCM requisition on ${host}.`).slice(0, 260),
      fetchMethod: 'direct_json',
    };
    if (matchesKeyword(title, `${desc} ${dept}`, query)) {
      matched.push(entry);
    } else {
      fallbackUk.push(entry);
    }
  }
  return matched.slice(0, limit).length > 0
    ? matched.slice(0, limit)
    : query.trim().length <= 2
    ? fallbackUk.slice(0, limit)
    : [];
}

async function fetchGoldmanSachsUk(query: string, location: string, limit = 12): Promise<ServerJobResult[]> {
  const res = await fetch('https://api-higher.gs.com/gateway/api/v1/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': BROWSER_UA },
    body: JSON.stringify({
      operationName: 'GetRoles',
      variables: {
        searchQueryInput: {
          page: { pageSize: 50, pageNumber: 0 },
          sort: { sortStrategy: 'POSTED_DATE', sortOrder: 'DESC' },
          filters: [{ filterCategoryType: 'LOCATION', filters: [{ filter: 'United Kingdom' }] }],
          experiences: ['PROFESSIONAL'],
        },
      },
      query:
        'query GetRoles($searchQueryInput: RoleSearchQueryInput!) { roleSearch(searchQueryInput: $searchQueryInput) { totalCount items { roleId corporateTitle jobTitle jobFunction lastPostedDate createdDate shortDescription locations { primary city country } division } } }',
    }),
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as {
    data?: {
      roleSearch?: {
        items?: Array<{
          roleId: string;
          corporateTitle?: string;
          jobTitle: string;
          jobFunction?: string;
          division?: string;
          lastPostedDate?: string;
          createdDate?: string;
          shortDescription?: string;
          locations?: Array<{ primary?: boolean; city?: string | null; country?: string }>;
        }>;
      };
    };
  };
  const items = data.data?.roleSearch?.items ?? [];
  const out: ServerJobResult[] = [];
  for (const item of items) {
    const ukLocs = (item.locations ?? []).filter((l) =>
      (l.country || '').toLowerCase().includes('united kingdom')
    );
    const locLabel = ukLocs
      .map((l) => l.city || 'United Kingdom')
      .filter((v, idx, arr) => arr.indexOf(v) === idx)
      .join(', ');
    if (!matchesCity(locLabel || 'United Kingdom', location)) continue;
    const extra = `${item.jobFunction || ''} ${item.division || ''} ${item.corporateTitle || ''}`;
    if (!matchesKeyword(item.jobTitle, extra, query)) continue;

    const cleanRoleId = (item.roleId || '').split('_')[0];
    const postedIso = normalizeDateToIso(item.lastPostedDate || item.createdDate);
    const cleanSummary = item.shortDescription ? stripHtml(item.shortDescription).slice(0, 180) : '';
    out.push({
      id: `gs-${cleanRoleId}`,
      title: item.jobTitle.trim(),
      company: 'Goldman Sachs UK',
      tier: 'fortune500',
      location: `${locLabel || 'United Kingdom'}, United Kingdom`,
      ats: 'playwright',
      applyUrl: `https://higher.gs.com/roles/${cleanRoleId}`,
      postedDate: postedIso || 'Live',
      postedDateIso: postedIso,
      snippet: [item.corporateTitle, item.jobFunction, item.division, cleanSummary]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 260),
      fetchMethod: 'direct_json',
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchPcsxLive(
  company: string,
  host: string,
  domain: string,
  ats: string,
  tier: EmployerTier,
  query: string,
  location: string,
  limit = 10
): Promise<ServerJobResult[]> {
  const isAllUk = ['united kingdom', 'uk', 'gbr'].includes(location.toLowerCase());
  const locParam = isAllUk ? 'United Kingdom' : `${location}, United Kingdom`;
  const params = new URLSearchParams({
    domain,
    location: locParam,
    query,
    start: '0',
    num: String(limit),
  });
  let text = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(`https://${host}/api/pcsx/search?${params.toString()}`, {
      headers: { Accept: 'application/json', 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(9000),
    });
    if (res.status === 429 && attempt === 0) {
      await new Promise((r) => setTimeout(r, 900));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    text = await res.text();
    if (!text.trim().startsWith('{')) {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }
      throw new Error('Rate-limited response');
    }
    break;
  }
  const data = JSON.parse(text) as {
    data?: { positions?: Array<Record<string, unknown>> };
  };
  const out: ServerJobResult[] = [];
  const companySlug = company.replace(/\s+/g, '').toLowerCase();
  for (const pos of data.data?.positions ?? []) {
    const rawLoc =
      (typeof pos.location === 'string' && pos.location.trim()) ||
      (Array.isArray(pos.locations) && typeof pos.locations[0] === 'string' ? pos.locations[0].trim() : '') ||
      (Array.isArray(pos.standardizedLocations) && typeof pos.standardizedLocations[0] === 'string'
        ? pos.standardizedLocations[0].trim()
        : '');
    const locStr = rawLoc || locParam;
    if (!isUkLocationText(locStr)) continue;
    if (rawLoc && !matchesCity(rawLoc, location)) continue;

    const posUrl = typeof pos.positionUrl === 'string' ? pos.positionUrl : '';
    if (!posUrl) continue;
    const postedTs =
      typeof pos.postedTs === 'number'
        ? new Date(pos.postedTs * 1000).toISOString().slice(0, 10)
        : 'Live';
    const workMode = typeof pos.workLocationOption === 'string' ? pos.workLocationOption : '';
    const dept = typeof pos.department === 'string' ? pos.department : '';
    out.push({
      id: `pcsx-${companySlug}-${String(pos.id ?? pos.displayJobId ?? out.length)}`,
      title: typeof pos.name === 'string' ? stripHtml(pos.name) : 'Untitled Role',
      company,
      tier,
      location: locStr,
      ats,
      applyUrl: posUrl.startsWith('http') ? posUrl : `https://${host}${posUrl}`,
      postedDate: postedTs,
      postedDateIso: normalizeDateToIso(postedTs),
      snippet: [dept, workMode ? `Work mode: ${workMode}` : `Live PCSX feed on ${host}.`]
        .filter(Boolean)
        .join(' · '),
      fetchMethod: 'direct_json',
    });
    if (out.length >= limit) break;
  }
  return out;
}

const SITEMAP_CACHE_TTL_MS = 10 * 60 * 1000;
const sitemapCache = new Map<string, { fetchedAt: number; locs: string[] }>();

async function loadSitemapLocs(sitemapUrl: string, forceRefresh = false): Promise<string[]> {
  const cached = sitemapCache.get(sitemapUrl);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < SITEMAP_CACHE_TTL_MS) {
    return cached.locs;
  }
  const res = await fetch(sitemapUrl, {
    headers: { Accept: 'application/xml,text/xml', 'User-Agent': BROWSER_UA },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) =>
    m[1].trim().replace(/&amp;/g, '&')
  );
  sitemapCache.set(sitemapUrl, { fetchedAt: Date.now(), locs });
  return locs;
}

async function fetchSitemapLive(
  company: string,
  sitemapUrl: string,
  ats: string,
  tier: EmployerTier,
  query: string,
  location: string,
  limit: number,
  ukCityPrefixes: string[],
  requiredPathSegment?: string,
  forceRefresh = false
): Promise<ServerJobResult[]> {
  const locs = await loadSitemapLocs(sitemapUrl, forceRefresh);
  const sortedPrefixes = [...ukCityPrefixes].sort((a, b) => b.length - a.length);
  const companySlug = company.replace(/\s+/g, '').toLowerCase();
  const out: ServerJobResult[] = [];
  for (const href of locs) {
    if (!href.includes('/job/')) continue;
    if (requiredPathSegment && !href.toLowerCase().includes(requiredPathSegment.toLowerCase())) {
      continue;
    }
    const parts = href.replace(/\/$/, '').split('/');
    const rawSlug = parts[parts.length - 2] || '';
    let slug = rawSlug;
    try {
      slug = decodeURIComponent(rawSlug);
    } catch {
      slug = rawSlug;
    }
    const lowerSlug = slug.toLowerCase();
    const matchedPrefix = sortedPrefixes.find(
      (prefix) => lowerSlug === prefix || lowerSlug.startsWith(`${prefix}-`)
    );
    if (!matchedPrefix && !requiredPathSegment) continue;

    const readable = stripHtml(slug.replace(/-/g, ' '));
    const prefixReadable = matchedPrefix ? matchedPrefix.replace(/-/g, ' ') : '';
    const cityLabel =
      !matchedPrefix || matchedPrefix === 'uk' || matchedPrefix === 'united-kingdom'
        ? 'United Kingdom'
        : `${prefixReadable.replace(/\b\w/g, (c) => c.toUpperCase())}, United Kingdom`;
    if (!matchesCity(`${readable} ${cityLabel}`, location)) continue;
    if (!matchesKeyword(readable, '', query)) continue;

    const cleanedTitle = prefixReadable
      ? readable
          .replace(new RegExp(`^${prefixReadable}\\s+`, 'i'), '')
          .replace(/,\s*/g, ', ')
          .trim()
      : readable;

    out.push({
      id: `sm-${companySlug}-${parts[parts.length - 1] || out.length}`,
      title: cleanedTitle || readable,
      company,
      tier,
      location: cityLabel,
      ats,
      applyUrl: href,
      postedDate: 'Live',
      snippet: `Direct SAP SuccessFactors XML sitemap listing (${company}).`,
      fetchMethod: 'xml_sitemap',
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchPathCitySitemapLive(
  company: string,
  sitemapUrl: string,
  ats: string,
  tier: EmployerTier,
  query: string,
  location: string,
  limit: number,
  ukCities: string[],
  forceRefresh = false
): Promise<ServerJobResult[]> {
  const locs = await loadSitemapLocs(sitemapUrl, forceRefresh);
  const companySlug = company.replace(/\s+/g, '').toLowerCase();
  const ukSet = new Set(ukCities.map((c) => c.toLowerCase()));
  const out: ServerJobResult[] = [];
  for (const href of locs) {
    const m = href.match(/\/job\/([^/]+)\/([^/]+)\/\d+\/(\d+)/i);
    if (!m) continue;
    const rawCity = decodeURIComponent(m[1]).toLowerCase();
    const rawTitle = decodeURIComponent(m[2]);
    const id = m[3];
    const cityMatch = [...ukSet].some((c) => rawCity === c || rawCity.includes(c));
    if (!cityMatch) continue;

    const cityDisplay =
      rawCity === 'united-kingdom' || rawCity === 'uk'
        ? 'United Kingdom'
        : `${rawCity.replace(/-/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())}, United Kingdom`;
    const titleDisplay = stripHtml(
      rawTitle.replace(/-/g, ' ').replace(/\s+/g, ' ').trim()
    ).replace(/\b\w/g, (ch) => ch.toUpperCase());

    if (!matchesCity(cityDisplay, location)) continue;
    if (!matchesKeyword(titleDisplay, '', query)) continue;

    out.push({
      id: `smp-${companySlug}-${id}`,
      title: titleDisplay,
      company,
      tier,
      location: cityDisplay,
      ats,
      applyUrl: href,
      postedDate: 'Live',
      snippet: `Direct enterprise XML sitemap listing (${company}).`,
      fetchMethod: 'xml_sitemap',
    });
    if (out.length >= limit) break;
  }
  return out;
}

function getXmlTag(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? stripHtml(m[1]) : '';
}

async function fetchNhsJobsXml(
  query: string,
  location: string,
  limit = 10
): Promise<ServerJobResult[]> {
  const locParam =
    ['united kingdom', 'uk', 'gbr'].includes(location.toLowerCase()) ? '' : location;
  const params = new URLSearchParams({
    keyword: query,
    skip: '0',
  });
  if (locParam) params.set('location', locParam);
  const res = await fetch(`https://www.jobs.nhs.uk/api/v1/search_xml?${params.toString()}`, {
    headers: { Accept: 'application/xml,text/xml', 'User-Agent': BROWSER_UA },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  const blocks = [...xml.matchAll(/<vacancyDetails>([\s\S]*?)<\/vacancyDetails>/gi)].map(
    (m) => m[1]
  );
  const out: ServerJobResult[] = [];
  for (const b of blocks) {
    const id = getXmlTag(b, 'id') || getXmlTag(b, 'reference');
    const title = getXmlTag(b, 'title');
    const employer = getXmlTag(b, 'employer') || 'NHS Trust';
    const desc = getXmlTag(b, 'description');
    const salary = getXmlTag(b, 'salary');
    const type = getXmlTag(b, 'type');
    const postDate = getXmlTag(b, 'postDate').slice(0, 10) || 'Live';
    const closeDate = getXmlTag(b, 'closeDate');
    const loc = getXmlTag(b, 'location') || location || 'United Kingdom';
    const applyUrl = getXmlTag(b, 'url');
    if (!title || !applyUrl) continue;

    out.push({
      id: `nhs-${id || out.length}`,
      title,
      company: `NHS UK — ${employer}`,
      tier: 'top_uk',
      location: loc,
      ats: 'playwright',
      applyUrl,
      postedDate: postDate,
      postedDateIso: normalizeDateToIso(postDate),
      closingDate: normalizeDateToIso(closeDate) || (closeDate || undefined),
      snippet: [
        salary ? `Salary: ${salary}` : '',
        type,
        closeDate ? `Closes: ${closeDate}` : '',
        desc,
      ]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 260),
      fetchMethod: 'xml_api',
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchNetflixV2(
  query: string,
  location: string,
  limit = 8
): Promise<ServerJobResult[]> {
  const isAllUk = ['united kingdom', 'uk', 'gbr'].includes(location.toLowerCase());
  const params = new URLSearchParams({
    domain: 'netflix.com',
    location: isAllUk ? 'United Kingdom' : `${location}, United Kingdom`,
    query,
    num: String(limit),
    start: '0',
  });
  let text = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(
      `https://explore.jobs.netflix.net/api/apply/v2/jobs?${params.toString()}`,
      {
        headers: { Accept: 'application/json', 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(9000),
      }
    );
    if (res.status === 429 && attempt === 0) {
      await new Promise((r) => setTimeout(r, 900));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    text = await res.text();
    if (!text.trim().startsWith('{')) {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }
      throw new Error('Rate-limited response');
    }
    break;
  }
  const data = JSON.parse(text) as { positions?: Array<Record<string, unknown>> };
  const out: ServerJobResult[] = [];
  for (const pos of data.positions ?? []) {
    const locStr = typeof pos.location === 'string' ? pos.location.trim() : 'United Kingdom';
    if (!isUkLocationText(locStr)) continue;
    const url =
      typeof pos.canonicalPositionUrl === 'string'
        ? pos.canonicalPositionUrl
        : `https://explore.jobs.netflix.net/careers/job/${String(pos.id)}`;
    const postedTs =
      typeof pos.t_create === 'number'
        ? new Date(pos.t_create * 1000).toISOString().slice(0, 10)
        : 'Live';
    const dept = typeof pos.department === 'string' ? pos.department : '';
    out.push({
      id: `nflx-${String(pos.id ?? out.length)}`,
      title: typeof pos.name === 'string' ? stripHtml(pos.name) : 'Untitled Role',
      company: 'Netflix UK',
      tier: 'fortune500',
      location: locStr.replace(/,United Kingdom/i, ', United Kingdom'),
      ats: 'playwright',
      applyUrl: url,
      postedDate: postedTs,
      postedDateIso: normalizeDateToIso(postedTs),
      snippet: [dept, 'Live Netflix REST API v2 listing.'].filter(Boolean).join(' · '),
      fetchMethod: 'rest_v2',
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchSmartRecruitersLive(
  company: string,
  companySlug: string,
  tier: EmployerTier,
  query: string,
  location: string,
  limit = 7
): Promise<ServerJobResult[]> {
  const params = new URLSearchParams({
    country: 'gb',
    q: query,
    limit: String(Math.max(limit, 10)),
  });
  const res = await fetch(
    `https://api.smartrecruiters.com/v1/companies/${companySlug}/postings?${params.toString()}`,
    {
      headers: { Accept: 'application/json', 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(9000),
    }
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as {
    content?: Array<{
      id?: string;
      name?: string;
      releasedDate?: string;
      department?: { label?: string };
      typeOfEmployment?: { label?: string };
      location?: { city?: string; region?: string; country?: string; remote?: boolean; hybrid?: boolean };
    }>;
  };
  const out: ServerJobResult[] = [];
  for (const p of data.content ?? []) {
    if (!p.id || !p.name) continue;
    const city = p.location?.city?.trim() || '';
    const region = p.location?.region?.trim() || '';
    const locLabel = [city, region, 'United Kingdom'].filter(Boolean).join(', ');
    if (!matchesCity(`${locLabel} ${p.location?.remote ? 'remote' : ''}`, location)) continue;

    const mode = p.location?.remote ? 'Remote' : p.location?.hybrid ? 'Hybrid' : '';
    out.push({
      id: `sr-${companySlug.toLowerCase()}-${p.id}`,
      title: stripHtml(p.name),
      company,
      tier,
      location: locLabel,
      ats: 'playwright',
      applyUrl: `https://jobs.smartrecruiters.com/${companySlug}/${p.id}`,
      postedDate: typeof p.releasedDate === 'string' ? p.releasedDate.slice(0, 10) : 'Live',
      postedDateIso: normalizeDateToIso(typeof p.releasedDate === 'string' ? p.releasedDate : undefined),
      snippet: [p.department?.label, p.typeOfEmployment?.label, mode, 'SmartRecruiters public JSON feed.']
        .filter(Boolean)
        .join(' · '),
      fetchMethod: 'smartrecruiters',
    });
    if (out.length >= limit) break;
  }
  return out;
}

const GOOGLE_FEED_CACHE_TTL_MS = 10 * 60 * 1000;
let googleUkCache: { fetchedAt: number; jobs: ServerJobResult[] } | null = null;

async function fetchGoogleCareersXml(
  query: string,
  location: string,
  limit = 10,
  forceRefresh = false
): Promise<ServerJobResult[]> {
  let ukJobs: ServerJobResult[];
  if (
    !forceRefresh &&
    googleUkCache &&
    Date.now() - googleUkCache.fetchedAt < GOOGLE_FEED_CACHE_TTL_MS
  ) {
    ukJobs = googleUkCache.jobs;
  } else {
    const res = await fetch('https://www.google.com/about/careers/applications/jobs/feed.xml', {
      headers: { Accept: 'application/xml,text/xml', 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const blocks = xml.split('<job>').slice(1);
    const parsed: ServerJobResult[] = [];

    for (const block of blocks) {
      const locBlocks = [...block.matchAll(/<location>([\s\S]*?)<\/location>/gi)].map((m) => m[1]);
      const ukLocs: string[] = [];
      for (const lb of locBlocks) {
        const country = getXmlTag(lb, 'country');
        const city = getXmlTag(lb, 'city');
        const state = getXmlTag(lb, 'state');
        if (/^(uk|gb|united kingdom|england|scotland|wales|northern ireland)$/i.test(country) || /^london$/i.test(city)) {
          const label = [city, state, 'United Kingdom'].filter(Boolean).join(', ');
          if (!ukLocs.includes(label)) ukLocs.push(label);
        }
      }
      if (ukLocs.length === 0) continue;

      const jobId = getXmlTag(block, 'jobid');
      const title = getXmlTag(block, 'title');
      const employer = getXmlTag(block, 'employer') || 'Google';
      const applyUrl = getXmlTag(block, 'url');
      if (!title || !applyUrl) continue;

      const published = getXmlTag(block, 'published').slice(0, 10) || 'Live';
      const jobType = getXmlTag(block, 'jobtype').replace(/_/g, ' ').toLowerCase();
      const isRemote = getXmlTag(block, 'isRemote').toLowerCase() === 'yes';
      const isHybrid = getXmlTag(block, 'isHybrid').toLowerCase() === 'yes';
      const rawDesc = getXmlTag(block, 'description');
      const decodedDesc = stripHtml(
        rawDesc
          .replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>')
          .replace(/&quot;/gi, '"')
          .replace(/&#39;/gi, "'")
      );
      const modeLabel = isRemote ? 'Remote' : isHybrid ? 'Hybrid' : '';

      parsed.push({
        id: `goog-${jobId || parsed.length}`,
        title,
        company: employer === 'DeepMind' ? 'Google DeepMind UK' : 'Google UK',
        tier: 'fortune500',
        location: ukLocs.join(' / '),
        ats: 'playwright',
        applyUrl,
        postedDate: published,
        postedDateIso: normalizeDateToIso(published),
        snippet: [employer, jobType, modeLabel, decodedDesc]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 260),
        fetchMethod: 'xml_api',
      });
    }

    googleUkCache = { fetchedAt: Date.now(), jobs: parsed };
    ukJobs = parsed;
  }

  const out: ServerJobResult[] = [];
  for (const job of ukJobs) {
    if (!matchesCity(job.location, location)) continue;
    if (!matchesKeyword(job.title, `${job.company} ${job.snippet}`, query)) continue;
    out.push(job);
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchDeloitteUkHtml(
  query: string,
  location: string,
  limit = 10
): Promise<ServerJobResult[]> {
  const safeQuery = query.trim();
  const pathSuffix = safeQuery ? `/${encodeURIComponent(safeQuery)}` : '';
  const url = `https://apply.deloitte.co.uk/UKCareers/SearchJobs${pathSuffix}`;
  const res = await fetch(url, {
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent': BROWSER_UA,
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const articles = [
    ...html.matchAll(/<article[^>]*class="[^"]*article--result[^"]*"[^>]*>([\s\S]*?)<\/article>/gi),
  ];
  const out: ServerJobResult[] = [];
  for (const match of articles) {
    const art = match[1];
    const linkMatch = art.match(
      /<a[^>]*href="(https?:\/\/apply\.deloitte\.co\.uk\/UKCareers\/JobDetail\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i
    );
    if (!linkMatch) continue;
    const applyUrl = linkMatch[1].replace(/&amp;/g, '&').trim();
    const title = stripHtml(linkMatch[2]);
    if (!title) continue;

    const spans = [...art.matchAll(/<span[^>]*>([\s\S]*?)<\/span>/gi)]
      .map((m) => stripHtml(m[1]))
      .filter((s) => s && s.toLowerCase() !== 'share' && !s.toLowerCase().startsWith('share '));

    const city = spans[0] || 'United Kingdom';
    const locLabel = city.toLowerCase().includes('united kingdom') ? city : `${city}, United Kingdom`;
    if (!matchesCity(locLabel, location)) continue;

    const postedRaw = spans.find((s) => /^posted:/i.test(s)) || '';
    const postedDate = postedRaw ? postedRaw.replace(/^posted:\s*/i, '').trim() : 'Live';
    const practice = spans[1] && !/^posted:/i.test(spans[1]) ? spans[1] : '';
    const idSlug = applyUrl.split('/').filter(Boolean).pop() || String(out.length);

    out.push({
      id: `del-${idSlug}`,
      title,
      company: 'Deloitte UK',
      tier: 'top_uk',
      location: locLabel,
      ats: 'playwright',
      applyUrl,
      postedDate: postedDate,
      postedDateIso: normalizeDateToIso(postedDate),
      snippet: [practice, 'Live Deloitte UK Avature SSR listing.'].filter(Boolean).join(' · '),
      fetchMethod: 'ssr_html',
    });
    if (out.length >= limit) break;
  }
  return out;
}

const JLR_CACHE_TTL_MS = 10 * 60 * 1000;
let jlrUkCache: { fetchedAt: number; jobs: ServerJobResult[] } | null = null;

async function fetchJlrUkRss(
  query: string,
  location: string,
  limit = 10,
  forceRefresh = false
): Promise<ServerJobResult[]> {
  let ukJobs: ServerJobResult[];
  if (!forceRefresh && jlrUkCache && Date.now() - jlrUkCache.fetchedAt < JLR_CACHE_TTL_MS) {
    ukJobs = jlrUkCache.jobs;
  } else {
    const res = await fetch('https://www.jaguarlandrovercareers.com/sitemap.xml', {
      headers: { Accept: 'application/xml,text/xml', 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const items = xml.split('<item>').slice(1);
    const parsed: ServerJobResult[] = [];
    for (const item of items) {
      const title = getXmlTag(item, 'title');
      const rawLink = item.match(/<link>([\s\S]*?)<\/link>/i)?.[1]?.trim() || '';
      const applyUrl = rawLink.replace(/&amp;/g, '&');
      const gLoc = getXmlTag(item, 'g:location');
      const isUk =
        /,\s*GB\)|United Kingdom|\bUK\b|\bGB\b/i.test(`${title} ${gLoc}`) ||
        /(Solihull|Gaydon|Coventry|Whitley|Wolverhampton|Halewood|Birmingham|Warwick)/i.test(
          `${title} ${gLoc}`
        );
      if (!isUk || !title || !applyUrl) continue;

      const gId = getXmlTag(item, 'g:id') || applyUrl.split('/').filter(Boolean).pop() || String(parsed.length);
      const jobFn = getXmlTag(item, 'g:job_function');
      const expDate = normalizeDateToIso(getXmlTag(item, 'g:expiration_date'));
      const rawDesc = getXmlTag(item, 'description').replace(/^<!\[CDATA\[|\]\]>$/g, '');
      const cleanDesc = stripHtml(
        rawDesc
          .replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>')
          .replace(/&quot;/gi, '"')
          .replace(/&amp;/gi, '&')
      );
      const locFromTitle = title.match(/\(([^)]+)\)\s*$/)?.[1] || gLoc || 'United Kingdom';
      const cleanLoc = locFromTitle.replace(/,\s*GB$/i, ', United Kingdom');

      parsed.push({
        id: `jlr-${gId}`,
        title: title.replace(/\s*\([^)]+\)\s*$/, '').trim(),
        company: 'Jaguar Land Rover UK',
        tier: 'top_uk',
        location: cleanLoc,
        ats: 'playwright',
        applyUrl,
        postedDate: 'Live',
        closingDate: expDate,
        snippet: [jobFn, expDate ? `Closes: ${expDate}` : '', cleanDesc]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 260),
        fetchMethod: 'xml_api',
      });
    }
    jlrUkCache = { fetchedAt: Date.now(), jobs: parsed };
    ukJobs = parsed;
  }

  const out: ServerJobResult[] = [];
  for (const job of ukJobs) {
    if (!matchesCity(job.location, location)) continue;
    if (!matchesKeyword(job.title, job.snippet, query)) continue;
    out.push(job);
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchRyanairUkSitemap(
  query: string,
  location: string,
  limit = 8,
  forceRefresh = false
): Promise<ServerJobResult[]> {
  const res = await fetch('https://careers.ryanair.com/wp-sitemap-posts-ryanair-jobs-job-1.xml', {
    headers: { Accept: 'application/xml,text/xml', 'User-Agent': BROWSER_UA },
    signal: AbortSignal.timeout(10000),
    cache: forceRefresh ? 'no-store' : 'default',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  const entries = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/gi)].map((m) => ({
    href: (m[1].match(/<loc>([^<]+)<\/loc>/i)?.[1] || '').trim().replace(/&amp;/g, '&'),
    lastmod: normalizeDateToIso(m[1].match(/<lastmod>([^<]+)<\/lastmod>/i)?.[1] || ''),
  }));
  const ukHubs = [
    'stansted',
    'luton',
    'edinburgh',
    'manchester',
    'newcastle',
    'leeds',
    'bradford',
    'bristol',
    'east-midlands',
    'birmingham',
    'glasgow',
    'liverpool',
    'belfast',
    'gatwick',
    'london',
    'uk',
    'gb',
  ];
  const out: ServerJobResult[] = [];
  for (const { href, lastmod } of entries) {
    if (!/careers\.ryanair\.com\/jobs\//i.test(href)) continue;
    const slug = href.replace(/\/$/, '').split('/').pop() || '';
    const lowerSlug = slug.toLowerCase();
    const matchedHub = ukHubs.find((h) => new RegExp(`(?:^|-)${h}(?:-|$)`).test(lowerSlug));
    if (!matchedHub) continue;

    const hubLabel =
      matchedHub === 'uk' || matchedHub === 'gb'
        ? 'United Kingdom'
        : `${matchedHub.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}, United Kingdom`;
    if (!matchesCity(hubLabel, location)) continue;

    const readableTitle = slug
      .replace(/-\d+$/, '')
      .replace(/-/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, (c) => c.toUpperCase());
    if (!matchesKeyword(readableTitle, hubLabel, query)) continue;

    out.push({
      id: `ryr-${slug}`,
      title: readableTitle,
      company: 'Ryanair UK',
      tier: 'top_uk',
      location: hubLabel,
      ats: 'playwright',
      applyUrl: href,
      postedDate: lastmod || 'Live',
      postedDateIso: lastmod,
      snippet: 'Live Ryanair UK aviation role from WordPress XML sitemap.',
      fetchMethod: 'xml_sitemap',
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchEyUkSitemap(
  query: string,
  location: string,
  limit = 8,
  forceRefresh = false
): Promise<ServerJobResult[]> {
  const locs = await loadSitemapLocs('https://careers.ey.com/sitemap.xml', forceRefresh);
  const ukCityPrefixes = [
    'london',
    'birmingham',
    'manchester',
    'edinburgh',
    'glasgow',
    'bristol',
    'leeds',
    'reading',
    'cambridge',
    'belfast',
    'newcastle',
    'nottingham',
    'sheffield',
    'southampton',
    'cardiff',
    'milton-keynes',
    'aberdeen',
    'hull',
    'oxford',
    'liverpool',
    'luton',
    'plymouth',
    'norwich',
  ];
  const out: ServerJobResult[] = [];
  for (const href of locs) {
    if (!href.includes('/ey/job/')) continue;
    const parts = href.replace(/\/$/, '').split('/');
    const rawSlug = parts[parts.length - 2] || '';
    const id = parts[parts.length - 1] || String(out.length);
    let slug = rawSlug;
    try {
      slug = decodeURIComponent(rawSlug);
    } catch {
      slug = rawSlug;
    }
    // Strictly exclude Canadian/US false positives (e.g. London, ON -ON-N6A-5S7)
    if (/-(ON|BC|AB|QC|NS|MB|KY|OH|CT|AL|IN|MI|NY|CA|TX|FL|IL|GA|PA|MA|NJ|VA|WA|NC|SC|CO|AZ|MN|MD|MO|WI|TN|OR|UT)-/i.test(slug)) {
      continue;
    }
    const lowerSlug = slug.toLowerCase();
    const matchedPrefix = ukCityPrefixes.find((p) => lowerSlug.startsWith(`${p}-`));
    if (!matchedPrefix) continue;

    // For ambiguous city names (London, Birmingham, Cambridge), require UK postcode pattern
    if (['london', 'birmingham', 'cambridge'].includes(matchedPrefix)) {
      const hasUkPostcode = /-(?:[A-Z]{1,2}\d[A-Z\d]?)-?\d[A-Z]{2}$/i.test(slug) || /\b(?:E14|SE1|EC1|EC2|EC3|EC4|WC1|WC2|SW1|W1|B4|CB\d)\b/i.test(slug);
      if (!hasUkPostcode) continue;
    }

    const cityLabel = `${matchedPrefix.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}, United Kingdom`;
    if (!matchesCity(cityLabel, location)) continue;

    const readable = stripHtml(slug.replace(/-/g, ' '));
    const cleanedTitle = readable
      .replace(new RegExp(`^${matchedPrefix.replace(/-/g, ' ')}\\s+`, 'i'), '')
      .replace(/\s+[A-Z]{1,2}\d[A-Z\d]?\s+\d[A-Z]{2}$/i, '')
      .replace(/,\s*/g, ', ')
      .trim();
    if (!matchesKeyword(cleanedTitle || readable, cityLabel, query)) continue;

    out.push({
      id: `ey-${id}`,
      title: cleanedTitle || readable,
      company: 'EY UK',
      tier: 'top_uk',
      location: cityLabel,
      ats: 'successfactors',
      applyUrl: href,
      postedDate: 'Live',
      snippet: 'Direct SAP SuccessFactors XML sitemap listing (Ernst & Young UK).',
      fetchMethod: 'xml_sitemap',
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchPhenomLive(
  company: string,
  host: string,
  tier: EmployerTier,
  query: string,
  location: string,
  limit = 8
): Promise<ServerJobResult[]> {
  const res = await fetch(`https://${host}/widgets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': BROWSER_UA,
      Referer: `https://${host}/global/en/search-results`,
    },
    body: JSON.stringify({
      lang: 'en_global',
      deviceType: 'desktop',
      country: 'global',
      pageName: 'search-results',
      ddoKey: 'refineSearch',
      sortBy: '',
      subsearch: '',
      from: 0,
      jobs: true,
      counts: false,
      all_fields: ['category', 'country', 'state', 'city', 'type'],
      size: Math.max(limit * 2, 16),
      clearAll: false,
      jdsource: 'facets',
      isSliderEnable: false,
      pageId: 'page11',
      siteType: 'external',
      keywords: query,
      global: true,
      selected_fields: { country: ['United Kingdom'] },
      locationData: {},
    }),
    signal: AbortSignal.timeout(9500),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (!text.trim().startsWith('{')) throw new Error('Non-JSON response');
  const data = JSON.parse(text) as {
    refineSearch?: { data?: { jobs?: Array<Record<string, unknown>> } };
  };
  const companySlug = company.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const out: ServerJobResult[] = [];
  for (const j of data.refineSearch?.data?.jobs ?? []) {
    const title = typeof j.title === 'string' ? stripHtml(j.title) : '';
    if (!title) continue;
    const rawLoc =
      (typeof j.cityStateCountry === 'string' && j.cityStateCountry.trim()) ||
      (typeof j.location === 'string' && j.location.trim()) ||
      (typeof j.country === 'string' && j.country.trim()) ||
      '';
    if (rawLoc && !isUkLocationText(rawLoc)) continue;
    const locStr = rawLoc || 'United Kingdom';
    if (!matchesCity(locStr, location)) continue;

    const jobSeqNo = typeof j.jobSeqNo === 'string' ? j.jobSeqNo : '';
    const rawApply = typeof j.applyUrl === 'string' ? j.applyUrl.trim() : '';
    const applyUrl =
      rawApply.startsWith('https://')
        ? rawApply.replace(/[?&]utm_[^&]+/g, '').replace(/[?&]$/, '')
        : jobSeqNo
        ? `https://${host}/global/en/job/${encodeURIComponent(jobSeqNo)}`
        : '';
    if (!applyUrl) continue;

    const postedIso = normalizeDateToIso(
      typeof j.postedDate === 'string'
        ? j.postedDate
        : typeof j.dateCreated === 'string'
        ? j.dateCreated
        : undefined
    );
    const category = typeof j.category === 'string' ? j.category : '';
    const jobType = typeof j.type === 'string' ? j.type : '';
    const teaser = typeof j.descriptionTeaser === 'string' ? stripHtml(j.descriptionTeaser) : '';
    const idVal = String(j.reqId ?? j.jobId ?? jobSeqNo ?? out.length);

    out.push({
      id: `ph-${companySlug}-${idVal}`,
      title,
      company,
      tier,
      location: locStr,
      ats: 'playwright',
      applyUrl,
      postedDate: postedIso || 'Live',
      postedDateIso: postedIso,
      snippet: [category, jobType, teaser || `Live Phenom JSON feed on ${host}.`]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 260),
      fetchMethod: 'phenom_json',
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchCognizantUkSitemap(
  query: string,
  location: string,
  limit = 8,
  forceRefresh = false
): Promise<ServerJobResult[]> {
  const locs = await loadSitemapLocs('https://careers.cognizant.com/sitemap.xml', forceRefresh);
  const ukMap = new Map<string, string>();
  for (const href of locs) {
    if (!/\/jobs\//i.test(href)) continue;
    if (
      !/(united-kingdom|london|manchester|edinburgh|birmingham|bristol|glasgow|leeds|reading|cambridge|belfast|milton-keynes|liverpool|nottingham|sheffield|cardiff|aberdeen|oxford|southampton|-uk(?:\/|$)|-uk-|-gbr(?:\/|$))/i.test(
        href
      )
    ) {
      continue;
    }
    const idMatch = href.match(/\/jobs\/(\d+)\//);
    const key = idMatch ? idMatch[1] : href;
    if (!ukMap.has(key) || href.includes('/global-en/')) {
      ukMap.set(key, href);
    }
  }
  const out: ServerJobResult[] = [];
  for (const [id, href] of ukMap.entries()) {
    const slug = href.replace(/\/$/, '').split('/').pop() || '';
    const title = slug
      .replace(/-(united-kingdom|uk|gbr)$/i, '')
      .replace(/-/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, (c) => c.toUpperCase());
    const locLabel = /london/i.test(slug)
      ? 'London, United Kingdom'
      : /manchester/i.test(slug)
      ? 'Manchester, United Kingdom'
      : 'United Kingdom';
    if (!matchesCity(locLabel, location)) continue;
    if (!matchesKeyword(title, locLabel, query)) continue;

    out.push({
      id: `cog-${id}`,
      title: title || 'Cognizant UK Role',
      company: 'Cognizant UK',
      tier: 'fortune500',
      location: locLabel,
      ats: 'playwright',
      applyUrl: href,
      postedDate: 'Live',
      snippet: 'Live Cognizant UK listing from XML sitemap (Cloudflare protects direct search API).',
      fetchMethod: 'xml_sitemap',
    });
    if (out.length >= limit) break;
  }
  return out;
}

app.post('/api/search-jobs', async (req: Request, res: Response) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  const location =
    typeof req.body?.location === 'string' && req.body.location.trim()
      ? req.body.location.trim()
      : 'United Kingdom';
  const atsFilter = typeof req.body?.atsFilter === 'string' ? req.body.atsFilter : 'all';
  const tierFilter =
    req.body?.tierFilter === 'fortune500' || req.body?.tierFilter === 'top_uk'
      ? (req.body.tierFilter as EmployerTier)
      : 'all';
  const forceRefresh = Boolean(req.body?.forceRefresh);
  const requestedProvider = req.body?.provider === 'gemini' ? 'gemini' : 'groq';

  if (!query) {
    res.status(400).json({ error: 'Enter a job title, skill, or keyword to search.' });
    return;
  }

  const allTasks: Array<{
    company: string;
    tier: EmployerTier;
    ats: string;
    run: () => Promise<ServerJobResult[]>;
  }> = [
    // Amazon UK business-line feeds (3 live feeds on amazon.jobs)
    {
      company: 'Amazon UK',
      tier: 'fortune500',
      ats: 'amazon',
      run: () => fetchAmazonUk(query, location, atsFilter === 'amazon' ? 20 : 7, 'Amazon UK'),
    },
    {
      company: 'AWS UK',
      tier: 'fortune500',
      ats: 'amazon',
      run: () =>
        fetchAmazonUk(
          query,
          location,
          atsFilter === 'amazon' ? 15 : 6,
          'AWS UK',
          'amazon-web-services'
        ),
    },
    {
      company: 'Amazon Operations UK',
      tier: 'fortune500',
      ats: 'amazon',
      run: () =>
        fetchAmazonUk(
          query,
          location,
          atsFilter === 'amazon' ? 12 : 5,
          'Amazon Operations UK',
          'fulfillment-operations'
        ),
    },
    // Bank Portals & Eightfold PCSX (8 live verified Fortune 500)
    {
      company: 'Goldman Sachs UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () => fetchGoldmanSachsUk(query, location, atsFilter === 'playwright' ? 12 : 6),
    },
    {
      company: 'Citi UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () =>
        fetchPcsxLive(
          'Citi UK',
          'citi.eightfold.ai',
          'citi.com',
          'playwright',
          'fortune500',
          query,
          location,
          atsFilter === 'playwright' ? 12 : 7
        ),
    },
    {
      company: 'Morgan Stanley UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () =>
        fetchPcsxLive(
          'Morgan Stanley UK',
          'morganstanley.eightfold.ai',
          'morganstanley.com',
          'playwright',
          'fortune500',
          query,
          location,
          atsFilter === 'playwright' ? 12 : 6
        ),
    },
    {
      company: 'Qualcomm UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () =>
        fetchPcsxLive(
          'Qualcomm UK',
          'careers.qualcomm.com',
          'qualcomm.com',
          'playwright',
          'fortune500',
          query,
          location,
          atsFilter === 'playwright' ? 10 : 6
        ),
    },
    {
      company: 'PayPal UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () =>
        fetchPcsxLive(
          'PayPal UK',
          'paypal.eightfold.ai',
          'paypal.com',
          'playwright',
          'fortune500',
          query,
          location,
          atsFilter === 'playwright' ? 10 : 6
        ),
    },
    {
      company: 'Eaton UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () =>
        fetchPcsxLive(
          'Eaton UK',
          'eaton.eightfold.ai',
          'eaton.com',
          'playwright',
          'fortune500',
          query,
          location,
          atsFilter === 'playwright' ? 10 : 6
        ),
    },
    {
      company: 'SLB UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () =>
        fetchPcsxLive(
          'SLB UK',
          'slb.eightfold.ai',
          'slb.com',
          'playwright',
          'fortune500',
          query,
          location,
          atsFilter === 'playwright' ? 8 : 5
        ),
    },
    {
      company: 'Dexcom UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () =>
        fetchPcsxLive(
          'Dexcom UK',
          'dexcom.eightfold.ai',
          'dexcom.com',
          'playwright',
          'fortune500',
          query,
          location,
          atsFilter === 'playwright' ? 8 : 5
        ),
    },
    // Big Tech Direct Portals: Microsoft Eightfold PCSX & Google Official XML Feed (2 live verified Fortune 500)
    {
      company: 'Microsoft UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () =>
        fetchPcsxLive(
          'Microsoft UK',
          'apply.careers.microsoft.com',
          'microsoft.com',
          'playwright',
          'fortune500',
          query,
          location,
          atsFilter === 'playwright' ? 12 : 7
        ),
    },
    {
      company: 'Google UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () =>
        fetchGoogleCareersXml(query, location, atsFilter === 'playwright' ? 12 : 8, forceRefresh),
    },
    // Alternative Crawl Methods: NHS Jobs XML API, Netflix REST v2, SmartRecruiters JSON (14 live verified)
    {
      company: 'NHS UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchNhsJobsXml(query, location, atsFilter === 'playwright' ? 12 : 8),
    },
    {
      company: 'Netflix UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () => fetchNetflixV2(query, location, atsFilter === 'playwright' ? 8 : 6),
    },
    {
      company: 'Wise UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchSmartRecruitersLive('Wise UK', 'Wise', 'top_uk', query, location, 7),
    },
    {
      company: 'Experian UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchSmartRecruitersLive('Experian UK', 'Experian', 'top_uk', query, location, 7),
    },
    {
      company: 'Primark UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchSmartRecruitersLive('Primark UK', 'Primark', 'top_uk', query, location, 6),
    },
    {
      company: 'ASOS UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchSmartRecruitersLive('ASOS UK', 'ASOS', 'top_uk', query, location, 6),
    },
    {
      company: 'SGS UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchSmartRecruitersLive('SGS UK', 'SGS', 'top_uk', query, location, 6),
    },
    {
      company: 'Bosch Group UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchSmartRecruitersLive('Bosch Group UK', 'BoschGroup', 'top_uk', query, location, 6),
    },
    {
      company: 'NielsenIQ UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchSmartRecruitersLive('NielsenIQ UK', 'NielsenIQ', 'top_uk', query, location, 5),
    },
    {
      company: 'CityFibre UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchSmartRecruitersLive('CityFibre UK', 'CityFibre', 'top_uk', query, location, 5),
    },
    {
      company: 'Endava UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchSmartRecruitersLive('Endava UK', 'Endava', 'top_uk', query, location, 5),
    },
    {
      company: 'Canva UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchSmartRecruitersLive('Canva UK', 'Canva', 'top_uk', query, location, 5),
    },
    {
      company: 'Western Digital UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () =>
        fetchSmartRecruitersLive('Western Digital UK', 'WesternDigital', 'fortune500', query, location, 5),
    },
    {
      company: 'Avery Dennison UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () =>
        fetchSmartRecruitersLive('Avery Dennison UK', 'AveryDennison', 'fortune500', query, location, 5),
    },
    // Oracle Cloud HCM (5 live verified)
    {
      company: 'BNY Mellon UK',
      tier: 'fortune500',
      ats: 'oracle',
      run: () =>
        fetchOracleHcmLive('BNY Mellon UK', 'fortune500', 'eofe.fa.us2.oraclecloud.com', 'CX_1001', query, location, 8),
    },
    {
      company: 'Oracle Corp UK',
      tier: 'fortune500',
      ats: 'oracle',
      run: () =>
        fetchOracleHcmLive('Oracle Corp UK', 'fortune500', 'eeho.fa.us2.oraclecloud.com', 'CX_45001', query, location, 7),
    },
    {
      company: 'MUFG UK',
      tier: 'top_uk',
      ats: 'oracle',
      run: () =>
        fetchOracleHcmLive('MUFG UK', 'top_uk', 'hdpc.fa.us2.oraclecloud.com', 'CX_2', query, location, 8),
    },
    {
      company: 'Honeywell UK',
      tier: 'fortune500',
      ats: 'oracle',
      run: () =>
        fetchOracleHcmLive('Honeywell UK', 'fortune500', 'ibqbjb.fa.ocs.oraclecloud.com', 'CX_1', query, location, 7),
    },
    {
      company: 'Emerson UK',
      tier: 'fortune500',
      ats: 'oracle',
      run: () =>
        fetchOracleHcmLive('Emerson UK', 'fortune500', 'hdjq.fa.us2.oraclecloud.com', 'CX_1', query, location, 6),
    },
    {
      company: 'Salesforce UK',
      tier: 'fortune500',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'Salesforce UK',
          'fortune500',
          'salesforce.wd12.myworkdayjobs.com',
          'salesforce/External_Career_Site',
          'en-US',
          query,
          location,
          7
        ),
    },
    {
      company: 'Capital One UK',
      tier: 'fortune500',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'Capital One UK',
          'fortune500',
          'capitalone.wd12.myworkdayjobs.com',
          'capitalone/Capital_One',
          'en-US',
          query,
          location,
          7
        ),
    },
    {
      company: 'Pfizer UK',
      tier: 'fortune500',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'Pfizer UK',
          'fortune500',
          'pfizer.wd1.myworkdayjobs.com',
          'pfizer/PfizerCareers',
          'en-US',
          query,
          location,
          6
        ),
    },
    {
      company: 'Workday Inc UK',
      tier: 'fortune500',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'Workday Inc UK',
          'fortune500',
          'workday.wd5.myworkdayjobs.com',
          'workday/Workday',
          'en-US',
          query,
          location,
          7
        ),
    },
    {
      company: 'Adobe UK',
      tier: 'fortune500',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'Adobe UK',
          'fortune500',
          'adobe.wd5.myworkdayjobs.com',
          'adobe/external_experienced',
          'en-US',
          query,
          location,
          6
        ),
    },
    {
      company: 'NVIDIA UK',
      tier: 'fortune500',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'NVIDIA UK',
          'fortune500',
          'nvidia.wd5.myworkdayjobs.com',
          'nvidia/NVIDIAExternalCareerSite',
          'en-US',
          query,
          location,
          6
        ),
    },
    {
      company: 'Thermo Fisher UK',
      tier: 'fortune500',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'Thermo Fisher UK',
          'fortune500',
          'thermofisher.wd5.myworkdayjobs.com',
          'thermofisher/ThermoFisherCareers',
          'en-US',
          query,
          location,
          6
        ),
    },
    // Top UK / Non-US-Fortune-500 employers (14 live verified)
    {
      company: 'LSEG',
      tier: 'top_uk',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'LSEG',
          'top_uk',
          'lseg.wd3.myworkdayjobs.com',
          'lseg/Careers',
          'en-US',
          query,
          location,
          8
        ),
    },
    {
      company: "Lloyd's of London",
      tier: 'top_uk',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          "Lloyd's of London",
          'top_uk',
          'lloyds.wd3.myworkdayjobs.com',
          'lloyds/Lloyds-of-London',
          'en-GB',
          query,
          location,
          6
        ),
    },
    {
      company: 'AstraZeneca UK',
      tier: 'top_uk',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'AstraZeneca UK',
          'top_uk',
          'astrazeneca.wd3.myworkdayjobs.com',
          'astrazeneca/Careers',
          'en-US',
          query,
          location,
          7
        ),
    },
    {
      company: 'Diageo UK',
      tier: 'top_uk',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'Diageo UK',
          'top_uk',
          'diageo.wd3.myworkdayjobs.com',
          'diageo/Diageo_Careers',
          'en-US',
          query,
          location,
          7
        ),
    },
    {
      company: 'Novartis UK',
      tier: 'top_uk',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'Novartis UK',
          'top_uk',
          'novartis.wd3.myworkdayjobs.com',
          'novartis/Novartis_Careers',
          'en-US',
          query,
          location,
          7
        ),
    },
    {
      company: 'Sanofi UK',
      tier: 'top_uk',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'Sanofi UK',
          'top_uk',
          'sanofi.wd3.myworkdayjobs.com',
          'sanofi/SanofiCareers',
          'en-US',
          query,
          location,
          6
        ),
    },
    {
      company: 'BP UK',
      tier: 'top_uk',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'BP UK',
          'top_uk',
          'bpinternational.wd3.myworkdayjobs.com',
          'bpinternational/bpCareers',
          'en-GB',
          query,
          location,
          7
        ),
    },
    {
      company: 'PwC UK',
      tier: 'top_uk',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'PwC UK',
          'top_uk',
          'pwc.wd3.myworkdayjobs.com',
          'pwc/Global_Experienced_Careers',
          'en-US',
          query,
          location,
          7
        ),
    },
    {
      company: 'Vodafone UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchPcsxLive(
          'Vodafone UK',
          'jobs.vodafone.com',
          'vodafone.com',
          'successfactors',
          'top_uk',
          query,
          location,
          8
        ),
    },
    {
      company: 'Ericsson UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchPcsxLive(
          'Ericsson UK',
          'jobs.ericsson.com',
          'ericsson.com',
          'successfactors',
          'top_uk',
          query,
          location,
          6
        ),
    },
    {
      company: 'Standard Chartered UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'Standard Chartered UK',
          'https://jobs.standardchartered.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          7,
          ['london', 'edinburgh', 'glasgow', 'birmingham', 'manchester', 'united-kingdom', 'uk']
        ),
    },
    {
      company: 'BT Group UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'BT Group UK',
          'https://jobs.bt.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          8,
          [
            'london',
            'birmingham',
            'manchester',
            'bristol',
            'ipswich',
            'martlesham',
            'leeds',
            'edinburgh',
            'glasgow',
            'cardiff',
            'belfast',
            'reading',
            'warrington',
            'swindon',
            'darlington',
            'doncaster',
            'newcastle',
            'nottingham',
            'oxford',
            'cambridge',
            'sheffield',
            'liverpool',
            'southampton',
            'peterborough',
            'united-kingdom',
            'uk',
          ]
        ),
    },
    {
      company: 'Reckitt UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'Reckitt UK',
          'https://careers.reckitt.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          6,
          ['slough', 'hull', 'london', 'leeds', 'manchester', 'edinburgh', 'nottingham', 'united-kingdom', 'uk']
        ),
    },
    {
      company: 'Burberry UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'Burberry UK',
          'https://burberrycareers.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          6,
          ['london', 'leeds', 'castleford', 'keighley', 'manchester', 'bicester', 'united-kingdom', 'uk']
        ),
    },
    {
      company: 'Capgemini UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'Capgemini UK',
          'https://careers.capgemini.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          7,
          ['london', 'manchester', 'bristol', 'birmingham', 'edinburgh', 'glasgow', 'leeds', 'telford', 'woking', 'salisbury', 'united-kingdom', 'uk']
        ),
    },
    {
      company: 'Nestlé UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'Nestlé UK',
          'https://jobdetails.nestle.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          6,
          ['reading', 'york', 'gatwick', 'london', 'manchester', 'girvan', 'dalston', 'tutbury', 'buxton', 'halifax', 'fawdon', 'wisbech', 'united-kingdom', 'uk']
        ),
    },
    {
      company: 'Babcock International',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'Babcock International',
          'https://jobs.babcockinternational.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          7,
          ['bristol', 'plymouth', 'devonport', 'rosyth', 'faslane', 'london', 'portsmouth', 'birmingham', 'manchester', 'leicester', 'warrington', 'edinburgh', 'glasgow', 'united-kingdom', 'uk']
        ),
    },
    {
      company: 'QinetiQ UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'QinetiQ UK',
          'https://careers.qinetiq.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          7,
          ['malvern', 'farnborough', 'portsmouth', 'bristol', 'salisbury', 'boscombe', 'lincoln', 'london', 'glasgow', 'rosyth', 'birmingham', 'winfrith', 'united-kingdom', 'uk']
        ),
    },
    {
      company: 'GKN Aerospace UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'GKN Aerospace UK',
          'https://careers.gknaerospace.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          6,
          ['bristol', 'filton', 'portsmouth', 'cowes', 'luton', 'yeovil', 'united-kingdom', 'uk']
        ),
    },
    {
      company: 'Bureau Veritas UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'Bureau Veritas UK',
          'https://careers.bureauveritas.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          6,
          ['london', 'manchester', 'glasgow', 'birmingham', 'aberdeen', 'bristol', 'leeds', 'edinburgh', 'sheffield', 'newcastle', 'united-kingdom', 'uk'],
          '/UnitedKingdom/job/'
        ),
    },
    {
      company: 'Mondi UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'Mondi UK',
          'https://careers.mondigroup.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          5,
          ['birmingham', 'london', 'manchester', 'bristol', 'leeds', 'united-kingdom', 'uk']
        ),
    },
    {
      company: 'MAG Airports',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'MAG Airports',
          'https://careers.magairports.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          6,
          ['manchester', 'stansted', 'east-midlands', 'castle-donington', 'london', 'united-kingdom', 'uk']
        ),
    },
    {
      company: "L'Oréal UK",
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchPathCitySitemapLive(
          "L'Oréal UK",
          'https://careers.loreal.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          6,
          ['london', 'greater-london', 'manchester', 'greater-manchester', 'birmingham', 'edinburgh', 'glasgow', 'leeds', 'bristol', 'liverpool', 'belfast', 'cardiff', 'uk', 'united-kingdom']
        ),
    },
    {
      company: 'G4S UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchPathCitySitemapLive(
          'G4S UK',
          'https://careers.g4s.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          6,
          ['united-kingdom', 'london', 'manchester', 'birmingham', 'bristol', 'leeds', 'glasgow', 'edinburgh', 'belfast', 'cardiff', 'uk']
        ),
    },
    {
      company: 'Co-op UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchPathCitySitemapLive(
          'Co-op UK',
          'https://jobs.coop.co.uk/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          6,
          ['manchester', 'london', 'birmingham', 'leeds', 'bristol', 'edinburgh', 'glasgow', 'belfast', 'cardiff', 'newcastle', 'nottingham', 'sheffield', 'liverpool', 'united-kingdom', 'uk']
        ),
    },
    {
      company: 'TUI UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchPathCitySitemapLive(
          'TUI UK',
          'https://careers.tuigroup.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          6,
          ['london', 'luton', 'glasgow', 'manchester', 'birmingham', 'bristol', 'leeds', 'edinburgh', 'belfast', 'cardiff', 'gatwick', 'united-kingdom', 'uk']
        ),
    },
    // Top UK Skilled Worker CoS Sponsors (7 newly live verified)
    {
      company: 'EY UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () => fetchEyUkSitemap(query, location, 8, forceRefresh),
    },
    {
      company: 'Deloitte UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchDeloitteUkHtml(query, location, atsFilter === 'playwright' ? 12 : 8),
    },
    {
      company: 'Accenture UK',
      tier: 'fortune500',
      ats: 'workday',
      run: () =>
        fetchWorkdayLive(
          'Accenture UK',
          'fortune500',
          'accenture.wd103.myworkdayjobs.com',
          'accenture/AccentureCareers',
          'en-US',
          query,
          location,
          8
        ),
    },
    {
      company: 'Ryanair UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchRyanairUkSitemap(query, location, 7, forceRefresh),
    },
    {
      company: 'Jaguar Land Rover UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchJlrUkRss(query, location, 8, forceRefresh),
    },
    {
      company: 'BDO UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () =>
        fetchPathCitySitemapLive(
          'BDO UK',
          'https://careers.bdo.co.uk/sitemap.xml',
          'playwright',
          'top_uk',
          query,
          location,
          7,
          [
            'birmingham',
            'bristol',
            'edinburgh',
            'gatwick',
            'greater-manchester',
            'ipswich',
            'leeds',
            'liverpool',
            'london',
            'nottingham',
            'reading',
            'southampton',
            'united-kingdom',
          ],
          forceRefresh
        ),
    },
    {
      company: 'Barclays UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () =>
        fetchPathCitySitemapLive(
          'Barclays UK',
          'https://search.jobs.barclays/sitemap.xml',
          'playwright',
          'top_uk',
          query,
          location,
          8,
          [
            'london',
            'knutsford',
            'glasgow',
            'northampton',
            'greater-manchester',
            'manchester',
            'birmingham',
            'edinburgh',
            'bristol',
            'leeds',
            'united-kingdom',
          ],
          forceRefresh
        ),
    },
    // Phenom People JSON APIs (8 live verified with real postedDate)
    {
      company: 'NTT DATA UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchPhenomLive('NTT DATA UK', 'careers.nttdata.com', 'top_uk', query, location, 8),
    },
    {
      company: 'Thales UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchPhenomLive('Thales UK', 'careers.thalesgroup.com', 'top_uk', query, location, 8),
    },
    {
      company: 'DHL UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchPhenomLive('DHL UK', 'careers.dhl.com', 'top_uk', query, location, 7),
    },
    {
      company: 'Mastercard UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () => fetchPhenomLive('Mastercard UK', 'careers.mastercard.com', 'fortune500', query, location, 8),
    },
    {
      company: 'GE Aerospace UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () => fetchPhenomLive('GE Aerospace UK', 'careers.geaerospace.com', 'fortune500', query, location, 7),
    },
    {
      company: 'ABB UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchPhenomLive('ABB UK', 'careers.abb', 'top_uk', query, location, 7),
    },
    {
      company: 'Kuehne+Nagel UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchPhenomLive('Kuehne+Nagel UK', 'jobs.kuehne-nagel.com', 'top_uk', query, location, 7),
    },
    {
      company: 'Philips UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchPhenomLive('Philips UK', 'www.careers.philips.com', 'top_uk', query, location, 6),
    },
    // Additional Verified Live UK Employers: Cognizant, Wipro, Atos, ARM, HP Inc, Eurofins (6 live verified)
    {
      company: 'Cognizant UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () => fetchCognizantUkSitemap(query, location, 8, forceRefresh),
    },
    {
      company: 'Wipro UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'Wipro UK',
          'https://careers.wipro.com/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          8,
          ['london', 'greater-london', 'norwich', 'reading', 'manchester', 'birmingham', 'edinburgh', 'glasgow', 'bristol', 'leeds', 'cambridge', 'sheffield', 'oxford', 'cardiff', 'belfast', 'uk', 'united-kingdom'],
          '-GBR',
          forceRefresh
        ),
    },
    {
      company: 'Atos UK',
      tier: 'top_uk',
      ats: 'successfactors',
      run: () =>
        fetchSitemapLive(
          'Atos UK',
          'https://jobs.atos.net/sitemap.xml',
          'successfactors',
          'top_uk',
          query,
          location,
          7,
          ['london', 'birmingham', 'manchester', 'edinburgh', 'glasgow', 'bristol', 'leeds', 'reading', 'liverpool', 'nottingham', 'crewe', 'wolverhampton', 'uk-wide', 'uk', 'united-kingdom'],
          undefined,
          forceRefresh
        ),
    },
    {
      company: 'ARM UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () =>
        fetchPathCitySitemapLive(
          'ARM UK',
          'https://careers.arm.com/sitemap.xml',
          'playwright',
          'top_uk',
          query,
          location,
          8,
          ['cambridge', 'manchester', 'bristol', 'sheffield', 'warwick', 'london', 'united-kingdom'],
          forceRefresh
        ),
    },
    {
      company: 'HP Inc UK',
      tier: 'fortune500',
      ats: 'playwright',
      run: () =>
        fetchPcsxLive(
          'HP Inc UK',
          'apply.hp.com',
          'hp.com',
          'playwright',
          'fortune500',
          query,
          location,
          8
        ),
    },
    {
      company: 'Eurofins UK',
      tier: 'top_uk',
      ats: 'playwright',
      run: () => fetchSmartRecruitersLive('Eurofins UK', 'Eurofins', 'top_uk', query, location, 7),
    },
  ];

  const tasks = allTasks.filter((t) => {
    if (atsFilter !== 'all' && t.ats !== atsFilter) return false;
    if (tierFilter !== 'all' && t.tier !== tierFilter) return false;
    return true;
  });

  const jobs: ServerJobResult[] = [];
  const citations: Array<{ url: string; title: string }> = [];
  const warnings: string[] = [];
  const sourceBreakdown: SourceBreakdown[] = [];
  let directCount = 0;
  let webCount = 0;
  let excludedFilteredCount = 0;
  let providerUsed = 'live_direct_adapters';

  if (forceRefresh) {
    sitemapCache.clear();
    googleUkCache = null;
    jlrUkCache = null;
  }

  // Pace Workday and Eightfold tenants in small waves to avoid shared per-IP 429 bursts;
  // run all other adapters (Amazon, Google XML, NHS XML, Oracle, SmartRecruiters, Sitemaps) in parallel.
  const EIGHTFOLD_COMPANIES = new Set([
    'Microsoft UK',
    'Netflix UK',
    'Citi UK',
    'Morgan Stanley UK',
    'Qualcomm UK',
    'PayPal UK',
    'Eaton UK',
    'SLB UK',
    'Dexcom UK',
    'Vodafone UK',
    'Ericsson UK',
    'HP Inc UK',
  ]);
  const workdayTasks = tasks.filter((t) => t.ats === 'workday');
  const eightfoldTasks = tasks.filter((t) => t.ats !== 'workday' && EIGHTFOLD_COMPANIES.has(t.company));
  const fastTasks = tasks.filter((t) => t.ats !== 'workday' && !EIGHTFOLD_COMPANIES.has(t.company));

  const settledMap = new Map<number, PromiseSettledResult<ServerJobResult[]>>();
  const runFast = Promise.allSettled(
    fastTasks.map((t) => t.run())
  ).then((outcomes) => {
    fastTasks.forEach((t, i) => {
      settledMap.set(tasks.indexOf(t), outcomes[i]);
    });
  });

  const runEightfold = (async () => {
    const waveSize = 2;
    for (let i = 0; i < eightfoldTasks.length; i += waveSize) {
      const wave = eightfoldTasks.slice(i, i + waveSize);
      const outcomes = await Promise.allSettled(wave.map((t) => t.run()));
      wave.forEach((t, j) => {
        settledMap.set(tasks.indexOf(t), outcomes[j]);
      });
      if (i + waveSize < eightfoldTasks.length) {
        await new Promise((r) => setTimeout(r, 260));
      }
    }
  })();

  const runWorkday = (async () => {
    const waveSize = 3;
    for (let i = 0; i < workdayTasks.length; i += waveSize) {
      const wave = workdayTasks.slice(i, i + waveSize);
      const outcomes = await Promise.allSettled(wave.map((t) => t.run()));
      wave.forEach((t, j) => {
        settledMap.set(tasks.indexOf(t), outcomes[j]);
      });
      if (i + waveSize < workdayTasks.length) {
        await new Promise((r) => setTimeout(r, 150));
      }
    }
  })();

  await Promise.all([runFast, runEightfold, runWorkday]);
  const seenUrls = new Set<string>();

  tasks.forEach((t, idx) => {
    const outcome = settledMap.get(idx);
    if (!outcome) return;
    if (outcome.status === 'fulfilled') {
      let added = 0;
      for (const job of outcome.value) {
        if (isExcludedUrl(job.applyUrl)) {
          excludedFilteredCount += 1;
          continue;
        }
        if (seenUrls.has(job.applyUrl.toLowerCase())) continue;
        seenUrls.add(job.applyUrl.toLowerCase());
        jobs.push(job);
        directCount += 1;
        added += 1;
      }
      sourceBreakdown.push({ company: t.company, tier: t.tier, ats: t.ats, count: added, ok: true });
    } else {
      const errMsg = outcome.reason instanceof Error ? outcome.reason.message : 'Request failed';
      sourceBreakdown.push({ company: t.company, tier: t.tier, ats: t.ats, count: 0, ok: false, error: errMsg });
    }
  });

  if (atsFilter === 'icims') {
    warnings.push(
      'Direct iCIMS tenants often block cloud datacenter IPs. Use the iCIMS Adapter in Adapter Generator (?in_iframe=1) to pull them locally or from a UK runner.'
    );
  }

  // Optional Gemini Search Grounding augmentation when explicitly selected
  if (requestedProvider === 'gemini' && process.env.GEMINI_API_KEY) {
    try {
      const interaction = await ai!.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'Find real indexed UK job postings strictly from non-API enterprise portals (Workday, Oracle Cloud HCM, SAP SuccessFactors, iCIMS, UK banks). Never include greenhouse.io, lever.co, or workable.com.',
        input: `Search for live "${query}" jobs in "${location}" (United Kingdom) on myworkdayjobs.com, oraclecloud.com, successfactors.eu, or icims.com. Exclude greenhouse.io, lever.co, workable.com. Return JSON array wrapped in \`\`\`json ... \`\`\` with title, company, location, ats, applyUrl, postedDate, snippet.`,
        tools: [{ type: 'google_search' }],
        generation_config: { thinking_level: 'low' },
        store: false,
      });
      providerUsed = 'live_direct_adapters + gemini';

      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url && !isExcludedUrl(ann.url)) {
                  citations.push({ url: ann.url, title: ann.title || ann.url });
                }
              }
            }
          }
        }
      }

      for (const item of safeExtractJsonArray(interaction.output_text ?? '')) {
        const applyUrl = typeof item.applyUrl === 'string' ? item.applyUrl.trim() : '';
        if (!applyUrl.startsWith('http') || isExcludedUrl(applyUrl) || seenUrls.has(applyUrl.toLowerCase())) {
          if (applyUrl && isExcludedUrl(applyUrl)) excludedFilteredCount += 1;
          continue;
        }
        seenUrls.add(applyUrl.toLowerCase());
        const atsVal = classifyAtsFromUrl(applyUrl);
        if (atsFilter !== 'all' && atsVal !== atsFilter) continue;
        jobs.push({
          id: `gem-${Date.now()}-${webCount}`,
          title: typeof item.title === 'string' ? item.title.trim() : 'Untitled Role',
          company: typeof item.company === 'string' ? item.company.trim() : 'Enterprise Employer',
          tier: tierFilter === 'top_uk' ? 'top_uk' : 'fortune500',
          location: typeof item.location === 'string' ? item.location.trim() : location,
          ats: atsVal,
          applyUrl,
          postedDate: typeof item.postedDate === 'string' ? item.postedDate.trim() : 'Live',
          snippet: typeof item.snippet === 'string' ? item.snippet.trim() : '',
          fetchMethod: 'web_search',
        });
        webCount += 1;
      }
    } catch (err: unknown) {
      warnings.push(
        `Gemini web search skipped (${err instanceof Error ? err.message : 'unavailable'}). Showing direct live enterprise results.`
      );
    }
  } else if (requestedProvider === 'gemini' && !process.env.GEMINI_API_KEY) {
    warnings.push('Gemini key is not configured. Showing direct live enterprise portal results.');
  }

  // Interleave results across employers so Amazon doesn't monopolize the top of the list
  const buckets = new Map<string, ServerJobResult[]>();
  for (const job of jobs) {
    const arr = buckets.get(job.company) ?? [];
    arr.push(job);
    buckets.set(job.company, arr);
  }
  const interleaved: ServerJobResult[] = [];
  let addedInRound = true;
  let round = 0;
  while (addedInRound) {
    addedInRound = false;
    for (const arr of buckets.values()) {
      if (arr[round]) {
        interleaved.push(arr[round]);
        addedInRound = true;
      }
    }
    round += 1;
  }

  res.json({
    jobs: interleaved,
    citations,
    warnings,
    directCount,
    webCount,
    excludedFilteredCount,
    searchedAt: new Date().toISOString(),
    providerUsed,
    sourceBreakdown,
    cacheBypassed: forceRefresh,
  });
});

const ENRICH_ALLOWED_HOSTS = new Set([
  'careers.ey.com',
  'search.jobs.barclays',
  'careers.bdo.co.uk',
  'jobs.standardchartered.com',
  'jobs.bt.com',
  'careers.reckitt.com',
  'burberrycareers.com',
  'careers.capgemini.com',
  'jobdetails.nestle.com',
  'jobs.babcockinternational.com',
  'careers.qinetiq.com',
  'careers.gknaerospace.com',
  'careers.bureauveritas.com',
  'careers.mondigroup.com',
  'careers.magairports.com',
  'careers.loreal.com',
  'careers.g4s.com',
  'jobs.coop.co.uk',
  'careers.tuigroup.com',
  'careers.ryanair.com',
  'www.jaguarlandrovercareers.com',
  'careers.wipro.com',
  'jobs.atos.net',
  'careers.arm.com',
]);

const JOB_DATE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const JOB_DATE_NEG_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const jobDateCache = new Map<
  string,
  { fetchedAt: number; postedDateIso?: string; closingDate?: string }
>();

async function extractDatesFromPage(
  urlStr: string
): Promise<{ postedDateIso?: string; closingDate?: string }> {
  const cached = jobDateCache.get(urlStr);
  if (cached) {
    const ttl = cached.postedDateIso || cached.closingDate
      ? JOB_DATE_CACHE_TTL_MS
      : JOB_DATE_NEG_CACHE_TTL_MS;
    if (Date.now() - cached.fetchedAt < ttl) {
      return { postedDateIso: cached.postedDateIso, closingDate: cached.closingDate };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return {};
  }
  if (parsed.protocol !== 'https:' || !ENRICH_ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {};
  }

  try {
    const res = await fetch(parsed.toString(), {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent': BROWSER_UA,
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      jobDateCache.set(urlStr, { fetchedAt: Date.now() });
      return {};
    }
    const html = await res.text();
    const postedRaw =
      html.match(/"datePosted"\s*:\s*"([^"]+)"/i)?.[1] ||
      html.match(/<meta[^>]*itemprop=["']datePosted["'][^>]*content=["']([^"']+)["']/i)?.[1] ||
      html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*itemprop=["']datePosted["']/i)?.[1] ||
      html.match(/data-careersite-propertyid=["']date["'][^>]*>([^<]+)</i)?.[1] ||
      '';
    const closingRaw =
      html.match(/"validThrough"\s*:\s*"([^"]+)"/i)?.[1] ||
      html.match(/<meta[^>]*itemprop=["']validThrough["'][^>]*content=["']([^"']+)["']/i)?.[1] ||
      '';

    const postedDateIso = normalizeDateToIso(postedRaw);
    const closingDate = normalizeDateToIso(closingRaw);
    jobDateCache.set(urlStr, { fetchedAt: Date.now(), postedDateIso, closingDate });
    return { postedDateIso, closingDate };
  } catch {
    jobDateCache.set(urlStr, { fetchedAt: Date.now() });
    return {};
  }
}

app.post('/api/enrich-dates', async (req: Request, res: Response) => {
  const rawUrls: unknown[] = Array.isArray(req.body?.urls) ? req.body.urls : [];
  const urls = Array.from(
    new Set(
      rawUrls
        .filter((u): u is string => typeof u === 'string' && u.startsWith('https://'))
        .filter((u) => {
          try {
            const host = new URL(u).hostname.toLowerCase();
            return ENRICH_ALLOWED_HOSTS.has(host) && !isExcludedUrl(u);
          } catch {
            return false;
          }
        })
    )
  ).slice(0, 30);

  const dates: Record<string, { postedDateIso?: string; closingDate?: string }> = {};
  const waveSize = 6;
  for (let i = 0; i < urls.length; i += waveSize) {
    const wave = urls.slice(i, i + waveSize);
    const outcomes = await Promise.all(wave.map((u) => extractDatesFromPage(u)));
    wave.forEach((u, idx) => {
      if (outcomes[idx].postedDateIso || outcomes[idx].closingDate) {
        dates[u] = outcomes[idx];
      }
    });
  }

  res.json({ dates, checked: urls.length });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PortalKit server listening on http://localhost:${PORT}`);
  });
}

app.get('/api/discover',async(req,res)=>{
 const q=String(req.query.query||'').trim(),loc=String(req.query.location||'United Kingdom').trim(),part=Number(req.query.part||0);
 if(!q||q.length>250||loc.length>150||!Number.isSafeInteger(part)||part<0||part>10000)return res.status(400).json({error:'Invalid search'});
 try{
  const {discover}=await import('./discovery/engine.mjs');
  const result=await discover(q,loc,part);
  res.setHeader('Cache-Control','public, max-age=300, s-maxage=900, stale-while-revalidate=300');
  return res.json(result);
 }catch(e){console.warn('Discovery unavailable',String(e));return res.status(503).json({error:'Discovery is unavailable'})}
});
export default app;
if(!process.env.VERCEL) startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
