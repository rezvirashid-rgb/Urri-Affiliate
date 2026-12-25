-- Request limits that hold across servers and restarts.
SET search_path = core, public;

-- The key is a fingerprint, so no email or internet address is kept here.
CREATE TABLE rate_limits (key text PRIMARY KEY, n integer NOT NULL, until timestamptz NOT NULL);
CREATE INDEX ON rate_limits (until);
GRANT SELECT, INSERT, UPDATE, DELETE ON rate_limits TO app_system;
ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON rate_limits TO app_system USING (true) WITH CHECK (true);
