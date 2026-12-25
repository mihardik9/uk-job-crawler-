import { useMemo, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { DatabaseTarget, EmployerSource, LlmTarget } from '../types';
import {
  CODE_ARTIFACTS,
  CodeArtifactId,
  generateArtifactCode,
} from '../utils/codeGenerator';

interface GeneratorViewProps {
  sources: EmployerSource[];
}

export default function GeneratorView({ sources }: GeneratorViewProps) {
  const [selectedArtifact, setSelectedArtifact] = useState<CodeArtifactId>('pipeline');
  const [llmTarget, setLlmTarget] = useState<LlmTarget>(LlmTarget.GROQ_FREE);
  const [dbTarget, setDbTarget] = useState<DatabaseTarget>(DatabaseTarget.SQLITE);
  const [copied, setCopied] = useState(false);

  const meta = CODE_ARTIFACTS.find((a) => a.id === selectedArtifact) ?? CODE_ARTIFACTS[0];
  const code = useMemo(
    () => generateArtifactCode(selectedArtifact, sources, llmTarget, dbTarget),
    [selectedArtifact, sources, llmTarget, dbTarget]
  );

  const enabledCount = sources.filter((s) => s.enabled).length;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored cleanly
    }
  };

  const handleDownload = () => {
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = meta.filename.split('/').pop() || meta.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Configuration controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border border-[#E2E6EC] bg-white rounded-lg px-5 py-4">
        <div className="flex flex-wrap items-center gap-5">
          <div>
            <label className="block text-xs font-medium text-[#526071] mb-1">
              Normalization LLM Target
            </label>
            <select
              value={llmTarget}
              onChange={(e) => setLlmTarget(e.target.value as LlmTarget)}
              className="px-3 py-1.5 text-sm bg-white border border-[#E2E6EC] rounded-lg text-[#111827] focus:border-[#1B365D]"
            >
              <option value={LlmTarget.GROQ_FREE}>Groq Free API (llama-3.3-70b-versatile)</option>
              <option value={LlmTarget.OLLAMA_7B}>Ollama Local (qwen2.5:7b-instruct)</option>
              <option value={LlmTarget.OLLAMA_3B}>Ollama CPU (qwen2.5:3b-instruct)</option>
              <option value={LlmTarget.OPENROUTER_FREE}>OpenRouter Free Tier</option>
              <option value={LlmTarget.NONE}>No LLM (Raw Storage Only)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#526071] mb-1">Database Target</label>
            <select
              value={dbTarget}
              onChange={(e) => setDbTarget(e.target.value as DatabaseTarget)}
              className="px-3 py-1.5 text-sm bg-white border border-[#E2E6EC] rounded-lg text-[#111827] focus:border-[#1B365D]"
            >
              <option value={DatabaseTarget.SQLITE}>SQLite (local file)</option>
              <option value={DatabaseTarget.POSTGRES}>PostgreSQL (psycopg)</option>
            </select>
          </div>
        </div>

        <p className="text-xs text-[#526071] tabular-nums">
          Generated from <span className="font-semibold text-[#111827]">{enabledCount}</span> enabled registry portals
        </p>
      </div>

      {/* Split file list + code pane */}
      <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-5 items-stretch">
        <nav
          aria-label="Generated scraper files"
          className="border border-[#E2E6EC] bg-white rounded-lg p-2 space-y-0.5 h-fit"
        >
          {CODE_ARTIFACTS.map((item) => {
            const active = item.id === selectedArtifact;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelectedArtifact(item.id)}
                className={`w-full text-left px-3 py-2 rounded-md transition-colors ${
                  active
                    ? 'bg-[#EEF2F7] text-[#1B365D]'
                    : 'text-[#334155] hover:bg-[#F7F8FA] hover:text-[#111827]'
                }`}
              >
                <div className="text-xs font-semibold truncate">{item.label}</div>
                <div className="font-mono text-[11px] text-[#6B7280] truncate">{item.filename}</div>
              </button>
            );
          })}
        </nav>

        <div className="border border-[#E2E6EC] bg-white rounded-lg overflow-hidden flex flex-col min-w-0">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between px-5 py-3.5 border-b border-[#E2E6EC] bg-[#F9FAFB]">
            <div className="min-w-0">
              <div className="font-mono text-xs font-medium text-[#111827] truncate">
                {meta.filename}
              </div>
              <p className="text-xs text-[#526071] mt-0.5">{meta.description}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-[#E2E6EC] text-[#111827] rounded-lg hover:bg-[#F1F3F6] whitespace-nowrap shrink-0"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#166534]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy Code'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1B365D] text-white rounded-lg hover:bg-[#142947] whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
            </div>
          </div>

          <pre className="p-5 overflow-x-auto bg-[#0F172A] text-[#E2E8F0] text-xs leading-relaxed font-mono flex-1 max-h-[620px] overflow-y-auto">
            <code>{code}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
