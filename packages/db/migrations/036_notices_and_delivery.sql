-- Complaints name their product, documents can be asked for by a date, and setup steps have due dates.
SET search_path = core, public;

ALTER TABLE tickets ADD COLUMN product_id uuid REFERENCES products;
CREATE INDEX ON tickets (product_id);

CREATE TABLE document_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations,
  label text NOT NULL, note text, due_on date NOT NULL, requested_by uuid REFERENCES users,
  created_at timestamptz NOT NULL, done_at timestamptz, flagged_at timestamptz
);
ALTER TABLE document_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON document_requests TO app_system USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON document_requests TO app_system;
CREATE INDEX ON document_requests (org_id);
CREATE INDEX ON document_requests (requested_by);

ALTER TABLE onboarding_steps ADD COLUMN due_on date, ADD COLUMN flagged_at timestamptz;
