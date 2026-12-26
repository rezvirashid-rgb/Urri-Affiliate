CREATE TABLE core.partner_levels (position integer PRIMARY KEY, name text NOT NULL, min_sales integer NOT NULL CHECK (min_sales >= 0), benefit text NOT NULL, priority_support boolean NOT NULL DEFAULT false);
INSERT INTO core.partner_levels VALUES (1, 'Member', 0, 'Everything you need to sell', false), (2, 'Silver', 5, 'Support requests are answered first', true), (3, 'Gold', 15, 'Support requests are answered first, and a named contact on our team', true);
CREATE TABLE core.recommendations (order_id uuid PRIMARY KEY REFERENCES core.orders, score integer NOT NULL CHECK (score BETWEEN 0 AND 10), comment text, created_at timestamptz NOT NULL);
CREATE TABLE core.push_subscriptions (endpoint text PRIMARY KEY, user_id uuid NOT NULL REFERENCES core.users, org_id uuid NOT NULL REFERENCES core.organizations, latest_title text, latest_path text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE core.sandbox_leads (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES core.organizations, data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE core.outbox DROP CONSTRAINT outbox_channel_check, ADD CONSTRAINT outbox_channel_check CHECK (channel IN ('email', 'webhook', 'whatsapp', 'push'));
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['partner_levels', 'recommendations', 'push_subscriptions', 'sandbox_leads'] LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY system_only ON core.%I TO app_system USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON core.%I TO app_system', t);
  END LOOP;
END $$;
