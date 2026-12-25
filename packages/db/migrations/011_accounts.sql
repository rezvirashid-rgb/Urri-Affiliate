-- One page per customer: who looks after them, when to check in, and their wish to change or stop.
SET search_path = core, public;

ALTER TABLE customers ADD manager_id uuid REFERENCES users, ADD check_in_days integer CHECK (check_in_days BETWEEN 7 AND 365), ADD next_check_in date,
  ADD CHECK ((check_in_days IS NULL) = (next_check_in IS NULL));
ALTER TABLE tickets DROP CONSTRAINT tickets_kind_check, ADD CONSTRAINT tickets_kind_check
  CHECK (kind IN ('support', 'expansion', 'change', 'cancel', 'renewal', 'lead_dispute', 'attribution_dispute', 'commission_dispute', 'violation', 'appeal', 'co_marketing', 'privacy', 'other'));

-- A partner sees the customers they won themselves, and only what was sold through them. No cost, no profit, no other partner.
CREATE VIEW partner_api.customers WITH (security_barrier) AS
  SELECT o.customer_id AS id, (array_agg(d.customer_name ORDER BY d.created_at DESC))[1] AS name, (array_agg(d.country ORDER BY d.created_at DESC))[1] AS country,
         (array_agg(d.contact_name ORDER BY d.created_at DESC))[1] AS contact_name, (array_agg(d.contact_email ORDER BY d.created_at DESC))[1] AS contact_email, (array_agg(d.contact_phone ORDER BY d.created_at DESC))[1] AS contact_phone,
         min(d.closed_at) FILTER (WHERE d.stage_type = 'won') AS since, array_agg(d.id) AS deals, u.name AS manager, c.next_check_in, array_agg(l.prospect_id) FILTER (WHERE l.prospect_id IS NOT NULL) AS prospects
  FROM partner_api.deals d JOIN core.opportunities o ON o.id = d.id JOIN core.leads l ON l.id = o.lead_id JOIN core.customers c ON c.id = o.customer_id LEFT JOIN core.users u ON u.id = c.manager_id
  WHERE d.mine GROUP BY o.customer_id, u.name, c.next_check_in HAVING bool_or(d.stage_type = 'won');
CREATE VIEW partner_api.customer_invoices WITH (security_barrier) AS
  SELECT i.id, i.ref, o.opportunity_id, o.product_name, i.currency, i.base_minor, i.status, i.due_at, i.paid_at, i.created_at
  FROM core.invoices i JOIN partner_api.orders o ON o.id = i.order_id JOIN partner_api.deals d ON d.id = o.opportunity_id WHERE d.mine;
CREATE VIEW customer_api.managers WITH (security_barrier) AS
  SELECT DISTINCT u.id, u.name FROM customer_api.deals d JOIN core.opportunities o ON o.id = d.id JOIN core.customers c ON c.id = o.customer_id JOIN core.users u ON u.id = c.manager_id;
GRANT SELECT ON partner_api.customers, partner_api.customer_invoices TO app_partner;
GRANT SELECT ON customer_api.managers TO app_customer;
