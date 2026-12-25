import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, Play, Trash2 } from 'lucide-react';
import { ATS_LABELS, SAMPLE_JOB_DESCRIPTIONS } from '../data/seedSources';
import { AtsType, AiProvider, JobResult, NormalizationRun, NormalizedJob } from '../types';

interface TestBenchViewProps {
  runs: NormalizationRun[];
  incomingJob?: JobResult | null;
  onClearIncomingJob?: () => void;
  onSaveRun: (run: NormalizationRun) => void;
  onDeleteRun: (id: string) => void;
}

export default function TestBenchView({
  runs,
  incomingJob,
  onClearIncomingJob,
  onSaveRun,
  onDeleteRun,
}: TestBenchViewProps) {
  const [selectedSampleId, setSelectedSampleId] = useState(SAMPLE_JOB_DESCRIPTIONS[0].id);
  const [rawText, setRawText] = useState(SAMPLE_JOB_DESCRIPTIONS[0].text);
  const [sourceAts, setSourceAts] = useState<AtsType | 'custom'>(SAMPLE_JOB_DESCRIPTIONS[0].ats);
  const [provider, setProvider] = useState<AiProvider>('groq');
  const [outputMode, setOutputMode] = useState<'formatted' | 'json'>('formatted');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeResult, setActiveResult] = useState<{
    data: NormalizedJob;
    latencyMs: number;
    providerLabel?: string;
  } | null>(
    runs[0]
      ? {
          data: runs[0].result,
          latencyMs: runs[0].latencyMs,
          providerLabel: runs[0].model || runs[0].provider,
        }
      : null
  );
  const [copiedJson, setCopiedJson] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  useEffect(() => {
    if (!incomingJob) return;
    const composed = [
      incomingJob.title,
      `Employer: ${incomingJob.company}`,
      `Location: ${incomingJob.location}`,
      `Posted: ${incomingJob.postedDate}`,
      `Apply URL: ${incomingJob.applyUrl}`,
      '',
      incomingJob.snippet || 'Paste the full job description text from the employer portal to extract salary, sponsorship, and skill fields.',
    ].join('\n');
    setRawText(composed);
    setSourceAts(incomingJob.ats);
    setError(null);
    onClearIncomingJob?.();
  }, [incomingJob, onClearIncomingJob]);

  const handleSelectSample = (id: string) => {
    setSelectedSampleId(id);
    const sample = SAMPLE_JOB_DESCRIPTIONS.find((s) => s.id === id);
    if (sample) {
      setRawText(sample.text);
      setSourceAts(sample.ats);
      setError(null);
    }
  };

  const handleNormalize = async () => {
    if (!rawText.trim()) {
      setError('Paste a job description first.');
      return;
    }
    setLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/normalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: rawText, provider }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error || 'Normalization request failed.');
      }

      const result = payload.normalized as NormalizedJob;
      const latencyMs = typeof payload.latencyMs === 'number' ? payload.latencyMs : 0;
      const usedProvider = (payload.provider as AiProvider | undefined) ?? provider;
      const usedModel = typeof payload.model === 'string' ? payload.model : usedProvider;
      setActiveResult({ data: result, latencyMs, providerLabel: usedModel });

      onSaveRun({
        id: `run-${Date.now()}`,
        label: result.job_title || 'Untitled Role',
        sourceAts,
        rawText,
        result,
        createdAt: new Date().toISOString(),
        latencyMs,
        provider: usedProvider,
        model: usedModel,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to reach normalization service.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyJson = async () => {
    if (!activeResult) return;
    await navigator.clipboard.writeText(JSON.stringify(activeResult.data, null, 2));
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 1800);
  };

  const handleCopyOllamaPrompt = async () => {
    const prompt = `Extract structured JSON from this UK job posting. Return ONLY valid JSON with keys: job_title, company, is_uk_based, city, region, work_mode, contract_type, salary_min_gbp, salary_max_gbp, visa_sponsorship_mentioned, seniority, skills, summary, extraction_notes.\n\nJob text:\n${rawText.slice(0, 6000)}`;
    await navigator.clipboard.writeText(prompt);
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 1800);
  };

  const formatSalary = (job: NormalizedJob) => {
    if (job.salary_min_gbp && job.salary_max_gbp) {
      return `£${job.salary_min_gbp.toLocaleString('en-GB')} – £${job.salary_max_gbp.toLocaleString('en-GB')}`;
    }
    if (job.salary_min_gbp) {
      return `From £${job.salary_min_gbp.toLocaleString('en-GB')}`;
    }
    if (job.salary_max_gbp) {
      return `Up to £${job.salary_max_gbp.toLocaleString('en-GB')}`;
    }
    return 'Not disclosed';
  };

  return (
    <div className="space-y-6">
      {/* Split 2-column extraction workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        {/* Left: Raw JD input */}
        <div className="border border-[#E2E6EC] bg-white rounded-lg flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#E2E6EC] bg-[#F9FAFB] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">Raw Job Description</h2>
              <p className="text-xs text-[#6B7280]">Paste HTML-stripped text or Markdown from a scraped listing.</p>
            </div>
            <select
              value={selectedSampleId}
              onChange={(e) => handleSelectSample(e.target.value)}
              aria-label="Load sample UK job description"
              className="px-2.5 py-1.5 text-xs bg-white border border-[#E2E6EC] rounded-lg text-[#111827] max-w-[240px]"
            >
              {SAMPLE_JOB_DESCRIPTIONS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <div className="p-5 flex-1 flex flex-col gap-3">
            <textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              rows={15}
              placeholder="Paste raw job posting text here..."
              className="w-full flex-1 px-3.5 py-3 text-sm leading-relaxed border border-[#E2E6EC] rounded-lg text-[#111827] font-sans resize-y focus:border-[#1B365D]"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-xs text-[#6B7280] tabular-nums">
                {rawText.length.toLocaleString()} chars · Source:{' '}
                {sourceAts === 'custom' ? 'Custom' : ATS_LABELS[sourceAts]}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-0.5 p-0.5 bg-[#EAECEF] rounded-md">
                  <button
                    type="button"
                    onClick={() => setProvider('groq')}
                    className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                      provider === 'groq' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#526071]'
                    }`}
                  >
                    Groq (Free)
                  </button>
                  <button
                    type="button"
                    onClick={() => setProvider('gemini')}
                    className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                      provider === 'gemini' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#526071]'
                    }`}
                  >
                    Gemini
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleCopyOllamaPrompt}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-[#E2E6EC] text-[#111827] rounded-lg hover:bg-[#F1F3F6] whitespace-nowrap shrink-0"
                >
                  {copiedPrompt ? <Check className="w-3.5 h-3.5 text-[#166534]" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedPrompt ? 'Prompt Copied' : 'Copy Prompt'}
                </button>
                <button
                  type="button"
                  onClick={handleNormalize}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#1B365D] text-white rounded-lg hover:bg-[#142947] disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  {loading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  {loading ? 'Extracting...' : 'Extract Structured JSON'}
                </button>
              </div>
            </div>

            {error && (
              <div className="px-3.5 py-2.5 text-xs text-[#B42318] bg-[#FEF3F2] border border-[#FECDCA] rounded-lg">
                {error}
              </div>
            )}
          </div>
        </div>

        {/* Right: Structured Output */}
        <div className="border border-[#E2E6EC] bg-white rounded-lg flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#E2E6EC] bg-[#F9FAFB] flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">Normalized Schema Output</h2>
              <p className="text-xs text-[#6B7280] tabular-nums">
                {activeResult
                  ? `Extracted in ${(activeResult.latencyMs / 1000).toFixed(2)}s${activeResult.providerLabel ? ` · ${activeResult.providerLabel}` : ''}`
                  : 'Matches SQLite / PostgreSQL jobs table'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-0.5 p-0.5 bg-[#EAECEF] rounded-md">
                <button
                  type="button"
                  onClick={() => setOutputMode('formatted')}
                  className={`px-2.5 py-1 text-xs font-medium rounded ${
                    outputMode === 'formatted' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#526071]'
                  }`}
                >
                  Fields
                </button>
                <button
                  type="button"
                  onClick={() => setOutputMode('json')}
                  className={`px-2.5 py-1 text-xs font-medium rounded ${
                    outputMode === 'json' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#526071]'
                  }`}
                >
                  Raw JSON
                </button>
              </div>
              <button
                type="button"
                disabled={!activeResult}
                onClick={handleCopyJson}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-[#E2E6EC] text-[#111827] rounded-lg hover:bg-[#F1F3F6] disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                {copiedJson ? <Check className="w-3.5 h-3.5 text-[#166534]" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedJson ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>

          <div className="p-5 flex-1">
            {!activeResult ? (
              <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center px-6">
                <p className="text-sm font-medium text-[#111827]">No extraction yet</p>
                <p className="mt-1 text-xs text-[#6B7280] max-w-xs">
                  Run <span className="font-medium text-[#334155]">Extract Structured JSON</span> to verify how your target schema handles salary ranges, hybrid rules, and UK visa wording.
                </p>
              </div>
            ) : outputMode === 'json' ? (
              <pre className="p-4 rounded-lg bg-[#0F172A] text-[#E2E8F0] font-mono text-xs leading-relaxed overflow-x-auto max-h-[460px] overflow-y-auto">
                <code>{JSON.stringify(activeResult.data, null, 2)}</code>
              </pre>
            ) : (
              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-semibold text-[#111827]">
                    {activeResult.data.job_title || 'Untitled Position'}
                  </h3>
                  <p className="text-xs text-[#526071] mt-0.5">
                    {activeResult.data.company || 'Company not stated'}
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    {activeResult.data.city || activeResult.data.region || 'UK location unspecified'}
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    {activeResult.data.work_mode}
                  </p>
                </div>

                <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-b border-[#E2E6EC] py-4 text-xs">
                  <div>
                    <dt className="text-[#6B7280]">UK Verified</dt>
                    <dd
                      className={`mt-0.5 font-medium ${
                        activeResult.data.is_uk_based ? 'text-[#166534]' : 'text-[#B42318]'
                      }`}
                    >
                      {activeResult.data.is_uk_based ? 'Yes (United Kingdom)' : 'No'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Compensation (GBP)</dt>
                    <dd className="mt-0.5 font-medium text-[#111827] tabular-nums">
                      {formatSalary(activeResult.data)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Seniority</dt>
                    <dd className="mt-0.5 font-medium text-[#111827] capitalize">
                      {activeResult.data.seniority}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Contract Type</dt>
                    <dd className="mt-0.5 font-medium text-[#111827] capitalize">
                      {activeResult.data.contract_type}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Visa Sponsorship</dt>
                    <dd className="mt-0.5 font-medium text-[#111827]">
                      {activeResult.data.visa_sponsorship_mentioned
                        ? 'Explicitly offered'
                        : 'Not offered / not mentioned'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Region</dt>
                    <dd className="mt-0.5 font-medium text-[#111827]">
                      {activeResult.data.region || 'Not specified'}
                    </dd>
                  </div>
                </dl>

                <div>
                  <h4 className="text-xs font-medium text-[#6B7280]">Summary</h4>
                  <p className="mt-1 text-sm text-[#111827] leading-relaxed">
                    {activeResult.data.summary}
                  </p>
                </div>

                <div>
                  <h4 className="text-xs font-medium text-[#6B7280]">Extracted Skills</h4>
                  <p className="mt-1 text-xs text-[#334155] leading-relaxed">
                    {activeResult.data.skills.length > 0
                      ? activeResult.data.skills.join(' · ')
                      : 'None identified'}
                  </p>
                </div>

                {activeResult.data.extraction_notes && (
                  <div className="pt-3 border-t border-[#E2E6EC]">
                    <h4 className="text-xs font-medium text-[#6B7280]">Extraction Notes</h4>
                    <p className="mt-1 text-xs text-[#526071]">
                      {activeResult.data.extraction_notes}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Saved test run history */}
      {runs.length > 0 && (
        <div className="border border-[#E2E6EC] bg-white rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-[#E2E6EC] bg-[#F9FAFB]">
            <h3 className="text-xs font-semibold text-[#111827]">Saved Test Extractions</h3>
          </div>
          <div className="divide-y divide-[#E2E6EC]">
            {runs.slice(0, 6).map((run) => (
              <div
                key={run.id}
                className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-[#F7F8FA]"
              >
                <button
                  type="button"
                  onClick={() => {
                    setRawText(run.rawText);
                    setSourceAts(run.sourceAts);
                    setActiveResult({ data: run.result, latencyMs: run.latencyMs });
                  }}
                  className="text-left min-w-0 flex-1"
                >
                  <div className="text-sm font-medium text-[#111827] truncate">{run.label}</div>
                  <div className="text-xs text-[#6B7280] tabular-nums">
                    {run.result.company || 'Unknown employer'} · {run.result.city || 'UK'} ·{' '}
                    {formatSalary(run.result)} · {(run.latencyMs / 1000).toFixed(2)}s
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteRun(run.id)}
                  className="p-1.5 text-[#526071] hover:text-[#B42318] rounded"
                  aria-label="Delete saved run"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
