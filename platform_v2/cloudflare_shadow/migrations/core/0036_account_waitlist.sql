CREATE TABLE IF NOT EXISTS account_waitlist (
  user_id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  released_at TEXT,
  released_by TEXT
);
