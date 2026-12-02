CREATE TABLE IF NOT EXISTS otayori_threads (
  thread_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('received', 'read', 'needs_info', 'in_progress', 'fixed', 'replied', 'declined')
  ),
  screen_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_activity_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS otayori_messages (
  message_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES otayori_threads(thread_id) ON DELETE CASCADE,
  author_kind TEXT NOT NULL CHECK (author_kind IN ('user', 'staff')),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_otayori_threads_user_id
  ON otayori_threads (user_id, last_activity_at DESC);

CREATE INDEX IF NOT EXISTS idx_otayori_threads_last_activity_at
  ON otayori_threads (last_activity_at);

CREATE INDEX IF NOT EXISTS idx_otayori_messages_thread_id
  ON otayori_messages (thread_id, created_at ASC);
