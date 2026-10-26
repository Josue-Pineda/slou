-- Visits by client: "did she come back after First Time?" and the follow-up queue
-- look up one client's classes. Without this every lookup scans all visits, which
-- on the free plan (5M rows read/day) runs out with a few dozen home-screen loads.
CREATE INDEX idx_visits_user ON client_visits (user_id, status, class_date);
