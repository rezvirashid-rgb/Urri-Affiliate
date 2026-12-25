-- Campaigns that are joined, pay their own rate and have targets; and sales material that replaces an earlier version.
SET search_path = core, public;

ALTER TABLE campaigns ADD needs_approval boolean NOT NULL DEFAULT false, ADD max_partners integer CHECK (max_partners > 0),
  ADD rate_bps integer CHECK (rate_bps BETWEEN 1 AND 10000), ADD target_kind text CHECK (target_kind IN ('leads', 'wins')), ADD target_count integer CHECK (target_count > 0);
CREATE TABLE campaign_joins (
  campaign_id uuid NOT NULL REFERENCES campaigns,
  org_id uuid NOT NULL REFERENCES organizations,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'declined')),
  requested_by uuid NOT NULL REFERENCES users,
  requested_at timestamptz NOT NULL,
  decided_by uuid REFERENCES users, decided_at timestamptz, note text,
  PRIMARY KEY (campaign_id, org_id)
);
-- A target of its own for one partner. Without one, the campaign's target applies.
CREATE TABLE campaign_targets (campaign_id uuid NOT NULL REFERENCES campaigns, org_id uuid NOT NULL REFERENCES organizations, target_count integer NOT NULL CHECK (target_count > 0), PRIMARY KEY (campaign_id, org_id));
ALTER TABLE leads ADD campaign_id uuid REFERENCES campaigns, ADD campaign_bps integer;
ALTER TABLE content_items ADD replaces_id uuid REFERENCES content_items;
GRANT SELECT, INSERT, UPDATE, DELETE ON campaign_joins, campaign_targets TO app_system;
ALTER TABLE campaign_joins ENABLE ROW LEVEL SECURITY;
ALTER TABLE campaign_targets ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON campaign_joins TO app_system USING (true) WITH CHECK (true);
CREATE POLICY system_only ON campaign_targets TO app_system USING (true) WITH CHECK (true);

-- The campaign a partner's referral falls under on a given day. Of several, the highest rate wins, then the latest start.
CREATE FUNCTION core.campaign_for(product uuid, partner uuid, day date) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  SELECT c.id FROM core.campaigns c WHERE c.product_id = product AND day BETWEEN c.starts_on AND c.ends_on
    AND partner <> 'd1ec7000-0000-4000-8000-000000000001'
    AND (NOT c.needs_approval OR EXISTS (SELECT 1 FROM core.campaign_joins j WHERE j.campaign_id = c.id AND j.org_id = partner AND j.status = 'approved'))
  ORDER BY c.rate_bps DESC NULLS LAST, c.starts_on DESC, c.id LIMIT 1
$$;
-- The campaign and its rate are fixed on the referral when it is made.
CREATE FUNCTION core.fix_campaign() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = core, public AS $$
BEGIN
  NEW.campaign_id := core.campaign_for(NEW.product_id, NEW.partner_org_id, NEW.submitted_at::date);
  SELECT rate_bps INTO NEW.campaign_bps FROM core.campaigns WHERE id = NEW.campaign_id;
  RETURN NEW;
END $$;
CREATE TRIGGER fix_campaign BEFORE INSERT ON leads FOR EACH ROW EXECUTE FUNCTION core.fix_campaign();

DO $$
DECLARE body text;
BEGIN
  -- The attribution record names the same campaign the referral was fixed to.
  body := pg_get_functiondef('core.record_attribution(core.leads)'::regprocedure);
  body := regexp_replace(body, '\(SELECT c\.id FROM core\.campaigns c WHERE [^\n]*LIMIT 1\),', 'l.campaign_id,');
  IF position('l.campaign_id' IN body) = 0 THEN RAISE EXCEPTION 'attribution function was not updated'; END IF;
  EXECUTE body;
  EXECUTE format('CREATE OR REPLACE VIEW partner_api.leads WITH (security_barrier) AS SELECT v.*, c.title AS campaign_title, l.campaign_bps FROM (%s) v JOIN core.leads l ON l.id = v.id LEFT JOIN core.campaigns c ON c.id = l.campaign_id', rtrim(pg_get_viewdef('partner_api.leads'::regclass), ';'));
  EXECUTE format('CREATE OR REPLACE VIEW partner_api.content WITH (security_barrier) AS SELECT v.*, i.replaces_id FROM (%s) v JOIN core.content_items i ON i.id = v.id', rtrim(pg_get_viewdef('partner_api.content'::regclass), ';'));
END $$;

CREATE OR REPLACE VIEW partner_api.campaigns WITH (security_barrier) AS
  SELECT c.id, c.title, c.terms, c.eligibility, c.special_rules, c.starts_on, c.ends_on, p.id AS product_id, p.name AS product_name, p.slug AS product_slug,
         CASE WHEN c.ends_on < current_date THEN 'ended' WHEN c.starts_on > current_date THEN 'coming' ELSE 'open' END AS state, c.ends_on - current_date AS days_left,
         c.needs_approval, c.rate_bps, j.status AS join_status, j.note AS join_note, p.partnership_status = 'approved' AS sells,
         c.max_partners IS NOT NULL AND (SELECT count(*) FROM core.campaign_joins x WHERE x.campaign_id = c.id AND x.status = 'approved') >= c.max_partners AS full,
         c.id = core.campaign_for(p.id, core.me(), current_date) AS applies,
         c.target_kind, coalesce(t.target_count, c.target_count) AS target,
         CASE c.target_kind
           WHEN 'leads' THEN (SELECT count(*)::int FROM core.leads l WHERE l.campaign_id = c.id AND l.partner_org_id = core.me() AND core.sees_lead(l.id))
           WHEN 'wins' THEN (SELECT count(*)::int FROM core.opportunities o JOIN core.leads l ON l.id = o.lead_id WHERE l.campaign_id = c.id AND l.partner_org_id = core.me() AND o.stage_type = 'won' AND core.sees_lead(l.id))
         END AS progress
  FROM core.campaigns c JOIN partner_api.products p ON p.id = c.product_id
    LEFT JOIN core.campaign_joins j ON j.campaign_id = c.id AND j.org_id = core.me()
    LEFT JOIN core.campaign_targets t ON t.campaign_id = c.id AND t.org_id = core.me();
