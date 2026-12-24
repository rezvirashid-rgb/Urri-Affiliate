-- What each outside audience may read. The views filter rows AND columns, which
-- row-level security alone cannot do. The API sets app.org_id (or app.order_id) per transaction;
-- when it is missing the filters match nothing.
CREATE SCHEMA partner_api;
CREATE SCHEMA supplier_api;
CREATE SCHEMA customer_api;

CREATE FUNCTION core.me() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.org_id', true), '')::uuid $$;
CREATE FUNCTION core.my_order() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.order_id', true), '')::uuid $$;

-- Internal helpers (not granted to outside roles)
CREATE VIEW core.current_prices AS SELECT DISTINCT ON (product_id) * FROM core.price_versions ORDER BY product_id, version DESC;
CREATE VIEW core.current_policies AS SELECT DISTINCT ON (product_id) * FROM core.commission_policies ORDER BY product_id, version DESC;
CREATE VIEW core.current_sources AS
  SELECT s.id, s.product_id, s.offer_id, o.supplier_org_id FROM core.product_sources s JOIN core.supplier_offers o ON o.id = s.offer_id WHERE s.active_to IS NULL;

-- Customer and public storefront ------------------------------------------------
CREATE VIEW customer_api.products WITH (security_barrier) AS
  SELECT p.id, p.slug, p.name, p.summary, p.description, c.name AS category, p.brand_mode,
         CASE WHEN p.brand_mode = 'supplier' THEN so.name END AS brand_name,
         p.currency, p.billing, pr.price_minor
  FROM core.products p
  JOIN core.categories c ON c.id = p.category_id
  JOIN core.current_prices pr ON pr.product_id = p.id
  JOIN core.current_sources s ON s.product_id = p.id
  JOIN core.organizations so ON so.id = s.supplier_org_id
  WHERE p.status = 'published';

CREATE VIEW customer_api.orders WITH (security_barrier) AS
  SELECT o.id, o.ref, o.status, o.billing, o.currency, o.quantity, o.delivered_at, cu.name AS customer_name,
         p.name AS product_name, CASE WHEN p.brand_mode = 'supplier' THEN so.name END AS brand_name,
         po.name AS partner_name, e.name AS seller_name
  FROM core.orders o
  JOIN core.customers cu ON cu.id = o.customer_id
  JOIN core.products p ON p.id = o.product_id
  JOIN core.supplier_offers f ON f.id = o.offer_id
  JOIN core.organizations so ON so.id = f.supplier_org_id
  JOIN core.opportunities op ON op.id = o.opportunity_id
  JOIN core.organizations po ON po.id = op.partner_org_id
  JOIN core.legal_entities e ON e.id = o.entity_id
  WHERE o.id = core.my_order();

CREATE VIEW customer_api.invoices WITH (security_barrier) AS
  SELECT i.id, i.ref, i.period_no, i.currency, i.base_minor, i.tax_minor, i.total_minor, i.refunded_minor, i.status, i.due_at, i.paid_at
  FROM core.invoices i WHERE i.order_id = core.my_order();

-- Partner -------------------------------------------------------------------------
CREATE VIEW partner_api.products WITH (security_barrier) AS
  SELECT cp.*, p.sales_control, p.workflow_name, p.workflow, po.components, po.version AS policy_version,
         ps.status AS partnership_status
  FROM customer_api.products cp
  JOIN core.products p ON p.id = cp.id
  JOIN core.current_policies po ON po.product_id = p.id
  LEFT JOIN core.partnerships ps ON ps.product_id = p.id AND ps.partner_org_id = core.me();

CREATE VIEW partner_api.agreement AS SELECT version, body FROM core.agreements ORDER BY version DESC LIMIT 1;

CREATE VIEW partner_api.leads WITH (security_barrier) AS
  SELECT l.id, l.ref, l.product_id, p.name AS product_name, p.currency, l.company_name, l.country, l.website, l.contact_name, l.contact_email,
         l.contact_phone, l.requirement, l.expected_value_minor, l.status, l.partner_message, l.submitted_at, l.protected_until, op.id AS deal_id
  FROM core.leads l
  JOIN core.products p ON p.id = l.product_id
  LEFT JOIN core.opportunities op ON op.lead_id = l.id
  WHERE l.partner_org_id = core.me();

CREATE VIEW partner_api.deals WITH (security_barrier) AS
  SELECT o.id, o.ref, o.product_id, p.name AS product_name, p.brand_mode,
         CASE WHEN p.brand_mode = 'supplier' THEN so.name END AS brand_name,
         p.sales_control, p.currency, l.company_name AS customer_name, l.requirement, l.expected_value_minor,
         -- Only the partner who introduced the customer sees their contact details.
         CASE WHEN l.partner_org_id = core.me() THEN l.contact_name END AS contact_name,
         CASE WHEN l.partner_org_id = core.me() THEN l.contact_email END AS contact_email,
         CASE WHEN l.partner_org_id = core.me() THEN l.contact_phone END AS contact_phone,
         o.workflow, o.stage_key, o.stage_type, o.created_at, l.protected_until,
         coalesce((SELECT es.share_bps FROM core.entitlements e JOIN core.entitlement_shares es ON es.entitlement_id = e.id
                    WHERE e.opportunity_id = o.id AND es.partner_org_id = core.me()), sh.share_bps) AS my_share_bps
  FROM core.opportunities o
  JOIN core.products p ON p.id = o.product_id
  JOIN core.leads l ON l.id = o.lead_id
  JOIN core.organizations so ON so.id = o.supplier_org_id
  LEFT JOIN core.opportunity_shares sh ON sh.opportunity_id = o.id AND sh.partner_org_id = core.me()
  WHERE o.partner_org_id = core.me() OR sh.partner_org_id IS NOT NULL;

CREATE VIEW partner_api.activities WITH (security_barrier) AS
  SELECT a.id, a.opportunity_id, a.kind, a.summary, a.next_step, a.occurred_at, u.name AS author
  FROM core.activities a JOIN core.users u ON u.id = a.user_id
  WHERE a.org_id = core.me();

CREATE VIEW partner_api.messages WITH (security_barrier) AS
  SELECT m.id, m.opportunity_id, m.created_at, m.org_id = core.me() AS mine,
         CASE WHEN m.org_id = core.me() THEN u.name WHEN m.sender_kind = 'supplier' THEN
                CASE WHEN p.brand_mode = 'supplier' THEN so.name ELSE 'Product Specialist' END
              WHEN m.sender_kind = 'platform' THEN 'Platform coordinator' ELSE po.name END AS sender,
         CASE WHEN m.org_id = core.me() THEN m.body ELSE coalesce(m.released_body, m.body) END AS body,
         CASE WHEN m.org_id = core.me() THEN m.status ELSE 'delivered' END AS status
  FROM core.messages m
  JOIN partner_api.deals d ON d.id = m.opportunity_id
  JOIN core.opportunities o ON o.id = m.opportunity_id
  JOIN core.products p ON p.id = o.product_id
  JOIN core.users u ON u.id = m.user_id
  JOIN core.organizations po ON po.id = m.org_id
  JOIN core.organizations so ON so.id = o.supplier_org_id
  WHERE m.status = 'delivered' OR m.org_id = core.me();

CREATE VIEW partner_api.events WITH (security_barrier) AS
  SELECT e.id, e.at, e.type, e.opportunity_id, e.summary,
         CASE e.actor_kind WHEN 'supplier' THEN 'Product Specialist' WHEN 'platform' THEN 'Platform' WHEN 'system' THEN 'Platform'
              WHEN 'customer' THEN 'Customer' ELSE coalesce(ao.name, 'Partner') END AS actor
  FROM core.domain_events e
  JOIN partner_api.deals d ON d.id = e.opportunity_id
  LEFT JOIN core.organizations ao ON ao.id = e.actor_org_id AND e.actor_kind = 'partner'
  WHERE 'partner' = ANY (e.visible_to);

CREATE VIEW partner_api.orders WITH (security_barrier) AS
  SELECT o.id, o.ref, o.opportunity_id, p.name AS product_name, o.kind, o.billing, o.currency, o.quantity, o.status, o.delivered_at
  FROM core.orders o JOIN partner_api.deals d ON d.id = o.opportunity_id JOIN core.products p ON p.id = o.product_id;

CREATE VIEW partner_api.earnings WITH (security_barrier) AS
  SELECT y.id, y.currency, y.amount_minor, y.base_minor, y.explanation, y.status, y.release_after, y.hold_reason, y.created_at,
         i.ref AS invoice_ref, i.trigger, i.period_no, o.opportunity_id, op.ref AS deal_ref, l.company_name AS customer_name, p.name AS product_name, po.ref AS payout_ref
  FROM core.payables y
  JOIN core.invoices i ON i.id = y.invoice_id
  JOIN core.orders o ON o.id = y.order_id
  JOIN core.opportunities op ON op.id = o.opportunity_id
  -- The name as entered on this deal: the shared customer record may hold another partner's wording.
  JOIN core.leads l ON l.id = op.lead_id
  JOIN core.products p ON p.id = o.product_id
  LEFT JOIN core.payouts po ON po.id = y.payout_id
  WHERE y.kind = 'commission' AND y.org_id = core.me();

CREATE VIEW partner_api.payouts WITH (security_barrier) AS
  SELECT id, ref, currency, amount_minor, status, bank_reference, created_at, paid_at FROM core.payouts WHERE org_id = core.me();

-- Supplier --------------------------------------------------------------------------
CREATE VIEW supplier_api.categories AS SELECT id, name, regulated, must_disclose_supplier FROM core.categories;

CREATE VIEW supplier_api.offers WITH (security_barrier) AS
  SELECT f.id, f.ref, f.title, f.description, c.name AS category, f.billing, f.currency, f.pricing_model, f.net_price_minor, f.list_price_minor,
         f.total_commission_bps, f.white_label_allowed, f.delivery_terms, f.status, f.decision_note, f.created_at,
         EXISTS (SELECT 1 FROM core.product_sources s JOIN core.products p ON p.id = s.product_id
                  WHERE s.offer_id = f.id AND s.active_to IS NULL AND p.status = 'published') AS live
  FROM core.supplier_offers f JOIN core.categories c ON c.id = f.category_id
  WHERE f.supplier_org_id = core.me();

CREATE VIEW supplier_api.leads WITH (security_barrier) AS
  SELECT l.id, l.ref, f.title AS offer_title, l.company_name, l.country, l.requirement, l.supplier_response, l.supplier_note, l.submitted_at, po.name AS partner_name
  FROM core.leads l
  JOIN core.current_sources s ON s.product_id = l.product_id
  JOIN core.supplier_offers f ON f.id = s.offer_id
  JOIN core.organizations po ON po.id = l.partner_org_id
  -- A suspected duplicate reaches the supplier only after the platform has resolved it.
  WHERE s.supplier_org_id = core.me() AND l.status IN ('submitted', 'info_requested') AND l.conflict_level = 'none';

CREATE VIEW supplier_api.deals WITH (security_barrier) AS
  SELECT o.id, o.ref, p.name AS product_name, p.brand_mode, p.sales_control, l.company_name AS customer_name, l.country, l.requirement,
         po.name AS partner_name, po.country AS partner_country, po.industries AS partner_industries,
         -- On platform-branded products a direct call would reveal the supplier, so contact details stay hidden.
         CASE WHEN p.brand_mode = 'supplier' THEN pu.name END AS partner_contact_name,
         CASE WHEN p.brand_mode = 'supplier' THEN pu.email END AS partner_contact_email,
         o.workflow, o.stage_key, o.stage_type, o.created_at
  FROM core.opportunities o
  JOIN core.products p ON p.id = o.product_id
  JOIN core.leads l ON l.id = o.lead_id
  JOIN core.organizations po ON po.id = o.partner_org_id
  JOIN core.users pu ON pu.id = l.created_by
  WHERE o.supplier_org_id = core.me();

-- Read through the API only, which records every look.
CREATE VIEW supplier_api.deal_contacts WITH (security_barrier) AS
  SELECT o.id AS opportunity_id, l.contact_name, l.contact_email, l.contact_phone, l.website
  FROM core.opportunities o JOIN core.leads l ON l.id = o.lead_id WHERE o.supplier_org_id = core.me();

CREATE VIEW supplier_api.activities WITH (security_barrier) AS
  SELECT a.id, a.opportunity_id, a.kind, a.summary, a.next_step, a.occurred_at, u.name AS author
  FROM core.activities a JOIN core.users u ON u.id = a.user_id WHERE a.org_id = core.me();

CREATE VIEW supplier_api.messages WITH (security_barrier) AS
  SELECT m.id, m.opportunity_id, m.created_at, m.org_id = core.me() AS mine,
         CASE WHEN m.org_id = core.me() THEN u.name WHEN m.sender_kind = 'platform' THEN 'Platform coordinator' ELSE so.name END AS sender,
         CASE WHEN m.org_id = core.me() THEN m.body ELSE coalesce(m.released_body, m.body) END AS body,
         CASE WHEN m.org_id = core.me() THEN m.status ELSE 'delivered' END AS status
  FROM core.messages m
  JOIN core.opportunities o ON o.id = m.opportunity_id AND o.supplier_org_id = core.me()
  JOIN core.users u ON u.id = m.user_id
  JOIN core.organizations so ON so.id = m.org_id
  -- After a supplier is replaced, the newcomer does not see the previous supplier's messages.
  WHERE (m.status = 'delivered' AND m.sender_kind <> 'supplier') OR m.org_id = core.me();

CREATE VIEW supplier_api.events WITH (security_barrier) AS
  SELECT e.id, e.at, e.type, e.opportunity_id, e.summary,
         CASE e.actor_kind WHEN 'platform' THEN 'Platform' WHEN 'system' THEN 'Platform' WHEN 'customer' THEN 'Customer' ELSE coalesce(ao.name, 'Partner') END AS actor
  FROM core.domain_events e
  JOIN core.opportunities o ON o.id = e.opportunity_id AND o.supplier_org_id = core.me()
  LEFT JOIN core.organizations ao ON ao.id = e.actor_org_id
  WHERE 'supplier' = ANY (e.visible_to) AND (e.actor_kind <> 'supplier' OR e.actor_org_id = core.me());

CREATE VIEW supplier_api.orders WITH (security_barrier) AS
  SELECT o.id, o.ref, o.opportunity_id, f.title AS offer_title, cu.name AS customer_name, o.kind, o.billing, o.currency, o.quantity, o.status, o.delivered_at,
         -- True once the customer has paid for something, so work can safely start.
         EXISTS (SELECT 1 FROM core.invoices i WHERE i.order_id = o.id AND i.status IN ('paid', 'part_refunded')) AS customer_paid
  FROM core.orders o JOIN core.supplier_offers f ON f.id = o.offer_id JOIN core.customers cu ON cu.id = o.customer_id
  WHERE f.supplier_org_id = core.me();

-- Shows what the supplier is owed. The selling price and platform margin are deliberately absent.
CREATE VIEW supplier_api.earnings WITH (security_barrier) AS
  SELECT y.id, y.currency, y.amount_minor, y.status, y.release_after, y.hold_reason, y.created_at, i.ref AS invoice_ref, i.period_no,
         o.ref AS order_ref, cu.name AS customer_name, f.title AS product_name, po.ref AS payout_ref
  FROM core.payables y
  JOIN core.invoices i ON i.id = y.invoice_id
  JOIN core.supplier_offers f ON f.id = i.offer_id
  JOIN core.orders o ON o.id = y.order_id
  JOIN core.customers cu ON cu.id = o.customer_id
  LEFT JOIN core.payouts po ON po.id = y.payout_id
  WHERE y.kind = 'supplier' AND y.org_id = core.me();

CREATE VIEW supplier_api.payouts WITH (security_barrier) AS
  SELECT id, ref, currency, amount_minor, status, bank_reference, created_at, paid_at FROM core.payouts WHERE org_id = core.me();

CREATE VIEW supplier_api.tasks WITH (security_barrier) AS
  SELECT id, kind, title, lead_id, opportunity_id, due_at, escalated_at FROM core.tasks WHERE org_id = core.me() AND status = 'open';
CREATE VIEW partner_api.tasks WITH (security_barrier) AS
  SELECT id, kind, title, lead_id, opportunity_id, due_at, escalated_at FROM core.tasks WHERE org_id = core.me() AND status = 'open';
