-- Terms accepted again when they change, sign-up finished later, and ownership decided on its own.
SET search_path = core, public;

CREATE TABLE terms_acceptances (org_id uuid NOT NULL REFERENCES organizations, version integer NOT NULL, user_id uuid REFERENCES users, accepted_at timestamptz NOT NULL, PRIMARY KEY (org_id, version));
INSERT INTO terms_acceptances (org_id, version, accepted_at) SELECT id, 1, terms_accepted_at FROM organizations WHERE terms_accepted_at IS NOT NULL;
CREATE TABLE registration_drafts (token_hash bytea PRIMARY KEY, email text NOT NULL, data jsonb NOT NULL, expires_at timestamptz NOT NULL);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['terms_acceptances', 'registration_drafts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY system_only ON %I TO app_system USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
-- Earlier acceptances stay as they were.
GRANT SELECT, INSERT ON terms_acceptances TO app_system;
GRANT SELECT, INSERT, DELETE ON registration_drafts TO app_system;
CREATE INDEX ON terms_acceptances (user_id);

-- Empty for a single person. An organization's ownership is decided apart from the account.
ALTER TABLE organizations ADD COLUMN ownership text CHECK (ownership IN ('pending', 'approved', 'rejected')), ADD COLUMN ownership_note text;
UPDATE organizations SET ownership = CASE WHEN status = 'active' THEN 'approved' ELSE 'pending' END WHERE kind = 'partner' AND account_type = 'organization';
