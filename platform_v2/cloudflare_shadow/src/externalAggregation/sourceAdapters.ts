import { extractHamamatsuOdpf, HAMAMATSU_ODPF_URL } from "./extractHamamatsuOdpf";
import { extractHamamatsuCityJobsPage, HAMAMATSU_CITY_JOBS_URL } from "./extractHamamatsuCityJobsPage";
import { extractCommunityCoop, J5_SEED_URLS } from "./extractCommunityCoop";
import { extractSilverJobs, J8_SILVER_URL } from "./extractSilverJobs";
import { J2_SOURCE_ADAPTERS } from "./extractJ2Jobs";
import { J9_SOURCE_ADAPTERS } from "./extractJ9Pages";
import { PREFECTURE_SOURCE_ADAPTERS } from "./extractPrefectureJobs";
import { FACILITY_HOSPITAL_SOURCE_ADAPTERS } from "./extractFacilityHospitalJobs";
import { PHO_SOURCE_ADAPTERS } from "./extractPrefecturalOrgJobs";
import type { FetchImpl } from "./fetchSource";
import { extractHamamatsuOdpfJobs } from "./extractHamamatsuOdpfJobs";
import type { ExtractedFact } from "./types";

export interface SourceAdapter {
  url: string;
  extract(body: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]>;
}

export const SOURCE_ADAPTERS: Record<string, SourceAdapter> = {
  ...J2_SOURCE_ADAPTERS,
  ...J9_SOURCE_ADAPTERS,
  ...PREFECTURE_SOURCE_ADAPTERS,
  ...FACILITY_HOSPITAL_SOURCE_ADAPTERS,
  ...PHO_SOURCE_ADAPTERS,
  E1: {
    url: HAMAMATSU_ODPF_URL,
    extract: async (body, sourceId, fetchedAt) => [...(await extractHamamatsuOdpf(body, sourceId, fetchedAt)), ...(await extractHamamatsuOdpfJobs(body, sourceId, fetchedAt))],
  },
  J3: {
    url: HAMAMATSU_CITY_JOBS_URL,
    extract: extractHamamatsuCityJobsPage,
  },
  J5: {
    url: J5_SEED_URLS[0]!,
    extract: extractCommunityCoop,
  },
  J8: {
    url: J8_SILVER_URL,
    extract: extractSilverJobs,
  },
};
