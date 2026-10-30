-- Catalogs for what used to be free text: the expense category and the account
-- money left from ("SLOU", "Montse"). Expenses and teacher payments keep the
-- name (every existing query and the iOS app read it) and gain the catalog id,
-- so spending can be grouped and filtered by category or account without
-- string matching. Names are unique ignoring case.

CREATE TABLE expense_categories (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at  TEXT NOT NULL
);

CREATE TABLE money_accounts (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at  TEXT NOT NULL
);

ALTER TABLE expenses ADD COLUMN category_id TEXT REFERENCES expense_categories (id);
ALTER TABLE expenses ADD COLUMN account_id TEXT REFERENCES money_accounts (id);
ALTER TABLE teacher_payments ADD COLUMN account_id TEXT REFERENCES money_accounts (id);
-- The category a fixed cost's monthly rows are booked under (NULL = "Gastos fijos").
ALTER TABLE recurring_expenses ADD COLUMN category_id TEXT REFERENCES expense_categories (id);

-- Seed: the categories the web form used to offer, then every name already used.
INSERT INTO expense_categories (id, name, created_at) VALUES
  ('cat-fijos',         'Gastos fijos',  '2026-10-29T00:00:00.000Z'),
  ('cat-tienda',        'Tienda',        '2026-10-29T00:00:00.000Z'),
  ('cat-limpieza',      'Limpieza',      '2026-10-29T00:00:00.000Z'),
  ('cat-decoracion',    'Decoración',    '2026-10-29T00:00:00.000Z'),
  ('cat-mantenimiento', 'Mantenimiento', '2026-10-29T00:00:00.000Z'),
  ('cat-publicidad',    'Publicidad',    '2026-10-29T00:00:00.000Z'),
  ('cat-otros',         'Otros',         '2026-10-29T00:00:00.000Z');
INSERT OR IGNORE INTO expense_categories (id, name, created_at)
  SELECT lower(hex(randomblob(16))), category, MIN(created_at) FROM expenses GROUP BY category COLLATE NOCASE;

INSERT INTO money_accounts (id, name, created_at) VALUES ('acc-slou', 'SLOU', '2026-10-29T00:00:00.000Z');
INSERT OR IGNORE INTO money_accounts (id, name, created_at)
  SELECT lower(hex(randomblob(16))), paid_from, MIN(created_at) FROM (
    SELECT paid_from, created_at FROM expenses UNION ALL SELECT paid_from, created_at FROM teacher_payments
  ) GROUP BY paid_from COLLATE NOCASE;

UPDATE expenses SET
  category_id = (SELECT c.id FROM expense_categories c WHERE c.name = expenses.category),
  account_id  = (SELECT a.id FROM money_accounts a WHERE a.name = expenses.paid_from);
UPDATE teacher_payments SET account_id = (SELECT a.id FROM money_accounts a WHERE a.name = teacher_payments.paid_from);

CREATE INDEX idx_expenses_category ON expenses (category_id, period);
CREATE INDEX idx_expenses_account ON expenses (account_id, period);
CREATE INDEX idx_teacher_payments_account ON teacher_payments (account_id, paid_on);

-- Any insert that only carries the names (automatic fixed costs, Stripe fees,
-- imports) still lands in the catalogs and gets its ids.
CREATE TRIGGER expenses_catalog AFTER INSERT ON expenses
WHEN NEW.category_id IS NULL OR NEW.account_id IS NULL
BEGIN
  INSERT OR IGNORE INTO expense_categories (id, name, created_at) VALUES (lower(hex(randomblob(16))), NEW.category, NEW.created_at);
  INSERT OR IGNORE INTO money_accounts (id, name, created_at) VALUES (lower(hex(randomblob(16))), NEW.paid_from, NEW.created_at);
  UPDATE expenses SET
    category_id = COALESCE(category_id, (SELECT c.id FROM expense_categories c WHERE c.name = NEW.category)),
    account_id  = COALESCE(account_id, (SELECT a.id FROM money_accounts a WHERE a.name = NEW.paid_from))
  WHERE id = NEW.id;
END;

CREATE TRIGGER teacher_payments_catalog AFTER INSERT ON teacher_payments
WHEN NEW.account_id IS NULL
BEGIN
  INSERT OR IGNORE INTO money_accounts (id, name, created_at) VALUES (lower(hex(randomblob(16))), NEW.paid_from, NEW.created_at);
  UPDATE teacher_payments SET account_id = (SELECT a.id FROM money_accounts a WHERE a.name = NEW.paid_from) WHERE id = NEW.id;
END;
