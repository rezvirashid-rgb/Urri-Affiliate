-- Incentives inside an organization, moving to another organization, and notices about tracking outages.
SET search_path = core, public;

CREATE TABLE incentives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  name text NOT NULL,
  metric text NOT NULL CHECK (metric IN ('referrals', 'wins')),
  target integer NOT NULL CHECK (target > 0),
  reward text NOT NULL, -- in the organization's words. The platform moves no money for it.
  starts_on date NOT NULL, ends_on date NOT NULL CHECK (ends_on >= starts_on),
  stopped_at timestamptz,
  created_by uuid NOT NULL REFERENCES users, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE transfer_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  from_org uuid NOT NULL REFERENCES organizations,
  to_org uuid NOT NULL REFERENCES organizations CHECK (to_org <> from_org),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'accepted', 'moved', 'declined', 'withdrawn')),
  note text,
  asked_at timestamptz NOT NULL, accepted_by uuid REFERENCES users, decided_by uuid REFERENCES users, decided_at timestamptz
);
CREATE UNIQUE INDEX ON transfer_requests (user_id) WHERE status IN ('asked', 'accepted');
CREATE TABLE incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message text NOT NULL,
  started_at timestamptz NOT NULL,
  resolved_at timestamptz CHECK (resolved_at >= started_at),
  created_by uuid NOT NULL REFERENCES users
);
GRANT SELECT, INSERT, UPDATE ON incentives, transfer_requests, incidents TO app_system;
ALTER TABLE incentives ENABLE ROW LEVEL SECURITY;
ALTER TABLE transfer_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE incidents ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON incentives TO app_system USING (true) WITH CHECK (true);
CREATE POLICY system_only ON transfer_requests TO app_system USING (true) WITH CHECK (true);
CREATE POLICY system_only ON incidents TO app_system USING (true) WITH CHECK (true);
