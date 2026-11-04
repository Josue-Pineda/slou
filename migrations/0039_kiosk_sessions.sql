CREATE TABLE kiosk_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX kiosk_sessions_expiry ON kiosk_sessions(expires_at);
