-- Two-step sign-in, signed-in devices and sign-in history, and why an account is suspended or asked to close.
SET search_path = core, public;

ALTER TABLE users ADD totp_sealed text, ADD totp_on boolean NOT NULL DEFAULT false, ADD totp_step bigint, ADD backup_codes bytea[] NOT NULL DEFAULT '{}';
ALTER TABLE sessions ADD id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE, ADD created_at timestamptz NOT NULL DEFAULT now(), ADD device text;
CREATE TABLE sign_ins (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users,
  at timestamptz NOT NULL DEFAULT now(),
  device text,
  ok boolean NOT NULL
);
CREATE INDEX ON sign_ins (user_id, at DESC);
GRANT SELECT, INSERT ON sign_ins TO app_system;
ALTER TABLE sign_ins ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON sign_ins TO app_system USING (true) WITH CHECK (true);
ALTER TABLE organizations ADD status_reason text, ADD reactivation_asked_at timestamptz, ADD close_asked_at timestamptz;
