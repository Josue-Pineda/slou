-- Card fees, read from the bank statement (pasted from Resumen → corte del mes).
-- Every terminal movement in it is kept: each deposit of card sales and the fee
-- and fee VAT the bank charged for it, plus the bank's own service fees. The
-- terminal's fees lower the month's net income (monthTotals); the bank's service
-- fees are booked as one variable expense of the month (expense_id). A statement
-- is never edited: pasting it again voids the previous one and its expense.
CREATE TABLE card_statements (
  id                 TEXT PRIMARY KEY,
  bank               TEXT NOT NULL,
  period             TEXT NOT NULL,          -- YYYY-MM of the statement's last day
  period_from        TEXT NOT NULL,          -- YYYY-MM-DD
  period_to          TEXT NOT NULL,
  printed_fees_cents INTEGER,                -- "Total Comisiones" as printed (fees before VAT), to check the reading
  expense_id         TEXT REFERENCES expenses (id),
  created_by         TEXT NOT NULL REFERENCES users (id),
  created_at         TEXT NOT NULL,
  voided_at          TEXT
);
CREATE INDEX idx_card_statements_period ON card_statements (period);

CREATE TABLE card_movements (
  statement_id TEXT NOT NULL REFERENCES card_statements (id),
  line_no      INTEGER NOT NULL,
  oper_on      TEXT NOT NULL,                -- YYYY-MM-DD, as the bank prints it
  settled_on   TEXT NOT NULL,
  card_type    TEXT NOT NULL CHECK (card_type IN ('debit', 'credit', 'amex', 'international', 'bank')),
  kind         TEXT NOT NULL CHECK (kind IN ('sale', 'fee', 'vat')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  description  TEXT NOT NULL,
  PRIMARY KEY (statement_id, line_no)
);

INSERT OR IGNORE INTO expense_categories (id, name, created_at) VALUES ('cat-comisiones', 'Comisiones bancarias', '2026-11-17T00:00:00.000Z');
