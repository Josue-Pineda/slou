-- Studio bookkeeping that used to live in the "Pagos maestras" spreadsheet:
-- teachers and what they earn per class, payments to them, platform income,
-- other income, and fixed and variable expenses. Admin-only.
-- Money is in cents. Dates are the studio's local calendar day (YYYY-MM-DD).
-- Rows are never deleted: a mistake is voided (voided_at), so a closed month
-- can always be explained.

-- How a teacher earns:
--   per_class_tiered  the studio-wide table below, by how many people came
--   per_class_flat    the same amount for every class (rate_cents)
--   weekly_fixed      a fixed amount per week with at least one class (rate_cents)
CREATE TABLE teachers (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pay_scheme  TEXT NOT NULL CHECK (pay_scheme IN ('per_class_tiered', 'per_class_flat', 'weekly_fixed')),
  rate_cents  INTEGER,
  active      INTEGER NOT NULL DEFAULT 1,
  -- The balance owed to her counts classes and payments from this day on.
  -- History before it (imported from the spreadsheet) only feeds the statement.
  balance_from TEXT NOT NULL,
  created_by  TEXT NOT NULL REFERENCES users (id),
  created_at  TEXT NOT NULL
);

-- Pay per class by attendance: the row with the highest min_people <= people applies.
-- Seeded with the spreadsheet's rule: 0 people $200, 1-3 $250, 4 or more $300.
CREATE TABLE pay_tiers (
  min_people  INTEGER PRIMARY KEY CHECK (min_people >= 0),
  rate_cents  INTEGER NOT NULL CHECK (rate_cents >= 0)
);
INSERT INTO pay_tiers (min_people, rate_cents) VALUES (0, 20000), (1, 25000), (4, 30000);

-- One row per class taught. pay_cents is computed when it is recorded and then
-- frozen, like a sale line keeps its price: changing a teacher's rate later
-- does not rewrite what she already earned.
CREATE TABLE teacher_classes (
  id          TEXT PRIMARY KEY,
  teacher_id  TEXT NOT NULL REFERENCES teachers (id),
  class_date  TEXT NOT NULL,
  class_time  TEXT,
  people      INTEGER CHECK (people >= 0),
  pay_cents   INTEGER NOT NULL CHECK (pay_cents >= 0),
  note        TEXT,
  created_by  TEXT NOT NULL REFERENCES users (id),
  created_at  TEXT NOT NULL,
  voided_at   TEXT
);
CREATE INDEX idx_teacher_classes ON teacher_classes (teacher_id, class_date);
CREATE INDEX idx_teacher_classes_date ON teacher_classes (class_date);

-- Money actually handed to a teacher. paid_from is the account or person the
-- money came out of ("SLOU", or a partner who paid out of pocket).
CREATE TABLE teacher_payments (
  id          TEXT PRIMARY KEY,
  teacher_id  TEXT NOT NULL REFERENCES teachers (id),
  paid_on     TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  method      TEXT NOT NULL CHECK (method IN ('cash', 'transfer')),
  paid_from   TEXT NOT NULL,
  note        TEXT,
  created_by  TEXT NOT NULL REFERENCES users (id),
  created_at  TEXT NOT NULL,
  voided_at   TEXT
);
CREATE INDEX idx_teacher_payments ON teacher_payments (teacher_id, paid_on);
CREATE INDEX idx_teacher_payments_date ON teacher_payments (paid_on);

-- Where income comes from besides the counter: class platforms (Fitpass,
-- TotalPass, Wellhub, Fitune, Koltin) and anything else (a private class).
-- visit_rate_cents lets reception type visits and get the amount (Fitpass: 18 x $80).
CREATE TABLE income_sources (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind              TEXT NOT NULL CHECK (kind IN ('platform', 'other')),
  visit_rate_cents  INTEGER,
  active            INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL
);

-- Platforms pay for a month, often after it ends, so each row says which
-- month it belongs to (period) as well as the day the money arrived.
CREATE TABLE income_entries (
  id            TEXT PRIMARY KEY,
  source_id     TEXT NOT NULL REFERENCES income_sources (id),
  period        TEXT NOT NULL,          -- YYYY-MM the income belongs to
  received_on   TEXT,
  amount_cents  INTEGER NOT NULL CHECK (amount_cents >= 0),
  visits        INTEGER CHECK (visits >= 0),
  note          TEXT,
  created_by    TEXT NOT NULL REFERENCES users (id),
  created_at    TEXT NOT NULL,
  voided_at     TEXT
);
CREATE INDEX idx_income_period ON income_entries (period, source_id);

-- Fixed costs that come back every month (rent, power, phone, subscriptions).
-- The month view lists them as a checklist: paid or still pending.
CREATE TABLE recurring_expenses (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL UNIQUE COLLATE NOCASE,
  expected_cents        INTEGER,
  active                INTEGER NOT NULL DEFAULT 1,
  created_at            TEXT NOT NULL
);

-- Every expense. Fixed ones point at their recurring_expenses row; variable
-- ones (smoothie supplies, store stock, cleaning, decoration) carry a category.
CREATE TABLE expenses (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('fixed', 'variable')),
  recurring_id  TEXT REFERENCES recurring_expenses (id),
  category      TEXT NOT NULL,
  concept       TEXT NOT NULL,
  period        TEXT NOT NULL,          -- YYYY-MM it is charged to
  spent_on      TEXT,
  amount_cents  INTEGER NOT NULL CHECK (amount_cents > 0),
  paid_from     TEXT NOT NULL,
  note          TEXT,
  created_by    TEXT NOT NULL REFERENCES users (id),
  created_at    TEXT NOT NULL,
  voided_at     TEXT
);
CREATE INDEX idx_expenses_period ON expenses (period, kind);

-- Sources and recurring costs seen in the spreadsheet.
INSERT INTO income_sources (id, name, kind, visit_rate_cents, created_at) VALUES
  ('src-fitpass',   'Fitpass',   'platform', 8000, '2026-10-15T00:00:00.000Z'),
  ('src-totalpass', 'TotalPass', 'platform', NULL, '2026-10-15T00:00:00.000Z'),
  ('src-wellhub',   'Wellhub',   'platform', NULL, '2026-10-15T00:00:00.000Z'),
  ('src-fitune',    'Fitune',    'platform', NULL, '2026-10-15T00:00:00.000Z'),
  ('src-koltin',    'Koltin',    'platform', NULL, '2026-10-15T00:00:00.000Z'),
  ('src-private',   'Clase privada', 'other', NULL, '2026-10-15T00:00:00.000Z');

INSERT INTO recurring_expenses (id, name, expected_cents, created_at) VALUES
  ('rec-renta',    'Renta',             NULL, '2026-10-15T00:00:00.000Z'),
  ('rec-luz',      'Luz',               NULL, '2026-10-15T00:00:00.000Z'),
  ('rec-telefono', 'Teléfono',          NULL, '2026-10-15T00:00:00.000Z'),
  ('rec-fitune',   'Suscripción Fitune', NULL, '2026-10-15T00:00:00.000Z');
