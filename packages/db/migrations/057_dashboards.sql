-- The platform's own monthly targets, and notices a person has put away.
SET search_path = core, public;

CREATE TABLE company_targets (
  month date NOT NULL,
  metric text NOT NULL CHECK (metric IN ('sales', 'margin', 'won')),
  -- Empty for a count. Amounts in different currencies are never added together.
  currency text NOT NULL DEFAULT '',
  target bigint NOT NULL CHECK (target > 0),
  set_by uuid NOT NULL REFERENCES users,
  PRIMARY KEY (month, metric, currency),
  CHECK ((metric = 'won') = (currency = ''))
);
GRANT SELECT, INSERT, UPDATE, DELETE ON company_targets TO app_system;
ALTER TABLE company_targets ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON company_targets TO app_system USING (true) WITH CHECK (true);

CREATE TABLE announcement_dismissals (
  announcement_id uuid NOT NULL REFERENCES announcements ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  PRIMARY KEY (announcement_id, user_id)
);
GRANT SELECT, INSERT, DELETE ON announcement_dismissals TO app_system;
ALTER TABLE announcement_dismissals ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON announcement_dismissals TO app_system USING (true) WITH CHECK (true);
