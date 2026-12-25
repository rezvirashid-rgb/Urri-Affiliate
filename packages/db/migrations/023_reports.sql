-- What the reports read, and a person's own monthly target.
SET search_path = core, public;

CREATE TABLE personal_targets (
  org_id uuid NOT NULL REFERENCES organizations,
  user_id uuid NOT NULL REFERENCES users,
  month date NOT NULL,
  target integer NOT NULL CHECK (target > 0),
  PRIMARY KEY (org_id, user_id, month)
);
GRANT SELECT, INSERT, UPDATE ON personal_targets TO app_system;
ALTER TABLE personal_targets ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON personal_targets TO app_system USING (true) WITH CHECK (true);

-- One row for each referral the reader may see, with everything the reports group by.
CREATE VIEW partner_api.performance WITH (security_barrier) AS
  SELECT l.id, l.ref, l.submitted_at, p.name AS product, p.currency, l.company_name,
         l.created_by AS user_id, u.name AS member, m.team_id, t.name AS team,
         l.status = 'accepted' AS accepted, coalesce(o.stage_type = 'won', false) AS won,
         k.id AS link_id, k.campaign AS link, k.channel, c.title AS campaign,
         CASE WHEN core.sees_money() THEN coalesce((SELECT sum(y.amount_minor) FROM core.payables y LEFT JOIN core.orders d ON d.id = y.order_id
           WHERE y.org_id = l.partner_org_id AND y.kind IN ('commission', 'milestone') AND coalesce(y.opportunity_id, d.opportunity_id) = o.id), 0)::bigint END AS commission
  FROM core.leads l JOIN core.products p ON p.id = l.product_id JOIN core.users u ON u.id = l.created_by
    LEFT JOIN core.memberships m ON m.org_id = l.partner_org_id AND m.user_id = l.created_by LEFT JOIN core.teams t ON t.id = m.team_id
    LEFT JOIN core.opportunities o ON o.lead_id = l.id LEFT JOIN core.enquiries e ON e.id = l.enquiry_id
    LEFT JOIN core.referral_links k ON k.id = e.link_id AND k.partner_org_id = l.partner_org_id LEFT JOIN core.campaigns c ON c.id = l.campaign_id
  WHERE l.partner_org_id = core.me() AND core.sees_lead(l.id);
CREATE VIEW partner_api.link_days WITH (security_barrier) AS
  SELECT k.id AS link_id, k.campaign AS link, k.channel, v.day, v.visits FROM core.link_visits v JOIN core.referral_links k ON k.id = v.link_id
  WHERE k.partner_org_id = core.me() AND (k.user_id IS NULL OR core.sees(k.user_id));
GRANT SELECT ON partner_api.performance, partner_api.link_days TO app_partner;
