CREATE TABLE commerce_changes (id TEXT PRIMARY KEY, staff_id TEXT NOT NULL REFERENCES users(id), value TEXT NOT NULL, created_at TEXT NOT NULL);
