-- A numbered credit note for every refund, linked to its invoice. The wording and layout await an adviser.
SET search_path = core, public;
CREATE TABLE credit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT next_ref('CN'),
  invoice_id uuid NOT NULL REFERENCES invoices,
  refund_id uuid NOT NULL UNIQUE REFERENCES refunds,
  currency char(3) NOT NULL,
  tax_minor bigint NOT NULL CHECK (tax_minor >= 0),
  total_minor bigint NOT NULL CHECK (total_minor > 0),
  reason text NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX ON credit_notes (invoice_id);
ALTER TABLE credit_notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON credit_notes TO app_system USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON credit_notes TO app_system;
INSERT INTO credit_notes (invoice_id, refund_id, currency, tax_minor, total_minor, reason, created_at)
  SELECT i.id, r.id, i.currency, round(i.tax_minor::numeric * r.amount_minor / i.total_minor), r.amount_minor, r.reason, r.created_at
  FROM refunds r JOIN payments p ON p.id = r.payment_id JOIN invoices i ON i.id = p.invoice_id ORDER BY r.created_at;
