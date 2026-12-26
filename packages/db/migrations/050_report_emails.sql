CREATE TABLE core.report_emails (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES core.organizations, user_id uuid NOT NULL REFERENCES core.users,
  report text NOT NULL, every text NOT NULL CHECK (every IN ('week', 'month')), next_at timestamptz NOT NULL, stop_token text NOT NULL UNIQUE, UNIQUE (org_id, user_id, report));
ALTER TABLE core.report_emails ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON core.report_emails TO app_system USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON core.report_emails TO app_system;
INSERT INTO core.message_templates (key, label, subject, body) VALUES ('report', 'Regular report', '{title} from {platform}',
  E'Hello {name},\n\nYour {title} for {from} to {to} is ready:\n{link}\n\nSign in to open it.\n\nTo stop these emails:\n{stop}');
