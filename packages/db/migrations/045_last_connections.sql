-- WhatsApp notices for people who agreed, connected calendars, and signed documents.
ALTER TABLE core.users ADD whatsapp_at timestamptz;
ALTER TABLE core.outbox DROP CONSTRAINT outbox_channel_check, ADD CONSTRAINT outbox_channel_check CHECK (channel IN ('email', 'webhook', 'whatsapp'));

CREATE TABLE core.calendar_links (user_id uuid PRIMARY KEY REFERENCES core.users, provider text NOT NULL CHECK (provider IN ('google', 'microsoft')), token_sealed text NOT NULL, connected_at timestamptz NOT NULL, synced_at timestamptz, error text);
CREATE TABLE core.external_busy (user_id uuid NOT NULL REFERENCES core.users, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL);
CREATE INDEX external_busy_user ON core.external_busy (user_id);
CREATE TABLE core.calendar_events (demo_id uuid NOT NULL REFERENCES core.demos, user_id uuid NOT NULL REFERENCES core.users, event_id text NOT NULL, sequence integer NOT NULL, PRIMARY KEY (demo_id, user_id));

ALTER TABLE core.files ADD signed boolean NOT NULL DEFAULT false;
CREATE TABLE core.signature_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), opportunity_id uuid NOT NULL REFERENCES core.opportunities, envelope_id text NOT NULL UNIQUE, label text NOT NULL, status text NOT NULL, created_by uuid NOT NULL REFERENCES core.users, created_at timestamptz NOT NULL, file_id uuid REFERENCES core.files);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['calendar_links', 'external_busy', 'calendar_events', 'signature_requests'] LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY system_only ON core.%I TO app_system USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON core.%I TO app_system', t);
  END LOOP;
END $$;
