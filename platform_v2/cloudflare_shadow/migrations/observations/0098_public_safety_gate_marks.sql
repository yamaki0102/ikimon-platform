CREATE TABLE IF NOT EXISTS public_safety_gate_marks (
  observation_id TEXT PRIMARY KEY,
  gate_version INTEGER NOT NULL,
  evaluated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
