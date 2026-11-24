-- Apply Koltin's confirmed terms to new invoices. Preserve issued invoices.
UPDATE tax_customers SET retains_vat = 1, payment_method = 'PPD' WHERE id = 'txc-koltin';

ALTER TABLE invoices ADD COLUMN received_cents INTEGER;
ALTER TABLE invoices ADD COLUMN withholdings_confirmed INTEGER NOT NULL DEFAULT 0;
