-- Visits to a link after it ended or was paused are counted on their own, and never credit anyone.
SET search_path = core, public;
ALTER TABLE link_visits ADD COLUMN late integer NOT NULL DEFAULT 0;
CREATE OR REPLACE VIEW partner_api.referral_links WITH (security_barrier) AS
  SELECT l.id, l.code, l.campaign, l.headline, l.message, l.active, l.created_at, l.product_id, p.name AS product_name,
         coalesce((SELECT sum(v.visits)::int FROM core.link_visits v WHERE v.link_id = l.id), 0) AS visits,
         (SELECT count(*)::int FROM core.enquiries e WHERE e.link_id = l.id) AS enquiries,
         (SELECT count(*)::int FROM core.leads x JOIN core.enquiries e ON e.id = x.enquiry_id WHERE e.link_id = l.id) AS leads,
         (SELECT count(*)::int FROM core.opportunities d JOIN core.leads x ON x.id = d.lead_id JOIN core.enquiries e ON e.id = x.enquiry_id WHERE e.link_id = l.id AND d.stage_type = 'won') AS won,
         l.channel, l.ends_on, u.name AS owner,
         CASE WHEN NOT l.active THEN 'paused' WHEN l.ends_on < current_date THEN 'expired' WHEN p.status <> 'published' OR p.availability <> 'active' THEN 'unavailable' ELSE 'active' END AS state,
         coalesce((SELECT sum(v.late)::int FROM core.link_visits v WHERE v.link_id = l.id), 0) AS late_visits
  FROM core.referral_links l JOIN core.products p ON p.id = l.product_id LEFT JOIN core.users u ON u.id = l.user_id
  WHERE l.partner_org_id = core.me() AND (l.user_id IS NULL OR core.sees(l.user_id));
