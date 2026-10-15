-- Some classes belong to a client that pays the studio per class (Koltin:
-- $1,500 per class, billed monthly; its members attend only those classes).
-- The timetable slot says which client it is for, and a recorded class keeps
-- it, so attendance, cost per student and the client's margin can be split.
-- Additive only, so it can run before the code that uses it.
ALTER TABLE income_sources ADD COLUMN class_rate_cents INTEGER;   -- paid per class given
ALTER TABLE class_schedule ADD COLUMN source_id TEXT REFERENCES income_sources (id);
ALTER TABLE teacher_classes ADD COLUMN source_id TEXT REFERENCES income_sources (id);
UPDATE income_sources SET class_rate_cents = 150000 WHERE id = 'src-koltin';
