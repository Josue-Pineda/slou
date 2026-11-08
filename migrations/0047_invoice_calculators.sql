-- Finanzas -> Facturas: one calculator per platform instead of a generic one.
-- tax_customers.calculator says how the invoice amount is worked out:
--   classes    classes given x the class rate = subtotal (Koltin)
--   visits     visits x the visit rate, VAT included (Fitpass: 243 x $80 = 19,440)
--   totalpass  TotalPass's emailed "Total visitas con comisión", split its way
--   pending    rules not known yet (Wellhub): no calculation
--   NULL       a free amount (public, other customers)
-- It replaces amount_basis (0046), which only fed the generic calculator.
ALTER TABLE tax_customers ADD COLUMN calculator TEXT CHECK (calculator IN ('classes', 'visits', 'totalpass', 'pending'));
UPDATE tax_customers SET calculator = 'classes' WHERE source_id = 'src-koltin';
UPDATE tax_customers SET calculator = 'visits' WHERE source_id = 'src-fitpass';
UPDATE tax_customers SET calculator = 'totalpass' WHERE source_id = 'src-totalpass';
UPDATE tax_customers SET calculator = 'pending' WHERE source_id = 'src-wellhub';
ALTER TABLE tax_customers DROP COLUMN amount_basis;

-- Payment method on the CFDI. PUE = paid when issued (forma 03); PPD = paid
-- later (forma 99 "Por definir"), and once collected it needs a CFDI de pago
-- (complemento) that cites the invoice (CFF 29-A fr. VII). Koltin pays later.
ALTER TABLE tax_customers ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'PUE' CHECK (payment_method IN ('PUE', 'PPD'));
UPDATE tax_customers SET payment_method = 'PPD' WHERE source_id = 'src-koltin';
-- Existing invoices stay PUE: they were stamped that way.
ALTER TABLE invoices ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'PUE' CHECK (payment_method IN ('PUE', 'PPD'));
ALTER TABLE invoices ADD COLUMN payment_uuid TEXT;   -- folio fiscal of the CFDI de pago

-- Fitpass as on its CFDI folio 18 (July 2026).
UPDATE tax_customers SET regime = '601', zip = '11000', product_key = '91101504', concept = 'FITPASS' WHERE id = 'txc-fitpass';
