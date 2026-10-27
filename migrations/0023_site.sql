-- The public website (what Fitune's storefront does today): which packages it
-- sells, in which section, with the text clients read before buying.
ALTER TABLE products ADD COLUMN description TEXT;
-- 'new' = for first-timers, 'more' = class packs, 'club' = memberships; NULL = not on the site.
ALTER TABLE products ADD COLUMN site_section TEXT CHECK (site_section IS NULL OR site_section IN ('new', 'more', 'club'));
-- Where "Comprar" goes while the app cannot take payments (Fitune's checkout today).
ALTER TABLE products ADD COLUMN buy_url TEXT;
