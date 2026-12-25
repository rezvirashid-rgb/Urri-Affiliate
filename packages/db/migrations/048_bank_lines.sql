-- Lines from a bank statement, waiting to be matched to an invoice or a payout.
CREATE TABLE core.bank_lines (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), line_date date NOT NULL, description text NOT NULL, amount_minor bigint NOT NULL CHECK (amount_minor <> 0), currency char(3) NOT NULL,
  fingerprint text NOT NULL UNIQUE, status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'matched', 'ignored')), matched text, imported_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE core.bank_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON core.bank_lines TO app_system USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON core.bank_lines TO app_system;
INSERT INTO core.settings (key, label, value, position) VALUES ('tax_year_start_month', 'Month the tax year starts (7 is July)', 7, 102);
