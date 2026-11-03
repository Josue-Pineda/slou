-- Retain previous catalog names so installed clients and automatic imports
-- resolve to the same stable entry after an administrator renames it.
CREATE TABLE catalog_aliases (
  catalog TEXT NOT NULL CHECK (catalog IN ('expense_categories', 'money_accounts')),
  name TEXT NOT NULL COLLATE NOCASE,
  entry_id TEXT NOT NULL,
  PRIMARY KEY (catalog, name)
);
DROP TRIGGER expenses_catalog;
DROP TRIGGER teacher_payments_catalog;
CREATE TRIGGER expenses_catalog AFTER INSERT ON expenses
BEGIN
  INSERT OR IGNORE INTO expense_categories (id, name, created_at) SELECT lower(hex(randomblob(16))), NEW.category, NEW.created_at WHERE NEW.category_id IS NULL AND NOT EXISTS (SELECT 1 FROM catalog_aliases WHERE catalog = 'expense_categories' AND name = NEW.category);
  UPDATE expenses SET category_id = COALESCE(NEW.category_id, (SELECT entry_id FROM catalog_aliases WHERE catalog = 'expense_categories' AND name = NEW.category), (SELECT id FROM expense_categories WHERE name = NEW.category)) WHERE id = NEW.id;
  UPDATE expenses SET category = (SELECT name FROM expense_categories WHERE id = expenses.category_id) WHERE id = NEW.id;
  INSERT OR IGNORE INTO money_accounts (id, name, created_at) SELECT lower(hex(randomblob(16))), NEW.paid_from, NEW.created_at WHERE NEW.account_id IS NULL AND NOT EXISTS (SELECT 1 FROM catalog_aliases WHERE catalog = 'money_accounts' AND name = NEW.paid_from);
  UPDATE expenses SET account_id = COALESCE(NEW.account_id, (SELECT entry_id FROM catalog_aliases WHERE catalog = 'money_accounts' AND name = NEW.paid_from), (SELECT id FROM money_accounts WHERE name = NEW.paid_from)) WHERE id = NEW.id;
  UPDATE expenses SET paid_from = (SELECT name FROM money_accounts WHERE id = expenses.account_id) WHERE id = NEW.id;
END;
CREATE TRIGGER teacher_payments_catalog AFTER INSERT ON teacher_payments
BEGIN
  INSERT OR IGNORE INTO money_accounts (id, name, created_at) SELECT lower(hex(randomblob(16))), NEW.paid_from, NEW.created_at WHERE NEW.account_id IS NULL AND NOT EXISTS (SELECT 1 FROM catalog_aliases WHERE catalog = 'money_accounts' AND name = NEW.paid_from);
  UPDATE teacher_payments SET account_id = COALESCE(NEW.account_id, (SELECT entry_id FROM catalog_aliases WHERE catalog = 'money_accounts' AND name = NEW.paid_from), (SELECT id FROM money_accounts WHERE name = NEW.paid_from)) WHERE id = NEW.id;
  UPDATE teacher_payments SET paid_from = (SELECT name FROM money_accounts WHERE id = teacher_payments.account_id) WHERE id = NEW.id;
END;
CREATE TRIGGER expense_categories_alias_insert BEFORE INSERT ON expense_categories
WHEN EXISTS (SELECT 1 FROM catalog_aliases WHERE catalog = 'expense_categories' AND name = NEW.name AND entry_id != NEW.id)
BEGIN SELECT RAISE(ABORT, 'UNIQUE catalog alias'); END;
CREATE TRIGGER expense_categories_alias_update BEFORE UPDATE OF name ON expense_categories
WHEN EXISTS (SELECT 1 FROM catalog_aliases WHERE catalog = 'expense_categories' AND name = NEW.name AND entry_id != NEW.id)
BEGIN SELECT RAISE(ABORT, 'UNIQUE catalog alias'); END;
CREATE TRIGGER money_accounts_alias_insert BEFORE INSERT ON money_accounts
WHEN EXISTS (SELECT 1 FROM catalog_aliases WHERE catalog = 'money_accounts' AND name = NEW.name AND entry_id != NEW.id)
BEGIN SELECT RAISE(ABORT, 'UNIQUE catalog alias'); END;
CREATE TRIGGER money_accounts_alias_update BEFORE UPDATE OF name ON money_accounts
WHEN EXISTS (SELECT 1 FROM catalog_aliases WHERE catalog = 'money_accounts' AND name = NEW.name AND entry_id != NEW.id)
BEGIN SELECT RAISE(ABORT, 'UNIQUE catalog alias'); END;
