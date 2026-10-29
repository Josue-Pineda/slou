-- Payroll flexibility. A class can pay a specific amount set by hand instead of
-- the tiers or the flat rate (pay_custom = 1 keeps it from being recomputed and
-- tells the board why). A teacher can also be owed money that is not a class:
-- a bonus, extra work, or the difference when she was paid more than her classes.

ALTER TABLE teacher_classes ADD COLUMN pay_custom INTEGER NOT NULL DEFAULT 0;

CREATE TABLE teacher_extras (
  id            TEXT PRIMARY KEY,
  teacher_id    TEXT NOT NULL REFERENCES teachers (id),
  extra_date    TEXT NOT NULL,
  amount_cents  INTEGER NOT NULL CHECK (amount_cents > 0),
  concept       TEXT NOT NULL,
  created_by    TEXT NOT NULL REFERENCES users (id),
  created_at    TEXT NOT NULL,
  voided_at     TEXT
);
CREATE INDEX idx_teacher_extras ON teacher_extras (teacher_id, extra_date);
