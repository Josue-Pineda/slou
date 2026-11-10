-- Orders paid in Fitune (its website through Stripe, and its point of sale at the
-- front desk), read nightly by the Chrome extension from Fitune's admin. Fitune is
-- the source: each sync replaces the orders of the dates it read. Their monthly
-- sums become two income entries of the Fitune source (web and front desk), so
-- every finance view counts them like any recorded income.
CREATE TABLE fitune_sales (
  id              TEXT PRIMARY KEY,          -- Fitune's invoice id
  order_number    INTEGER,
  paid_at         TEXT NOT NULL,             -- UTC, as Fitune sends it
  paid_on         TEXT NOT NULL,             -- the studio's date
  channel         TEXT NOT NULL CHECK (channel IN ('web', 'pos')),
  method          TEXT,                      -- card, cash, bank_transfer, free_forgiven (courtesy)
  status          TEXT NOT NULL,             -- paid, refunded, …
  amount_cents    INTEGER NOT NULL CHECK (amount_cents >= 0),
  discount_cents  INTEGER NOT NULL DEFAULT 0,
  product         TEXT,                      -- the package, when the order is one
  customer        TEXT,
  email           TEXT,
  seller          TEXT,
  synced_at       TEXT NOT NULL
);
CREATE INDEX idx_fitune_sales_paid_on ON fitune_sales (paid_on);
