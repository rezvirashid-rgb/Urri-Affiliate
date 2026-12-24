-- What each audience sees of the tables in 004. The same rules apply as in 002: rows and columns are filtered here.
CREATE FUNCTION core.my_user() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
CREATE FUNCTION core.my_customer() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.customer_id', true), '')::uuid $$;
CREATE FUNCTION core.my_scope() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.partner_id', true), '')::uuid $$;

-- Internal helpers ----------------------------------------------------------------
CREATE VIEW core.product_ratings AS
  SELECT o.product_id, round(avg(r.stars), 1)::float AS stars, count(*)::int AS ratings FROM core.ratings r JOIN core.orders o ON o.id = r.order_id GROUP BY o.product_id;
CREATE VIEW core.order_state AS
  SELECT o.id AS order_id,
         CASE WHEN o.status = 'active' AND o.billing <> 'one_time' THEN o.starts_at + o.periods_billed * CASE o.billing WHEN 'annual' THEN interval '1 year' ELSE interval '1 month' END END AS renews_at,
         (SELECT stars FROM core.ratings r WHERE r.order_id = o.id) AS stars,
         (SELECT count(*)::int FROM core.onboarding_steps s WHERE s.order_id = o.id) AS steps,
         (SELECT count(*)::int FROM core.onboarding_steps s WHERE s.order_id = o.id AND s.done_at IS NOT NULL) AS steps_done
  FROM core.orders o;
CREATE VIEW core.certified AS
  SELECT DISTINCT ON (cr.user_id, cr.course_id) cr.*, c.product_id, c.title FROM core.course_results cr JOIN core.courses c ON c.id = cr.course_id
  WHERE cr.passed AND c.status = 'published' ORDER BY cr.user_id, cr.course_id, cr.taken_at DESC;
CREATE VIEW core.partner_stats AS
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
  FROM core.organizations o WHERE o.kind = 'partner';
CREATE FUNCTION core.public_lines(lines jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(jsonb_agg(l - 'unitNetMinor'), '[]') FROM jsonb_array_elements(lines) l $$;

-- Storefront ----------------------------------------------------------------------
CREATE OR REPLACE VIEW customer_api.products WITH (security_barrier) AS
  SELECT p.id, p.slug, p.name, p.summary, p.description, c.name AS category, p.brand_mode,
         CASE WHEN p.brand_mode = 'supplier' THEN so.name END AS brand_name,
         p.currency, p.billing, CASE WHEN NOT p.price_on_request THEN pr.price_minor END AS price_minor,
         p.price_on_request, p.product_type, p.industries, p.segments, p.countries, p.details, p.image_file_id, coalesce(p.featured_until > now(), false) AS featured, r.stars, r.ratings
  FROM core.products p
  JOIN core.categories c ON c.id = p.category_id
  JOIN core.current_prices pr ON pr.product_id = p.id
  JOIN core.current_sources s ON s.product_id = p.id
  JOIN core.organizations so ON so.id = s.supplier_org_id
  LEFT JOIN core.product_ratings r ON r.product_id = p.id
  WHERE p.status = 'published';
-- Only companies that sell under their own name can have a public page.
CREATE VIEW customer_api.companies WITH (security_barrier) AS
  SELECT DISTINCT o.ref, o.name, o.country, o.website, o.about, o.verification = 'verified' AS verified FROM core.organizations o
  JOIN core.current_sources s ON s.supplier_org_id = o.id JOIN core.products p ON p.id = s.product_id
  WHERE p.status = 'published' AND p.brand_mode = 'supplier' AND o.status = 'active';
CREATE VIEW customer_api.partners WITH (security_barrier) AS
  SELECT o.ref, o.name, o.country, o.partner_type, o.industries, o.segments, o.coverage, o.about, o.website, o.verification = 'verified' AS verified, o.created_at AS member_since,
         st.products, st.won, st.stars, st.certificates,
         (SELECT coalesce(array_agg(DISTINCT c.title), '{}') FROM core.certified c WHERE c.org_id = o.id AND (c.expires_at IS NULL OR c.expires_at > now())) AS certified_in
  FROM core.organizations o JOIN core.partner_stats st ON st.partner_org_id = o.id WHERE o.kind = 'partner' AND o.status = 'active' AND o.public_profile;
CREATE VIEW customer_api.content WITH (security_barrier) AS
  SELECT i.id, i.product_id, i.kind, i.title, i.body, i.link, i.file_id FROM core.content_items i JOIN core.products p ON p.id = i.product_id
  WHERE i.status = 'published' AND p.status = 'published' AND i.kind IN ('overview', 'video', 'use_case', 'success_story', 'faq', 'brochure');
CREATE VIEW customer_api.referral_pages WITH (security_barrier) AS
  SELECT l.code, l.headline, l.message, p.slug, o.name AS partner_name, CASE WHEN o.public_profile THEN o.ref END AS partner_ref
  FROM core.referral_links l JOIN core.products p ON p.id = l.product_id JOIN core.organizations o ON o.id = l.partner_org_id WHERE l.active AND p.status = 'published' AND o.status = 'active';

-- Customer account ----------------------------------------------------------------
CREATE VIEW customer_api.deals WITH (security_barrier) AS
  SELECT d.id, d.ref, d.stage_type, d.created_at, d.closed_at, p.name AS product_name, p.slug AS product_slug, CASE WHEN p.brand_mode = 'supplier' THEN so.name END AS brand_name,
         po.name AS partner_name, pu.name AS partner_contact, pu.email AS partner_email, l.company_name AS customer_name, l.requirement
  FROM core.opportunities d JOIN core.products p ON p.id = d.product_id JOIN core.leads l ON l.id = d.lead_id
  JOIN core.organizations po ON po.id = d.partner_org_id JOIN core.organizations so ON so.id = d.supplier_org_id
  JOIN core.users pu ON pu.id = coalesce(d.partner_user_id, l.created_by)
  WHERE d.customer_id = core.my_customer() AND d.partner_org_id = core.my_scope();
CREATE VIEW customer_api.demos WITH (security_barrier) AS
  SELECT m.id, m.ref, m.opportunity_id, d.product_name, m.mode, m.status, m.starts_at, m.minutes, m.place, m.meeting_link, m.recording_link, m.focus, m.rating, m.feedback
  FROM core.demos m JOIN customer_api.deals d ON d.id = m.opportunity_id;
CREATE VIEW customer_api.quotes WITH (security_barrier) AS
  SELECT q.id, q.ref, q.opportunity_id, q.version, d.product_name, d.brand_name, d.customer_name, core.public_lines(q.lines) AS lines, q.currency, q.discount_bps, q.tax_bps, q.subtotal_minor, q.discount_minor, q.base_minor, q.recurring_base_minor,
         q.scope, q.terms, q.valid_until, q.status, q.sent_at, q.accepted_at, q.accepted_name, q.accepted_title, q.accepted_hash, p.billing
  FROM core.quotes q JOIN customer_api.deals d ON d.id = q.opportunity_id JOIN core.opportunities o ON o.id = q.opportunity_id JOIN core.products p ON p.id = o.product_id
  WHERE q.status IN ('sent', 'viewed', 'accepted', 'declined', 'expired');
CREATE VIEW customer_api.account_orders WITH (security_barrier) AS
  SELECT o.id, o.ref, o.opportunity_id, o.status, o.billing, o.currency, o.quantity, o.delivered_at, o.created_at, p.name AS product_name, e.name AS seller_name, st.renews_at, st.stars, st.steps, st.steps_done
  FROM core.orders o JOIN customer_api.deals d ON d.id = o.opportunity_id JOIN core.products p ON p.id = o.product_id JOIN core.legal_entities e ON e.id = o.entity_id JOIN core.order_state st ON st.order_id = o.id;
CREATE VIEW customer_api.account_invoices WITH (security_barrier) AS
  SELECT i.id, i.ref, i.order_id, i.period_no, i.currency, i.lines, i.discount_minor, i.base_minor, i.tax_minor, i.total_minor, i.refunded_minor, i.status, i.due_at, i.paid_at, i.created_at
  FROM core.invoices i JOIN customer_api.account_orders o ON o.id = i.order_id;
CREATE OR REPLACE VIEW customer_api.invoices WITH (security_barrier) AS
  SELECT i.id, i.ref, i.period_no, i.currency, i.base_minor, i.tax_minor, i.total_minor, i.refunded_minor, i.status, i.due_at, i.paid_at, i.lines, i.discount_minor
  FROM core.invoices i WHERE i.order_id = core.my_order();
CREATE VIEW customer_api.onboarding_steps WITH (security_barrier) AS
  SELECT s.id, s.order_id, s.position, s.title, s.owner = 'customer' AS yours, s.done_at FROM core.onboarding_steps s JOIN customer_api.account_orders o ON o.id = s.order_id;
CREATE VIEW customer_api.files WITH (security_barrier) AS
  SELECT f.id, f.opportunity_id, f.purpose, f.label, f.mime, f.size, f.created_at, f.org_id IS NULL AS mine FROM core.files f JOIN customer_api.deals d ON d.id = f.opportunity_id
  WHERE f.org_id IS NULL OR (f.status = 'delivered' AND 'customer' = ANY (f.visible_to));
CREATE VIEW customer_api.tickets WITH (security_barrier) AS
  SELECT t.id, t.ref, t.kind, t.subject, t.status, t.order_id, t.due_at, t.created_at, t.resolution FROM core.tickets t
  JOIN core.opportunities o ON o.id = t.opportunity_id WHERE t.customer_id = core.my_customer() AND o.partner_org_id = core.my_scope() AND t.opened_by = 'customer';
CREATE VIEW customer_api.ticket_messages WITH (security_barrier) AS
  SELECT m.id, m.ticket_id, m.created_at, m.sender_kind = 'customer' AS mine,
         CASE m.sender_kind WHEN 'customer' THEN 'You' WHEN 'platform' THEN 'Support' WHEN 'partner' THEN 'Your partner' ELSE 'Product Specialist' END AS sender, coalesce(m.released_body, m.body) AS body
  FROM core.ticket_messages m JOIN customer_api.tickets t ON t.id = m.ticket_id WHERE NOT m.internal AND m.status = 'delivered';
CREATE VIEW customer_api.consents WITH (security_barrier) AS
  SELECT DISTINCT ON (channel) channel, allowed, at FROM core.consents WHERE customer_id = core.my_customer() AND partner_org_id = core.my_scope() ORDER BY channel, id DESC;

-- Partner ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW partner_api.products WITH (security_barrier) AS
  SELECT cp.id, cp.slug, cp.name, cp.summary, cp.description, cp.category, cp.brand_mode, cp.brand_name, cp.currency, cp.billing, pr.price_minor,
         p.sales_control, p.workflow_name, p.workflow, po.components, po.version AS policy_version, ps.status AS partnership_status,
         cp.price_on_request, cp.product_type, cp.industries, cp.segments, cp.countries, cp.details, cp.image_file_id, cp.featured, cp.stars, cp.ratings,
         p.volume_breaks, p.max_discount_bps, p.recruitment, p.training_required, p.allow_competing, p.allow_sub_partners,
         EXISTS (SELECT 1 FROM core.courses c WHERE c.product_id = p.id AND c.status = 'published') AS has_training,
         NOT EXISTS (SELECT 1 FROM core.courses c WHERE c.product_id = p.id AND c.status = 'published'
                      AND NOT EXISTS (SELECT 1 FROM core.certified x WHERE x.course_id = c.id AND x.org_id = core.me() AND (x.expires_at IS NULL OR x.expires_at > now()))) AS certified
  FROM customer_api.products cp
  JOIN core.products p ON p.id = cp.id
  JOIN core.current_prices pr ON pr.product_id = p.id
  JOIN core.current_policies po ON po.product_id = p.id
  LEFT JOIN core.partnerships ps ON ps.product_id = p.id AND ps.partner_org_id = core.me()
  WHERE p.recruitment <> 'invite' OR ps.status IS NOT NULL;
CREATE VIEW partner_api.product_options WITH (security_barrier) AS
  SELECT o.id, o.product_id, o.name, o.description, o.unit_price_minor, o.recurring FROM core.product_options o JOIN partner_api.products p ON p.id = o.product_id WHERE o.active;
-- Sales material is for partners who may sell the product. Everyone else sees the public part.
CREATE VIEW partner_api.content WITH (security_barrier) AS
  SELECT i.id, i.product_id, i.kind, i.title, i.body, i.link, i.file_id, i.industry FROM core.content_items i JOIN partner_api.products p ON p.id = i.product_id
  WHERE i.status = 'published' AND (p.partnership_status = 'approved' OR i.kind IN ('overview', 'video', 'use_case', 'success_story', 'faq', 'brochure'));
CREATE VIEW partner_api.courses WITH (security_barrier) AS
  SELECT c.id, c.product_id, c.title, c.summary, c.pass_bps, c.valid_months, c.lessons,
         (SELECT jsonb_agg(q - 'answer') FROM jsonb_array_elements(c.questions) q) AS questions, p.name AS product_name,
         (SELECT coalesce(array_agg(l.lesson ORDER BY l.lesson), '{}') FROM core.lesson_progress l WHERE l.course_id = c.id AND l.user_id = core.my_user()) AS lessons_done
  FROM core.courses c LEFT JOIN partner_api.products p ON p.id = c.product_id WHERE c.status = 'published' AND (c.product_id IS NULL OR p.id IS NOT NULL);
CREATE VIEW partner_api.course_results WITH (security_barrier) AS
  SELECT r.id, r.ref, r.course_id, c.title, r.user_id = core.my_user() AS mine, u.name AS person, r.score_bps, r.passed, r.taken_at, r.expires_at
  FROM core.course_results r JOIN core.courses c ON c.id = r.course_id JOIN core.users u ON u.id = r.user_id WHERE r.org_id = core.me();

CREATE VIEW partner_api.prospects WITH (security_barrier) AS
  SELECT p.*, u.name AS owner, pr.name AS product_name, pr.slug AS product_slug, e.id AS enquiry_id, e.ref AS enquiry_ref FROM core.prospects p LEFT JOIN core.users u ON u.id = p.owner_user_id LEFT JOIN core.products pr ON pr.id = p.product_id
  LEFT JOIN core.enquiries e ON e.prospect_id = p.id WHERE p.partner_org_id = core.me();
CREATE VIEW partner_api.prospect_contacts WITH (security_barrier) AS SELECT c.* FROM core.prospect_contacts c JOIN core.prospects p ON p.id = c.prospect_id WHERE p.partner_org_id = core.me();
CREATE VIEW partner_api.referral_links WITH (security_barrier) AS
  SELECT l.id, l.code, l.campaign, l.headline, l.message, l.active, l.created_at, l.product_id, p.name AS product_name,
         coalesce((SELECT sum(v.visits)::int FROM core.link_visits v WHERE v.link_id = l.id), 0) AS visits,
         (SELECT count(*)::int FROM core.enquiries e WHERE e.link_id = l.id) AS enquiries,
         (SELECT count(*)::int FROM core.leads x JOIN core.enquiries e ON e.id = x.enquiry_id WHERE e.link_id = l.id) AS leads,
         (SELECT count(*)::int FROM core.opportunities d JOIN core.leads x ON x.id = d.lead_id JOIN core.enquiries e ON e.id = x.enquiry_id WHERE e.link_id = l.id AND d.stage_type = 'won') AS won
  FROM core.referral_links l JOIN core.products p ON p.id = l.product_id WHERE l.partner_org_id = core.me();

CREATE OR REPLACE VIEW partner_api.leads WITH (security_barrier) AS
  SELECT l.id, l.ref, l.product_id, p.name AS product_name, p.currency, l.company_name, l.country, l.website, l.contact_name, l.contact_email,
         l.contact_phone, l.requirement, l.expected_value_minor, l.status, l.partner_message, l.submitted_at, l.protected_until, op.id AS deal_id,
         l.industry, l.origin, l.expected_close, l.notes, l.score, l.score_reasons, l.prospect_id, l.decided_at
  FROM core.leads l
  JOIN core.products p ON p.id = l.product_id
  LEFT JOIN core.opportunities op ON op.lead_id = l.id
  WHERE l.partner_org_id = core.me();
CREATE OR REPLACE VIEW partner_api.deals WITH (security_barrier) AS
  SELECT o.id, o.ref, o.product_id, p.name AS product_name, p.brand_mode,
         CASE WHEN p.brand_mode = 'supplier' THEN so.name END AS brand_name,
         p.sales_control, p.currency, l.company_name AS customer_name, l.requirement, l.expected_value_minor,
         CASE WHEN l.partner_org_id = core.me() THEN l.contact_name END AS contact_name,
         CASE WHEN l.partner_org_id = core.me() THEN l.contact_email END AS contact_email,
         CASE WHEN l.partner_org_id = core.me() THEN l.contact_phone END AS contact_phone,
         o.workflow, o.stage_key, o.stage_type, o.created_at, l.protected_until,
         coalesce((SELECT es.share_bps FROM core.entitlements e JOIN core.entitlement_shares es ON es.entitlement_id = e.id
                    WHERE e.opportunity_id = o.id AND es.partner_org_id = core.me()), sh.share_bps) AS my_share_bps,
         l.partner_org_id = core.me() AS mine, l.expected_close, l.score, o.last_activity_at, o.closed_at, o.partner_user_id, pu.name AS partner_owner, l.country, l.industry, l.submitted_at
  FROM core.opportunities o
  JOIN core.products p ON p.id = o.product_id
  JOIN core.leads l ON l.id = o.lead_id
  JOIN core.organizations so ON so.id = o.supplier_org_id
  LEFT JOIN core.users pu ON pu.id = o.partner_user_id AND l.partner_org_id = core.me()
  LEFT JOIN core.opportunity_shares sh ON sh.opportunity_id = o.id AND sh.partner_org_id = core.me()
  WHERE o.partner_org_id = core.me() OR sh.partner_org_id IS NOT NULL;
CREATE VIEW partner_api.demo_slots WITH (security_barrier) AS
  SELECT s.id, p.id AS product_id, s.starts_at, s.minutes, s.mode, CASE WHEN p.brand_mode = 'supplier' THEN s.place END AS place FROM core.demo_slots s
  JOIN core.current_sources cs ON cs.offer_id = s.offer_id JOIN core.products p ON p.id = cs.product_id
  WHERE NOT s.cancelled AND NOT EXISTS (SELECT 1 FROM core.demos d WHERE d.slot_id = s.id AND d.status <> 'cancelled');
CREATE VIEW partner_api.demos WITH (security_barrier) AS
  SELECT m.id, m.ref, m.opportunity_id, d.product_name, d.customer_name, m.mode, m.attendees, m.focus, m.preferred_times, m.status, m.starts_at, m.minutes, m.place, m.meeting_link, m.attended, m.outcome, m.questions, m.next_step, m.recording_link, m.rating, m.feedback, m.created_at,
         CASE WHEN d.brand_mode = 'supplier' THEN u.name WHEN m.presenter_id IS NOT NULL THEN 'Product Specialist' END AS presenter
  FROM core.demos m JOIN partner_api.deals d ON d.id = m.opportunity_id LEFT JOIN core.users u ON u.id = m.presenter_id;
CREATE VIEW partner_api.quotes WITH (security_barrier) AS
  SELECT q.id, q.ref, q.opportunity_id, q.version, d.product_name, d.customer_name, core.public_lines(q.lines) AS lines, q.currency, q.discount_bps, q.tax_bps, q.subtotal_minor, q.discount_minor, q.base_minor, q.recurring_base_minor, q.scope, q.terms, q.valid_until, q.status,
         q.decision_note, q.sent_at, q.viewed_at, q.accepted_at, q.accepted_name, q.decline_reason, q.created_at
  FROM core.quotes q JOIN partner_api.deals d ON d.id = q.opportunity_id;
CREATE OR REPLACE VIEW partner_api.orders WITH (security_barrier) AS
  SELECT o.id, o.ref, o.opportunity_id, p.name AS product_name, o.kind, o.billing, o.currency, o.quantity, o.status, o.delivered_at, d.customer_name, o.created_at, st.renews_at, st.stars, st.steps, st.steps_done
  FROM core.orders o JOIN partner_api.deals d ON d.id = o.opportunity_id JOIN core.products p ON p.id = o.product_id JOIN core.order_state st ON st.order_id = o.id;
CREATE VIEW partner_api.sales WITH (security_barrier) AS
  SELECT i.id, o.id AS order_id, o.opportunity_id, o.product_name, d.country, d.industry, i.trigger, i.currency, (i.base_minor - i.refunded_minor * i.base_minor / i.total_minor)::bigint AS base_minor, i.paid_at
  FROM core.invoices i JOIN partner_api.orders o ON o.id = i.order_id JOIN partner_api.deals d ON d.id = o.opportunity_id WHERE i.paid_at IS NOT NULL AND d.mine;
CREATE OR REPLACE VIEW partner_api.earnings WITH (security_barrier) AS
  SELECT y.id, y.currency, y.amount_minor, y.base_minor, y.explanation, y.status, y.release_after, y.hold_reason, y.created_at,
         i.ref AS invoice_ref, i.trigger, i.period_no, op.id AS opportunity_id, op.ref AS deal_ref, l.company_name AS customer_name, p.name AS product_name, po.ref AS payout_ref, y.kind
  FROM core.payables y
  LEFT JOIN core.invoices i ON i.id = y.invoice_id
  LEFT JOIN core.orders o ON o.id = y.order_id
  LEFT JOIN core.opportunities op ON op.id = coalesce(o.opportunity_id, y.opportunity_id)
  LEFT JOIN core.leads l ON l.id = op.lead_id
  LEFT JOIN core.products p ON p.id = coalesce(o.product_id, op.product_id)
  LEFT JOIN core.payouts po ON po.id = y.payout_id
  WHERE y.kind IN ('commission', 'milestone', 'fee') AND y.org_id = core.me();
CREATE VIEW partner_api.entitlements WITH (security_barrier) AS
  SELECT e.id, d.id AS opportunity_id, d.customer_name, d.product_name, d.currency, e.created_at, e.agreement_version, cp.version AS policy_version, cp.components, d.my_share_bps,
         EXISTS (SELECT 1 FROM core.orders o WHERE o.opportunity_id = d.id AND o.status = 'active' AND o.billing <> 'one_time') AS recurring
  FROM core.entitlements e JOIN partner_api.deals d ON d.id = e.opportunity_id JOIN core.commission_policies cp ON cp.id = e.policy_id;
-- A lead partner sees results of partners they brought in, not their customers.
CREATE VIEW partner_api.sub_partners WITH (security_barrier) AS
  SELECT o.id, o.name, o.country, o.status, o.override_bps, st.leads, st.active, st.won FROM core.organizations o JOIN core.partner_stats st ON st.partner_org_id = o.id WHERE o.lead_partner_id = core.me();
CREATE VIEW partner_api.stats WITH (security_barrier) AS SELECT * FROM core.partner_stats WHERE partner_org_id = core.me();
CREATE VIEW partner_api.ranking WITH (security_barrier) AS
  SELECT rank() OVER (ORDER BY st.won DESC, st.accepted DESC)::int AS place, CASE WHEN o.public_profile OR o.id = core.me() THEN o.name ELSE 'A partner' END AS name, o.id = core.me() AS mine, o.country, st.won, st.stars
  FROM core.partner_stats st JOIN core.organizations o ON o.id = st.partner_org_id WHERE o.status = 'active' AND st.won > 0;
CREATE VIEW partner_api.consents WITH (security_barrier) AS
  SELECT DISTINCT ON (d.id, c.channel) d.id AS opportunity_id, c.channel, c.allowed, c.given_by, c.at FROM core.consents c JOIN core.opportunities d ON d.customer_id = c.customer_id AND d.partner_org_id = c.partner_org_id
  WHERE c.partner_org_id = core.me() ORDER BY d.id, c.channel, c.id DESC;

-- Supplier ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW supplier_api.categories AS SELECT id, name, regulated, must_disclose_supplier FROM core.categories WHERE active;
CREATE OR REPLACE VIEW supplier_api.offers WITH (security_barrier) AS
  SELECT f.id, f.ref, f.title, f.description, c.name AS category, f.billing, f.currency, f.pricing_model, f.net_price_minor, f.list_price_minor,
         f.total_commission_bps, f.white_label_allowed, f.delivery_terms, f.status, f.decision_note, f.created_at,
         EXISTS (SELECT 1 FROM core.product_sources s JOIN core.products p ON p.id = s.product_id
                  WHERE s.offer_id = f.id AND s.active_to IS NULL AND p.status = 'published') AS live, f.details
  FROM core.supplier_offers f JOIN core.categories c ON c.id = f.category_id
  WHERE f.supplier_org_id = core.me();
CREATE VIEW supplier_api.products WITH (security_barrier) AS
  SELECT p.id, p.name, p.status, p.brand_mode, p.recruitment, p.training_required, p.industries, p.segments, p.countries, c.name AS category, s.offer_id, r.stars, r.ratings
  FROM core.products p JOIN core.current_sources s ON s.product_id = p.id JOIN core.categories c ON c.id = p.category_id LEFT JOIN core.product_ratings r ON r.product_id = p.id WHERE s.supplier_org_id = core.me();
CREATE VIEW supplier_api.content WITH (security_barrier) AS
  SELECT i.id, i.offer_id, i.kind, i.title, i.body, i.link, i.file_id, i.industry, i.status, i.decision_note, i.created_at, f.title AS offer_title FROM core.content_items i LEFT JOIN core.supplier_offers f ON f.id = i.offer_id WHERE i.org_id = core.me();
CREATE VIEW supplier_api.partnerships WITH (security_barrier) AS
  SELECT ps.id, p.name AS product_name, ps.status, ps.pitch, ps.supplier_opinion, ps.supplier_note, ps.applied_at, o.name AS partner_name, o.country, o.partner_type, o.industries, o.segments, o.verification = 'verified' AS verified, st.won, st.stars
  FROM core.partnerships ps JOIN core.products p ON p.id = ps.product_id JOIN core.current_sources s ON s.product_id = p.id JOIN core.organizations o ON o.id = ps.partner_org_id JOIN core.partner_stats st ON st.partner_org_id = o.id
  WHERE s.supplier_org_id = core.me();
CREATE VIEW supplier_api.matches WITH (security_barrier) AS
  SELECT o.id AS partner_org_id, p.id AS product_id, p.name AS product_name, c.name AS category, p.industries AS product_industries, p.segments AS product_segments, p.countries AS product_countries,
         o.name AS partner_name, o.country, o.partner_type, o.industries, o.segments, o.coverage, st.won, st.stars,
         (SELECT count(*)::int FROM core.opportunities d JOIN core.products x ON x.id = d.product_id WHERE d.partner_org_id = o.id AND d.stage_type = 'won' AND x.category_id = p.category_id) AS won_in_category
  FROM core.products p JOIN core.current_sources s ON s.product_id = p.id JOIN core.categories c ON c.id = p.category_id JOIN core.organizations o ON o.kind = 'partner' AND o.status = 'active' AND o.public_profile
  JOIN core.partner_stats st ON st.partner_org_id = o.id
  WHERE s.supplier_org_id = core.me() AND p.status = 'published' AND NOT EXISTS (SELECT 1 FROM core.partnerships x WHERE x.partner_org_id = o.id AND x.product_id = p.id);
CREATE OR REPLACE VIEW supplier_api.leads WITH (security_barrier) AS
  SELECT l.id, l.ref, f.title AS offer_title, l.company_name, l.country, l.requirement, l.supplier_response, l.supplier_note, l.submitted_at, po.name AS partner_name, l.industry, l.expected_close, l.score, l.score_reasons
  FROM core.leads l
  JOIN core.current_sources s ON s.product_id = l.product_id
  JOIN core.supplier_offers f ON f.id = s.offer_id
  JOIN core.organizations po ON po.id = l.partner_org_id
  WHERE s.supplier_org_id = core.me() AND l.status IN ('submitted', 'info_requested') AND l.conflict_level = 'none';
CREATE OR REPLACE VIEW supplier_api.deals WITH (security_barrier) AS
  SELECT o.id, o.ref, p.name AS product_name, p.brand_mode, p.sales_control, l.company_name AS customer_name, l.country, l.requirement,
         po.name AS partner_name, po.country AS partner_country, po.industries AS partner_industries,
         CASE WHEN p.brand_mode = 'supplier' THEN pu.name END AS partner_contact_name,
         CASE WHEN p.brand_mode = 'supplier' THEN pu.email END AS partner_contact_email,
         o.workflow, o.stage_key, o.stage_type, o.created_at, o.supplier_rep_id, rep.name AS rep, o.supplier_tech_id, tech.name AS tech, o.last_activity_at, o.closed_at, l.industry, l.expected_close, l.score, o.partner_org_id, o.product_id, l.submitted_at
  FROM core.opportunities o
  JOIN core.products p ON p.id = o.product_id
  JOIN core.leads l ON l.id = o.lead_id
  JOIN core.organizations po ON po.id = o.partner_org_id
  JOIN core.users pu ON pu.id = l.created_by
  LEFT JOIN core.memberships rm ON rm.user_id = o.supplier_rep_id AND rm.org_id = core.me() LEFT JOIN core.users rep ON rep.id = rm.user_id
  LEFT JOIN core.memberships tm ON tm.user_id = o.supplier_tech_id AND tm.org_id = core.me() LEFT JOIN core.users tech ON tech.id = tm.user_id
  WHERE o.supplier_org_id = core.me();
CREATE VIEW supplier_api.demo_slots WITH (security_barrier) AS
  SELECT s.id, s.offer_id, f.title AS offer_title, s.starts_at, s.minutes, s.mode, s.place, EXISTS (SELECT 1 FROM core.demos d WHERE d.slot_id = s.id AND d.status <> 'cancelled') AS booked
  FROM core.demo_slots s JOIN core.supplier_offers f ON f.id = s.offer_id WHERE f.supplier_org_id = core.me() AND NOT s.cancelled;
CREATE VIEW supplier_api.demos WITH (security_barrier) AS
  SELECT m.id, m.ref, m.opportunity_id, d.product_name, d.customer_name, d.partner_name, d.brand_mode, m.mode, m.attendees, m.focus, m.preferred_times, m.status, m.starts_at, m.minutes, m.place, m.meeting_link, m.presenter_id, u.name AS presenter, m.attended, m.outcome, m.questions, m.next_step, m.recording_link, m.rating, m.feedback, m.created_at
  FROM core.demos m JOIN supplier_api.deals d ON d.id = m.opportunity_id LEFT JOIN core.users u ON u.id = m.presenter_id;
-- Prices appear only where the company sets them. Otherwise it sees what was sold and what it will receive.
CREATE VIEW supplier_api.quotes WITH (security_barrier) AS
  SELECT q.id, q.ref, q.opportunity_id, q.version, d.customer_name, d.product_name, q.currency, q.status, q.scope, q.valid_until, q.created_at, q.sent_at, q.accepted_at, q.decline_reason,
         (SELECT jsonb_agg(CASE WHEN f.pricing_model = 'share' THEN l - 'unitNetMinor' ELSE l - 'unitPriceMinor' END) FROM jsonb_array_elements(q.lines) l) AS lines,
         CASE WHEN f.pricing_model = 'share' THEN q.base_minor END AS base_minor, CASE WHEN f.pricing_model = 'share' THEN q.discount_bps END AS discount_bps
  FROM core.quotes q JOIN supplier_api.deals d ON d.id = q.opportunity_id JOIN core.supplier_offers f ON f.id = q.offer_id WHERE f.supplier_org_id = core.me();
CREATE OR REPLACE VIEW supplier_api.orders WITH (security_barrier) AS
  SELECT o.id, o.ref, o.opportunity_id, f.title AS offer_title, cu.name AS customer_name, o.kind, o.billing, o.currency, o.quantity, o.status, o.delivered_at,
         EXISTS (SELECT 1 FROM core.invoices i WHERE i.order_id = o.id AND i.status IN ('paid', 'part_refunded')) AS customer_paid, o.created_at, st.renews_at, st.stars, st.steps, st.steps_done
  FROM core.orders o JOIN core.supplier_offers f ON f.id = o.offer_id JOIN core.customers cu ON cu.id = o.customer_id JOIN core.order_state st ON st.order_id = o.id
  WHERE f.supplier_org_id = core.me();
CREATE VIEW supplier_api.onboarding_steps WITH (security_barrier) AS
  SELECT s.id, s.order_id, s.position, s.title, s.owner = 'supplier' AS yours, s.done_at FROM core.onboarding_steps s JOIN supplier_api.orders o ON o.id = s.order_id;
CREATE OR REPLACE VIEW supplier_api.earnings WITH (security_barrier) AS
  SELECT y.id, y.currency, y.amount_minor, y.status, y.release_after, y.hold_reason, y.created_at, i.ref AS invoice_ref, i.period_no,
         o.ref AS order_ref, cu.name AS customer_name, f.title AS product_name, po.ref AS payout_ref, y.kind, y.explanation, o.opportunity_id, i.trigger
  FROM core.payables y
  LEFT JOIN core.invoices i ON i.id = y.invoice_id
  LEFT JOIN core.supplier_offers f ON f.id = i.offer_id
  LEFT JOIN core.orders o ON o.id = y.order_id
  LEFT JOIN core.customers cu ON cu.id = o.customer_id
  LEFT JOIN core.payouts po ON po.id = y.payout_id
  WHERE y.kind IN ('supplier', 'fee') AND y.org_id = core.me();
CREATE VIEW supplier_api.partner_results WITH (security_barrier) AS
  SELECT o.id, o.name, o.country, o.partner_type, coalesce(a.leads, 0) AS leads, coalesce(b.deals, 0) AS deals, coalesce(b.won, 0) AS won, coalesce(c.demos, 0) AS demos,
         (SELECT max(d.last_activity_at) FROM supplier_api.deals d WHERE d.partner_org_id = o.id) AS last_activity_at,
         (SELECT coalesce(jsonb_object_agg(currency, total), '{}') FROM (SELECT y.currency, sum(y.amount_minor)::text AS total FROM supplier_api.earnings y JOIN supplier_api.deals d ON d.id = y.opportunity_id WHERE d.partner_org_id = o.id AND y.status <> 'reversed' GROUP BY y.currency) z) AS revenue
  FROM core.organizations o
  LEFT JOIN (SELECT l.partner_org_id, count(*)::int AS leads FROM core.leads l JOIN core.current_sources s ON s.product_id = l.product_id WHERE s.supplier_org_id = core.me() AND l.conflict_level = 'none' GROUP BY 1) a ON a.partner_org_id = o.id
  LEFT JOIN (SELECT partner_org_id, count(*)::int AS deals, count(*) FILTER (WHERE stage_type = 'won')::int AS won FROM supplier_api.deals GROUP BY 1) b ON b.partner_org_id = o.id
  LEFT JOIN (SELECT d.partner_org_id, count(*)::int AS demos FROM supplier_api.demos m JOIN supplier_api.deals d ON d.id = m.opportunity_id WHERE m.status = 'completed' GROUP BY 1) c ON c.partner_org_id = o.id
  WHERE a.leads > 0 OR b.deals > 0;

-- The same for partners and companies ------------------------------------------------------
DO $$
DECLARE s text; me text; other text;
BEGIN
  FOREACH s IN ARRAY ARRAY['partner_api', 'supplier_api'] LOOP
    me := replace(s, '_api', '');
    EXECUTE format($v$CREATE VIEW %1$I.account WITH (security_barrier) AS
      SELECT o.id, o.ref, o.name, o.country, o.website, o.industries, o.segments, o.coverage, o.about, o.partner_type, o.public_profile, o.status, o.verification, o.verification_note, o.payout_schedule, o.brand_words,
             pl.name AS plan_name, pl.max_products, pl.max_team, pl.api_access, pl.monthly_minor AS plan_minor, pl.currency AS plan_currency
      FROM core.organizations o LEFT JOIN core.plans pl ON pl.id = coalesce(o.plan_id, (SELECT d.id FROM core.plans d WHERE d.kind = o.kind AND d.is_default)) WHERE o.id = core.me()$v$, s);
    EXECUTE format($v$CREATE VIEW %1$I.team WITH (security_barrier) AS SELECT u.id, u.name, u.email, m.role, m.joined_at, u.id = core.my_user() AS me FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = core.me()$v$, s);
    EXECUTE format($v$CREATE VIEW %1$I.invites WITH (security_barrier) AS SELECT id, email, role, override_bps, created_at, expires_at FROM core.access_links WHERE org_id = core.me() AND kind = 'invite' AND used_at IS NULL$v$, s);
    EXECUTE format($v$CREATE VIEW %1$I.notifications WITH (security_barrier) AS SELECT id, title, opportunity_id, place, created_at, read_at FROM core.notifications WHERE org_id = core.me() AND user_id = core.my_user()$v$, s);
    EXECUTE format($v$CREATE VIEW %1$I.payout_accounts WITH (security_barrier) AS SELECT id, method, holder, institution, country, hint, status, created_at FROM core.payout_accounts WHERE org_id = core.me() AND status <> 'replaced'$v$, s);
    EXECUTE format($v$CREATE VIEW %1$I.payout_requests WITH (security_barrier) AS SELECT id, status, created_at FROM core.payout_requests WHERE org_id = core.me()$v$, s);
    EXECUTE format($v$CREATE OR REPLACE VIEW %1$I.payouts WITH (security_barrier) AS SELECT id, ref, currency, amount_minor, status, bank_reference, created_at, paid_at, tax_minor FROM core.payouts WHERE org_id = core.me()$v$, s);
    EXECUTE format($v$CREATE VIEW %1$I.api_keys WITH (security_barrier) AS SELECT id, name, hint, role, created_at, last_used_at FROM core.api_keys WHERE org_id = core.me() AND revoked_at IS NULL$v$, s);
    EXECUTE format($v$CREATE VIEW %1$I.webhooks WITH (security_barrier) AS SELECT w.id, w.url, w.active, w.created_at, (SELECT max(b.sent_at) FROM core.outbox b WHERE b.webhook_id = w.id) AS last_sent_at, (SELECT count(*)::int FROM core.outbox b WHERE b.webhook_id = w.id AND b.status = 'failed') AS failures FROM core.webhooks w WHERE w.org_id = core.me()$v$, s);
    EXECUTE format($v$CREATE VIEW %1$I.comments WITH (security_barrier) AS SELECT c.id, c.opportunity_id, c.body, c.created_at, u.name AS author FROM core.comments c JOIN core.users u ON u.id = c.user_id WHERE c.org_id = core.me()$v$, s);
    EXECUTE format($v$CREATE OR REPLACE VIEW %1$I.tasks WITH (security_barrier) AS
      SELECT t.id, t.kind, t.title, t.lead_id, t.opportunity_id, t.due_at, t.escalated_at, t.notes, t.priority, t.assignee_id, u.name AS assignee, t.prospect_id, t.created_by IS NOT NULL AS manual
      FROM core.tasks t LEFT JOIN core.users u ON u.id = t.assignee_id WHERE t.org_id = core.me() AND t.status = 'open'$v$, s);
    -- Own files, files shared on a deal, and published sales material.
    EXECUTE format($v$CREATE VIEW %1$I.files WITH (security_barrier) AS
      SELECT f.id, f.opportunity_id, f.purpose, f.label, f.mime, f.size, f.created_at, f.org_id = core.me() AS mine, CASE WHEN f.org_id = core.me() THEN f.status ELSE 'delivered' END AS status
      FROM core.files f WHERE f.org_id = core.me()
        OR (f.status = 'delivered' AND %2$L = ANY (f.visible_to) AND f.opportunity_id IN (SELECT id FROM %1$I.deals))
        OR (f.status = 'delivered' AND f.id IN (SELECT file_id FROM %1$I.content))$v$, s, me);
    EXECUTE format($v$CREATE VIEW %1$I.tickets WITH (security_barrier) AS
      SELECT t.id, t.ref, t.kind, t.subject, t.priority, t.status, t.opportunity_id, t.lead_id, t.payable_id, t.appeals_id, t.due_at, t.created_at, t.resolution, t.org_id = core.me() AS mine, d.customer_name
      FROM core.tickets t LEFT JOIN %1$I.deals d ON d.id = t.opportunity_id WHERE t.org_id = core.me() OR (t.%2$I AND d.id IS NOT NULL)$v$, s, 'shared_with_' || me);
    other := CASE me WHEN 'partner' THEN $q$'Product Specialist'$q$ ELSE $q$'Partner'$q$ END;
    EXECUTE format($v$CREATE VIEW %1$I.ticket_messages WITH (security_barrier) AS
      SELECT m.id, m.ticket_id, m.created_at, m.org_id IS NOT DISTINCT FROM core.me() AS mine,
             CASE WHEN m.org_id = core.me() THEN u.name WHEN m.sender_kind = 'platform' THEN 'Platform' WHEN m.sender_kind = 'customer' THEN 'Customer' ELSE %2$s END AS sender,
             CASE WHEN m.org_id = core.me() THEN m.body ELSE coalesce(m.released_body, m.body) END AS body, CASE WHEN m.org_id = core.me() THEN m.status ELSE 'delivered' END AS status
      FROM core.ticket_messages m JOIN %1$I.tickets t ON t.id = m.ticket_id LEFT JOIN core.users u ON u.id = m.user_id WHERE NOT m.internal AND (m.status = 'delivered' OR m.org_id = core.me())$v$, s, other);
  END LOOP;
END $$;

-- Rights ----------------------------------------------------------------------------------
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA core TO app_system;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA core TO app_system;
GRANT UPDATE ON core.access_links, core.api_keys, core.webhooks, core.outbox, core.notifications, core.message_templates, core.plans, core.currency_rules, core.tax_rates, core.payout_accounts, core.payout_requests, core.categories,
  core.workflow_templates, core.product_options, core.exclusivities, core.files, core.content_items, core.courses, core.prospects, core.prospect_contacts, core.referral_links, core.link_visits, core.enquiries, core.demo_slots, core.demos,
  core.quotes, core.customer_links, core.onboarding_steps, core.tickets, core.ticket_messages TO app_system;
GRANT DELETE ON core.memberships, core.prospect_contacts, core.exclusivities, core.webhooks, core.tax_rates TO app_system;
GRANT SELECT ON ALL TABLES IN SCHEMA partner_api, customer_api TO app_partner;
GRANT SELECT ON ALL TABLES IN SCHEMA supplier_api TO app_supplier;
GRANT SELECT ON ALL TABLES IN SCHEMA customer_api TO app_customer;
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'core' AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'core' AND p.tablename = pg_tables.tablename) LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', t.tablename);
    EXECUTE format('CREATE POLICY system_only ON core.%I TO app_system USING (true) WITH CHECK (true)', t.tablename);
  END LOOP;
END $$;
