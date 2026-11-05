-- How each customer hands the studio the amount to invoice, so the calculator
-- and a new invoice start from the right figure:
--   subtotal   the amount before VAT (Koltin: classes x rate)
--   deposit    what they deposited, after withholdings
--   with_vat   a price with VAT included (counter sales, global invoice)
--   totalpass  TotalPass's emailed "Total visitas con comisión", split its way
ALTER TABLE tax_customers ADD COLUMN amount_basis TEXT NOT NULL DEFAULT 'subtotal'
  CHECK (amount_basis IN ('subtotal', 'deposit', 'with_vat', 'totalpass'));
UPDATE tax_customers SET amount_basis = 'totalpass' WHERE id = 'txc-totalpass';
UPDATE tax_customers SET amount_basis = 'with_vat' WHERE id = 'txc-publico';
