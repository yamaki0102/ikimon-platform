CREATE TABLE IF NOT EXISTS personal_pages (
  slug TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  document_json TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_personal_pages_owner_user_id
  ON personal_pages(owner_user_id);

CREATE TABLE IF NOT EXISTS personal_page_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  version INTEGER NOT NULL,
  document_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_personal_page_revisions_slug_version
  ON personal_page_revisions(slug, version);

CREATE TABLE IF NOT EXISTS personal_page_redirects (
  old_slug TEXT PRIMARY KEY,
  new_slug TEXT NOT NULL,
  created_at TEXT NOT NULL
);
