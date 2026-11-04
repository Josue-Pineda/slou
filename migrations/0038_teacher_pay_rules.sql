-- Attendance pay can vary by teacher and effective date. Recorded classes
-- keep their original pay_cents; changing a rule never rewrites history.
CREATE TABLE teacher_pay_rules (
  teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  starts_on TEXT NOT NULL,
  tiers_json TEXT CHECK (tiers_json IS NULL OR json_valid(tiers_json)),
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (teacher_id, starts_on)
);
