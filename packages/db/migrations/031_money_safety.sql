-- Money changes that wait for a second person.
SET search_path = core, public;

CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('commission', 'campaign', 'refund')),
  subject_id uuid,
  payload jsonb NOT NULL,
  summary text NOT NULL,
  requested_by uuid NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz
);
CREATE INDEX ON approvals (status, requested_at);
CREATE INDEX ON approvals (requested_by);
CREATE INDEX ON approvals (decided_by);
GRANT SELECT, INSERT, UPDATE ON approvals TO app_system;
ALTER TABLE approvals ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON approvals TO app_system USING (true) WITH CHECK (true);
