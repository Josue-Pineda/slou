-- One card per customer email as well as per phone. Only customer rows
-- (those with a phone) count: a staff Google account may share the email
-- of that person's own customer card, and deleted rows are already blanked.
CREATE UNIQUE INDEX idx_users_customer_email ON users (email)
  WHERE phone IS NOT NULL AND deleted_at IS NULL;
