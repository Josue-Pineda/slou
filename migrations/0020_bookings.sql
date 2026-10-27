-- Phase 2: bookings in the app. One class per hour, so a class is (date, time).
ALTER TABLE class_schedule ADD COLUMN class_name TEXT;
-- Spots per platform in that class, e.g. {"fitpass":5,"totalpass":3,"wellhub":3}. NULL = only the 6 beds limit.
ALTER TABLE class_schedule ADD COLUMN platform_caps TEXT;
ALTER TABLE class_day_plan ADD COLUMN class_name TEXT;
-- Signed the studio's release on her first booking, and what she told us about her health.
ALTER TABLE users ADD COLUMN waiver_accepted_at TEXT;
ALTER TABLE users ADD COLUMN health_notes TEXT;

CREATE TABLE bookings (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users (id),
  class_date   TEXT NOT NULL,                 -- YYYY-MM-DD
  class_time   TEXT NOT NULL,                 -- HH:MM
  schedule_id  TEXT REFERENCES class_schedule (id),
  day_plan_id  TEXT REFERENCES class_day_plan (id),
  bed          INTEGER CHECK (bed BETWEEN 1 AND 6),   -- NULL while on the waitlist
  via          TEXT NOT NULL CHECK (via IN ('package', 'fitpass', 'totalpass', 'wellhub', 'courtesy')),
  package_id   TEXT REFERENCES client_packages (id),  -- the credit it takes (via = package)
  status       TEXT NOT NULL CHECK (status IN ('booked', 'waitlist', 'attended', 'no_show', 'cancelled', 'late_cancel')),
  created_by   TEXT NOT NULL REFERENCES users (id),
  created_at   TEXT NOT NULL,
  updated_by   TEXT REFERENCES users (id),
  updated_at   TEXT
);
-- A bed holds one person per class; a client is in a class once.
CREATE UNIQUE INDEX idx_bookings_bed ON bookings (class_date, class_time, bed) WHERE status IN ('booked', 'attended', 'no_show');
CREATE UNIQUE INDEX idx_bookings_once ON bookings (user_id, class_date, class_time) WHERE status IN ('booked', 'waitlist', 'attended', 'no_show');
CREATE INDEX idx_bookings_class ON bookings (class_date, class_time, status);
CREATE INDEX idx_bookings_user ON bookings (user_id, class_date);
CREATE INDEX idx_bookings_package ON bookings (package_id) WHERE package_id IS NOT NULL;

-- Booking rules the admin can change from the app.
CREATE TABLE studio_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO studio_settings (key, value) VALUES
  ('client_booking', '0'),     -- clients book from the app (0 = only reception, while Fitune still runs)
  ('cancel_hours', '12'),      -- cancelling later than this uses the class
  ('booking_days', '14'),      -- how far ahead the calendar opens
  ('weekly_limit', '0'),       -- classes per week per client; 0 = no limit
  ('waiver_text', 'Declaro que estoy en condiciones de salud para hacer ejercicio y que informaré a la instructora de cualquier lesión, embarazo o condición médica. Entiendo que el pilates implica esfuerzo físico y participo bajo mi propia responsabilidad. Acepto el reglamento del estudio: llegar 5 minutos antes, usar calcetas antiderrapantes y cancelar con anticipación.');
