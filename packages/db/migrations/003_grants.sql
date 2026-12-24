-- app_login holds no rights of its own. Each transaction must SET ROLE to one of the
-- roles below, so code that forgets to say who it acts for can read nothing.
GRANT USAGE ON SCHEMA core TO app_system;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA core TO app_system;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA core TO app_system;
GRANT UPDATE ON core.organizations, core.users, core.memberships, core.settings, core.supplier_offers, core.products, core.product_sources,
  core.partnerships, core.customers, core.leads, core.opportunities, core.messages, core.tasks, core.orders, core.invoices, core.payouts TO app_system;
GRANT UPDATE (status, released, hold_reason, payout_id) ON core.payables TO app_system;
GRANT DELETE ON core.sessions, core.opportunity_shares, core.category_countries TO app_system;

GRANT USAGE ON SCHEMA partner_api, customer_api TO app_partner;
GRANT SELECT ON ALL TABLES IN SCHEMA partner_api TO app_partner;
GRANT USAGE ON SCHEMA supplier_api TO app_supplier;
GRANT SELECT ON ALL TABLES IN SCHEMA supplier_api TO app_supplier;
GRANT USAGE ON SCHEMA customer_api TO app_customer;
GRANT SELECT ON ALL TABLES IN SCHEMA customer_api TO app_customer;

-- Second line of defence: if someone later grants an outside role access to a base table by
-- mistake, row-level security still returns nothing.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'core' LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', t.tablename);
    EXECUTE format('CREATE POLICY system_only ON core.%I TO app_system USING (true) WITH CHECK (true)', t.tablename);
  END LOOP;
END $$;
