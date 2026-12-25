-- A mobile number is verified with a short code sent to it.
ALTER TABLE core.users ADD phone_verified_at timestamptz;
CREATE TABLE core.phone_codes (user_id uuid PRIMARY KEY REFERENCES core.users, phone text NOT NULL, code_hash bytea NOT NULL, tries integer NOT NULL DEFAULT 0, sent_at timestamptz NOT NULL, expires_at timestamptz NOT NULL);
ALTER TABLE core.phone_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON core.phone_codes TO app_system USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON core.phone_codes TO app_system;
