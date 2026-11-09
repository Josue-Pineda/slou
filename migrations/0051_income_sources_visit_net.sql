-- What a platform actually deposits per visit (after its commission), when it
-- differs from the gross rate minus the fiscal customer's withholdings
-- (TotalPass keeps 10 %). The month's estimate uses it; the gross keeps
-- visit_rate_cents. NULL = work the deposit out from the gross, as before.
ALTER TABLE income_sources ADD COLUMN visit_net_cents INTEGER;
