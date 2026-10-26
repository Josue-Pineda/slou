-- The plan for one specific day, on top of the weekly timetable:
--  'override': another teacher gives a timetable slot that day (saved before the class);
--  'extra':    a class added only for that day (time + teacher), recorded like any slot.
CREATE TABLE class_day_plan (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('override', 'extra')),
  class_date   TEXT NOT NULL,              -- YYYY-MM-DD
  schedule_id  TEXT REFERENCES class_schedule (id),
  class_time   TEXT,                       -- HH:MM (extras)
  teacher_id   TEXT NOT NULL REFERENCES teachers (id),
  source_id    TEXT REFERENCES income_sources (id),
  created_by   TEXT NOT NULL REFERENCES users (id),
  created_at   TEXT NOT NULL,
  voided_at    TEXT
);
CREATE UNIQUE INDEX idx_day_plan_override ON class_day_plan (schedule_id, class_date)
  WHERE kind = 'override' AND voided_at IS NULL;
CREATE INDEX idx_day_plan_date ON class_day_plan (class_date);

-- A recorded extra class points at its day-plan row (one live record each).
ALTER TABLE teacher_classes ADD COLUMN day_plan_id TEXT REFERENCES class_day_plan (id);
CREATE UNIQUE INDEX idx_classes_day_plan ON teacher_classes (day_plan_id)
  WHERE day_plan_id IS NOT NULL AND voided_at IS NULL;

-- Teachers are paid at the end of each week (Mon–Sun): a payment says which week it settles.
ALTER TABLE teacher_payments ADD COLUMN week_start TEXT;
UPDATE teacher_payments SET week_start = date(paid_on, '-' || ((CAST(strftime('%w', paid_on) AS INTEGER) + 6) % 7) || ' days');
