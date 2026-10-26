-- Whether a client's phone was checked to exist: reception opens WhatsApp with it
-- and marks it 'verified' (the chat opened) or 'invalid' (WhatsApp says the number
-- is not on WhatsApp). NULL = not checked yet. Later the Cloud API can set it by OTP.
ALTER TABLE users ADD COLUMN phone_status TEXT CHECK (phone_status IN ('verified', 'invalid'));
ALTER TABLE users ADD COLUMN phone_checked_at TEXT;
ALTER TABLE users ADD COLUMN phone_checked_by TEXT REFERENCES users (id);
