import { useState } from 'react';
import { ArrowRight, Plus } from 'lucide-react';
import { ATS_LABELS, EXCLUDED_PLATFORMS } from '../data/seedSources';
import { AtsType, EmployerSource, SourceStatus, UrlInspectionResult } from '../types';
import { inspectPortalUrl } from '../utils/urlInspector';

interface InspectorViewProps {
  onAddToRegistry: (source: EmployerSource) => void;
}

const EXAMPLE_URLS = [
  'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/requisitions',
  'https://barclays.wd3.myworkdayjobs.com/en-GB/External_Career_Site_Barclays',
  'https://www.amazon.jobs/en/locations/united-kingdom',
  'https://careers-bupa.icims.com/jobs/search?ss=1',
  'https://boards.greenhouse.io/example-api-board',
];

export default function InspectorView({ onAddToRegistry }: InspectorViewProps) {
  const [urlInput, setUrlInput] = useState(EXAMPLE_URLS[0]);
  const [result, setResult] = useState<UrlInspectionResult>(() =>
    inspectPortalUrl(EXAMPLE_URLS[0])
  );
  const [addedMessage, setAddedMessage] = useState<string | null>(null);

  const handleInspect = (raw: string) => {
    setUrlInput(raw);
    setAddedMessage(null);
    setResult(inspectPortalUrl(raw));
  };

  const handleAdd = () => {
    if (result.classification === 'excluded' || result.classification === 'unknown') return;
    const companyGuess = result.hostname
      .replace(/^www\.|^careers[-.]|^jobs[-.]/, '')
      .split('.')[0]
      .replace(/[-_]/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());

    onAddToRegistry({
      id: `src-${Date.now()}`,
      company: companyGuess || 'New Employer',
      sector: 'Enterprise',
      ats: result.classification,
      careersUrl: /^https?:\/\//i.test(urlInput) ? urlInput : `https://${urlInput}`,
      endpointHost: result.suggestedHost,
      tenantOrSite: result.suggestedTenantOrSite,
      ukFilterValue: result.suggestedUkFilter,
      rateLimitRps: result.classification === AtsType.PLAYWRIGHT ? 0.3 : 0.8,
      scheduleHours: 24,
      enabled: true,
      status:
        result.classification === AtsType.AMAZON
          ? SourceStatus.READY
          : SourceStatus.VERIFY_IDS,
      notes: result.devToolsSteps[0] || '',
      updatedAt: new Date().toISOString(),
    });
    setAddedMessage(`Added ${companyGuess} (${ATS_LABELS[result.classification]}) to your Employer Registry.`);
  };

  const isExcluded = result.classification === 'excluded';
  const canAdd = result.classification !== 'excluded' && result.classification !== 'unknown';

  return (
    <div className="space-y-6">
      {/* Live URL Classifier */}
      <div className="border border-[#E2E6EC] bg-white rounded-lg p-6 space-y-5">
        <div>
          <h2 className="text-base font-semibold text-[#111827]">ATS URL Inspector</h2>
          <p className="mt-1 text-sm text-[#526071]">
            Paste any UK careers page URL to detect its underlying portal, verify it is not on your excluded API list, and see how to extract its UK filter IDs.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={urlInput}
            onChange={(e) => handleInspect(e.target.value)}
            placeholder="Paste career portal URL..."
            className="flex-1 px-3.5 py-2.5 text-sm font-mono border border-[#E2E6EC] rounded-lg text-[#111827] focus:border-[#1B365D]"
          />
          <button
            type="button"
            disabled={!canAdd}
            onClick={handleAdd}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium bg-[#1B365D] text-white rounded-lg hover:bg-[#142947] disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add to Registry
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#526071]">
          <span>Try sample:</span>
          {EXAMPLE_URLS.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => handleInspect(ex)}
              className="underline decoration-[#CBD2DC] hover:text-[#1B365D] hover:decoration-[#1B365D] truncate max-w-[200px]"
            >
              {new URL(ex).hostname}
            </button>
          ))}
        </div>

        {addedMessage && (
          <div className="px-3.5 py-2.5 text-xs font-medium text-[#166534] bg-[#ECFDF3] border border-[#ABEFC6] rounded-lg">
            {addedMessage}
          </div>
        )}

        <div className="border-t border-[#E2E6EC] pt-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-3">
            <div className="text-xs font-medium text-[#6B7280]">Classification Result</div>
            <div
              className={`text-lg font-semibold ${
                isExcluded ? 'text-[#B42318]' : canAdd ? 'text-[#111827]' : 'text-[#526071]'
              }`}
            >
              {result.classification === 'excluded'
                ? `Excluded — ${result.excludedPlatform} (API Supported)`
                : result.classification === 'unknown'
                ? 'Unrecognized URL'
                : ATS_LABELS[result.classification]}
            </div>
            <p className="text-sm text-[#526071] leading-relaxed">{result.reason}</p>

            <div className="pt-2">
              <div className="text-xs font-medium text-[#6B7280] mb-1">Endpoint Pattern</div>
              <pre className="p-3 rounded-lg bg-[#0F172A] text-[#E2E8F0] font-mono text-[11px] overflow-x-auto">
                <code>{result.endpointPattern}</code>
              </pre>
            </div>
          </div>

          <div className="space-y-3">
            <div className="text-xs font-medium text-[#6B7280]">DevTools Discovery Steps</div>
            <ol className="space-y-2.5 text-sm text-[#334155]">
              {result.devToolsSteps.map((step, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span className="font-mono text-xs text-[#6B7280] mt-0.5 tabular-nums">
                    0{idx + 1}.
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>

      {/* Zero-cost architecture & guardrails */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="border border-[#E2E6EC] bg-white rounded-lg p-6 space-y-3">
          <h3 className="text-sm font-semibold text-[#111827]">Excluded API-Supported Boards</h3>
          <p className="text-xs text-[#526071] leading-relaxed">
            PortalKit blocks these platforms automatically so your scraping pipeline focuses strictly on non-API enterprise boards.
          </p>
          <ul className="divide-y divide-[#E2E6EC] text-xs">
            {EXCLUDED_PLATFORMS.map((p) => (
              <li key={p.name} className="py-2 flex items-center justify-between gap-4">
                <span className="font-medium text-[#111827]">{p.name}</span>
                <span className="font-mono text-[#6B7280] truncate">{p.domains.join(', ')}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="border border-[#E2E6EC] bg-white rounded-lg p-6 space-y-3">
          <h3 className="text-sm font-semibold text-[#111827]">Free Hosting & Compliance Guardrails</h3>
          <ul className="space-y-2.5 text-xs text-[#334155] leading-relaxed">
            <li className="flex items-start gap-2">
              <ArrowRight className="w-3.5 h-3.5 text-[#1B365D] mt-0.5 shrink-0" />
              <span>
                <strong className="text-[#111827]">Zero-cost scheduling:</strong> Run GitHub Actions cron every 12h with SQLite artifacts, or host Playwright + Ollama on an Oracle Cloud Always Free VM.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <ArrowRight className="w-3.5 h-3.5 text-[#1B365D] mt-0.5 shrink-0" />
              <span>
                <strong className="text-[#111827]">Diff before calling LLM:</strong> Hash job descriptions so your LLM only parses new or modified openings — cutting compute by 90%+.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <ArrowRight className="w-3.5 h-3.5 text-[#1B365D] mt-0.5 shrink-0" />
              <span>
                <strong className="text-[#111827]">Safe auto-expiry:</strong> Never wipe an employer&apos;s jobs on a failed scrape or 0-job glitch; only expire after 2 consecutive healthy missed runs.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <ArrowRight className="w-3.5 h-3.5 text-[#1B365D] mt-0.5 shrink-0" />
              <span>
                <strong className="text-[#111827]">Polite crawling:</strong> Rate limit to 0.3–1.0 req/sec, check <code className="font-mono">robots.txt</code>, and link candidates directly back to the employer&apos;s canonical apply URL.
              </span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
