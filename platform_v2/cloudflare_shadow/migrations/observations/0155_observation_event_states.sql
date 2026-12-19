ALTER TABLE observation_event_sessions ADD COLUMN registration_deadline_at TEXT;
ALTER TABLE observation_event_sessions ADD COLUMN event_status TEXT NOT NULL DEFAULT 'scheduled';
ALTER TABLE observation_event_sessions ADD COLUMN rescheduled_started_at TEXT;
ALTER TABLE observation_event_sessions ADD COLUMN rescheduled_ended_at TEXT;
