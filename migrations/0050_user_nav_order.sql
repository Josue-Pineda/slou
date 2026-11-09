-- Each staff member's own order for the side menu sections (JSON array of
-- section names). NULL means the default order.
ALTER TABLE users ADD COLUMN nav_order TEXT;
