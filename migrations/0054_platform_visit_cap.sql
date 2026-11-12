-- Monthly cap of paid visits per person for a platform. TotalPass pays at most
-- 12 visits per person a month (seen in its August and September 2026 payments);
-- visits past the cap are not paid, so estimates stop counting them and staff
-- sees who reached it to offer a studio package.
ALTER TABLE income_sources ADD COLUMN visit_cap_per_person INTEGER;
UPDATE income_sources SET visit_cap_per_person = 12 WHERE id = 'src-totalpass';
