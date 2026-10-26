-- Class packages sold at the counter. A product with package_days is a package:
-- selling it gives the customer a client_packages row (credits NULL = unlimited).
ALTER TABLE products ADD COLUMN package_credits INTEGER CHECK (package_credits IS NULL OR package_credits > 0);
ALTER TABLE products ADD COLUMN package_days INTEGER CHECK (package_days IS NULL OR package_days > 0);
ALTER TABLE client_packages ADD COLUMN sale_id TEXT REFERENCES sales (id);
CREATE INDEX idx_packages_sale ON client_packages (sale_id) WHERE sale_id IS NOT NULL;

-- Timetable changes that start or end on a date (a teacher leaves at month end,
-- another starts on the 1st). NULL = no limit.
ALTER TABLE class_schedule ADD COLUMN starts_on TEXT;
ALTER TABLE class_schedule ADD COLUMN ends_on TEXT;
