-- A verified email grants access only to the assigned teacher's daily roster.
CREATE TABLE teacher_access (
  teacher_id TEXT PRIMARY KEY REFERENCES teachers(id),
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  added_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
