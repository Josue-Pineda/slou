CREATE TABLE fcm_tokens (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, device_id)
);
CREATE INDEX fcm_tokens_user ON fcm_tokens(user_id);
