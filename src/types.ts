export enum AtsType {
  WORKDAY = 'workday',
  AMAZON = 'amazon',
  ORACLE = 'oracle',
  SUCCESSFACTORS = 'successfactors',
  ICIMS = 'icims',
  PLAYWRIGHT = 'playwright',
}

export enum SourceStatus {
  READY = 'ready',
  VERIFY_IDS = 'verify_ids',
  PAUSED = 'paused',
}

export enum LlmTarget {
  GROQ_FREE = 'groq_free',
  OLLAMA_7B = 'ollama_7b',
  OLLAMA_3B = 'ollama_3b',
  OPENROUTER_FREE = 'openrouter_free',
  NONE = 'none',
}

export type AiProvider = 'groq' | 'gemini';

export type EmployerTier = 'fortune500' | 'top_uk';

export enum DatabaseTarget {
  SQLITE = 'sqlite',
  POSTGRES = 'postgres',
}

export enum AppView {
  JOB_SEARCH = 'job_search',
  REGISTRY = 'registry',
  GENERATOR = 'generator',
  TEST_BENCH = 'test_bench',
  INSPECTOR = 'inspector',
}

export interface EmployerSource {
  id: string;
  company: string;
  sector: string;
  tier?: EmployerTier;
  ats: AtsType;
  careersUrl: string;
  /** Hostname or API endpoint base */
  endpointHost: string;
  /** Tenant name, Oracle siteNumber, or Workday site path */
  tenantOrSite: string;
  /** UK country facet ID, Oracle locationId, GBR code, or iCIMS searchLocation */
  ukFilterValue: string;
  rateLimitRps: number;
  scheduleHours: number;
  enabled: boolean;
  status: SourceStatus;
  notes: string;
  updatedAt: string;
}

export interface NormalizedJob {
  job_title: string | null;
  company: string | null;
  is_uk_based: boolean;
  city: string | null;
  region: string | null;
  work_mode: 'onsite' | 'hybrid' | 'remote' | 'unknown';
  contract_type: 'permanent' | 'contract' | 'internship' | 'graduate' | 'unknown';
  salary_min_gbp: number | null;
  salary_max_gbp: number | null;
  visa_sponsorship_mentioned: boolean;
  seniority: 'intern' | 'graduate' | 'junior' | 'mid' | 'senior' | 'lead' | 'executive' | 'unknown';
  skills: string[];
  summary: string;
  extraction_notes: string;
}

export interface NormalizationRun {
  id: string;
  label: string;
  sourceAts: AtsType | 'custom';
  rawText: string;
  result: NormalizedJob;
  createdAt: string;
  latencyMs: number;
  provider?: AiProvider;
  model?: string;
}

export interface UrlInspectionResult {
  classification: AtsType | 'excluded' | 'unknown';
  excludedPlatform?: string;
  hostname: string;
  suggestedHost: string;
  suggestedTenantOrSite: string;
  suggestedUkFilter: string;
  reason: string;
  endpointPattern: string;
  devToolsSteps: string[];
}

export interface JobResult {
  id: string;
  title: string;
  company: string;
  tier?: EmployerTier;
  location: string;
  ats: AtsType;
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

export interface SearchCitation {
  url: string;
  title: string;
}

export interface SourceBreakdownItem {
  company: string;
  tier?: EmployerTier;
  ats: AtsType;
  count: number;
  ok: boolean;
  error?: string;
}

export interface SearchJobsResponse {
  jobs: JobResult[];
  citations: SearchCitation[];
  warnings: string[];
  directCount: number;
  webCount: number;
  excludedFilteredCount: number;
  searchedAt: string;
  providerUsed?: string;
  sourceBreakdown?: SourceBreakdownItem[];
  cacheBypassed?: boolean;
}
