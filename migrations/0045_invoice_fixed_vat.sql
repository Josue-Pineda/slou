-- TotalPass pays from its own calculator: it emails the amount with VAT ("Total
-- visitas con comisión") and takes VAT as that amount minus amount / 1.16, which
-- can be a cent off subtotal × 16 %. The invoice keeps their VAT so the CFDI and
-- the deposit match theirs. NULL = subtotal × vat_ppm, as before.
ALTER TABLE invoices ADD COLUMN vat_cents INTEGER CHECK (vat_cents >= 0);
