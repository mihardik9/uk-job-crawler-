import { EXCLUDED_PLATFORMS } from '../data/seedSources';
import { AtsType, UrlInspectionResult } from '../types';

export function inspectPortalUrl(rawUrl: string): UrlInspectionResult {
  const trimmed = rawUrl.trim();
  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return {
      classification: 'unknown',
      hostname: '',
      suggestedHost: '',
      suggestedTenantOrSite: '',
      suggestedUkFilter: '',
      reason: 'Enter a valid web address such as https://jpmc.fa.oraclecloud.com or https://company.wd3.myworkdayjobs.com/site.',
      endpointPattern: 'Unable to parse URL',
      devToolsSteps: [
        'Copy the full career search page URL from your browser address bar.',
        'Paste it here including the domain name.',
      ],
    };
  }

  const host = parsed.hostname.toLowerCase();
  const pathParts = parsed.pathname.split('/').filter(Boolean);

  // 1. Check explicitly excluded API-supported platforms
  for (const excluded of EXCLUDED_PLATFORMS) {
    if (excluded.domains.some((d) => host === d || host.endsWith(`.${d}`))) {
      return {
        classification: 'excluded',
        excludedPlatform: excluded.name,
        hostname: host,
        suggestedHost: host,
        suggestedTenantOrSite: pathParts[0] || '',
        suggestedUkFilter: '',
        reason: `${excluded.name} is on your excluded list because it already supports a public API. Skipping from non-API scraper registry.`,
        endpointPattern: 'Excluded (has supported API)',
        devToolsSteps: [
          `This portal uses ${excluded.name}, which you excluded from your scraping pipeline.`,
          'No web scraper adapter is needed here.',
        ],
      };
    }
  }

  // 2. Workday
  if (host.includes('myworkdayjobs.com')) {
    const tenant = host.split('.')[0] || '<tenant>';
    const site =
      pathParts[0] && /^[a-z]{2}-[A-Z]{2}$/.test(pathParts[0])
        ? pathParts[1] || '<site>'
        : pathParts[0] || '<site>';
    return {
      classification: AtsType.WORKDAY,
      hostname: host,
      suggestedHost: host,
      suggestedTenantOrSite: `${tenant}/${site}`,
      suggestedUkFilter: 'REPLACE_WITH_UK_FACET_ID',
      reason: 'Detected Workday Career Site. Supports direct POST requests to its undocumented JSON API without a headless browser.',
      endpointPattern: `https://${host}/wday/cxs/${tenant}/${site}/jobs`,
      devToolsSteps: [
        'Open the careers page and press F12 -> Network -> Fetch/XHR.',
        'Select United Kingdom under Location filters on the page.',
        'Inspect the POST request ending in /jobs and copy appliedFacets.locationCountry GUID.',
      ],
    };
  }

  // 3. Amazon
  if (host.includes('amazon.jobs')) {
    return {
      classification: AtsType.AMAZON,
      hostname: host,
      suggestedHost: 'www.amazon.jobs',
      suggestedTenantOrSite: 'en/search.json',
      suggestedUkFilter: 'GBR',
      reason: 'Detected Amazon Jobs portal. Exposes a clean public search.json endpoint filtered by country code.',
      endpointPattern: 'https://www.amazon.jobs/en/search.json?normalized_country_code[]=GBR&offset=0&result_limit=100',
      devToolsSteps: [
        'No extra IDs needed for United Kingdom — GBR returns all UK listings.',
        'Paginate by incrementing offset by 100 until offset >= hits.',
        'Optional: add business_category or loc_query filters to narrow departments.',
      ],
    };
  }

  // 4. Oracle Cloud HCM
  if (host.includes('oraclecloud.com') || parsed.pathname.toLowerCase().includes('candidateexperience')) {
    const sitesIdx = pathParts.findIndex((p) => p.toLowerCase() === 'sites');
    const siteNumber = sitesIdx >= 0 && pathParts[sitesIdx + 1] ? pathParts[sitesIdx + 1] : 'CX_1001';
    return {
      classification: AtsType.ORACLE,
      hostname: host,
      suggestedHost: host,
      suggestedTenantOrSite: siteNumber,
      suggestedUkFilter: 'REPLACE_WITH_UK_LOCATION_ID',
      reason: 'Detected Oracle Cloud HCM Recruiting (used by JPMorgan and major banks). Exposes a fast REST JSON endpoint.',
      endpointPattern: `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&finder=findReqs;siteNumber=${siteNumber},facetsList=LOCATIONS,limit=25,offset=0,locationId=<UK_ID>`,
      devToolsSteps: [
        'Open DevTools -> Network -> Fetch/XHR and filter the jobs list by United Kingdom.',
        'Find the GET request to recruitingCEJobRequisitions.',
        'Copy siteNumber (e.g. CX_1001) and locationId from the finder query parameter.',
      ],
    };
  }

  // 5. SAP SuccessFactors
  if (host.includes('successfactors') || host.includes('sapsf') || host.includes('jobs2web')) {
    return {
      classification: AtsType.SUCCESSFACTORS,
      hostname: host,
      suggestedHost: host,
      suggestedTenantOrSite: 'search',
      suggestedUkFilter: 'United Kingdom',
      reason: 'Detected SAP SuccessFactors career portal. Check sitemap.xml first or parse server-rendered /search/ pages.',
      endpointPattern: `https://${host}/search/?q=&locationsearch=United+Kingdom&startrow=0`,
      devToolsSteps: [
        `First check https://${host}/sitemap.xml in a browser for direct active job URLs.`,
        'If blocked or incomplete, inspect /search/ HTML pagination (startrow=0, 25, 50).',
        'For "Load More" buttons, capture the tile-search-results XHR fragment URL.',
      ],
    };
  }

  // 6. iCIMS
  if (host.includes('icims.com')) {
    return {
      classification: AtsType.ICIMS,
      hostname: host,
      suggestedHost: host,
      suggestedTenantOrSite: 'jobs/search',
      suggestedUkFilter: 'REPLACE_WITH_ICIMS_LOC_ID',
      reason: 'Detected iCIMS portal. Appending ?in_iframe=1 strips outer JS chrome and serves lightweight HTML.',
      endpointPattern: `https://${host}/jobs/search?ss=1&in_iframe=1&searchLocation=<UK_ID>&pr=0`,
      devToolsSteps: [
        'Open the iCIMS search page and filter by United Kingdom.',
        'Copy the searchLocation value from the URL query string.',
        'Paginate by incrementing pr=0, 1, 2... while keeping in_iframe=1.',
      ],
    };
  }

  // 7. Custom / Bespoke Enterprise Portal
  return {
    classification: AtsType.PLAYWRIGHT,
    hostname: host,
    suggestedHost: host,
    suggestedTenantOrSite: pathParts.slice(0, 2).join('/') || 'careers',
    suggestedUkFilter: 'United Kingdom',
    reason: 'No known ATS domain pattern matched. Check Network XHR first (it may mask Workday/Oracle/Phenom/Avature); otherwise use Playwright + Crawl4AI.',
    endpointPattern: `${parsed.origin}${parsed.pathname}`,
    devToolsSteps: [
      'Open DevTools -> Network -> Fetch/XHR and refresh while filtering to United Kingdom.',
      'Check response JSON or GraphQL payloads before falling back to headless browser rendering.',
      'If fully client-rendered, assign the Playwright + Crawl4AI adapter with a 0.3–0.5 req/sec limit.',
    ],
  };
}
