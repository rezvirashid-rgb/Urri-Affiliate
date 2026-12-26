-- Payments through a real gateway: what was started, and refunds sent back through it.
CREATE TABLE core.payment_attempts (
  id text PRIMARY KEY, invoice_id uuid NOT NULL REFERENCES core.invoices, provider text NOT NULL, session text NOT NULL,
  back text NOT NULL, created_at timestamptz NOT NULL, paid_at timestamptz);
CREATE INDEX payment_attempts_open ON core.payment_attempts (created_at) WHERE paid_at IS NULL;
CREATE TABLE core.gateway_refunds (
  refund_id uuid PRIMARY KEY REFERENCES core.refunds, state text NOT NULL CHECK (state IN ('sending', 'sent', 'processing', 'failed')),
  ref text, detail text, at timestamptz NOT NULL);
ALTER TABLE core.payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.gateway_refunds ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON core.payment_attempts TO app_system USING (true) WITH CHECK (true);
CREATE POLICY system_only ON core.gateway_refunds TO app_system USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON core.payment_attempts, core.gateway_refunds TO app_system;
