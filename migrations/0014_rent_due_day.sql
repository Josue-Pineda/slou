-- Day of the month a fixed cost must be paid by (rent: the 10th). An automatic
-- month booked by the app has spent_on NULL until someone confirms it was paid.
ALTER TABLE recurring_expenses ADD COLUMN due_day INTEGER CHECK (due_day BETWEEN 1 AND 31);

-- From November 2026 the rent is fixed at 22,480.80, due on the 10th.
UPDATE recurring_expenses SET expected_cents = 2248080, auto_from = '2026-11', due_day = 10 WHERE id = 'rec-renta';
