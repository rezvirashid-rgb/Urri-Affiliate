-- Tiered shares, a team leader's incentive, payments to members, and what happens when someone leaves.
SET search_path = core, public;

ALTER TABLE member_rules ADD for_leader boolean NOT NULL DEFAULT false, ADD basis text CHECK (basis IN ('wins', 'revenue')), ADD tiers jsonb,
  DROP CONSTRAINT member_rules_kind_check, DROP CONSTRAINT member_rules_check,
  ADD CONSTRAINT member_rules_kind_check CHECK (kind IN ('percent', 'fixed', 'tiered')),
  ADD CONSTRAINT member_rules_shape CHECK (CASE kind
    WHEN 'percent' THEN share_bps IS NOT NULL AND amount_minor IS NULL AND currency IS NULL AND basis IS NULL
    WHEN 'fixed' THEN share_bps IS NULL AND amount_minor IS NOT NULL AND currency IS NOT NULL AND basis IS NULL
    ELSE share_bps IS NOT NULL AND amount_minor IS NULL AND basis IS NOT NULL AND tiers IS NOT NULL AND (basis = 'revenue') = (currency IS NOT NULL) END),
  ADD CONSTRAINT member_rules_leader CHECK (NOT for_leader OR (kind = 'percent' AND user_id IS NULL));
ALTER TABLE member_shares ADD as_leader boolean NOT NULL DEFAULT false;

CREATE TABLE exit_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  keep_pending boolean NOT NULL,
  set_by uuid NOT NULL REFERENCES users,
  set_at timestamptz NOT NULL
);
-- What the organization says it has paid its own people. No money moves through the platform here.
CREATE TABLE member_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  user_id uuid NOT NULL REFERENCES users,
  currency char(3) NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  paid_on date NOT NULL,
  reference text NOT NULL,
  recorded_by uuid NOT NULL REFERENCES users,
  recorded_at timestamptz NOT NULL
);
GRANT SELECT, INSERT ON exit_rules, member_payments TO app_system;
ALTER TABLE exit_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON exit_rules TO app_system USING (true) WITH CHECK (true);
CREATE POLICY system_only ON member_payments TO app_system USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION core.share_commission() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE l record; r core.member_rules; part bigint := 0; lead_rule core.member_rules; leader uuid; lead_part bigint; rate integer; reached bigint;
BEGIN
  IF NEW.kind NOT IN ('commission', 'milestone') THEN RETURN NEW; END IF;
  IF NEW.reverses_id IS NOT NULL THEN
    INSERT INTO core.member_shares (org_id, user_id, payable_id, rule_id, currency, amount_minor, created_at, as_leader)
    SELECT s.org_id, s.user_id, NEW.id, s.rule_id, s.currency, trunc(s.amount_minor::numeric * NEW.amount_minor / p.amount_minor)::bigint, NEW.created_at, s.as_leader
    FROM core.member_shares s JOIN core.payables p ON p.id = s.payable_id
    WHERE s.payable_id = NEW.reverses_id AND trunc(s.amount_minor::numeric * NEW.amount_minor / p.amount_minor) <> 0;
    RETURN NEW;
  END IF;
  SELECT x.created_by, x.submitted_at, m.role, m.team_id INTO l
  FROM core.opportunities o JOIN core.leads x ON x.id = o.lead_id
    JOIN core.organizations g ON g.id = x.partner_org_id AND g.account_type = 'organization'
    LEFT JOIN core.memberships m ON m.org_id = g.id AND m.user_id = x.created_by
  WHERE o.id = coalesce(NEW.opportunity_id, (SELECT opportunity_id FROM core.orders WHERE id = NEW.order_id)) AND x.partner_org_id = NEW.org_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  -- A member who has left keeps earning on referrals made while the organization's rule said so.
  IF l.role IS NOT NULL OR coalesce((SELECT keep_pending FROM core.exit_rules e WHERE e.org_id = NEW.org_id AND e.set_at <= l.submitted_at ORDER BY e.set_at DESC, e.id LIMIT 1), true) THEN
    -- A person's own rule wins over the rule for everyone, which is meant for those who bring referrals.
    SELECT * INTO r FROM core.member_rules q
    WHERE q.org_id = NEW.org_id AND q.status = 'approved' AND NOT q.for_leader AND q.starts_on <= (l.submitted_at AT TIME ZONE 'UTC')::date
      AND (q.user_id = l.created_by OR (q.user_id IS NULL AND coalesce(l.role, 'member') IN ('member', 'leader')))
    ORDER BY q.user_id NULLS LAST, q.starts_on DESC, q.decided_at DESC LIMIT 1;
    IF FOUND THEN
      rate := r.share_bps;
      IF r.kind = 'tiered' THEN
        -- The tier comes from what this person had done earlier in the month the referral was made, so it never changes afterwards.
        IF r.basis = 'wins' THEN
          SELECT count(*) INTO reached FROM core.opportunities o JOIN core.leads x ON x.id = o.lead_id
          WHERE x.partner_org_id = NEW.org_id AND x.created_by = l.created_by AND o.stage_type = 'won' AND o.closed_at >= date_trunc('month', l.submitted_at, 'UTC') AND o.closed_at <= l.submitted_at;
        ELSE
          SELECT coalesce(sum(y.amount_minor), 0) INTO reached FROM core.payables y LEFT JOIN core.orders d ON d.id = y.order_id
            JOIN core.opportunities o ON o.id = coalesce(y.opportunity_id, d.opportunity_id) JOIN core.leads x ON x.id = o.lead_id
          WHERE y.org_id = NEW.org_id AND x.created_by = l.created_by AND y.reverses_id IS NULL AND y.kind IN ('commission', 'milestone') AND y.currency = r.currency
            AND y.id <> NEW.id AND y.created_at >= date_trunc('month', l.submitted_at, 'UTC') AND y.created_at <= l.submitted_at;
        END IF;
        SELECT coalesce((SELECT (t->>'bps')::integer FROM jsonb_array_elements(r.tiers) t WHERE (t->>'from')::bigint <= reached ORDER BY (t->>'from')::bigint DESC LIMIT 1), r.share_bps) INTO rate;
      END IF;
      part := CASE WHEN r.kind <> 'fixed' THEN trunc(NEW.amount_minor::numeric * rate / 10000)::bigint
                   WHEN r.currency = NEW.currency THEN least(r.amount_minor, NEW.amount_minor) ELSE 0 END;
      IF part > 0 THEN
        INSERT INTO core.member_shares (org_id, user_id, payable_id, rule_id, currency, amount_minor, created_at)
        VALUES (NEW.org_id, l.created_by, NEW.id, r.id, NEW.currency, part, NEW.created_at);
      END IF;
    END IF;
  END IF;
  -- The team leader's incentive comes out of what the organization keeps. With no leader, it stays there.
  SELECT t.leader_id INTO leader FROM core.teams t JOIN core.memberships m ON m.org_id = t.org_id AND m.user_id = t.leader_id AND m.status = 'active' WHERE t.id = l.team_id;
  IF leader IS NULL OR leader = l.created_by THEN RETURN NEW; END IF;
  SELECT * INTO lead_rule FROM core.member_rules q WHERE q.org_id = NEW.org_id AND q.status = 'approved' AND q.for_leader AND q.starts_on <= (l.submitted_at AT TIME ZONE 'UTC')::date
  ORDER BY q.starts_on DESC, q.decided_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
  lead_part := least(trunc(NEW.amount_minor::numeric * lead_rule.share_bps / 10000)::bigint, NEW.amount_minor - part);
  IF lead_part > 0 THEN
    INSERT INTO core.member_shares (org_id, user_id, payable_id, rule_id, currency, amount_minor, created_at, as_leader)
    VALUES (NEW.org_id, leader, NEW.id, lead_rule.id, NEW.currency, lead_part, NEW.created_at, true);
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE VIEW partner_api.member_rules WITH (security_barrier) AS
  SELECT r.id, r.user_id, u.name AS member, r.kind, r.share_bps, r.amount_minor, r.currency, r.starts_on, r.status,
         r.created_by, c.name AS proposed_by, r.created_at, d.name AS decided_by, r.decided_at, r.for_leader, r.basis, r.tiers
  FROM core.member_rules r LEFT JOIN core.users u ON u.id = r.user_id JOIN core.users c ON c.id = r.created_by LEFT JOIN core.users d ON d.id = r.decided_by
  WHERE r.org_id = core.me() AND (core.sees_money() OR (r.status = 'approved' AND (r.user_id IS NULL OR r.user_id = core.my_user())));
CREATE OR REPLACE VIEW partner_api.member_shares WITH (security_barrier) AS
  SELECT s.id, s.user_id, u.name AS member, s.currency, s.amount_minor, s.created_at, l.company_name, y.status,
         s.user_id = core.my_user() AS mine, s.as_leader, y.reverses_id IS NOT NULL AS adjustment
  FROM core.member_shares s JOIN core.users u ON u.id = s.user_id JOIN core.payables y ON y.id = s.payable_id
    LEFT JOIN core.orders o ON o.id = y.order_id
    JOIN core.opportunities p ON p.id = coalesce(y.opportunity_id, o.opportunity_id) JOIN core.leads l ON l.id = p.lead_id
  WHERE s.org_id = core.me() AND (core.sees_money() OR s.user_id = core.my_user());
CREATE VIEW partner_api.member_payments WITH (security_barrier) AS
  SELECT p.id, p.user_id, u.name AS member, p.currency, p.amount_minor, p.paid_on, p.reference, p.user_id = core.my_user() AS mine
  FROM core.member_payments p JOIN core.users u ON u.id = p.user_id WHERE p.org_id = core.me() AND (core.sees_money() OR p.user_id = core.my_user());
-- What each person has been allocated, can be paid and has been paid. `here` is false once they have left.
CREATE VIEW partner_api.member_balances WITH (security_barrier) AS
  WITH s AS (SELECT user_id, currency, sum(amount_minor) AS total, coalesce(sum(amount_minor) FILTER (WHERE status IN ('payable', 'processing', 'paid', 'clawed_back')), 0) AS released FROM partner_api.member_shares GROUP BY 1, 2),
       p AS (SELECT user_id, currency, sum(amount_minor) AS paid FROM partner_api.member_payments GROUP BY 1, 2)
  SELECT user_id, currency, u.name AS member, user_id = core.my_user() AS mine,
         EXISTS (SELECT 1 FROM core.memberships m WHERE m.org_id = core.me() AND m.user_id = u.id) AS here,
         coalesce(s.total, 0)::bigint AS total_minor, coalesce(s.released, 0)::bigint AS released_minor, coalesce(p.paid, 0)::bigint AS paid_minor,
         (coalesce(s.released, 0) - coalesce(p.paid, 0))::bigint AS owed_minor
  FROM s FULL JOIN p USING (user_id, currency) JOIN core.users u ON u.id = user_id;
CREATE VIEW partner_api.exit_rule WITH (security_barrier) AS
  SELECT keep_pending, set_at FROM core.exit_rules WHERE org_id = core.me() ORDER BY set_at DESC, id LIMIT 1;
GRANT SELECT ON partner_api.member_payments, partner_api.member_balances, partner_api.exit_rule TO app_partner;
