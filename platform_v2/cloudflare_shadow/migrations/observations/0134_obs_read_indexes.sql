CREATE INDEX IF NOT EXISTS idx_ext_item_sources_kind_record_item
  ON ext_item_sources (item_kind, record_id, item_id);
CREATE INDEX IF NOT EXISTS idx_ext_jobs_city_deadline
  ON ext_jobs (city_unit_id, deadline_at);
CREATE INDEX IF NOT EXISTS idx_production_area_polygon_entity_key
  ON production_import_area_polygon_readmodel (entity_key);
CREATE INDEX IF NOT EXISTS idx_record_obs_source_entity
  ON record_observation_source_map (source_entity_id, ambiguity_state, observation_id);
CREATE INDEX IF NOT EXISTS idx_production_field_detail_updated
  ON production_import_field_detail_readmodel (updated_at DESC);
