-- Class reminders by Web Push (the installed app's notifications).
CREATE TABLE push_subscriptions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id),
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_push_user ON push_subscriptions (user_id);
-- When this booking's reminder went out, so a cron run never sends it twice.
ALTER TABLE bookings ADD COLUMN reminded_at TEXT;
CREATE INDEX idx_bookings_remind ON bookings (status, class_date) WHERE reminded_at IS NULL;
INSERT INTO studio_settings (key, value) VALUES ('reminder_hours', '2');
