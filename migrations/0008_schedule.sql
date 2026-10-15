-- The weekly class timetable. Reception confirms each slot with the head
-- count instead of typing teacher, day and time every time.
-- Additive only, so it can run before the code that uses it.

CREATE TABLE class_schedule (
  id          TEXT PRIMARY KEY,
  teacher_id  TEXT NOT NULL REFERENCES teachers (id),
  weekday     INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),  -- 1 = Monday … 7 = Sunday
  class_time  TEXT NOT NULL,                                      -- HH:MM, 24 h
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_schedule_day ON class_schedule (weekday, class_time);

-- A recorded class remembers the slot it came from (NULL = an extra class).
-- One live record per slot and day, so a double tap on the iPad cannot pay twice.
ALTER TABLE teacher_classes ADD COLUMN schedule_id TEXT REFERENCES class_schedule (id);
CREATE UNIQUE INDEX idx_classes_slot_day ON teacher_classes (schedule_id, class_date)
  WHERE schedule_id IS NOT NULL AND voided_at IS NULL;
