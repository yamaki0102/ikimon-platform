CREATE INDEX IF NOT EXISTS idx_readmodel_public_observations_updated ON readmodel_public_observations (updated_at);
CREATE INDEX IF NOT EXISTS idx_place_estimate_cells_sat ON place_estimate_cells (sat_updated_at);
