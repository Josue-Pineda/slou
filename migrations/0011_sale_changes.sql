-- Admin corrections to a recorded sale (date/time, payment method).
-- One row per field changed; the sale itself keeps only the current value.
CREATE TABLE sale_changes (
  id          TEXT PRIMARY KEY,
  sale_id     TEXT NOT NULL REFERENCES sales (id),
  field       TEXT NOT NULL CHECK (field IN ('created_at', 'payment_method')),
  old_value   TEXT,
  new_value   TEXT,
  staff_id    TEXT NOT NULL REFERENCES users (id),
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_sale_changes_sale ON sale_changes (sale_id, created_at);
