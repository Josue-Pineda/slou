-- What each way of charging a card costs, so card sales carry their net: the
-- bank's terminal at the front desk and Stripe (Fitune Pay) online. A fixed
-- rate per charge (before VAT) plus a fixed amount per charge, plus VAT on both.
-- The terminal's comes from the BBVA statement (2.5 % + VAT on debit and
-- credit); each pasted statement only checks it. NULL rate: not known yet, no
-- fee is taken.
CREATE TABLE payment_fee_rates (
  id          TEXT PRIMARY KEY,               -- 'terminal' | 'stripe'
  label       TEXT NOT NULL,
  rate_ppm    INTEGER CHECK (rate_ppm BETWEEN 0 AND 200000),
  fixed_cents INTEGER NOT NULL DEFAULT 0 CHECK (fixed_cents >= 0),
  vat_ppm     INTEGER NOT NULL DEFAULT 160000,
  source      TEXT,                           -- where the rate was read
  updated_at  TEXT NOT NULL
);
INSERT INTO payment_fee_rates (id, label, rate_ppm, fixed_cents, vat_ppm, source, updated_at) VALUES
  ('terminal', 'Terminal BBVA', 25000, 0, 160000, 'Estado de cuenta BBVA de octubre de 2026: 2.5 % + IVA en débito y crédito', '2026-11-18T00:00:00.000Z'),
  ('stripe', 'Stripe (Fitune Pay)', NULL, 0, 160000, NULL, '2026-11-18T00:00:00.000Z');

-- The day of the month, at the latest, a platform pays the month before (the
-- platforms pay a calendar month in arrears). Seeded from the deposits in the
-- bank: Fitpass 7 and 9, TotalPass 6 and 11, Koltin 14 and 12, Wellhub 15 and 17.
ALTER TABLE income_sources ADD COLUMN pay_day INTEGER CHECK (pay_day BETWEEN 1 AND 28);
UPDATE income_sources SET pay_day = 9 WHERE id = 'src-fitpass';
UPDATE income_sources SET pay_day = 11 WHERE id = 'src-totalpass';
UPDATE income_sources SET pay_day = 14 WHERE id = 'src-koltin';
UPDATE income_sources SET pay_day = 17 WHERE id = 'src-wellhub';

-- The day the studio's cash cycle starts (Finanzas → Flujo de caja): the day
-- after the last platform pays, so a cycle holds a whole month's payments.
INSERT OR IGNORE INTO studio_settings (key, value) VALUES ('cash_cycle_day', '18');
