export interface ExtractedFact {
  kind: "event" | "job";
  source_id: string;
  external_ref: string;
  url: string;
  title: string;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  venue_name: string | null;
  venue_address: string | null;
  lat: number | null;
  lng: number | null;
  organizer_name: string | null;
  category?: string | null;
  fee_basic?: string | null;
  fee_free?: boolean | null;
  apply_required?: boolean | null;
  apply_deadline?: string | null;
  capacity_text?: string | null;
  kids?: boolean;
  access_text?: string | null;
  indoor?: boolean | null;
  extract_v?: number;
  quote?: string | null;
  employment_type?: string | null;
  pay_text?: string | null;
  work_hours?: string | null;
  detail_fetched_at?: string | null;
  listing_key?: string | null;
  fetched_at: string;
}

export interface ExtStatement {
  bind(...values: unknown[]): ExtStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta?: { changes?: number } }>;
}
export interface ExtDb {
  prepare(query: string): ExtStatement;
  batch?(statements: ExtStatement[]): Promise<unknown>;
}
export interface ExternalAggregationEnv {
  EXTERNAL_FETCH_ENABLED?: string;
  OBS_DB: ExtDb;
}
export interface ExtSourceRow {
  source_id: string;
  listing_url: string;
  method: string;
  etag: string | null;
  last_modified: string | null;
}
