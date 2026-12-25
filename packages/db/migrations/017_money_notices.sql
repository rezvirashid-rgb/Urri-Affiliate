-- Several payout methods, withdrawals that can be followed and cancelled, notice settings, changes that start on a date, and fulfilment steps.
SET search_path = core, public;

-- Payout methods: several may be confirmed, one is the default.
DROP INDEX one_verified_account;
ALTER TABLE payout_accounts DROP CONSTRAINT payout_accounts_status_check,
  ADD CONSTRAINT payout_accounts_status_check CHECK (status IN ('submitted', 'verified', 'rejected', 'replaced', 'removed', 'blocked')),
  ADD is_default boolean NOT NULL DEFAULT false, ADD failures integer NOT NULL DEFAULT 0;
UPDATE payout_accounts SET is_default = true WHERE status = 'verified';
CREATE UNIQUE INDEX one_default_account ON payout_accounts (org_id) WHERE is_default;

-- Withdrawals: one open request for each currency, to a chosen method.
DROP INDEX one_open_request;
ALTER TABLE payout_requests DROP CONSTRAINT payout_requests_status_check,
  ADD CONSTRAINT payout_requests_status_check CHECK (status IN ('open', 'done', 'cancelled')),
  ADD currency char(3), ADD account_id uuid REFERENCES payout_accounts, ADD amount_minor bigint, ADD payout_id uuid REFERENCES payouts, ADD cancelled_at timestamptz;
CREATE UNIQUE INDEX one_open_request ON payout_requests (org_id, currency) NULLS NOT DISTINCT WHERE status = 'open';

CREATE TABLE notification_prefs (
  user_id uuid NOT NULL REFERENCES users,
  category text NOT NULL CHECK (category IN ('referrals', 'earnings', 'payments', 'products', 'campaigns', 'team')),
  in_app boolean NOT NULL, email boolean NOT NULL,
  PRIMARY KEY (user_id, category)
);
GRANT SELECT, INSERT, UPDATE ON notification_prefs TO app_system;
ALTER TABLE notification_prefs ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON notification_prefs TO app_system USING (true) WITH CHECK (true);

-- A new price or new commission terms may start on a later day, so partners hear of it first.
ALTER TABLE price_versions ADD effective_from date NOT NULL DEFAULT '2000-01-01';
ALTER TABLE commission_policies ADD effective_from date NOT NULL DEFAULT '2000-01-01';
CREATE OR REPLACE VIEW current_prices AS SELECT DISTINCT ON (product_id) * FROM core.price_versions WHERE effective_from <= current_date ORDER BY product_id, version DESC;
CREATE OR REPLACE VIEW current_policies AS SELECT DISTINCT ON (product_id) * FROM core.commission_policies WHERE effective_from <= current_date ORDER BY product_id, version DESC;

ALTER TABLE products ADD delivery_days integer CHECK (delivery_days BETWEEN 1 AND 730), ADD delivery_steps text[] NOT NULL DEFAULT '{}';

-- Views gain what the screens need, at the end.
DO $$ BEGIN
  EXECUTE format('CREATE OR REPLACE VIEW partner_api.payout_accounts WITH (security_barrier) AS SELECT v.*, a.is_default FROM (%s) v JOIN core.payout_accounts a ON a.id = v.id', rtrim(pg_get_viewdef('partner_api.payout_accounts'::regclass), ';'));
  EXECUTE format('CREATE OR REPLACE VIEW partner_api.products WITH (security_barrier) AS SELECT v.*, p.delivery_days, p.delivery_steps,
      (SELECT min(n.effective_from) FROM core.price_versions n WHERE n.product_id = v.id AND n.effective_from > current_date) AS price_changes_on,
      (SELECT min(n.effective_from) FROM core.commission_policies n WHERE n.product_id = v.id AND n.effective_from > current_date) AS terms_change_on,
      (SELECT n.price_minor FROM core.price_versions n WHERE n.product_id = v.id AND n.effective_from > current_date ORDER BY n.version DESC LIMIT 1) AS next_price_minor,
      (SELECT n.components FROM core.commission_policies n WHERE n.product_id = v.id AND n.effective_from > current_date ORDER BY n.version DESC LIMIT 1) AS next_components
    FROM (%s) v JOIN core.products p ON p.id = v.id', rtrim(pg_get_viewdef('partner_api.products'::regclass), ';'));
  EXECUTE format('CREATE OR REPLACE VIEW partner_api.leads WITH (security_barrier) AS SELECT v.*,
      CASE WHEN l.status = ''info_requested'' THEN ''documents'' WHEN l.status = ''submitted'' AND l.supplier_response = ''pending'' THEN ''provider'' WHEN l.status = ''submitted'' THEN ''checking'' END AS waiting_for,
      CASE WHEN l.status IN (''submitted'', ''info_requested'') THEN (SELECT min(t.due_at) FROM core.tasks t WHERE t.lead_id = l.id AND t.status = ''open'' AND t.kind IN (''decide_lead'', ''resolve_conflict'')) END AS answer_due
    FROM (%s) v JOIN core.leads l ON l.id = v.id', rtrim(pg_get_viewdef('partner_api.leads'::regclass), ';'));
END $$;

CREATE VIEW partner_api.withdrawals WITH (security_barrier) AS
  SELECT r.id, r.currency, coalesce(p.amount_minor, r.amount_minor) AS amount_minor, p.tax_minor, r.created_at, r.cancelled_at, p.ref AS payout_ref, p.bank_reference, p.paid_at, p.note AS failure_reason,
         CASE WHEN r.status = 'cancelled' THEN 'cancelled' WHEN p.status = 'paid' THEN 'completed' WHEN p.status = 'failed' THEN 'failed' WHEN p.id IS NOT NULL THEN 'processing' ELSE 'requested' END AS state,
         a.method, a.institution, a.hint
  FROM core.payout_requests r LEFT JOIN core.payouts p ON p.id = r.payout_id LEFT JOIN core.payout_accounts a ON a.id = coalesce(p.account_id, r.account_id)
  WHERE r.org_id = core.me() AND core.sees_money();
GRANT SELECT ON partner_api.withdrawals TO app_partner;
