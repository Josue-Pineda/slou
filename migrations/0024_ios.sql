-- iOS app: APNs device tokens for class reminders, and the one-time challenges
-- App Attest signs when the app creates an account.
CREATE TABLE apns_tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id),
  token       TEXT NOT NULL UNIQUE,
  sandbox     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_apns_user ON apns_tokens (user_id);

CREATE TABLE attest_challenges (
  id          TEXT PRIMARY KEY,
  challenge   TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_attest_created ON attest_challenges (created_at);
