-- Customers can have an account, and the owner can sell without a partner.
SET search_path = core, public;

ALTER TABLE organizations DROP CONSTRAINT organizations_kind_check, ADD CONSTRAINT organizations_kind_check CHECK (kind IN ('platform', 'supplier', 'partner', 'customer'));
-- The partner whose link brought a customer here keeps that customer.
ALTER TABLE organizations ADD referred_partner_id uuid REFERENCES organizations, ADD referral_link_id uuid REFERENCES referral_links, ADD CHECK (referred_partner_id IS NULL OR kind = 'customer');
ALTER TABLE memberships DROP CONSTRAINT memberships_role_check, ADD CONSTRAINT memberships_role_check CHECK (role IN ('admin', 'coordinator', 'finance', 'sales', 'product_manager', 'marketing', 'sales_manager', 'presales', 'success', 'member'));
ALTER TABLE enquiries ADD wants_quote boolean NOT NULL DEFAULT false;

CREATE TABLE saved_products (
  org_id uuid NOT NULL REFERENCES organizations, product_id uuid NOT NULL REFERENCES products, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (org_id, product_id)
);

-- Direct sales. One partner record without people holds the deals the owner's own team makes, so quotes, orders and reports work the same. It earns nothing.
CREATE FUNCTION house() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT 'd1ec7000-0000-4000-8000-000000000001'::uuid $$;
INSERT INTO organizations (id, kind, name, country, status, public_profile) SELECT house(), 'partner', 'Direct sales', coalesce((SELECT country FROM organizations WHERE kind = 'platform' LIMIT 1), 'BD'), 'active', false;

CREATE OR REPLACE VIEW partner_stats AS
  SELECT o.id AS partner_org_id,
    (SELECT count(*)::int FROM core.partnerships p WHERE p.partner_org_id = o.id AND p.status = 'approved') AS products,
    (SELECT count(*)::int FROM core.leads l WHERE l.partner_org_id = o.id) AS leads,
    (SELECT count(*)::int FROM core.opportunities d WHERE d.partner_org_id = o.id) AS accepted,
    (SELECT count(*)::int FROM core.opportunities d WHERE d.partner_org_id = o.id AND d.stage_type NOT IN ('won', 'lost')) AS active,
    (SELECT count(*)::int FROM core.opportunities d WHERE d.partner_org_id = o.id AND d.stage_type = 'won') AS won,
    (SELECT count(*)::int FROM core.opportunities d WHERE d.partner_org_id = o.id AND d.stage_type = 'lost') AS lost,
    (SELECT count(*)::int FROM core.demos m JOIN core.opportunities d ON d.id = m.opportunity_id WHERE d.partner_org_id = o.id AND m.status = 'completed') AS demos,
    (SELECT count(*)::int FROM core.activities a WHERE a.org_id = o.id AND a.occurred_at > now() - interval '90 days') AS activities,
    (SELECT round(avg(r.score_bps) / 100.0)::int FROM core.course_results r WHERE r.org_id = o.id AND r.passed) AS training_score,
    (SELECT count(*)::int FROM core.certified c WHERE c.org_id = o.id) AS certificates,
    (SELECT round(avg(r.stars), 1)::float FROM core.ratings r JOIN core.orders x ON x.id = r.order_id JOIN core.opportunities d ON d.id = x.opportunity_id WHERE d.partner_org_id = o.id) AS stars
  FROM core.organizations o WHERE o.kind = 'partner' AND o.id <> core.house();

-- A signed-in customer sees a deal when a confirmed address in the account is that deal's contact. A private link still opens what was bought through one partner.
CREATE FUNCTION my_account() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.account_id', true), '')::uuid $$;
CREATE VIEW account_emails AS SELECT m.org_id, u.email FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE u.email_verified_at IS NOT NULL;

CREATE OR REPLACE VIEW customer_api.deals WITH (security_barrier) AS
  SELECT d.id, d.ref, d.stage_type, d.created_at, d.closed_at, p.name AS product_name, p.slug AS product_slug, CASE WHEN p.brand_mode = 'supplier' THEN so.name END AS brand_name,
         CASE WHEN po.id = core.house() THEN (SELECT h.name FROM core.organizations h WHERE h.kind = 'platform') ELSE po.name END AS partner_name, pu.name AS partner_contact, pu.email AS partner_email, l.company_name AS customer_name, l.requirement
  FROM core.opportunities d JOIN core.products p ON p.id = d.product_id JOIN core.leads l ON l.id = d.lead_id
  JOIN core.organizations po ON po.id = d.partner_org_id JOIN core.organizations so ON so.id = d.supplier_org_id
  JOIN core.users pu ON pu.id = coalesce(d.partner_user_id, l.created_by)
  WHERE (d.customer_id = core.my_customer() AND d.partner_org_id = core.my_scope())
     OR (core.my_account() IS NOT NULL AND l.contact_email IN (SELECT a.email FROM core.account_emails a WHERE a.org_id = core.my_account()));
CREATE OR REPLACE VIEW customer_api.tickets WITH (security_barrier) AS
  SELECT t.id, t.ref, t.kind, t.subject, t.status, t.order_id, t.due_at, t.created_at, t.resolution FROM core.tickets t
  JOIN customer_api.deals d ON d.id = t.opportunity_id WHERE t.opened_by = 'customer';
-- With several partners, a channel counts as allowed only when it is allowed for all of them.
CREATE OR REPLACE VIEW customer_api.consents WITH (security_barrier) AS
  SELECT channel, bool_and(allowed) AS allowed, max(at) AS at FROM (
    SELECT DISTINCT ON (c.customer_id, c.partner_org_id, c.channel) c.channel, c.allowed, c.at FROM core.consents c
    WHERE (c.customer_id = core.my_customer() AND c.partner_org_id = core.my_scope())
       OR (c.customer_id, c.partner_org_id) IN (SELECT o.customer_id, o.partner_org_id FROM core.opportunities o JOIN customer_api.deals d ON d.id = o.id WHERE core.my_account() IS NOT NULL)
    ORDER BY c.customer_id, c.partner_org_id, c.channel, c.id DESC) x GROUP BY channel;
CREATE VIEW customer_api.enquiries WITH (security_barrier) AS
  SELECT e.id, e.ref, p.name AS product_name, p.slug AS product_slug, e.message, e.wants_demo, e.wants_quote, e.created_at,
         CASE WHEN e.partner_org_id <> core.house() THEN o.name END AS partner_name,
         (SELECT d.id FROM core.leads l JOIN core.opportunities d ON d.lead_id = l.id WHERE l.enquiry_id = e.id ORDER BY d.created_at DESC LIMIT 1) AS deal_id
  FROM core.enquiries e JOIN core.products p ON p.id = e.product_id LEFT JOIN core.organizations o ON o.id = e.partner_org_id
  WHERE e.contact_email IN (SELECT a.email FROM core.account_emails a WHERE a.org_id = core.my_account());
CREATE VIEW customer_api.saved_products WITH (security_barrier) AS
  SELECT p.*, s.created_at AS saved_at FROM core.saved_products s JOIN customer_api.products p ON p.id = s.product_id WHERE s.org_id = core.my_account();

GRANT SELECT ON account_emails, partner_stats TO app_system;
GRANT SELECT, INSERT, DELETE ON saved_products TO app_system;
GRANT SELECT ON customer_api.enquiries, customer_api.saved_products TO app_customer;
ALTER TABLE saved_products ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON saved_products TO app_system USING (true) WITH CHECK (true);
