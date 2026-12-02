-- Store the default payment account for each recurring/automatic fixed expense
-- so scheduled monthly charges do not inherit a stale historical account.
ALTER TABLE recurring_expenses ADD COLUMN account_id TEXT REFERENCES money_accounts (id);

UPDATE recurring_expenses
SET account_id = COALESCE(
  (SELECT e.account_id FROM expenses e
   WHERE e.recurring_id = recurring_expenses.id AND e.voided_at IS NULL AND e.account_id IS NOT NULL
     AND (e.spent_on IS NOT NULL OR COALESCE(e.note, '') <> 'Automático')
   ORDER BY e.period DESC, e.created_at DESC LIMIT 1),
  (SELECT e.account_id FROM expenses e
   WHERE e.recurring_id = recurring_expenses.id AND e.voided_at IS NULL AND e.account_id IS NOT NULL
   ORDER BY e.period DESC, e.created_at DESC LIMIT 1),
  'acc-slou'
);
