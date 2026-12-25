import { useMemo, useState } from 'react';
import {
  Download,
  ExternalLink,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { ATS_LABELS, ATS_METHODS, STATUS_LABELS, TIER_LABELS } from '../data/seedSources';
import { AtsType, EmployerSource, EmployerTier, SourceStatus } from '../types';
import { generateSourcesJson } from '../utils/codeGenerator';
import { inspectPortalUrl } from '../utils/urlInspector';

interface RegistryViewProps {
  sources: EmployerSource[];
  onSaveSource: (source: EmployerSource) => void;
  onDeleteSource: (id: string) => void;
  onToggleSource: (id: string) => void;
  onResetDefaults: () => void;
  isAddDrawerOpen: boolean;
  onCloseAddDrawer: () => void;
  onOpenAddDrawer: () => void;
}

const ATS_FILTER_OPTIONS: Array<{ value: AtsType | 'all'; label: string }> = [
  { value: 'all', label: 'All Portals' },
  { value: AtsType.WORKDAY, label: 'Workday' },
  { value: AtsType.ORACLE, label: 'Oracle HCM' },
  { value: AtsType.AMAZON, label: 'Amazon' },
  { value: AtsType.SUCCESSFACTORS, label: 'SuccessFactors' },
  { value: AtsType.ICIMS, label: 'iCIMS' },
  { value: AtsType.PLAYWRIGHT, label: 'Playwright' },
];

const TIER_FILTER_OPTIONS: Array<{ value: EmployerTier | 'all'; label: string }> = [
  { value: 'all', label: 'All Tiers' },
  { value: 'fortune500', label: 'Fortune 500' },
  { value: 'top_uk', label: 'Top UK (Non-F500)' },
];

const EMPTY_FORM: Omit<EmployerSource, 'id' | 'updatedAt'> = {
  company: '',
  sector: '',
  tier: 'top_uk',
  ats: AtsType.WORKDAY,
  careersUrl: '',
  endpointHost: '',
  tenantOrSite: '',
  ukFilterValue: 'REPLACE_WITH_UK_FACET_ID',
  rateLimitRps: 0.8,
  scheduleHours: 12,
  enabled: true,
  status: SourceStatus.VERIFY_IDS,
  notes: '',
};

export default function RegistryView({
  sources,
  onSaveSource,
  onDeleteSource,
  onToggleSource,
  onResetDefaults,
  isAddDrawerOpen,
  onCloseAddDrawer,
  onOpenAddDrawer,
}: RegistryViewProps) {
  const [search, setSearch] = useState('');
  const [atsFilter, setAtsFilter] = useState<AtsType | 'all'>('all');
  const [tierFilter, setTierFilter] = useState<EmployerTier | 'all'>('all');
  const [editingSource, setEditingSource] = useState<EmployerSource | null>(null);
  const [formState, setFormState] = useState<Omit<EmployerSource, 'id' | 'updatedAt'>>(EMPTY_FORM);
  const [urlWarning, setUrlWarning] = useState<string | null>(null);
  const [urlHint, setUrlHint] = useState<string | null>(null);

  const drawerOpen = isAddDrawerOpen || editingSource !== null;

  const filteredSources = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sources.filter((s) => {
      if (atsFilter !== 'all' && s.ats !== atsFilter) return false;
      if (tierFilter !== 'all' && s.tier !== tierFilter) return false;
      if (!q) return true;
      return (
        s.company.toLowerCase().includes(q) ||
        s.sector.toLowerCase().includes(q) ||
        s.endpointHost.toLowerCase().includes(q) ||
        ATS_LABELS[s.ats].toLowerCase().includes(q) ||
        (s.tier ? TIER_LABELS[s.tier].toLowerCase().includes(q) : false)
      );
    });
  }, [sources, search, atsFilter, tierFilter]);

  const stats = useMemo(() => {
    const enabledCount = sources.filter((s) => s.enabled).length;
    const readyCount = sources.filter((s) => s.enabled && s.status === SourceStatus.READY).length;
    const verifyCount = sources.filter((s) => s.enabled && s.status === SourceStatus.VERIFY_IDS).length;
    const uniqueAts = new Set(sources.filter((s) => s.enabled).map((s) => s.ats)).size;
    return { total: sources.length, enabledCount, readyCount, verifyCount, uniqueAts };
  }, [sources]);

  const openForCreate = () => {
    setEditingSource(null);
    setFormState(EMPTY_FORM);
    setUrlWarning(null);
    setUrlHint(null);
    onOpenAddDrawer();
  };

  const openForEdit = (src: EmployerSource) => {
    setEditingSource(src);
    setFormState({
      company: src.company,
      sector: src.sector,
      tier: src.tier ?? 'top_uk',
      ats: src.ats,
      careersUrl: src.careersUrl,
      endpointHost: src.endpointHost,
      tenantOrSite: src.tenantOrSite,
      ukFilterValue: src.ukFilterValue,
      rateLimitRps: src.rateLimitRps,
      scheduleHours: src.scheduleHours,
      enabled: src.enabled,
      status: src.status,
      notes: src.notes,
    });
    setUrlWarning(null);
    setUrlHint(null);
  };

  const closeDrawer = () => {
    setEditingSource(null);
    setUrlWarning(null);
    setUrlHint(null);
    onCloseAddDrawer();
  };

  const handleCareersUrlChange = (value: string) => {
    setFormState((prev) => ({ ...prev, careersUrl: value }));
    if (value.trim().length < 6) {
      setUrlWarning(null);
      setUrlHint(null);
      return;
    }
    const result = inspectPortalUrl(value);
    if (result.classification === 'excluded') {
      setUrlWarning(result.reason);
      setUrlHint(null);
      return;
    }
    setUrlWarning(null);
    if (result.classification !== 'unknown') {
      setFormState((prev) => ({
        ...prev,
        ats: result.classification as AtsType,
        endpointHost: result.suggestedHost || prev.endpointHost,
        tenantOrSite: prev.tenantOrSite || result.suggestedTenantOrSite,
        ukFilterValue:
          prev.ukFilterValue === 'REPLACE_WITH_UK_FACET_ID' || !prev.ukFilterValue
            ? result.suggestedUkFilter
            : prev.ukFilterValue,
      }));
      setUrlHint(`Auto-detected ${ATS_LABELS[result.classification as AtsType]} endpoint pattern.`);
    } else {
      setUrlHint(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState.company.trim() || !formState.endpointHost.trim()) return;
    const now = new Date().toISOString();
    onSaveSource({
      id: editingSource ? editingSource.id : `src-${Date.now()}`,
      ...formState,
      company: formState.company.trim(),
      sector: formState.sector.trim() || 'Enterprise',
      careersUrl: formState.careersUrl.trim() || `https://${formState.endpointHost.trim()}`,
      endpointHost: formState.endpointHost.trim(),
      tenantOrSite: formState.tenantOrSite.trim(),
      ukFilterValue: formState.ukFilterValue.trim(),
      updatedAt: now,
    });
    closeDrawer();
  };

  const handleExportJson = () => {
    const content = generateSourcesJson(sources);
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sources.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Compact hairline summary strip — no card sandwiches */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#E2E6EC] bg-white rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-[#E2E6EC]">
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-[#526071]">Registered Portals</p>
          <p className="mt-1 text-2xl font-semibold text-[#111827] tabular-nums">{stats.total}</p>
          <p className="mt-0.5 text-xs text-[#6B7280] tabular-nums">{stats.enabledCount} enabled for export</p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-[#526071]">Ready Endpoints</p>
          <p className="mt-1 text-2xl font-semibold text-[#166534] tabular-nums">{stats.readyCount}</p>
          <p className="mt-0.5 text-xs text-[#6B7280]">Confirmed UK filters</p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-[#526071]">Pending ID Verification</p>
          <p className="mt-1 text-2xl font-semibold text-[#9A5B08] tabular-nums">{stats.verifyCount}</p>
          <p className="mt-0.5 text-xs text-[#6B7280]">Verify via DevTools XHR</p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-[#526071]">ATS Adapters Active</p>
          <p className="mt-1 text-2xl font-semibold text-[#111827] tabular-nums">{stats.uniqueAts}</p>
          <p className="mt-0.5 text-xs text-[#6B7280]">Excludes Greenhouse, Lever, Workable</p>
        </div>
      </div>

      {/* Filter & utility bar */}
      <div className="space-y-2.5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EAECEF] rounded-lg w-fit">
            {TIER_FILTER_OPTIONS.map((opt) => {
              const active = tierFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setTierFilter(opt.value)}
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
            <div className="relative">
              <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search employer or host..."
                className="w-56 pl-9 pr-3 py-2 text-sm bg-white border border-[#E2E6EC] rounded-lg text-[#111827] placeholder:text-[#6B7280] focus:border-[#1B365D]"
              />
            </div>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-[#E2E6EC] text-[#111827] rounded-lg hover:bg-[#F1F3F6] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
            <button
              type="button"
              onClick={onResetDefaults}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-[#E2E6EC] text-[#526071] rounded-lg hover:text-[#111827] hover:bg-[#F1F3F6] transition-colors whitespace-nowrap shrink-0"
              title="Restore starter UK enterprise templates"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EAECEF] rounded-lg w-fit">
          {ATS_FILTER_OPTIONS.map((opt) => {
            const active = atsFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setAtsFilter(opt.value)}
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
      </div>

      {/* Data table */}
      <div className="border border-[#E2E6EC] bg-white rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E6EC] bg-[#F9FAFB] text-xs font-medium text-[#526071]">
                <th className="py-2.5 pl-4 pr-3">Active</th>
                <th className="py-2.5 px-3">Employer</th>
                <th className="py-2.5 px-3">ATS / Method</th>
                <th className="py-2.5 px-3">Endpoint Host</th>
                <th className="py-2.5 px-3 text-right">Req/s</th>
                <th className="py-2.5 px-3 text-right">Cadence</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 pl-3 pr-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E6EC] text-sm">
              {filteredSources.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 px-4 text-center">
                    <p className="text-sm font-medium text-[#111827]">No matching portals found</p>
                    <p className="mt-1 text-xs text-[#6B7280]">
                      Try clearing your search filter or add a new non-API UK employer portal.
                    </p>
                    <button
                      type="button"
                      onClick={openForCreate}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#1B365D] text-white rounded-lg hover:bg-[#142947] transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Employer
                    </button>
                  </td>
                </tr>
              ) : (
                filteredSources.map((src) => {
                  const statusColor =
                    src.status === SourceStatus.READY
                      ? 'text-[#166534]'
                      : src.status === SourceStatus.VERIFY_IDS
                      ? 'text-[#9A5B08]'
                      : 'text-[#6B7280]';
                  return (
                    <tr
                      key={src.id}
                      className={`hover:bg-[#F7F8FA] transition-colors ${!src.enabled ? 'opacity-60' : ''}`}
                    >
                      <td className="py-3 pl-4 pr-3">
                        <input
                          type="checkbox"
                          checked={src.enabled}
                          onChange={() => onToggleSource(src.id)}
                          aria-label={`Toggle ${src.company}`}
                          className="h-4 w-4 accent-[#1B365D] rounded border-[#CBD2DC] cursor-pointer"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => openForEdit(src)}
                          className="text-left group"
                        >
                          <div className="font-medium text-[#111827] group-hover:text-[#1B365D]">
                            {src.company}
                          </div>
                          <div className="text-xs text-[#6B7280]">
                            {src.sector}
                            {src.tier ? (
                              <>
                                {' · '}
                                <span className="text-[#1B365D] font-medium">
                                  {src.tier === 'fortune500' ? 'Fortune 500' : 'Top UK'}
                                </span>
                              </>
                            ) : null}
                          </div>
                        </button>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="text-[#111827] font-medium text-xs">
                          {ATS_LABELS[src.ats]}
                        </div>
                        <div className="text-xs text-[#6B7280]">{ATS_METHODS[src.ats]}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-mono text-xs text-[#334155] truncate max-w-[240px]">
                          {src.endpointHost}
                        </div>
                        <div className="font-mono text-[11px] text-[#6B7280] truncate max-w-[240px]">
                          {src.ukFilterValue || 'No filter set'}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-[#334155] tabular-nums whitespace-nowrap">
                        {src.rateLimitRps.toFixed(1)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-[#334155] tabular-nums whitespace-nowrap">
                        {src.scheduleHours}h
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`text-xs font-medium ${statusColor}`}>
                          {STATUS_LABELS[src.status]}
                        </span>
                      </td>
                      <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <a
                            href={src.careersUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="p-1.5 text-[#526071] hover:text-[#111827] rounded hover:bg-[#EAECEF] transition-colors"
                            aria-label={`Open ${src.company} careers page`}
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => openForEdit(src)}
                            className="p-1.5 text-[#526071] hover:text-[#111827] rounded hover:bg-[#EAECEF] transition-colors"
                            aria-label={`Edit ${src.company}`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteSource(src.id)}
                            className="p-1.5 text-[#526071] hover:text-[#B42318] rounded hover:bg-[#FEE4E2]/60 transition-colors"
                            aria-label={`Delete ${src.company}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Slide-over drawer for Add / Edit */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/25 transition-opacity"
            onClick={closeDrawer}
            aria-hidden="true"
          />
          <aside className="relative w-full max-w-md bg-white border-l border-[#E2E6EC] h-full flex flex-col shadow-xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E6EC]">
              <h2 className="text-base font-semibold text-[#111827]">
                {editingSource ? 'Edit Employer Source' : 'Add Employer Source'}
              </h2>
              <button
                type="button"
                onClick={closeDrawer}
                className="p-1.5 text-[#526071] hover:text-[#111827] rounded hover:bg-[#F1F3F6]"
                aria-label="Close drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  Careers Search URL (auto-detects ATS)
                </label>
                <input
                  type="url"
                  value={formState.careersUrl}
                  onChange={(e) => handleCareersUrlChange(e.target.value)}
                  placeholder="https://company.wd3.myworkdayjobs.com/site"
                  className="w-full px-3 py-2 text-sm border border-[#E2E6EC] rounded-lg focus:border-[#1B365D]"
                />
                {urlWarning && (
                  <p className="mt-1.5 text-xs font-medium text-[#B42318]">{urlWarning}</p>
                )}
                {urlHint && !urlWarning && (
                  <p className="mt-1.5 text-xs font-medium text-[#166534]">{urlHint}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  Employer Name
                </label>
                <input
                  type="text"
                  required
                  value={formState.company}
                  onChange={(e) => setFormState({ ...formState, company: e.target.value })}
                  placeholder="e.g. Santander UK"
                  className="w-full px-3 py-2 text-sm border border-[#E2E6EC] rounded-lg focus:border-[#1B365D]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">Sector</label>
                  <input
                    type="text"
                    value={formState.sector}
                    onChange={(e) => setFormState({ ...formState, sector: e.target.value })}
                    placeholder="e.g. Banking"
                    className="w-full px-3 py-2 text-sm border border-[#E2E6EC] rounded-lg focus:border-[#1B365D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Employer Tier
                  </label>
                  <select
                    value={formState.tier ?? 'top_uk'}
                    onChange={(e) =>
                      setFormState({ ...formState, tier: e.target.value as EmployerTier })
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-[#E2E6EC] rounded-lg focus:border-[#1B365D]"
                  >
                    <option value="fortune500">Fortune 500</option>
                    <option value="top_uk">Top UK (Non-F500)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    ATS Platform
                  </label>
                  <select
                    value={formState.ats}
                    onChange={(e) => setFormState({ ...formState, ats: e.target.value as AtsType })}
                    className="w-full px-3 py-2 text-sm bg-white border border-[#E2E6EC] rounded-lg focus:border-[#1B365D]"
                  >
                    {Object.values(AtsType).map((ats) => (
                      <option key={ats} value={ats}>
                        {ATS_LABELS[ats]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">Status</label>
                  <select
                    value={formState.status}
                    onChange={(e) =>
                      setFormState({ ...formState, status: e.target.value as SourceStatus })
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-[#E2E6EC] rounded-lg focus:border-[#1B365D]"
                  >
                    <option value={SourceStatus.READY}>Ready</option>
                    <option value={SourceStatus.VERIFY_IDS}>Verify IDs</option>
                    <option value={SourceStatus.PAUSED}>Paused</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  Endpoint Hostname
                </label>
                <input
                  type="text"
                  required
                  value={formState.endpointHost}
                  onChange={(e) => setFormState({ ...formState, endpointHost: e.target.value })}
                  placeholder="jpmc.fa.oraclecloud.com"
                  className="w-full px-3 py-2 font-mono text-xs border border-[#E2E6EC] rounded-lg focus:border-[#1B365D]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  Tenant / Site Number
                </label>
                <input
                  type="text"
                  value={formState.tenantOrSite}
                  onChange={(e) => setFormState({ ...formState, tenantOrSite: e.target.value })}
                  placeholder="CX_1001 or tenant/site"
                  className="w-full px-3 py-2 font-mono text-xs border border-[#E2E6EC] rounded-lg focus:border-[#1B365D]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  UK Location Filter / Facet ID
                </label>
                <input
                  type="text"
                  value={formState.ukFilterValue}
                  onChange={(e) => setFormState({ ...formState, ukFilterValue: e.target.value })}
                  placeholder="GBR, locationId, or GUID"
                  className="w-full px-3 py-2 font-mono text-xs border border-[#E2E6EC] rounded-lg focus:border-[#1B365D]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Rate Limit (req/sec)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    max="5"
                    value={formState.rateLimitRps}
                    onChange={(e) =>
                      setFormState({ ...formState, rateLimitRps: Number(e.target.value) || 0.5 })
                    }
                    className="w-full px-3 py-2 font-mono text-xs border border-[#E2E6EC] rounded-lg tabular-nums focus:border-[#1B365D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Schedule (hours)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    max="168"
                    value={formState.scheduleHours}
                    onChange={(e) =>
                      setFormState({ ...formState, scheduleHours: Number(e.target.value) || 24 })
                    }
                    className="w-full px-3 py-2 font-mono text-xs border border-[#E2E6EC] rounded-lg tabular-nums focus:border-[#1B365D]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">Notes</label>
                <textarea
                  rows={3}
                  value={formState.notes}
                  onChange={(e) => setFormState({ ...formState, notes: e.target.value })}
                  placeholder="Record DevTools notes, facet IDs, or pagination caveats."
                  className="w-full px-3 py-2 text-sm border border-[#E2E6EC] rounded-lg focus:border-[#1B365D]"
                />
              </div>

              <label className="flex items-center gap-2 text-sm text-[#111827] pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formState.enabled}
                  onChange={(e) => setFormState({ ...formState, enabled: e.target.checked })}
                  className="h-4 w-4 accent-[#1B365D]"
                />
                Include in exported sources.json and pipeline
              </label>

              <div className="pt-4 border-t border-[#E2E6EC] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={closeDrawer}
                  className="px-4 py-2 text-xs font-medium bg-white border border-[#E2E6EC] text-[#334155] rounded-lg hover:bg-[#F1F3F6]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={Boolean(urlWarning)}
                  className="px-4 py-2 text-xs font-medium bg-[#1B365D] text-white rounded-lg hover:bg-[#142947] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {editingSource ? 'Save Changes' : 'Add Portal'}
                </button>
              </div>
            </form>
          </aside>
        </div>
      )}
    </div>
  );
}
