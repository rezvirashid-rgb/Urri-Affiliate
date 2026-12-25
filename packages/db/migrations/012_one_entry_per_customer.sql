-- Someone who asks twice is still one customer in the partner's list. The newest enquiry stands for all of them.
SET search_path = core, public;
CREATE INDEX ON enquiries (prospect_id);
CREATE OR REPLACE VIEW partner_api.prospects WITH (security_barrier) AS
  SELECT p.*, u.name AS owner, pr.name AS product_name, pr.slug AS product_slug, e.id AS enquiry_id, e.ref AS enquiry_ref FROM core.prospects p LEFT JOIN core.users u ON u.id = p.owner_user_id LEFT JOIN core.products pr ON pr.id = p.product_id
  LEFT JOIN LATERAL (SELECT x.id, x.ref FROM core.enquiries x WHERE x.prospect_id = p.id ORDER BY x.created_at DESC, x.ref DESC LIMIT 1) e ON true WHERE p.partner_org_id = core.me();
