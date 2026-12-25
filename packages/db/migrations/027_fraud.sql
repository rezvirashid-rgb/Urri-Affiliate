-- Watching referrals for abuse, and holding money while a case is looked into.
SET search_path = core, public;

-- Codes that did not work: mistyped, altered or ended. Only the code and a daily count, nothing about the visitor.
CREATE TABLE bad_codes (code text NOT NULL, day date NOT NULL, reason text NOT NULL CHECK (reason IN ('unknown', 'ended')), tries integer NOT NULL DEFAULT 1, PRIMARY KEY (code, day));
CREATE TABLE fraud_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  subject text NOT NULL,
  outcome text CHECK (outcome IN ('cleared', 'confirmed')), -- empty while open
  opened_by uuid NOT NULL REFERENCES users, opened_at timestamptz NOT NULL,
  closed_by uuid REFERENCES users, closed_at timestamptz
);
CREATE UNIQUE INDEX ON fraud_cases (org_id) WHERE outcome IS NULL;
CREATE TABLE fraud_notes (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, case_id uuid NOT NULL REFERENCES fraud_cases, body text NOT NULL, created_by uuid NOT NULL REFERENCES users, created_at timestamptz NOT NULL);

GRANT SELECT, INSERT, UPDATE ON bad_codes, fraud_cases TO app_system;
GRANT SELECT, INSERT ON fraud_notes TO app_system;
ALTER TABLE bad_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE fraud_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE fraud_notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON bad_codes TO app_system USING (true) WITH CHECK (true);
CREATE POLICY system_only ON fraud_cases TO app_system USING (true) WITH CHECK (true);
CREATE POLICY system_only ON fraud_notes TO app_system USING (true) WITH CHECK (true);

CREATE FUNCTION core.under_review(org uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  SELECT EXISTS (SELECT 1 FROM core.fraud_cases WHERE org_id = org AND outcome IS NULL)
$$;
GRANT EXECUTE ON FUNCTION core.under_review(uuid) TO app_system;
