-- Product codes and availability, favourites, campaigns, member referral codes, links with a channel and an end, and one permanent attribution record per referral.
SET search_path = core, public;

ALTER TABLE products ADD code text NOT NULL UNIQUE DEFAULT core.next_ref('PR'),
  ADD availability text NOT NULL DEFAULT 'active' CHECK (availability IN ('active', 'unavailable', 'paused', 'discontinued'));

CREATE TABLE favourites (user_id uuid NOT NULL REFERENCES users, org_id uuid NOT NULL REFERENCES organizations, product_id uuid NOT NULL REFERENCES products, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, org_id, product_id));

CREATE TABLE campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products,
  title text NOT NULL, terms text NOT NULL, eligibility text, special_rules text,
  starts_on date NOT NULL, ends_on date NOT NULL CHECK (ends_on >= starts_on),
  -- The end date each warning was sent for, so an extended campaign warns again.
  warned_week date, warned_day date,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- A code a customer can type. `user_id` empty is the organization's own code. Codes are never deleted, so never reused.
CREATE TABLE referral_codes (
  code text PRIMARY KEY DEFAULT upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  org_id uuid NOT NULL REFERENCES organizations,
  user_id uuid REFERENCES users,
  UNIQUE NULLS NOT DISTINCT (org_id, user_id)
);
CREATE FUNCTION give_code() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = core, public AS $$
BEGIN
  IF TG_TABLE_NAME = 'organizations' THEN
    IF NEW.kind = 'partner' THEN INSERT INTO core.referral_codes (org_id) VALUES (NEW.id) ON CONFLICT (org_id, user_id) DO NOTHING; END IF;
  ELSIF EXISTS (SELECT 1 FROM core.organizations WHERE id = NEW.org_id AND kind = 'partner') THEN
    INSERT INTO core.referral_codes (org_id, user_id) VALUES (NEW.org_id, NEW.user_id) ON CONFLICT (org_id, user_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER give_code AFTER INSERT ON organizations FOR EACH ROW EXECUTE FUNCTION give_code();
CREATE TRIGGER give_code AFTER INSERT ON memberships FOR EACH ROW EXECUTE FUNCTION give_code();
INSERT INTO referral_codes (org_id) SELECT id FROM organizations WHERE kind = 'partner';
INSERT INTO referral_codes (org_id, user_id) SELECT m.org_id, m.user_id FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE o.kind = 'partner';

ALTER TABLE referral_links ADD user_id uuid REFERENCES users, ADD channel text, ADD ends_on date;
ALTER TABLE enquiries ADD referral_code text REFERENCES referral_codes;

CREATE TABLE attributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES leads,
  product_id uuid NOT NULL, campaign_id uuid REFERENCES campaigns,
  partner_org_id uuid NOT NULL, user_id uuid, team_id uuid, team_name text,
  link_id uuid REFERENCES referral_links, code text,
  customer_id uuid NOT NULL, policy_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('link', 'code', 'registered')),
  referred_at timestamptz NOT NULL,
  -- A correction is a new row that names the one it replaces and says why.
  corrects uuid REFERENCES attributions, reason text, CHECK (corrects IS NULL OR reason IS NOT NULL),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ON attributions (lead_id) WHERE corrects IS NULL;
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON attributions FOR EACH ROW EXECUTE FUNCTION refuse_change();

CREATE FUNCTION record_attribution(l core.leads) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = core, public AS $$
  INSERT INTO core.attributions (lead_id, product_id, campaign_id, partner_org_id, user_id, team_id, team_name, link_id, code, customer_id, policy_id, source, referred_at)
  SELECT l.id, l.product_id,
         (SELECT c.id FROM core.campaigns c WHERE c.product_id = l.product_id AND l.submitted_at::date BETWEEN c.starts_on AND c.ends_on ORDER BY c.starts_on DESC, c.id LIMIT 1),
         l.partner_org_id, who.id, m.team_id, t.name, k.id, coalesce(k.code, e.referral_code), l.customer_id, l.policy_id,
         CASE WHEN k.id IS NOT NULL THEN 'link' WHEN e.referral_code IS NOT NULL THEN 'code' ELSE 'registered' END, coalesce(e.created_at, l.submitted_at)
  FROM (SELECT 1) one
  LEFT JOIN core.enquiries e ON e.id = l.enquiry_id
  LEFT JOIN core.referral_links k ON k.id = e.link_id AND k.partner_org_id = l.partner_org_id
  LEFT JOIN core.referral_codes rc ON rc.code = e.referral_code AND rc.org_id = l.partner_org_id
  -- The member whose link or code brought the customer, otherwise whoever registered it, if they belong to the partner.
  LEFT JOIN LATERAL (SELECT coalesce(k.user_id, rc.user_id, (SELECT x.user_id FROM core.memberships x WHERE x.org_id = l.partner_org_id AND x.user_id = l.created_by)) AS id) who ON true
  LEFT JOIN core.memberships m ON m.org_id = l.partner_org_id AND m.user_id = who.id
  LEFT JOIN core.teams t ON t.id = m.team_id
$$;
CREATE FUNCTION attribute_lead() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = core, public AS $$
BEGIN PERFORM core.record_attribution(NEW); RETURN NEW; END $$;
CREATE TRIGGER attribute AFTER INSERT ON leads FOR EACH ROW EXECUTE FUNCTION attribute_lead();
SELECT record_attribution(l) FROM leads l;

GRANT SELECT, INSERT, UPDATE ON campaigns TO app_system;
GRANT SELECT, INSERT, DELETE ON favourites TO app_system;
GRANT SELECT, INSERT ON referral_codes, attributions TO app_system;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['campaigns', 'favourites', 'referral_codes', 'attributions'] LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY system_only ON core.%I TO app_system USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;

-- Views keep their columns and gain new ones at the end.
DO $$ BEGIN
  EXECUTE format('CREATE OR REPLACE VIEW customer_api.products WITH (security_barrier) AS SELECT v.*, p.code, p.availability FROM (%s) v JOIN core.products p ON p.id = v.id',
    rtrim(pg_get_viewdef('customer_api.products'::regclass), ';'));
  EXECUTE format('CREATE OR REPLACE VIEW partner_api.products WITH (security_barrier) AS SELECT v.*, p.code, p.availability,
      EXISTS (SELECT 1 FROM core.favourites f WHERE f.product_id = v.id AND f.org_id = core.me() AND f.user_id = core.my_user()) AS favourite,
      (SELECT max(coalesce((c->>''rateBps'')::int, (SELECT max((t->>''rateBps'')::int) FROM jsonb_array_elements(c->''tiers'') t))) FROM jsonb_array_elements(v.components) c) AS top_rate_bps
    FROM (%s) v JOIN core.products p ON p.id = v.id', rtrim(pg_get_viewdef('partner_api.products'::regclass), ';'));
END $$;

CREATE VIEW partner_api.campaigns WITH (security_barrier) AS
  SELECT c.id, c.title, c.terms, c.eligibility, c.special_rules, c.starts_on, c.ends_on, p.id AS product_id, p.name AS product_name, p.slug AS product_slug,
         CASE WHEN c.ends_on < current_date THEN 'ended' WHEN c.starts_on > current_date THEN 'coming' ELSE 'open' END AS state, c.ends_on - current_date AS days_left
  FROM core.campaigns c JOIN partner_api.products p ON p.id = c.product_id;

CREATE OR REPLACE VIEW partner_api.referral_links WITH (security_barrier) AS
  SELECT l.id, l.code, l.campaign, l.headline, l.message, l.active, l.created_at, l.product_id, p.name AS product_name,
         coalesce((SELECT sum(v.visits)::int FROM core.link_visits v WHERE v.link_id = l.id), 0) AS visits,
         (SELECT count(*)::int FROM core.enquiries e WHERE e.link_id = l.id) AS enquiries,
         (SELECT count(*)::int FROM core.leads x JOIN core.enquiries e ON e.id = x.enquiry_id WHERE e.link_id = l.id) AS leads,
         (SELECT count(*)::int FROM core.opportunities d JOIN core.leads x ON x.id = d.lead_id JOIN core.enquiries e ON e.id = x.enquiry_id WHERE e.link_id = l.id AND d.stage_type = 'won') AS won,
         l.channel, l.ends_on, u.name AS owner,
         CASE WHEN NOT l.active THEN 'paused' WHEN l.ends_on < current_date THEN 'expired' WHEN p.status <> 'published' OR p.availability <> 'active' THEN 'unavailable' ELSE 'active' END AS state
  FROM core.referral_links l JOIN core.products p ON p.id = l.product_id LEFT JOIN core.users u ON u.id = l.user_id
  WHERE l.partner_org_id = core.me() AND (l.user_id IS NULL OR core.sees(l.user_id));

CREATE VIEW partner_api.referral_codes WITH (security_barrier) AS
  SELECT c.code, c.user_id, u.name AS owner, c.user_id = core.my_user() AS mine,
         (SELECT count(*)::int FROM core.enquiries e WHERE e.referral_code = c.code) AS enquiries,
         (SELECT count(*)::int FROM core.attributions a WHERE a.partner_org_id = c.org_id AND a.user_id IS NOT DISTINCT FROM c.user_id AND c.user_id IS NOT NULL) AS referrals
  FROM core.referral_codes c LEFT JOIN core.users u ON u.id = c.user_id
  WHERE c.org_id = core.me() AND (c.user_id IS NULL OR (core.sees(c.user_id) AND EXISTS (SELECT 1 FROM core.memberships m WHERE m.org_id = c.org_id AND m.user_id = c.user_id AND m.status = 'active')));

CREATE VIEW partner_api.attributions WITH (security_barrier) AS
  SELECT a.id, a.lead_id, x.ref AS lead_ref, p.name AS product_name, p.code AS product_code, c.title AS campaign, o.name AS partner_name, o.ref AS partner_ref, u.name AS member_name, a.team_name,
         a.code, k.campaign AS link_name, k.channel, a.source AS came_by, a.referred_at, a.recorded_at, a.reason, pol.version AS terms_version,
         x.company_name AS customer_name, coalesce(d.stage_type, x.status) AS conversion
  FROM core.attributions a JOIN core.leads x ON x.id = a.lead_id JOIN core.products p ON p.id = a.product_id JOIN core.organizations o ON o.id = a.partner_org_id
  JOIN core.commission_policies pol ON pol.id = a.policy_id
  LEFT JOIN core.campaigns c ON c.id = a.campaign_id LEFT JOIN core.users u ON u.id = a.user_id LEFT JOIN core.referral_links k ON k.id = a.link_id
  LEFT JOIN core.opportunities d ON d.lead_id = x.id
  WHERE a.partner_org_id = core.me() AND core.sees_lead(a.lead_id);

GRANT SELECT ON partner_api.campaigns, partner_api.referral_codes, partner_api.attributions TO app_partner;
GRANT SELECT ON customer_api.products TO app_customer;

CREATE OR REPLACE VIEW customer_api.referral_pages WITH (security_barrier) AS
  SELECT l.code, l.headline, l.message, p.slug, o.name AS partner_name, CASE WHEN o.public_profile THEN o.ref END AS partner_ref
  FROM core.referral_links l JOIN core.products p ON p.id = l.product_id JOIN core.organizations o ON o.id = l.partner_org_id
  WHERE l.active AND (l.ends_on IS NULL OR l.ends_on >= current_date) AND p.status = 'published' AND p.availability = 'active' AND o.status = 'active';
