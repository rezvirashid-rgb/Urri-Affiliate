-- Six roles in a partner organization, teams with a leader, and who sees which referral.
SET search_path = core, public;

ALTER TABLE memberships DROP CONSTRAINT memberships_role_check, ADD CONSTRAINT memberships_role_check
  CHECK (role IN ('admin', 'coordinator', 'finance', 'sales', 'product_manager', 'marketing', 'sales_manager', 'presales', 'success', 'member', 'owner', 'leader', 'viewer'));
ALTER TABLE memberships ADD status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended'));
-- What a team member sees. Organizations that exist already keep seeing everything, as they do today.
ALTER TABLE organizations ADD member_sees text NOT NULL DEFAULT 'all' CHECK (member_sees IN ('own', 'team', 'all'));
ALTER TABLE organizations ALTER member_sees SET DEFAULT 'own';

CREATE TABLE teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  name text NOT NULL,
  leader_id uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);
ALTER TABLE memberships ADD team_id uuid REFERENCES teams ON DELETE SET NULL;
GRANT SELECT, INSERT, UPDATE, DELETE ON teams TO app_system;
ALTER TABLE teams ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON teams TO app_system USING (true) WITH CHECK (true);

-- Salespeople become members, and the first admin of each partner becomes its owner.
UPDATE memberships m SET role = 'member' FROM organizations o WHERE o.id = m.org_id AND o.kind = 'partner' AND m.role = 'sales';
UPDATE access_links l SET role = 'member' FROM organizations o WHERE o.id = l.org_id AND o.kind = 'partner' AND l.role = 'sales';
UPDATE api_keys k SET role = 'member' FROM organizations o WHERE o.id = k.org_id AND o.kind = 'partner' AND k.role = 'sales';
UPDATE memberships m SET role = 'owner' FROM (
  SELECT DISTINCT ON (x.org_id) x.org_id, x.user_id FROM memberships x JOIN organizations o ON o.id = x.org_id
  WHERE o.kind = 'partner' AND x.role = 'admin' ORDER BY x.org_id, x.joined_at, x.user_id) first
  WHERE m.org_id = first.org_id AND m.user_id = first.user_id;

-- Whether a person may see what belongs to a colleague (`owner`).
CREATE FUNCTION core.member_sees(org uuid, who uuid, owner uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  SELECT EXISTS (SELECT 1 FROM core.memberships m JOIN core.organizations o ON o.id = m.org_id WHERE m.org_id = org AND m.user_id = who AND m.status = 'active' AND (
    m.role IN ('owner', 'admin', 'finance', 'viewer') OR owner = who OR (m.role <> 'leader' AND o.member_sees = 'all')
    OR ((m.role = 'leader' OR o.member_sees = 'team') AND m.team_id IS NOT NULL AND EXISTS (SELECT 1 FROM core.memberships t WHERE t.org_id = org AND t.user_id = owner AND t.team_id = m.team_id))))
$$;
CREATE FUNCTION core.sees(owner uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$ SELECT core.member_sees(core.me(), core.my_user(), owner) $$;
-- A referral belongs to whoever registered it and to whoever was asked to look after it. Partners it is shared with see it as before.
CREATE FUNCTION core.sees_lead(lead uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  SELECT lead IS NULL OR EXISTS (SELECT 1 FROM core.leads l LEFT JOIN core.opportunities o ON o.lead_id = l.id WHERE l.id = lead
    AND (l.partner_org_id <> core.me() OR core.sees(l.created_by) OR core.sees(o.partner_user_id)))
$$;
CREATE FUNCTION core.sees_deal(deal uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  SELECT deal IS NULL OR EXISTS (SELECT 1 FROM core.opportunities o WHERE o.id = deal AND core.sees_lead(o.lead_id))
$$;
CREATE FUNCTION core.sees_money() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  SELECT EXISTS (SELECT 1 FROM core.memberships WHERE org_id = core.me() AND user_id = core.my_user() AND role IN ('owner', 'admin', 'finance'))
$$;

-- Narrows each partner view to what the person may see. Views built on these follow them.
DO $$
DECLARE v record;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('leads', 'core.sees_lead(v.id)'), ('deals', 'core.sees_deal(v.id)'), ('activities', 'core.sees_deal(v.opportunity_id)'), ('events', 'core.sees_deal(v.opportunity_id)'),
    ('conversations', 'core.sees_deal(v.opportunity_id)'), ('files', 'core.sees_deal(v.opportunity_id)'), ('comments', 'core.sees_deal(v.opportunity_id)'),
    ('tasks', 'core.sees_deal(v.opportunity_id) AND core.sees_lead(v.lead_id)'), ('prospects', 'v.owner_user_id IS NULL OR core.sees(v.owner_user_id)'),
    ('earnings', 'core.sees_money()'), ('payouts', 'core.sees_money()'), ('payout_requests', 'core.sees_money()'), ('payout_accounts', 'core.sees_money()')
  ) AS t(name, rule) LOOP
    EXECUTE format('CREATE OR REPLACE VIEW partner_api.%I WITH (security_barrier) AS SELECT * FROM (%s) v WHERE %s', v.name, rtrim(pg_get_viewdef(format('partner_api.%I', v.name)::regclass), ';'), v.rule);
  END LOOP;
END $$;

CREATE OR REPLACE VIEW partner_api.team WITH (security_barrier) AS
  SELECT u.id, u.name, u.email, m.role, m.joined_at, u.id = core.my_user() AS me, m.status, m.team_id, t.name AS team_name,
         CASE WHEN core.sees(u.id) THEN (SELECT count(*)::int FROM core.leads l WHERE l.partner_org_id = m.org_id AND l.created_by = u.id) END AS leads,
         CASE WHEN core.sees(u.id) THEN (SELECT count(*)::int FROM core.opportunities o JOIN core.leads l ON l.id = o.lead_id WHERE o.partner_org_id = m.org_id AND coalesce(o.partner_user_id, l.created_by) = u.id AND o.stage_type = 'won') END AS won
  FROM core.memberships m JOIN core.users u ON u.id = m.user_id LEFT JOIN core.teams t ON t.id = m.team_id WHERE m.org_id = core.me();
CREATE VIEW partner_api.teams WITH (security_barrier) AS
  SELECT t.id, t.name, t.leader_id, u.name AS leader, o.member_sees FROM core.teams t JOIN core.organizations o ON o.id = t.org_id LEFT JOIN core.users u ON u.id = t.leader_id WHERE t.org_id = core.me();
GRANT SELECT ON partner_api.teams TO app_partner;
