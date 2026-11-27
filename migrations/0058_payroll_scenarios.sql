CREATE TABLE payroll_scenarios (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  date TEXT NOT NULL,
  view TEXT NOT NULL CHECK (view IN ('week', 'month')),
  edits_json TEXT NOT NULL CHECK (json_valid(edits_json)),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, name_key)
);
