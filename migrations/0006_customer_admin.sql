-- Reception can register and edit customers; only admins delete or import.
-- Additive only, so it can run before the code that uses it.

-- Who registered the customer at the counter. NULL = she signed up herself with the QR.
ALTER TABLE users ADD COLUMN created_by TEXT REFERENCES users (id);

-- Every change a staff member makes to a customer's record: who, when, and
-- which fields went from what to what ({"phone": ["old", "new"]}).
CREATE TABLE customer_changes (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id),
  staff_id    TEXT NOT NULL REFERENCES users (id),
  action      TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete', 'import')),
  changes     TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_customer_changes_user ON customer_changes (user_id, created_at);
