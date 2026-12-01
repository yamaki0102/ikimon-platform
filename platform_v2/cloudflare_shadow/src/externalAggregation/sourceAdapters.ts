import { extractHamamatsuOdpf, HAMAMATSU_ODPF_URL } from "./extractHamamatsuOdpf";
import { extractHamamatsuCityJobsPage, HAMAMATSU_CITY_JOBS_URL } from "./extractHamamatsuCityJobsPage";
import type { FetchImpl } from "./fetchSource";
import { extractHamamatsuOdpfJobs } from "./extractHamamatsuOdpfJobs";
import type { ExtractedFact } from "./types";

export interface SourceAdapter {
  url: string;
  extract(body: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]>;
}

export const SOURCE_ADAPTERS: Record<string, SourceAdapter> = {
  E1: {
    url: HAMAMATSU_ODPF_URL,
    extract: async (body, sourceId, fetchedAt) => [...(await extractHamamatsuOdpf(body, sourceId, fetchedAt)), ...(await extractHamamatsuOdpfJobs(body, sourceId, fetchedAt))],
  },
  J3: {
    url: HAMAMATSU_CITY_JOBS_URL,
    extract: extractHamamatsuCityJobsPage,
  },
};
