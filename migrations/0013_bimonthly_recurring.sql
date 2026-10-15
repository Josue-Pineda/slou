-- Some fixed costs come every N months (electricity: every 2). cycle_from is a
-- month the bill is due; it is due again every every_months after (and before).
ALTER TABLE recurring_expenses ADD COLUMN every_months INTEGER NOT NULL DEFAULT 1 CHECK (every_months BETWEEN 1 AND 12);
ALTER TABLE recurring_expenses ADD COLUMN cycle_from TEXT;

UPDATE recurring_expenses SET every_months = 2, cycle_from = '2026-10' WHERE id = 'rec-luz';
