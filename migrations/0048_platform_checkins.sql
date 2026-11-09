-- Platform check-ins (9-nov): the visits Fitpass, TotalPass and Wellhub validated
-- in their own portals. They are the record the platform pays on, so they win over
-- Fitune's attendance mark, which reception often leaves empty or as a no-show.
--   platform_checkins       one row per check-in in the platform's report; visit_id
--                           is the SLOU visit it was matched to (by date and name),
--                           NULL when nobody in SLOU matches (still a paid visit).
--   client_visits.platform_checkin_at
--                           set on a matched visit: it is attended with that
--                           platform, and a later Fitune sync cannot undo it.
ALTER TABLE client_visits ADD COLUMN platform_checkin_at TEXT;

CREATE TABLE platform_checkins (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('fitpass', 'totalpass', 'wellhub')),
  check_date TEXT NOT NULL,
  check_time TEXT,
  name TEXT,
  visit_id TEXT REFERENCES client_visits(id) ON DELETE SET NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX platform_checkins_day ON platform_checkins (platform, check_date);
CREATE INDEX platform_checkins_visit ON platform_checkins (visit_id);
