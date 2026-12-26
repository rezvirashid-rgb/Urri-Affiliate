-- Timed jobs report on themselves, and links between tables are indexed.
SET search_path = core, public;

CREATE TABLE job_runs (
  name text PRIMARY KEY,
  last_run timestamptz NOT NULL,
  last_ok timestamptz,
  failures integer NOT NULL DEFAULT 0, -- in a row
  failed_since timestamptz,
  error text
);
GRANT SELECT, INSERT, UPDATE ON job_runs TO app_system;
ALTER TABLE job_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON job_runs TO app_system USING (true) WITH CHECK (true);

-- Every foreign key gets an index on its first column, unless one already starts with it.
DO $$
DECLARE k record;
BEGIN
  FOR k IN
    SELECT DISTINCT c.conrelid::regclass AS tbl, c.conrelid, a.attname
    FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND n.nspname = 'core'
      AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1] AND i.indpred IS NULL)
  LOOP
    EXECUTE format('CREATE INDEX ON %s (%I)', k.tbl, k.attname);
  END LOOP;
END $$;
