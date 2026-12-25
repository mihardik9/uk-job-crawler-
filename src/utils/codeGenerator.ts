import { AtsType, DatabaseTarget, EmployerSource, LlmTarget } from '../types';

export type CodeArtifactId =
  | 'pipeline'
  | 'workday'
  | 'amazon'
  | 'oracle'
  | 'successfactors'
  | 'icims'
  | 'playwright'
  | 'sources_json'
  | 'github_actions'
  | 'schema_sql'
  | 'requirements'
  | 'ollama_snippet';

export interface CodeArtifactMeta {
  id: CodeArtifactId;
  label: string;
  filename: string;
  language: string;
  description: string;
}

export const CODE_ARTIFACTS: CodeArtifactMeta[] = [
  {
    id: 'pipeline',
    label: 'All-in-One Pipeline',
    filename: 'pipeline.py',
    language: 'python',
    description: 'Orchestrates enabled sources, diffs job IDs, expires stale listings, and runs the optional LLM normalizer.',
  },
  {
    id: 'sources_json',
    label: 'sources.json',
    filename: 'sources.json',
    language: 'json',
    description: 'Generated directly from your currently enabled Employer Registry entries.',
  },
  {
    id: 'workday',
    label: 'Workday Adapter',
    filename: 'adapters/workday.py',
    language: 'python',
    description: 'Fetches Workday postings via undocumented POST JSON API without a browser.',
  },
  {
    id: 'amazon',
    label: 'Amazon Adapter',
    filename: 'adapters/amazon.py',
    language: 'python',
    description: 'Queries Amazon search.json for GBR listings with clean pagination.',
  },
  {
    id: 'oracle',
    label: 'Oracle HCM Adapter',
    filename: 'adapters/oracle_hcm.py',
    language: 'python',
    description: 'Pulls requisitions from Oracle Cloud HCM REST API (JPMorgan & banks).',
  },
  {
    id: 'successfactors',
    label: 'SuccessFactors Adapter',
    filename: 'adapters/successfactors.py',
    language: 'python',
    description: 'Reads SAP SuccessFactors sitemap.xml first, falling back to /search/ HTML.',
  },
  {
    id: 'icims',
    label: 'iCIMS Adapter',
    filename: 'adapters/icims.py',
    language: 'python',
    description: 'Uses ?in_iframe=1 to parse clean server-rendered HTML pages.',
  },
  {
    id: 'playwright',
    label: 'Playwright + Crawl4AI',
    filename: 'adapters/playwright_fallback.py',
    language: 'python',
    description: 'Headless browser fallback converting custom bank portals to Markdown.',
  },
  {
    id: 'ollama_snippet',
    label: 'Ollama Normalizer',
    filename: 'normalize.py',
    language: 'python',
    description: 'Zero-cost structured JSON extraction using local Ollama or free-tier OpenRouter.',
  },
  {
    id: 'schema_sql',
    label: 'Database Schema',
    filename: 'schema.sql',
    language: 'sql',
    description: 'Deduplicated job table schema tracking active status and missed-run expiry.',
  },
  {
    id: 'github_actions',
    label: 'GitHub Actions Cron',
    filename: '.github/workflows/scrape.yml',
    language: 'yaml',
    description: 'Runs your scraper automatically every 12 hours for free.',
  },
  {
    id: 'requirements',
    label: 'requirements.txt',
    filename: 'requirements.txt',
    language: 'text',
    description: 'Minimal open-source Python dependencies for your selected targets.',
  },
];

function getLlmModelConfig(llm: LlmTarget): { model: string; mode: string } {
  switch (llm) {
    case LlmTarget.GROQ_FREE:
      return { model: 'llama-3.3-70b-versatile', mode: 'groq' };
    case LlmTarget.OLLAMA_7B:
      return { model: 'qwen2.5:7b-instruct', mode: 'ollama' };
    case LlmTarget.OLLAMA_3B:
      return { model: 'qwen2.5:3b-instruct', mode: 'ollama' };
    case LlmTarget.OPENROUTER_FREE:
      return { model: 'meta-llama/llama-3.1-8b-instruct:free', mode: 'openrouter' };
    case LlmTarget.NONE:
      return { model: '', mode: 'none' };
  }
}

export function generateSourcesJson(sources: EmployerSource[]): string {
  const active = sources.filter((s) => s.enabled);
  const payload = active.map((s) => ({
    id: s.id,
    company: s.company,
    sector: s.sector,
    ats: s.ats,
    careers_url: s.careersUrl,
    endpoint_host: s.endpointHost,
    tenant_or_site: s.tenantOrSite,
    uk_filter_value: s.ukFilterValue,
    rate_limit_rps: s.rateLimitRps,
    schedule_hours: s.scheduleHours,
    status: s.status,
  }));
  return JSON.stringify(payload, null, 2);
}

export function generateArtifactCode(
  artifactId: CodeArtifactId,
  sources: EmployerSource[],
  llm: LlmTarget,
  db: DatabaseTarget
): string {
  const llmCfg = getLlmModelConfig(llm);
  const enabledSources = sources.filter((s) => s.enabled);
  const byAts = (ats: AtsType) => enabledSources.find((s) => s.ats === ats);

  switch (artifactId) {
    case 'sources_json':
      return generateSourcesJson(sources);

    case 'workday': {
      const ex = byAts(AtsType.WORKDAY);
      const host = ex?.endpointHost || 'barclays.wd3.myworkdayjobs.com';
      const tenantSite = ex?.tenantOrSite || 'barclays/External_Career_Site_Barclays';
      const ukFacet = ex?.ukFilterValue || 'REPLACE_WITH_UK_FACET_ID';
      return `"""Workday Career Site JSON API adapter (no browser required)."""
from __future__ import annotations
import time
import httpx


def fetch_workday_jobs(source: dict) -> list[dict]:
    host = source["endpoint_host"]          # e.g. ${host}
    tenant_site = source["tenant_or_site"]  # e.g. ${tenantSite}
    uk_facet = source["uk_filter_value"]    # e.g. ${ukFacet}
    delay = 1.0 / max(float(source.get("rate_limit_rps", 0.8)), 0.1)

    list_url = f"https://{host}/wday/cxs/{tenant_site}/jobs"
    headers = {"Accept": "application/json", "User-Agent": "UKJobPortalBot/1.0"}
    applied_facets = {}
    if uk_facet and "REPLACE_" not in uk_facet:
        applied_facets["locationCountry"] = [uk_facet]

    jobs: list[dict] = []
    offset = 0
    limit = 20

    with httpx.Client(timeout=25.0, headers=headers) as client:
        while True:
            payload = {
                "appliedFacets": applied_facets,
                "limit": limit,
                "offset": offset,
                "searchText": "" if applied_facets else "United Kingdom",
            }
            resp = client.post(list_url, json=payload)
            resp.raise_for_status()
            data = resp.json()
            postings = data.get("jobPostings", [])
            if not postings:
                break

            for item in postings:
                ext_path = item.get("externalPath", "")
                job_id = ext_path.rstrip("/").split("_")[-1] or ext_path
                apply_url = f"https://{host}/en-GB/{tenant_site.split('/')[-1]}{ext_path}"
                jobs.append({
                    "external_id": job_id,
                    "company": source["company"],
                    "ats": "workday",
                    "title": item.get("title", "").strip(),
                    "location": item.get("locationsText", ""),
                    "posted_text": item.get("postedOn", ""),
                    "apply_url": apply_url,
                    "detail_url": f"https://{host}/wday/cxs/{tenant_site}{ext_path}",
                })

            offset += limit
            total = int(data.get("total", 0))
            if offset >= total:
                break
            time.sleep(delay)

    return jobs
`;
    }

    case 'amazon':
      return `"""Amazon Jobs UK JSON search adapter (normalized_country_code[]=GBR)."""
from __future__ import annotations
import time
import httpx


def fetch_amazon_jobs(source: dict) -> list[dict]:
    country = source.get("uk_filter_value") or "GBR"
    delay = 1.0 / max(float(source.get("rate_limit_rps", 1.0)), 0.1)
    url = "https://www.amazon.jobs/en/search.json"
    headers = {"User-Agent": "UKJobPortalBot/1.0"}

    jobs: list[dict] = []
    offset = 0
    limit = 100

    with httpx.Client(timeout=25.0, headers=headers) as client:
        while True:
            params = {
                "normalized_country_code[]": country,
                "offset": offset,
                "result_limit": limit,
                "sort": "recent",
            }
            resp = client.get(url, params=params)
            resp.raise_for_status()
            data = resp.json()
            batch = data.get("jobs", [])
            if not batch:
                break

            for item in batch:
                job_path = item.get("job_path", "")
                jobs.append({
                    "external_id": str(item.get("id_icims") or item.get("id") or job_path),
                    "company": source["company"],
                    "ats": "amazon",
                    "title": item.get("title", "").strip(),
                    "location": item.get("location", ""),
                    "posted_text": item.get("posted_date", ""),
                    "apply_url": f"https://www.amazon.jobs{job_path}",
                    "description_raw": (
                        f"{item.get('description_short', '')}\\n"
                        f"{item.get('basic_qualifications', '')}\\n"
                        f"{item.get('preferred_qualifications', '')}"
                    ).strip(),
                })

            offset += limit
            if offset >= int(data.get("hits", 0)):
                break
            time.sleep(delay)

    return jobs
`;

    case 'oracle': {
      const ex = byAts(AtsType.ORACLE);
      const host = ex?.endpointHost || 'jpmc.fa.oraclecloud.com';
      const site = ex?.tenantOrSite || 'CX_1001';
      return `"""Oracle Cloud HCM Recruiting REST adapter (JPMorgan, HSBC, Citi, etc.)."""
from __future__ import annotations
import time
import httpx


def fetch_oracle_hcm_jobs(source: dict) -> list[dict]:
    host = source["endpoint_host"]         # e.g. ${host}
    site_number = source["tenant_or_site"] # e.g. ${site}
    uk_loc_id = source["uk_filter_value"]
    delay = 1.0 / max(float(source.get("rate_limit_rps", 0.8)), 0.1)

    url = f"https://{host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions"
    headers = {"Accept": "application/json", "User-Agent": "UKJobPortalBot/1.0"}

    jobs: list[dict] = []
    offset = 0
    limit = 25

    with httpx.Client(timeout=25.0, headers=headers) as client:
        while True:
            loc_clause = (
                f",locationId={uk_loc_id}"
                if uk_loc_id and "REPLACE_" not in uk_loc_id and uk_loc_id.isdigit()
                else ""
            )
            finder = (
                f"findReqs;siteNumber={site_number},"
                f"facetsList=LOCATIONS,limit={limit},offset={offset}{loc_clause}"
            )
            resp = client.get(
                url,
                params={
                    "onlyData": "true",
                    "expand": "requisitionList.secondaryLocations,flexFieldsFacet.values",
                    "finder": finder,
                },
            )
            resp.raise_for_status()
            data = resp.json()
            items = data.get("items", [])
            if not items:
                break

            reqs = items[0].get("requisitionList", [])
            if not reqs:
                break

            for r in reqs:
                req_id = str(r.get("Id", ""))
                jobs.append({
                    "external_id": req_id,
                    "company": source["company"],
                    "ats": "oracle",
                    "title": r.get("Title", "").strip(),
                    "location": r.get("PrimaryLocation", ""),
                    "posted_text": r.get("PostedDate", ""),
                    "apply_url": (
                        f"https://{host}/hcmUI/CandidateExperience/en/sites/"
                        f"{site_number}/job/{req_id}"
                    ),
                    "description_raw": r.get("ShortDescriptionStr", ""),
                })

            total = int(items[0].get("TotalJobsCount", 0))
            offset += limit
            if offset >= total:
                break
            time.sleep(delay)

    return jobs
`;
    }

    case 'successfactors':
      return `"""SAP SuccessFactors adapter: XML sitemap first, /search/ HTML fallback."""
from __future__ import annotations
import time
import xml.etree.ElementTree as ET
from urllib.parse import quote_plus
import httpx
from bs4 import BeautifulSoup


def fetch_successfactors_jobs(source: dict) -> list[dict]:
    host = source["endpoint_host"]
    loc_query = source.get("uk_filter_value") or "United Kingdom"
    delay = 1.0 / max(float(source.get("rate_limit_rps", 0.5)), 0.1)
    headers = {"User-Agent": "UKJobPortalBot/1.0"}
    jobs: list[dict] = []

    with httpx.Client(timeout=25.0, headers=headers, follow_redirects=True) as client:
        # Step 1: Check sitemap.xml for direct active job URLs
        sitemap_resp = client.get(f"https://{host}/sitemap.xml")
        if sitemap_resp.status_code == 200 and "<urlset" in sitemap_resp.text:
            root = ET.fromstring(sitemap_resp.text)
            ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
            for loc in root.findall(".//sm:loc", ns):
                href = (loc.text or "").strip()
                if "/job/" in href:
                    slug_id = href.rstrip("/").split("/")[-1]
                    jobs.append({
                        "external_id": slug_id,
                        "company": source["company"],
                        "ats": "successfactors",
                        "title": href.rstrip("/").split("/")[-2].replace("-", " "),
                        "location": loc_query,
                        "apply_url": href,
                    })
            if jobs:
                return jobs

        # Step 2: Paginate server-rendered /search/ endpoint
        startrow = 0
        while True:
            url = (
                f"https://{host}/search/?q=&locationsearch={quote_plus(loc_query)}"
                f"&startrow={startrow}"
            )
            resp = client.get(url)
            resp.raise_for_status()
            soup = BeautifulSoup(resp.text, "html.parser")
            rows = soup.select("tr.data-row")
            if not rows:
                break

            for row in rows:
                link = row.select_one("a.jobTitle-link")
                if not link:
                    continue
                href = link.get("href", "")
                if href.startswith("/"):
                    href = f"https://{host}{href}"
                loc_el = row.select_one("span.jobLocation")
                jobs.append({
                    "external_id": href.rstrip("/").split("/")[-1],
                    "company": source["company"],
                    "ats": "successfactors",
                    "title": link.get_text(strip=True),
                    "location": loc_el.get_text(strip=True) if loc_el else loc_query,
                    "apply_url": href,
                })

            startrow += 25
            time.sleep(delay)

    return jobs
`;

    case 'icims':
      return `"""iCIMS adapter using ?in_iframe=1 for clean server-rendered HTML."""
from __future__ import annotations
import time
import httpx
from bs4 import BeautifulSoup


def fetch_icims_jobs(source: dict) -> list[dict]:
    host = source["endpoint_host"]
    uk_loc = source.get("uk_filter_value", "")
    delay = 1.0 / max(float(source.get("rate_limit_rps", 0.7)), 0.1)
    headers = {"User-Agent": "UKJobPortalBot/1.0"}

    jobs: list[dict] = []
    page = 0

    with httpx.Client(timeout=25.0, headers=headers, follow_redirects=True) as client:
        while page < 40:
            params = {"ss": 1, "in_iframe": 1, "pr": page}
            if uk_loc and "REPLACE_" not in uk_loc:
                params["searchLocation"] = uk_loc

            resp = client.get(f"https://{host}/jobs/search", params=params)
            resp.raise_for_status()
            soup = BeautifulSoup(resp.text, "html.parser")
            cards = soup.select("div.iCIMS_JobsTable div.row")
            if not cards:
                break

            added = 0
            for card in cards:
                link = card.select_one("a.iCIMS_Anchor")
                if not link:
                    continue
                href = link.get("href", "")
                title_el = card.select_one("h2, h3") or link
                loc_el = card.select_one(".header.left span:last-child")
                job_id = href.split("/jobs/")[1].split("/")[0] if "/jobs/" in href else href
                jobs.append({
                    "external_id": job_id,
                    "company": source["company"],
                    "ats": "icims",
                    "title": title_el.get_text(" ", strip=True),
                    "location": loc_el.get_text(" ", strip=True) if loc_el else "",
                    "apply_url": href,
                })
                added += 1

            if added == 0:
                break
            page += 1
            time.sleep(delay)

    return jobs
`;

    case 'playwright':
      return `"""Playwright + Crawl4AI fallback for bespoke JS/GraphQL bank portals."""
from __future__ import annotations
import asyncio
from crawl4ai import AsyncWebCrawler


async def fetch_page_markdown(url: str) -> str:
    async with AsyncWebCrawler() as crawler:
        result = await crawler.arun(url=url)
        return result.markdown or ""


def fetch_custom_portal(source: dict) -> list[dict]:
    """Use after checking DevTools Network tab for hidden XHR/GraphQL endpoints."""
    url = source["careers_url"]
    markdown = asyncio.run(fetch_page_markdown(url))
    return [{
        "external_id": f"snapshot-{source['id']}",
        "company": source["company"],
        "ats": "playwright",
        "title": f"Review rendered listing feed ({source['company']})",
        "location": source.get("uk_filter_value", "United Kingdom"),
        "apply_url": url,
        "description_raw": markdown[:15000],
    }]
`;

    case 'ollama_snippet':
      if (llm === LlmTarget.NONE) {
        return `# LLM normalization is currently disabled ("No LLM" target selected).
# Switch the LLM Target dropdown above to Groq Free API, Ollama 7B, Ollama 3B, or OpenRouter Free Tier
# to generate structured UK job JSON extraction code.
`;
      }
      if (llm === LlmTarget.GROQ_FREE) {
        return `"""Structured UK job normalization using Groq's free API (${llmCfg.model}).
Get a free key at https://console.groq.com/keys and set GROQ_API_KEY in your env.
"""
from __future__ import annotations
import json
import os
import httpx

GROQ_MODEL = "${llmCfg.model}"

PROMPT_TEMPLATE = """Extract structured JSON from this UK job posting.
Return ONLY valid JSON with keys:
- job_title (string or null)
- company (string or null)
- is_uk_based (boolean)
- city (string or null)
- region (string or null)
- work_mode ("onsite" | "hybrid" | "remote" | "unknown")
- contract_type ("permanent" | "contract" | "internship" | "graduate" | "unknown")
- salary_min_gbp (number or null)
- salary_max_gbp (number or null)
- visa_sponsorship_mentioned (boolean)
- seniority ("intern" | "graduate" | "junior" | "mid" | "senior" | "lead" | "executive" | "unknown")
- skills (array of strings, max 10)
- summary (max 2 sentences)

Job text:
{text}
"""


def normalize_job_text(raw_text: str) -> dict:
    api_key = os.environ["GROQ_API_KEY"]
    resp = httpx.post(
        "https://api.groq.com/openai/v1/chat/completions",
        headers={"Authorization": f"Bearer {api_key}"},
        json={
            "model": GROQ_MODEL,
            "temperature": 0.1,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": "Return only factual JSON grounded in the job posting."},
                {"role": "user", "content": PROMPT_TEMPLATE.format(text=raw_text[:10000])},
            ],
        },
        timeout=60.0,
    )
    resp.raise_for_status()
    content = resp.json()["choices"][0]["message"]["content"]
    return json.loads(content)
`;
      }
      if (llm === LlmTarget.OPENROUTER_FREE) {
        return `"""Structured UK job normalization using OpenRouter free-tier models."""
from __future__ import annotations
import json
import os
import httpx

OPENROUTER_MODEL = "${llmCfg.model}"

PROMPT_TEMPLATE = """Extract structured JSON from this UK job posting.
Return ONLY valid JSON with keys:
- job_title (string or null)
- company (string or null)
- is_uk_based (boolean)
- city (string or null)
- region (string or null)
- work_mode ("onsite" | "hybrid" | "remote" | "unknown")
- contract_type ("permanent" | "contract" | "internship" | "graduate" | "unknown")
- salary_min_gbp (number or null)
- salary_max_gbp (number or null)
- visa_sponsorship_mentioned (boolean)
- seniority ("intern" | "graduate" | "junior" | "mid" | "senior" | "lead" | "executive" | "unknown")
- skills (array of strings, max 10)
- summary (max 2 sentences)

Job text:
{text}
"""


def normalize_job_text(raw_text: str) -> dict:
    api_key = os.environ["OPENROUTER_API_KEY"]
    resp = httpx.post(
        "https://openrouter.ai/api/v1/chat/completions",
        headers={"Authorization": f"Bearer {api_key}"},
        json={
            "model": OPENROUTER_MODEL,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "user", "content": PROMPT_TEMPLATE.format(text=raw_text[:6000])}
            ],
        },
        timeout=90.0,
    )
    resp.raise_for_status()
    content = resp.json()["choices"][0]["message"]["content"]
    return json.loads(content)
`;
      }
      return `"""Zero-cost local structured extraction using Ollama (${llmCfg.model})."""
from __future__ import annotations
import json
import httpx

OLLAMA_URL = "http://localhost:11434/api/generate"
MODEL = "${llmCfg.model}"

PROMPT_TEMPLATE = """Extract structured JSON from this UK job posting.
Return ONLY valid JSON with keys:
- job_title (string or null)
- company (string or null)
- is_uk_based (boolean)
- city (string or null)
- region (string or null)
- work_mode ("onsite" | "hybrid" | "remote" | "unknown")
- contract_type ("permanent" | "contract" | "internship" | "graduate" | "unknown")
- salary_min_gbp (number or null)
- salary_max_gbp (number or null)
- visa_sponsorship_mentioned (boolean)
- seniority ("intern" | "graduate" | "junior" | "mid" | "senior" | "lead" | "executive" | "unknown")
- skills (array of strings, max 10)
- summary (max 2 sentences)

Job text:
{text}
"""


def normalize_job_text(raw_text: str) -> dict:
    resp = httpx.post(
        OLLAMA_URL,
        json={
            "model": MODEL,
            "prompt": PROMPT_TEMPLATE.format(text=raw_text[:6000]),
            "format": "json",
            "stream": False,
        },
        timeout=120.0,
    )
    resp.raise_for_status()
    return json.loads(resp.json()["response"])
`;

    case 'schema_sql':
      if (db === DatabaseTarget.POSTGRES) {
        return `-- PostgreSQL schema for deduplicated UK job listings
CREATE TABLE IF NOT EXISTS jobs (
  id BIGSERIAL PRIMARY KEY,
  company TEXT NOT NULL,
  ats TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  location_raw TEXT,
  apply_url TEXT NOT NULL,
  description_hash TEXT,
  is_uk_based BOOLEAN DEFAULT TRUE,
  city TEXT,
  region TEXT,
  work_mode TEXT DEFAULT 'unknown',
  contract_type TEXT DEFAULT 'unknown',
  salary_min_gbp INTEGER,
  salary_max_gbp INTEGER,
  visa_sponsorship_mentioned BOOLEAN DEFAULT FALSE,
  seniority TEXT DEFAULT 'unknown',
  skills JSONB DEFAULT '[]'::jsonb,
  summary TEXT,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  missed_runs INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (company, external_id)
);

CREATE INDEX IF NOT EXISTS idx_jobs_active_company ON jobs (is_active, company);
CREATE INDEX IF NOT EXISTS idx_jobs_work_mode ON jobs (work_mode) WHERE is_active = TRUE;
`;
      }
      return `-- SQLite schema for deduplicated UK job listings
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company TEXT NOT NULL,
  ats TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  location_raw TEXT,
  apply_url TEXT NOT NULL,
  description_hash TEXT,
  is_uk_based INTEGER DEFAULT 1,
  city TEXT,
  region TEXT,
  work_mode TEXT DEFAULT 'unknown',
  contract_type TEXT DEFAULT 'unknown',
  salary_min_gbp INTEGER,
  salary_max_gbp INTEGER,
  visa_sponsorship_mentioned INTEGER DEFAULT 0,
  seniority TEXT DEFAULT 'unknown',
  skills_json TEXT DEFAULT '[]',
  summary TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  missed_runs INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (company, external_id)
);

CREATE INDEX IF NOT EXISTS idx_jobs_active_company ON jobs (is_active, company);
`;

    case 'github_actions':
      return `name: Scrape UK Enterprise Jobs

on:
  schedule:
    - cron: "0 */12 * * *"  # Every 12 hours (UTC)
  workflow_dispatch:

jobs:
  scrape:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-python@v5
        with:
          python-version: "3.12"

      - name: Install dependencies
        run: |
          pip install -r requirements.txt
          ${enabledSources.some((s) => s.ats === AtsType.PLAYWRIGHT) ? 'playwright install chromium' : '# Add playwright install chromium if enabling bespoke JS portals'}

      - name: Run UK job pipeline
        env:
          ${
            llm === LlmTarget.GROQ_FREE
              ? 'GROQ_API_KEY: ${{ secrets.GROQ_API_KEY }}'
              : llm === LlmTarget.OPENROUTER_FREE
              ? 'OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}'
              : 'RUN_LLM: "false"  # Set true when running against a hosted/local Ollama instance'
          }
          ${db === DatabaseTarget.POSTGRES ? 'DATABASE_URL: ${{ secrets.DATABASE_URL }}' : 'SQLITE_PATH: "data/jobs.db"'}
        run: python pipeline.py

      - name: Upload SQLite snapshot
        if: \${{ '${db}' == 'sqlite' }}
        uses: actions/upload-artifact@v4
        with:
          name: uk-jobs-db
          path: data/jobs.db
`;

    case 'requirements': {
      const lines = ['httpx>=0.27.0', 'beautifulsoup4>=4.12.0'];
      if (db === DatabaseTarget.POSTGRES) {
        lines.push('psycopg[binary]>=3.2.0');
      }
      if (enabledSources.some((s) => s.ats === AtsType.PLAYWRIGHT)) {
        lines.push('crawl4ai>=0.3.0', 'playwright>=1.48.0');
      }
      lines.push('# Optional TLS fingerprint matching for strict WAFs:', '# curl_cffi>=0.7.0');
      return lines.join('\n') + '\n';
    }

    case 'pipeline': {
      const llmNote =
        llm === LlmTarget.NONE
          ? '# LLM normalization disabled'
          : `from normalize import normalize_job_text  # ${llmCfg.mode} (${llmCfg.model})`;

      if (db === DatabaseTarget.POSTGRES) {
        return `"""Main UK Enterprise Job Scraper pipeline — PostgreSQL (${enabledSources.length} enabled sources)."""
from __future__ import annotations
import hashlib
import json
import os
from datetime import datetime, timezone
from pathlib import Path

import psycopg

from adapters.amazon import fetch_amazon_jobs
from adapters.icims import fetch_icims_jobs
from adapters.oracle_hcm import fetch_oracle_hcm_jobs
from adapters.playwright_fallback import fetch_custom_portal
from adapters.successfactors import fetch_successfactors_jobs
from adapters.workday import fetch_workday_jobs
${llmNote}

DATABASE_URL = os.environ["DATABASE_URL"]

ADAPTERS = {
    "workday": fetch_workday_jobs,
    "amazon": fetch_amazon_jobs,
    "oracle": fetch_oracle_hcm_jobs,
    "successfactors": fetch_successfactors_jobs,
    "icims": fetch_icims_jobs,
    "playwright": fetch_custom_portal,
}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def hash_text(text: str) -> str:
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()[:16]


def run_pipeline(sources_path: str = "sources.json") -> None:
    sources = json.loads(Path(sources_path).read_text())
    run_llm = os.environ.get("RUN_LLM", "${llm === LlmTarget.NONE ? 'false' : 'true'}").lower() == "true"

    with psycopg.connect(DATABASE_URL) as conn:
        conn.execute(Path("schema.sql").read_text())
        conn.commit()

        for src in sources:
            ats = src["ats"]
            company = src["company"]
            fetcher = ADAPTERS.get(ats)
            if not fetcher:
                continue

            try:
                jobs = fetcher(src)
            except Exception as exc:
                print(f"[ERROR] {company} ({ats}) failed: {exc}")
                continue

            if not jobs:
                print(f"[WARN] {company} returned 0 jobs — skipping auto-expiry check.")
                continue

            seen_ids = []
            for job in jobs:
                ext_id = job["external_id"]
                seen_ids.append(ext_id)
                desc = job.get("description_raw", "")
                desc_hash = hash_text(desc)

                existing = conn.execute(
                    "SELECT id, description_hash FROM jobs WHERE company=%s AND external_id=%s",
                    (company, ext_id),
                ).fetchone()

                if existing and existing[1] == desc_hash:
                    conn.execute(
                        "UPDATE jobs SET last_seen_at=%s, missed_runs=0, is_active=TRUE WHERE id=%s",
                        (now_iso(), existing[0]),
                    )
                    continue

                enriched = {}
                if run_llm and desc:
                    try:
                        enriched = normalize_job_text(desc)
                    except Exception as llm_exc:
                        print(f"[WARN] LLM failed for {company}/{ext_id}: {llm_exc}")

                ts = now_iso()
                conn.execute(
                    """
                    INSERT INTO jobs (
                      company, ats, external_id, title, location_raw, apply_url,
                      description_hash, is_uk_based, city, region, work_mode,
                      contract_type, salary_min_gbp, salary_max_gbp,
                      visa_sponsorship_mentioned, seniority, skills, summary,
                      first_seen_at, last_seen_at, missed_runs, is_active
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, 0, TRUE)
                    ON CONFLICT(company, external_id) DO UPDATE SET
                      title=EXCLUDED.title,
                      location_raw=EXCLUDED.location_raw,
                      apply_url=EXCLUDED.apply_url,
                      description_hash=EXCLUDED.description_hash,
                      last_seen_at=EXCLUDED.last_seen_at,
                      missed_runs=0,
                      is_active=TRUE
                    """,
                    (
                        company, ats, ext_id, job["title"], job.get("location", ""),
                        job["apply_url"], desc_hash,
                        bool(enriched.get("is_uk_based", True)),
                        enriched.get("city"), enriched.get("region"),
                        enriched.get("work_mode", "unknown"),
                        enriched.get("contract_type", "unknown"),
                        enriched.get("salary_min_gbp"), enriched.get("salary_max_gbp"),
                        bool(enriched.get("visa_sponsorship_mentioned", False)),
                        enriched.get("seniority", "unknown"),
                        json.dumps(enriched.get("skills", [])),
                        enriched.get("summary", ""),
                        ts, ts,
                    ),
                )

            conn.execute(
                """
                UPDATE jobs
                SET missed_runs = missed_runs + 1,
                    is_active = CASE WHEN missed_runs + 1 >= 2 THEN FALSE ELSE TRUE END
                WHERE company = %s AND is_active = TRUE AND NOT (external_id = ANY(%s))
                """,
                (company, seen_ids),
            )
            conn.commit()
            print(f"[OK] {company} ({ats}): synced {len(jobs)} jobs")


if __name__ == "__main__":
    run_pipeline()
`;
      }

      return `"""Main UK Enterprise Job Scraper pipeline — SQLite (${enabledSources.length} enabled sources)."""
from __future__ import annotations
import hashlib
import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from adapters.amazon import fetch_amazon_jobs
from adapters.icims import fetch_icims_jobs
from adapters.oracle_hcm import fetch_oracle_hcm_jobs
from adapters.playwright_fallback import fetch_custom_portal
from adapters.successfactors import fetch_successfactors_jobs
from adapters.workday import fetch_workday_jobs
${llmNote}

DB_PATH = Path(os.environ.get("SQLITE_PATH", "data/jobs.db"))
DB_PATH.parent.mkdir(parents=True, exist_ok=True)

ADAPTERS = {
    "workday": fetch_workday_jobs,
    "amazon": fetch_amazon_jobs,
    "oracle": fetch_oracle_hcm_jobs,
    "successfactors": fetch_successfactors_jobs,
    "icims": fetch_icims_jobs,
    "playwright": fetch_custom_portal,
}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def hash_text(text: str) -> str:
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()[:16]


def run_pipeline(sources_path: str = "sources.json") -> None:
    sources = json.loads(Path(sources_path).read_text())
    run_llm = os.environ.get("RUN_LLM", "${llm === LlmTarget.NONE ? 'false' : 'true'}").lower() == "true"

    conn = sqlite3.connect(str(DB_PATH))
    conn.executescript(Path("schema.sql").read_text())

    for src in sources:
        ats = src["ats"]
        company = src["company"]
        fetcher = ADAPTERS.get(ats)
        if not fetcher:
            continue

        try:
            jobs = fetcher(src)
        except Exception as exc:
            print(f"[ERROR] {company} ({ats}) failed: {exc}")
            # Guardrail: do NOT expire existing jobs when a scraper errors out.
            continue

        if not jobs:
            print(f"[WARN] {company} returned 0 jobs — skipping auto-expiry check.")
            continue

        seen_ids = set()
        for job in jobs:
            ext_id = job["external_id"]
            seen_ids.add(ext_id)
            desc = job.get("description_raw", "")
            desc_hash = hash_text(desc)

            existing = conn.execute(
                "SELECT id, description_hash FROM jobs WHERE company=? AND external_id=?",
                (company, ext_id),
            ).fetchone()

            if existing and existing[1] == desc_hash:
                conn.execute(
                    "UPDATE jobs SET last_seen_at=?, missed_runs=0, is_active=1 WHERE id=?",
                    (now_iso(), existing[0]),
                )
                continue

            enriched = {}
            if run_llm and desc:
                try:
                    enriched = normalize_job_text(desc)
                except Exception as llm_exc:
                    print(f"[WARN] LLM failed for {company}/{ext_id}: {llm_exc}")

            ts = now_iso()
            conn.execute(
                """
                INSERT INTO jobs (
                  company, ats, external_id, title, location_raw, apply_url,
                  description_hash, is_uk_based, city, region, work_mode,
                  contract_type, salary_min_gbp, salary_max_gbp,
                  visa_sponsorship_mentioned, seniority, skills_json, summary,
                  first_seen_at, last_seen_at, missed_runs, is_active
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1)
                ON CONFLICT(company, external_id) DO UPDATE SET
                  title=excluded.title,
                  location_raw=excluded.location_raw,
                  apply_url=excluded.apply_url,
                  description_hash=excluded.description_hash,
                  last_seen_at=excluded.last_seen_at,
                  missed_runs=0,
                  is_active=1
                """,
                (
                    company, ats, ext_id, job["title"], job.get("location", ""),
                    job["apply_url"], desc_hash,
                    int(bool(enriched.get("is_uk_based", True))),
                    enriched.get("city"), enriched.get("region"),
                    enriched.get("work_mode", "unknown"),
                    enriched.get("contract_type", "unknown"),
                    enriched.get("salary_min_gbp"), enriched.get("salary_max_gbp"),
                    int(bool(enriched.get("visa_sponsorship_mentioned", False))),
                    enriched.get("seniority", "unknown"),
                    json.dumps(enriched.get("skills", [])),
                    enriched.get("summary", ""),
                    ts, ts,
                ),
            )

        # Auto-expire only after 2 consecutive missed runs
        placeholders = ",".join("?" for _ in seen_ids)
        conn.execute(
            f"""
            UPDATE jobs
            SET missed_runs = missed_runs + 1,
                is_active = CASE WHEN missed_runs + 1 >= 2 THEN 0 ELSE 1 END
            WHERE company = ? AND is_active = 1 AND external_id NOT IN ({placeholders})
            """,
            [company, *seen_ids],
        )
        conn.commit()
        print(f"[OK] {company} ({ats}): synced {len(jobs)} jobs")

    conn.close()


if __name__ == "__main__":
    run_pipeline()
`;
    }
  }
}
