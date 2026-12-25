-- Units inside units, custom roles, exceptions for one person, products for a team and handing a lead to a colleague.
SET search_path = core, public;

ALTER TABLE teams ADD parent_id uuid REFERENCES teams ON DELETE SET NULL, ADD kind text NOT NULL DEFAULT 'team' CHECK (kind IN ('department', 'branch', 'team'));
CREATE TABLE custom_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  name text NOT NULL,
  actions text[] NOT NULL
);
CREATE UNIQUE INDEX ON custom_roles (org_id, lower(name));
ALTER TABLE memberships ADD custom_role_id uuid REFERENCES custom_roles, ADD granted text[] NOT NULL DEFAULT '{}', ADD removed text[] NOT NULL DEFAULT '{}';
CREATE TABLE team_products (team_id uuid NOT NULL REFERENCES teams ON DELETE CASCADE, product_id uuid NOT NULL REFERENCES products, PRIMARY KEY (team_id, product_id));
ALTER TABLE leads ADD handled_by uuid REFERENCES users;
GRANT SELECT, INSERT, UPDATE, DELETE ON custom_roles, team_products TO app_system;
ALTER TABLE custom_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE team_products ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON custom_roles TO app_system USING (true) WITH CHECK (true);
CREATE POLICY system_only ON team_products TO app_system USING (true) WITH CHECK (true);

-- A unit and everything inside it.
CREATE FUNCTION core.unit_tree(root uuid) RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  WITH RECURSIVE t AS (SELECT id FROM core.teams WHERE id = root UNION SELECT c.id FROM core.teams c JOIN t ON c.parent_id = t.id) SELECT id FROM t
$$;
CREATE OR REPLACE FUNCTION core.member_sees(org uuid, who uuid, owner uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  SELECT EXISTS (SELECT 1 FROM core.memberships m JOIN core.organizations o ON o.id = m.org_id WHERE m.org_id = org AND m.user_id = who AND m.status = 'active' AND (
    m.role IN ('owner', 'admin', 'finance', 'viewer') OR owner = who OR (m.role <> 'leader' AND o.member_sees = 'all')
    OR (m.role = 'leader' AND EXISTS (SELECT 1 FROM core.memberships t WHERE t.org_id = org AND t.user_id = owner AND t.team_id IN (SELECT core.unit_tree(m.team_id))))
    OR (o.member_sees = 'team' AND m.team_id IS NOT NULL AND EXISTS (SELECT 1 FROM core.memberships t WHERE t.org_id = org AND t.user_id = owner AND t.team_id = m.team_id))))
$$;
CREATE OR REPLACE FUNCTION core.sees_lead(lead uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  SELECT lead IS NULL OR EXISTS (SELECT 1 FROM core.leads l LEFT JOIN core.opportunities o ON o.lead_id = l.id WHERE l.id = lead
    AND (l.partner_org_id <> core.me() OR core.sees(l.created_by) OR core.sees(l.handled_by) OR core.sees(o.partner_user_id)))
$$;
-- Seeing money follows the role, the custom role and any exception. A removal always wins.
CREATE OR REPLACE FUNCTION core.sees_money() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  SELECT EXISTS (SELECT 1 FROM core.memberships m LEFT JOIN core.custom_roles r ON r.id = m.custom_role_id WHERE m.org_id = core.me() AND m.user_id = core.my_user()
    AND (m.role = 'owner' OR (NOT 'money' = ANY (m.removed) AND ('money' = ANY (m.granted) OR CASE WHEN r.id IS NULL THEN m.role IN ('admin', 'finance') ELSE 'money' = ANY (r.actions) END))))
$$;
-- The nearest unit with a list decides what its people may promote. Without one, everything is open.
CREATE FUNCTION core.team_allows(org uuid, who uuid, product uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  WITH RECURSIVE up AS (
    SELECT t.id, t.parent_id, 0 AS depth FROM core.memberships m JOIN core.teams t ON t.id = m.team_id WHERE m.org_id = org AND m.user_id = who AND m.role NOT IN ('owner', 'admin')
    UNION ALL SELECT t.id, t.parent_id, up.depth + 1 FROM up JOIN core.teams t ON t.id = up.parent_id WHERE up.depth < 20),
  nearest AS (SELECT u.id FROM up u WHERE EXISTS (SELECT 1 FROM core.team_products p WHERE p.team_id = u.id) ORDER BY u.depth LIMIT 1)
  SELECT NOT EXISTS (SELECT 1 FROM nearest) OR EXISTS (SELECT 1 FROM core.team_products p JOIN nearest n ON n.id = p.team_id WHERE p.product_id = product)
$$;

CREATE OR REPLACE VIEW partner_api.team WITH (security_barrier) AS
  SELECT u.id, u.name, u.email, m.role, m.joined_at, u.id = core.my_user() AS me, m.status, m.team_id, t.name AS team_name,
         CASE WHEN core.sees(u.id) THEN (SELECT count(*)::int FROM core.leads l WHERE l.partner_org_id = m.org_id AND l.created_by = u.id) END AS leads,
         CASE WHEN core.sees(u.id) THEN (SELECT count(*)::int FROM core.opportunities o JOIN core.leads l ON l.id = o.lead_id WHERE o.partner_org_id = m.org_id AND coalesce(o.partner_user_id, l.created_by) = u.id AND o.stage_type = 'won') END AS won,
         m.custom_role_id, r.name AS custom_role, m.granted, m.removed
  FROM core.memberships m JOIN core.users u ON u.id = m.user_id LEFT JOIN core.teams t ON t.id = m.team_id LEFT JOIN core.custom_roles r ON r.id = m.custom_role_id WHERE m.org_id = core.me();
CREATE OR REPLACE VIEW partner_api.teams WITH (security_barrier) AS
  SELECT t.id, t.name, t.leader_id, u.name AS leader, o.member_sees, t.parent_id, t.kind,
         ARRAY(SELECT p.product_id FROM core.team_products p WHERE p.team_id = t.id) AS product_ids
  FROM core.teams t JOIN core.organizations o ON o.id = t.org_id LEFT JOIN core.users u ON u.id = t.leader_id WHERE t.org_id = core.me();

DO $$
BEGIN
  EXECUTE format('CREATE OR REPLACE VIEW partner_api.products WITH (security_barrier) AS SELECT v.*, core.team_allows(core.me(), core.my_user(), v.id) AS team_open FROM (%s) v', rtrim(pg_get_viewdef('partner_api.products'::regclass), ';'));
  EXECUTE format('CREATE OR REPLACE VIEW partner_api.leads WITH (security_barrier) AS SELECT v.*, l.handled_by, (SELECT name FROM core.users WHERE id = l.handled_by) AS handler, l.created_by AS registered_by_id, (SELECT name FROM core.users WHERE id = l.created_by) AS registrar FROM (%s) v JOIN core.leads l ON l.id = v.id', rtrim(pg_get_viewdef('partner_api.leads'::regclass), ';'));
END $$;
