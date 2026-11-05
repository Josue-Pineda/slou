ALTER TABLE products ADD COLUMN booking_rules TEXT NOT NULL DEFAULT '{}';
ALTER TABLE client_packages ADD COLUMN product_id TEXT REFERENCES products(id);
ALTER TABLE client_packages ADD COLUMN booking_rules TEXT NOT NULL DEFAULT '{}';
ALTER TABLE online_orders ADD COLUMN package_terms TEXT;

-- Bootstrap legacy names once. Runtime eligibility only reads the stored rules.
UPDATE products SET booking_rules = '{"weekdays":[1,2,3,4,5],"startsAt":"07:00","endsAt":"11:00"}' WHERE package_days IS NOT NULL AND LOWER(name) LIKE '%morning%';
UPDATE products SET booking_rules = json_set(booking_rules, '$.dailyLimit', 1) WHERE package_days IS NOT NULL AND (site_section = 'club' OR LOWER(name) LIKE '%membres%' OR LOWER(name) LIKE '%membership%');
UPDATE products SET booking_rules = json_set(booking_rules, '$.firstPurchaseOnly', json('true')) WHERE package_days IS NOT NULL AND LOWER(name) LIKE '%first time%';
UPDATE client_packages SET product_id = (SELECT id FROM products WHERE package_days IS NOT NULL AND LOWER(TRIM(name)) = LOWER(TRIM(client_packages.name)) LIMIT 1);
UPDATE client_packages SET booking_rules = COALESCE((SELECT booking_rules FROM products WHERE id = product_id), '{}');
UPDATE client_packages SET booking_rules = '{"weekdays":[1,2,3,4,5],"startsAt":"07:00","endsAt":"11:00"}' WHERE product_id IS NULL AND LOWER(name) LIKE '%morning%';
UPDATE client_packages SET booking_rules = json_set(booking_rules, '$.dailyLimit', 1) WHERE product_id IS NULL AND (LOWER(name) LIKE '%membres%' OR LOWER(name) LIKE '%membership%');
UPDATE client_packages SET booking_rules = json_set(booking_rules, '$.firstPurchaseOnly', json('true')) WHERE product_id IS NULL AND LOWER(name) LIKE '%first time%';
CREATE INDEX client_packages_product ON client_packages(product_id, user_id);
CREATE TABLE package_product_aliases (name TEXT PRIMARY KEY COLLATE NOCASE, product_id TEXT NOT NULL REFERENCES products(id));
INSERT INTO package_product_aliases SELECT name, id FROM products WHERE package_days IS NOT NULL;

UPDATE online_orders SET package_terms = (SELECT json_object('days', package_days, 'credits', package_credits, 'rules', json(booking_rules)) FROM products WHERE id = product_id) WHERE package_terms IS NULL;
CREATE TRIGGER product_package_alias_insert AFTER INSERT ON products WHEN NEW.package_days IS NOT NULL BEGIN
  INSERT OR IGNORE INTO package_product_aliases VALUES (NEW.name, NEW.id);
END;
CREATE TRIGGER product_package_alias_rename AFTER UPDATE OF name ON products WHEN NEW.package_days IS NOT NULL BEGIN
  INSERT OR IGNORE INTO package_product_aliases VALUES (NEW.name, NEW.id);
END;
-- The constraint runs inside the sale transaction, including simultaneous requests.
CREATE TRIGGER package_initial_purchase BEFORE INSERT ON client_packages
WHEN NEW.source = 'slou' AND json_extract(NEW.booking_rules, '$.firstPurchaseOnly') = 1 BEGIN
  SELECT RAISE(ABORT, 'first_time_used') WHERE EXISTS (SELECT 1 FROM client_packages WHERE user_id = NEW.user_id AND json_extract(booking_rules, '$.firstPurchaseOnly') = 1);
END;
CREATE TRIGGER package_daily_insert BEFORE INSERT ON bookings
WHEN NEW.package_id IS NOT NULL AND NEW.status IN ('booked','attended','no_show','late_cancel') BEGIN
  SELECT RAISE(ABORT, 'package_daily_limit') WHERE
    (SELECT json_extract(booking_rules, '$.dailyLimit') FROM client_packages WHERE id = NEW.package_id) <=
    (SELECT COUNT(*) FROM bookings WHERE package_id = NEW.package_id AND class_date = NEW.class_date AND id <> NEW.id AND status IN ('booked','attended','no_show','late_cancel')) +
    (SELECT COUNT(*) FROM client_visits v WHERE v.package_id = NEW.package_id AND v.class_date = NEW.class_date AND v.status = 'attended' AND v.source <> 'slou' AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.external_id = v.external_id));
END;
CREATE TRIGGER package_daily_update BEFORE UPDATE OF status, package_id, class_date ON bookings
WHEN NEW.package_id IS NOT NULL AND NEW.status IN ('booked','attended','no_show','late_cancel') AND NOT (OLD.package_id IS NEW.package_id AND OLD.class_date = NEW.class_date AND OLD.status IN ('booked','attended','no_show','late_cancel')) BEGIN
  SELECT RAISE(ABORT, 'package_daily_limit') WHERE
    (SELECT json_extract(booking_rules, '$.dailyLimit') FROM client_packages WHERE id = NEW.package_id) <=
    (SELECT COUNT(*) FROM bookings WHERE package_id = NEW.package_id AND class_date = NEW.class_date AND id <> NEW.id AND status IN ('booked','attended','no_show','late_cancel')) +
    (SELECT COUNT(*) FROM client_visits v WHERE v.package_id = NEW.package_id AND v.class_date = NEW.class_date AND v.status = 'attended' AND v.source <> 'slou' AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.external_id = v.external_id));
END;
