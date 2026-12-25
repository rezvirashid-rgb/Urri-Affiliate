-- Users added part-way through a period pay for the days used, on their own order.
ALTER TABLE core.orders ADD part_days integer, ADD period_days integer, ADD added_to uuid REFERENCES core.orders, ADD CHECK (part_days IS NULL OR (part_days BETWEEN 1 AND period_days));
