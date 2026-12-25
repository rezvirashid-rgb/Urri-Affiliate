CREATE TABLE core.help_articles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL, body text NOT NULL, audience text NOT NULL CHECK (audience IN ('partner', 'customer', 'both')), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE core.product_backups (product_id uuid PRIMARY KEY REFERENCES core.products, offer_id uuid NOT NULL REFERENCES core.supplier_offers);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['help_articles', 'product_backups'] LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY system_only ON core.%I TO app_system USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON core.%I TO app_system', t);
  END LOOP;
END $$;
