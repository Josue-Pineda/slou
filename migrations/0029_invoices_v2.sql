-- Facturas v2: who the studio invoices (with the data the SAT portal asks for),
-- the issuer's own data, the income entry an invoice was collected into, and
-- the VAT on the studio's own invoiced expenses (creditable VAT).

CREATE TABLE tax_customers (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,                 -- razón social, as on the CFDI
  rfc          TEXT,
  kind         TEXT NOT NULL CHECK (kind IN ('moral', 'general')),
  retains_vat  INTEGER NOT NULL DEFAULT 0,    -- withholds two thirds of the VAT
  regime       TEXT,                          -- régimen fiscal del receptor (601, 616...)
  zip          TEXT,                          -- código postal del receptor
  cfdi_use     TEXT,                          -- G03, S01...
  product_key  TEXT,                          -- clave de producto o servicio
  unit_key     TEXT,                          -- clave de unidad
  concept      TEXT,                          -- default description; {mes} becomes the month
  source_id    TEXT REFERENCES income_sources (id),
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL
);

-- Retentions follow LISR 113-J (1.25 % ISR, every company) and LIVA 1o.-A +
-- RLIVA 3 (VAT only for independent personal services; Fitpass withholds it
-- anyway, as seen on its CFDIs; TotalPass and Koltin do not).
INSERT INTO tax_customers (id, name, rfc, kind, retains_vat, regime, zip, cfdi_use, product_key, unit_key, concept, source_id, created_at) VALUES
  ('txc-koltin',    'APLICACIONES GERONTOLOGICAS', 'AGE180417PU1', 'moral', 0, '601', '06700', 'G03', '91101504', 'E48', 'SLOU-{mes}', 'src-koltin', '2026-10-28T00:00:00.000Z'),
  ('txc-fitpass',   'FITPASS',   'FIT151125976', 'moral', 1, NULL, NULL, 'G03', '91101504', 'E48', 'Servicios de clases de pilates {mes}', 'src-fitpass', '2026-10-28T00:00:00.000Z'),
  ('txc-totalpass', 'TOTAL PASS', 'TPA1806208Q6', 'moral', 0, NULL, NULL, 'G03', '91101504', 'E48', 'Servicios de clases de pilates {mes}', 'src-totalpass', '2026-10-28T00:00:00.000Z'),
  ('txc-wellhub',   'Wellhub',   NULL, 'moral', 1, NULL, NULL, 'G03', '91101504', 'E48', 'Servicios de clases de pilates {mes}', 'src-wellhub', '2026-10-28T00:00:00.000Z'),
  -- Factura global (counter sales): the SAT's generic RFC, receiver ZIP = the issuer's.
  ('txc-publico',   'PUBLICO EN GENERAL', 'XAXX010101000', 'general', 0, '616', NULL, 'S01', '01010101', 'ACT', 'Venta', NULL, '2026-10-28T00:00:00.000Z');

ALTER TABLE invoices ADD COLUMN customer_id TEXT REFERENCES tax_customers (id);
ALTER TABLE invoices ADD COLUMN income_entry_id TEXT REFERENCES income_entries (id);
UPDATE invoices SET customer_id = (SELECT t.id FROM tax_customers t WHERE t.rfc = invoices.rfc) WHERE rfc IS NOT NULL;
CREATE INDEX idx_invoices_paid ON invoices (paid_on) WHERE voided_at IS NULL;

-- VAT shown on the expense's own invoice; NULL = no invoice (not creditable).
ALTER TABLE expenses ADD COLUMN vat_cents INTEGER CHECK (vat_cents >= 0);

-- The issuer, printed on the SAT capture sheet.
INSERT INTO studio_settings (key, value) VALUES
  ('tax_issuer', '{"name":"MONTSERRATT XIADANI GARCIA ALVAREZ","rfc":"GAAM990830NX1","regime":"626","zip":"16050"}');
