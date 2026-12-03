-- Client motivation (optional weekly class goal) and proactive retention nudges
-- (package expiry, milestone celebrations, 14-day gentle comeback) with per-user
-- opt-in and anti-spam stamps.
ALTER TABLE users ADD COLUMN weekly_goal INTEGER;
ALTER TABLE users ADD COLUMN notify_nudges INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN last_comeback_push_at TEXT;
ALTER TABLE users ADD COLUMN last_milestone_pushed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE client_packages ADD COLUMN expiry_notified_at TEXT;
