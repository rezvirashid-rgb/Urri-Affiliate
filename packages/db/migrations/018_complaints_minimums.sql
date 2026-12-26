-- A complaint about a product is its own kind of request, and the smallest withdrawal for each currency is shown.
SET search_path = core, public;
ALTER TABLE tickets DROP CONSTRAINT tickets_kind_check, ADD CONSTRAINT tickets_kind_check
  CHECK (kind IN ('support', 'complaint', 'expansion', 'change', 'cancel', 'renewal', 'lead_dispute', 'attribution_dispute', 'commission_dispute', 'violation', 'appeal', 'co_marketing', 'privacy', 'other'));
CREATE VIEW partner_api.payout_minimums AS SELECT currency, min_payout_minor FROM core.currency_rules;
GRANT SELECT ON partner_api.payout_minimums TO app_partner;
