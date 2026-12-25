-- Money paid out for abuse is taken back from later payouts. Devices are compared only when switched on.
SET search_path = core, public;
ALTER TABLE ledger_transactions DROP CONSTRAINT ledger_transactions_kind_check;
ALTER TABLE ledger_transactions ADD CHECK (kind IN ('payment', 'unapplied_payment', 'release', 'refund', 'payout', 'milestone', 'fee', 'recovery'));

CREATE TABLE device_marks (user_id uuid NOT NULL REFERENCES users, mark_hash bytea NOT NULL, seen_at timestamptz NOT NULL, PRIMARY KEY (user_id, mark_hash));
ALTER TABLE device_marks ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON device_marks TO app_system USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON device_marks TO app_system;

-- A refund still always names what it reverses. A recovery reverses an entry without any refund.
ALTER TABLE payables DROP CONSTRAINT payables_check2;
ALTER TABLE payables ADD CONSTRAINT payables_reversal CHECK (refund_id IS NULL OR reverses_id IS NOT NULL);
