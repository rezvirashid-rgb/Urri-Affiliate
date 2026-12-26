-- Account, payment and technical problems have their own category, so they reach the right person (US-142, US-148).
ALTER TABLE core.tickets DROP CONSTRAINT tickets_kind_check, ADD CONSTRAINT tickets_kind_check
  CHECK (kind IN ('support', 'complaint', 'expansion', 'change', 'cancel', 'renewal', 'lead_dispute', 'attribution_dispute', 'commission_dispute', 'violation', 'appeal', 'co_marketing', 'privacy', 'account', 'payment', 'technical', 'other'));
