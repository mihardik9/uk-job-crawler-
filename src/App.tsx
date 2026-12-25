import { useCallback, useEffect, useState } from 'react';
import {
  Code2,
  Database,
  FlaskConical,
  Menu,
  Plus,
  Radar,
  Search,
  X,
} from 'lucide-react';
import GeneratorView from './components/GeneratorView';
import InspectorView from './components/InspectorView';
import JobSearchView from './components/JobSearchView';
import RegistryView from './components/RegistryView';
import TestBenchView from './components/TestBenchView';
import { INITIAL_SOURCES } from './data/seedSources';
import { AppView, EmployerSource, JobResult, NormalizationRun } from './types';

const SOURCES_STORAGE_KEY = 'portalkit_uk_sources_v1';
const RUNS_STORAGE_KEY = 'portalkit_uk_runs_v1';
const SAVED_JOBS_STORAGE_KEY = 'portalkit_uk_saved_jobs_v1';

const NAV_ITEMS: Array<{
  id: AppView;
  label: string;
  subtitle: string;
  icon: typeof Database;
}> = [
  {
    id: AppView.JOB_SEARCH,
    label: 'Find Jobs',
    subtitle: 'Search live UK portals',
    icon: Search,
  },
  {
    id: AppView.REGISTRY,
    label: 'Employer Registry',
    subtitle: 'Manage non-API UK portals',
    icon: Database,
  },
  {
    id: AppView.GENERATOR,
    label: 'Adapter Generator',
    subtitle: 'Python scrapers & cron YAML',
    icon: Code2,
  },
  {
    id: AppView.TEST_BENCH,
    label: 'Schema Test Bench',
    subtitle: 'Normalize raw job descriptions',
    icon: FlaskConical,
  },
  {
    id: AppView.INSPECTOR,
    label: 'URL Inspector',
    subtitle: 'Classify ATS & DevTools steps',
    icon: Radar,
  },
];

function loadSources(): EmployerSource[] {
  try {
    const raw = localStorage.getItem(SOURCES_STORAGE_KEY);
    if (!raw) return INITIAL_SOURCES;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return INITIAL_SOURCES;
    const seedById = new Map(INITIAL_SOURCES.map((s) => [s.id, s]));
    const existingIds = new Set<string>();
    const hydrated: EmployerSource[] = parsed.map((item: EmployerSource) => {
      existingIds.add(item.id);
      const seed = seedById.get(item.id);
      return item.tier || !seed?.tier ? item : { ...item, tier: seed.tier };
    });
    const additions = INITIAL_SOURCES.filter((s) => !existingIds.has(s.id));
    return additions.length > 0 ? [...hydrated, ...additions] : hydrated;
  } catch {
    return INITIAL_SOURCES;
  }
}

function loadRuns(): NormalizationRun[] {
  try {
    const raw = localStorage.getItem(RUNS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadSavedJobs(): JobResult[] {
  try {
    const raw = localStorage.getItem(SAVED_JOBS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [activeView, setActiveView] = useState<AppView>(AppView.JOB_SEARCH);
  const [sources, setSources] = useState<EmployerSource[]>(loadSources);
  const [runs, setRuns] = useState<NormalizationRun[]>(loadRuns);
  const [savedJobs, setSavedJobs] = useState<JobResult[]>(loadSavedJobs);
  const [incomingJob, setIncomingJob] = useState<JobResult | null>(null);
  const [isAddDrawerOpen, setIsAddDrawerOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(SOURCES_STORAGE_KEY, JSON.stringify(sources));
    } catch {
      // Storage quota ignored cleanly
    }
  }, [sources]);

  useEffect(() => {
    try {
      localStorage.setItem(RUNS_STORAGE_KEY, JSON.stringify(runs));
    } catch {
      // Storage quota ignored cleanly
    }
  }, [runs]);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_JOBS_STORAGE_KEY, JSON.stringify(savedJobs));
    } catch {
      // Storage quota ignored cleanly
    }
  }, [savedJobs]);

  const handleSaveSource = (next: EmployerSource) => {
    setSources((prev) => {
      const exists = prev.some((s) => s.id === next.id);
      return exists ? prev.map((s) => (s.id === next.id ? next : s)) : [next, ...prev];
    });
  };

  const handleDeleteSource = (id: string) => {
    setSources((prev) => prev.filter((s) => s.id !== id));
  };

  const handleToggleSource = (id: string) => {
    setSources((prev) =>
      prev.map((s) =>
        s.id === id
          ? { ...s, enabled: !s.enabled, updatedAt: new Date().toISOString() }
          : s
      )
    );
  };

  const handleResetDefaults = () => {
    setSources(INITIAL_SOURCES);
  };

  const handleAddFromInspector = (source: EmployerSource) => {
    setSources((prev) => [source, ...prev]);
  };

  const handleSaveRun = (run: NormalizationRun) => {
    setRuns((prev) => [run, ...prev].slice(0, 15));
  };

  const handleDeleteRun = (id: string) => {
    setRuns((prev) => prev.filter((r) => r.id !== id));
  };

  const handleToggleSaveJob = (job: JobResult) => {
    setSavedJobs((prev) => {
      const exists = prev.some((j) => j.applyUrl.toLowerCase() === job.applyUrl.toLowerCase());
      if (exists) {
        return prev.filter((j) => j.applyUrl.toLowerCase() !== job.applyUrl.toLowerCase());
      }
      return [job, ...prev];
    });
  };

  const handleRemoveSavedJob = (id: string) => {
    setSavedJobs((prev) => prev.filter((j) => j.id !== id));
  };

  const handleSendToTestBench = (job: JobResult) => {
    setIncomingJob(job);
    setActiveView(AppView.TEST_BENCH);
  };

  const clearIncomingJob = useCallback(() => {
    setIncomingJob(null);
  }, []);

  const currentMeta = NAV_ITEMS.find((n) => n.id === activeView) ?? NAV_ITEMS[0];

  const handlePrimaryAction = () => {
    if (activeView === AppView.REGISTRY) {
      setIsAddDrawerOpen(true);
    } else if (activeView === AppView.JOB_SEARCH) {
      setActiveView(AppView.REGISTRY);
    } else if (activeView === AppView.GENERATOR) {
      setActiveView(AppView.JOB_SEARCH);
    } else {
      setActiveView(AppView.GENERATOR);
    }
  };

  const primaryActionLabel =
    activeView === AppView.REGISTRY
      ? 'Add Employer'
      : activeView === AppView.JOB_SEARCH
      ? 'Manage Portals'
      : activeView === AppView.GENERATOR
      ? 'Find Jobs'
      : 'Open Generator';

  const navigate = (view: AppView) => {
    setActiveView(view);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#111827] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-[248px] md:shrink-0 bg-white border-r border-[#E2E6EC] flex-col sticky top-0 h-screen">
        <div className="h-16 px-6 flex items-center border-b border-[#E2E6EC]">
          <span className="font-display text-lg font-bold tracking-tight text-[#1B365D] whitespace-nowrap">
            PortalKit
          </span>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeView;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`w-full flex items-start gap-3 px-3 py-2.5 rounded-lg text-left transition-colors ${
                  active
                    ? 'bg-[#EEF2F7] text-[#1B365D]'
                    : 'text-[#526071] hover:bg-[#F7F8FA] hover:text-[#111827]'
                }`}
              >
                <Icon className="w-4 h-4 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-medium whitespace-nowrap truncate">
                    {item.label}
                  </div>
                  <div className="text-[11px] text-[#6B7280] truncate">{item.subtitle}</div>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="px-5 py-4 border-t border-[#E2E6EC] text-xs text-[#6B7280] space-y-1">
          <div className="font-medium text-[#334155]">UK Non-API Scope</div>
          <p className="leading-relaxed">
            Workday, Amazon, Oracle HCM, SuccessFactors, iCIMS, and custom bank portals.
          </p>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-black/25"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 bg-white h-full border-r border-[#E2E6EC] flex flex-col shadow-xl">
            <div className="h-16 px-5 flex items-center justify-between border-b border-[#E2E6EC]">
              <span className="font-display text-lg font-bold tracking-tight text-[#1B365D]">
                PortalKit
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-[#526071] hover:text-[#111827] rounded"
                aria-label="Close navigation menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = item.id === activeView;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                      active
                        ? 'bg-[#EEF2F7] text-[#1B365D]'
                        : 'text-[#526071] hover:bg-[#F7F8FA] hover:text-[#111827]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="whitespace-nowrap">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: breadcrumb + 1 primary action */}
        <header className="h-16 bg-white border-b border-[#E2E6EC] px-5 lg:px-8 flex items-center justify-between gap-6 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 -ml-2 text-[#526071] hover:text-[#111827] rounded-lg"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-[#6B7280] whitespace-nowrap">
                UK Scraper Workbench
              </span>
              <span className="hidden sm:inline text-[#CBD2DC]" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-[#111827] truncate">{currentMeta.label}</h1>
            </div>
          </div>

          <button
            type="button"
            onClick={handlePrimaryAction}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#1B365D] text-white rounded-lg hover:bg-[#142947] transition-colors whitespace-nowrap shrink-0"
          >
            {activeView === AppView.REGISTRY && <Plus className="w-3.5 h-3.5" />}
            {primaryActionLabel}
          </button>
        </header>

        <main className="flex-1 px-5 py-6 lg:px-8 lg:py-8 max-w-[1280px] w-full mx-auto">
          {activeView === AppView.JOB_SEARCH && (
            <JobSearchView
              savedJobs={savedJobs}
              onToggleSaveJob={handleToggleSaveJob}
              onSendToTestBench={handleSendToTestBench}
              onRemoveSavedJob={handleRemoveSavedJob}
            />
          )}

          {activeView === AppView.REGISTRY && (
            <RegistryView
              sources={sources}
              onSaveSource={handleSaveSource}
              onDeleteSource={handleDeleteSource}
              onToggleSource={handleToggleSource}
              onResetDefaults={handleResetDefaults}
              isAddDrawerOpen={isAddDrawerOpen}
              onCloseAddDrawer={() => setIsAddDrawerOpen(false)}
              onOpenAddDrawer={() => setIsAddDrawerOpen(true)}
            />
          )}

          {activeView === AppView.GENERATOR && <GeneratorView sources={sources} />}

          {activeView === AppView.TEST_BENCH && (
            <TestBenchView
              runs={runs}
              incomingJob={incomingJob}
              onClearIncomingJob={clearIncomingJob}
              onSaveRun={handleSaveRun}
              onDeleteRun={handleDeleteRun}
            />
          )}

          {activeView === AppView.INSPECTOR && (
            <InspectorView onAddToRegistry={handleAddFromInspector} />
          )}
        </main>
      </div>
    </div>
  );
}
