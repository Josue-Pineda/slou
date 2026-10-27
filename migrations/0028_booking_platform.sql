-- The platform Fitune names when `via` cannot hold it (ClassPass, Koltin):
-- those bookings count as courtesy for the bed caps, but reception sees the
-- real platform. NULL for every other booking.
ALTER TABLE bookings ADD COLUMN platform TEXT;
