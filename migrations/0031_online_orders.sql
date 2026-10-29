-- Online package purchases through Stripe Checkout (29-oct-2026).

-- Sales paid online are a fourth payment method. SQLite cannot change a CHECK
-- in place, so the table is rebuilt; deferring foreign keys lets the rows that
-- point at sales (items, stamps, stock, packages, changes) survive the swap.
PRAGMA defer_foreign_keys = on;
CREATE TABLE sales_new (
  id              TEXT PRIMARY KEY,
  customer_id     TEXT REFERENCES users (id),
  staff_id        TEXT NOT NULL REFERENCES users (id), -- online: the customer herself
  payment_method  TEXT NOT NULL CHECK (payment_method IN ('card', 'cash', 'free', 'stripe')),
  total_cents     INTEGER NOT NULL CHECK (total_cents >= 0),
  created_at      TEXT NOT NULL,
  voided_at       TEXT,
  voided_by       TEXT REFERENCES users (id),
  void_reason     TEXT
);
INSERT INTO sales_new (id, customer_id, staff_id, payment_method, total_cents, created_at, voided_at, voided_by, void_reason)
  SELECT id, customer_id, staff_id, payment_method, total_cents, created_at, voided_at, voided_by, void_reason FROM sales;
DROP TABLE sales;
ALTER TABLE sales_new RENAME TO sales;
CREATE INDEX idx_sales_created ON sales (created_at);
CREATE INDEX idx_sales_customer ON sales (customer_id, created_at);
PRAGMA defer_foreign_keys = off;

-- Which packages a client can buy on her own, from the app or the website.
ALTER TABLE products ADD COLUMN sell_online INTEGER NOT NULL DEFAULT 0;

-- One row per Checkout session. The session id is the key, so a webhook that
-- Stripe delivers twice finds the order already paid and records nothing more.
CREATE TABLE online_orders (
  id                 TEXT PRIMARY KEY,               -- Stripe checkout.session.id
  user_id            TEXT NOT NULL REFERENCES users (id),
  product_id         TEXT NOT NULL REFERENCES products (id),
  amount_cents       INTEGER NOT NULL CHECK (amount_cents > 0),
  status             TEXT NOT NULL CHECK (status IN ('open', 'pending', 'paid', 'expired', 'failed', 'refunded')),
  payment_intent     TEXT,
  fee_cents          INTEGER,                        -- Stripe's fee, VAT included
  sale_id            TEXT REFERENCES sales (id),
  created_at         TEXT NOT NULL,
  paid_at            TEXT,
  refunded_at        TEXT
);
CREATE INDEX idx_online_orders_user ON online_orders (user_id, status);
CREATE INDEX idx_online_orders_sale ON online_orders (sale_id) WHERE sale_id IS NOT NULL;
CREATE INDEX idx_online_orders_intent ON online_orders (payment_intent) WHERE payment_intent IS NOT NULL;
