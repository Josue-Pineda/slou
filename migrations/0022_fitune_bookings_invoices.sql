-- Bookings brought over from Fitune before the switch: the same Fitune key the
-- visit import uses, so a re-import updates instead of duplicating.
ALTER TABLE bookings ADD COLUMN source TEXT NOT NULL DEFAULT 'slou';
ALTER TABLE bookings ADD COLUMN external_id TEXT;
CREATE UNIQUE INDEX idx_bookings_external ON bookings (external_id) WHERE external_id IS NOT NULL;

-- How the class was paid in Fitune ("Fitpass", "8 Clases"…): which platform
-- each client comes through, and visits per platform to check platform income.
ALTER TABLE client_visits ADD COLUMN payment TEXT;
-- Platform a visit belongs to; NULL = a studio package or membership.
ALTER TABLE client_visits ADD COLUMN platform TEXT;
CREATE INDEX idx_visits_platform ON client_visits (platform, class_date) WHERE platform IS NOT NULL;

-- Invoices (CFDI) the studio issues: recorded here once issued in the SAT portal
-- or a PAC, with the taxes worked out the RESICO way.
--   kind 'moral'   a company (platforms, Koltin): withholds ISR 1.25 % and 2/3 of the VAT
--   kind 'general' a person or the monthly global invoice: no withholding
CREATE TABLE invoices (
  id              TEXT PRIMARY KEY,
  issued_on       TEXT NOT NULL,               -- YYYY-MM-DD
  period          TEXT NOT NULL,               -- YYYY-MM the income belongs to
  customer        TEXT NOT NULL,               -- who it is made out to
  rfc             TEXT,
  kind            TEXT NOT NULL CHECK (kind IN ('moral', 'general')),
  source_id       TEXT REFERENCES income_sources (id),   -- the platform it bills, if any
  concept         TEXT,
  subtotal_cents  INTEGER NOT NULL CHECK (subtotal_cents > 0),
  -- Rates frozen when the invoice is recorded, in parts per million (160000 = 16 %).
  vat_ppm         INTEGER NOT NULL,
  isr_ret_ppm     INTEGER NOT NULL,           -- 12500 = 1.25 %
  vat_ret_ppm     INTEGER NOT NULL,           -- 106667 = 10.6667 %, two thirds of 16 %
  uuid            TEXT,                        -- folio fiscal, once stamped
  paid_on         TEXT,
  note            TEXT,
  created_by      TEXT NOT NULL REFERENCES users (id),
  created_at      TEXT NOT NULL,
  voided_at       TEXT
);
CREATE INDEX idx_invoices_period ON invoices (period) WHERE voided_at IS NULL;
