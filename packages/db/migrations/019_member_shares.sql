-- What an organization passes on to its own people. These rows never touch the platform's ledger:
-- the platform pays the organization, and the organization pays its members.
SET search_path = core, public;

CREATE TABLE member_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  user_id uuid REFERENCES users, -- empty means everyone without a rule of their own
  kind text NOT NULL CHECK (kind IN ('percent', 'fixed')),
  share_bps integer CHECK (share_bps BETWEEN 0 AND 10000),
  amount_minor bigint CHECK (amount_minor > 0),
  currency char(3),
  starts_on date NOT NULL,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'approved', 'declined')),
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users,
  decided_at timestamptz,
  CHECK (CASE kind WHEN 'percent' THEN share_bps IS NOT NULL AND amount_minor IS NULL AND currency IS NULL
                   ELSE share_bps IS NULL AND amount_minor IS NOT NULL AND currency IS NOT NULL END)
);
CREATE TABLE member_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  user_id uuid NOT NULL REFERENCES users,
  payable_id uuid NOT NULL REFERENCES payables,
  rule_id uuid NOT NULL REFERENCES member_rules,
  currency char(3) NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),
  created_at timestamptz NOT NULL,
  UNIQUE (payable_id, user_id)
);
GRANT SELECT, INSERT, UPDATE ON member_rules TO app_system;
GRANT SELECT, INSERT ON member_shares TO app_system;
ALTER TABLE member_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_shares ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON member_rules TO app_system USING (true) WITH CHECK (true);
CREATE POLICY system_only ON member_shares TO app_system USING (true) WITH CHECK (true);

-- Written beside each commission as it is created, so no path can forget it. A refund takes back the same part.
CREATE FUNCTION core.share_commission() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE l record; r core.member_rules; part bigint;
BEGIN
  IF NEW.kind NOT IN ('commission', 'milestone') THEN RETURN NEW; END IF;
  IF NEW.reverses_id IS NOT NULL THEN
    INSERT INTO core.member_shares (org_id, user_id, payable_id, rule_id, currency, amount_minor, created_at)
    SELECT s.org_id, s.user_id, NEW.id, s.rule_id, s.currency, trunc(s.amount_minor::numeric * NEW.amount_minor / p.amount_minor)::bigint, NEW.created_at
    FROM core.member_shares s JOIN core.payables p ON p.id = s.payable_id
    WHERE s.payable_id = NEW.reverses_id AND trunc(s.amount_minor::numeric * NEW.amount_minor / p.amount_minor) <> 0;
    RETURN NEW;
  END IF;
  SELECT x.created_by, x.submitted_at, m.role INTO l
  FROM core.opportunities o JOIN core.leads x ON x.id = o.lead_id
    JOIN core.organizations g ON g.id = x.partner_org_id AND g.account_type = 'organization'
    LEFT JOIN core.memberships m ON m.org_id = g.id AND m.user_id = x.created_by
  WHERE o.id = coalesce(NEW.opportunity_id, (SELECT opportunity_id FROM core.orders WHERE id = NEW.order_id)) AND x.partner_org_id = NEW.org_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  -- A person's own rule wins over the rule for everyone, which is meant for those who bring referrals.
  SELECT * INTO r FROM core.member_rules q
  WHERE q.org_id = NEW.org_id AND q.status = 'approved' AND q.starts_on <= (l.submitted_at AT TIME ZONE 'UTC')::date
    AND (q.user_id = l.created_by OR (q.user_id IS NULL AND coalesce(l.role, 'member') IN ('member', 'leader')))
  ORDER BY q.user_id NULLS LAST, q.starts_on DESC, q.decided_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
  part := CASE WHEN r.kind = 'percent' THEN trunc(NEW.amount_minor::numeric * r.share_bps / 10000)::bigint
               WHEN r.currency = NEW.currency THEN least(r.amount_minor, NEW.amount_minor) ELSE 0 END;
  IF part > 0 THEN
    INSERT INTO core.member_shares (org_id, user_id, payable_id, rule_id, currency, amount_minor, created_at)
    VALUES (NEW.org_id, l.created_by, NEW.id, r.id, NEW.currency, part, NEW.created_at);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER share_commission AFTER INSERT ON payables FOR EACH ROW EXECUTE FUNCTION core.share_commission();

-- Owners, admins and finance see everything. Anyone else sees their own shares and the terms that apply to them.
CREATE VIEW partner_api.member_rules WITH (security_barrier) AS
  SELECT r.id, r.user_id, u.name AS member, r.kind, r.share_bps, r.amount_minor, r.currency, r.starts_on, r.status,
         r.created_by, c.name AS proposed_by, r.created_at, d.name AS decided_by, r.decided_at
  FROM core.member_rules r LEFT JOIN core.users u ON u.id = r.user_id JOIN core.users c ON c.id = r.created_by LEFT JOIN core.users d ON d.id = r.decided_by
  WHERE r.org_id = core.me() AND (core.sees_money() OR (r.status = 'approved' AND (r.user_id IS NULL OR r.user_id = core.my_user())));
CREATE VIEW partner_api.member_shares WITH (security_barrier) AS
  SELECT s.id, s.user_id, u.name AS member, s.currency, s.amount_minor, s.created_at, l.company_name, y.status,
         s.user_id = core.my_user() AS mine
  FROM core.member_shares s JOIN core.users u ON u.id = s.user_id JOIN core.payables y ON y.id = s.payable_id
    LEFT JOIN core.orders o ON o.id = y.order_id
    JOIN core.opportunities p ON p.id = coalesce(y.opportunity_id, o.opportunity_id) JOIN core.leads l ON l.id = p.lead_id
  WHERE s.org_id = core.me() AND (core.sees_money() OR s.user_id = core.my_user());
GRANT SELECT ON partner_api.member_rules, partner_api.member_shares TO app_partner;
