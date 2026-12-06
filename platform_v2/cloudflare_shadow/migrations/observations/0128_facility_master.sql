CREATE TABLE ext_facilities (facility_id TEXT PRIMARY KEY, facility_kind TEXT NOT NULL, name TEXT NOT NULL, operator_org_id TEXT REFERENCES ext_orgs(org_id), registry_key TEXT NOT NULL UNIQUE, registry_source TEXT NOT NULL, address_text TEXT, prefecture TEXT, city_name TEXT, city_unit_id TEXT, town_label TEXT, lat REAL, lng REAL, phone TEXT, attributes_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'active', zukan_place_id TEXT, source_url TEXT, confirmed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX idx_ext_facilities_city ON ext_facilities(city_unit_id);
CREATE INDEX idx_ext_facilities_operator ON ext_facilities(operator_org_id);
CREATE TABLE ext_job_facilities (job_id TEXT NOT NULL, facility_id TEXT NOT NULL REFERENCES ext_facilities(facility_id), match_basis TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (job_id, facility_id));
ALTER TABLE ext_sources ADD COLUMN facility_id TEXT;
ALTER TABLE ext_sources ADD COLUMN cadence_class TEXT NOT NULL DEFAULT 'standard';
ALTER TABLE ext_orgs ADD COLUMN corporate_number TEXT;
