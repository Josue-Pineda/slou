-- Reception manages the catalog too, so every change must be traceable.
-- Additive only: safe to apply before the new code goes live.

-- Free-text grouping for the shop ("Accesorios", "Ropa", ...). Behaviour still
-- comes from `category`: smoothies earn stamps, shop items are counted.
ALTER TABLE products ADD COLUMN group_name TEXT;
-- Optional unit cost, for margin and inventory value.
ALTER TABLE products ADD COLUMN cost_cents INTEGER CHECK (cost_cents IS NULL OR cost_cents >= 0);
ALTER TABLE products ADD COLUMN created_by TEXT REFERENCES users (id);

-- Cost copied at sale time, like name and price, so margins never drift.
ALTER TABLE sale_items ADD COLUMN unit_cost_cents INTEGER;

-- Who changed what on a product (price, cost, name, group, visibility).
CREATE TABLE product_changes (
  id          TEXT PRIMARY KEY,
  product_id  TEXT NOT NULL REFERENCES products (id),
  field       TEXT NOT NULL,
  old_value   TEXT,
  new_value   TEXT,
  staff_id    TEXT NOT NULL REFERENCES users (id),
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_product_changes_product ON product_changes (product_id, created_at);
CREATE INDEX idx_inventory_product_time ON inventory_movements (product_id, created_at);
