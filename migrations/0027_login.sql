-- One "Entrar" for clients and staff: a code by email or phone, Google, and
-- Sign in with Apple; plus a long-lived device token the iOS app keeps behind
-- Face ID. A verified email (any of these doors) is what grants a staff role now,
-- not only a Google account.
ALTER TABLE users ADD COLUMN apple_sub TEXT;
ALTER TABLE users ADD COLUMN email_verified_at TEXT;
CREATE UNIQUE INDEX idx_users_apple ON users (apple_sub) WHERE apple_sub IS NOT NULL;
-- Google accounts already proved their email.
UPDATE users SET email_verified_at = created_at WHERE google_sub IS NOT NULL AND email_verified_at IS NULL;

-- One-time sign-in codes: 6 digits, 10 minutes, 5 tries, stored hashed.
-- Codes are hashed locally; phone delivery uses an approved WhatsApp template.
CREATE TABLE login_codes (
  id          TEXT PRIMARY KEY,
  channel     TEXT NOT NULL CHECK (channel IN ('email', 'phone')),
  target      TEXT NOT NULL,          -- normalized email or 10-digit phone
  code_hash   TEXT,
  attempts    INTEGER NOT NULL DEFAULT 0,
  ip          TEXT,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  used_at     TEXT
);
CREATE INDEX idx_login_codes_target ON login_codes (target, created_at);
CREATE INDEX idx_login_codes_ip ON login_codes (ip, created_at);

-- A proven identity that has no account yet (or an imported contact that never
-- accepted the privacy notice): she completes her profile once with this.
CREATE TABLE login_tickets (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT REFERENCES users (id),   -- an existing row to complete, else a new one
  email       TEXT,                         -- verified
  phone       TEXT,                         -- verified
  google_sub  TEXT,
  apple_sub   TEXT,
  first_name  TEXT,
  last_name   TEXT,
  photo_url   TEXT,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);

-- Face ID in the app: one token per device, 90 days, gone at sign-out.
CREATE TABLE device_tokens (
  token_hash   TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users (id),
  device_id    TEXT NOT NULL,
  name         TEXT,
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  expires_at   TEXT NOT NULL,
  UNIQUE (user_id, device_id)
);
CREATE INDEX idx_device_tokens_device ON device_tokens (device_id);
