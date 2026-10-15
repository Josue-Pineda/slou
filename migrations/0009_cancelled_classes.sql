-- A class cancelled ahead of time stays on record (so the timetable shows it
-- was handled) and pays $0, whatever the teacher's scheme.
-- Additive only, so it can run before the code that uses it.
ALTER TABLE teacher_classes ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0;

-- The studio's attendance rule as of 2026-10-15: a class pays $200; if the
-- teacher is at the studio and nobody comes, $100. (Was 200/250/300.)
-- Classes already recorded keep the pay they were recorded with.
DELETE FROM pay_tiers;
INSERT INTO pay_tiers (min_people, rate_cents) VALUES (0, 10000), (1, 20000);
