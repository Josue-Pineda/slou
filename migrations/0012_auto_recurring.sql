-- Fixed costs whose amount never changes (Fitune, internet/phone) are booked
-- by the app itself every month from auto_from on; NULL = registered by hand
-- (rent, electricity). A booked month is never re-created, even if voided.
ALTER TABLE recurring_expenses ADD COLUMN auto_from TEXT;

UPDATE recurring_expenses SET expected_cents = 130000, auto_from = '2026-10' WHERE id = 'rec-fitune';
UPDATE recurring_expenses SET name = 'Internet y teléfono', expected_cents = 53500, auto_from = '2026-10' WHERE id = 'rec-telefono';
