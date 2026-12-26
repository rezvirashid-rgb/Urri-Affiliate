-- The last test of each outside service. No keys are kept here.
CREATE TABLE core.connection_checks (id text PRIMARY KEY, ok boolean NOT NULL, detail text NOT NULL, checked_at timestamptz NOT NULL);
ALTER TABLE core.connection_checks ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON core.connection_checks TO app_system USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON core.connection_checks TO app_system;
