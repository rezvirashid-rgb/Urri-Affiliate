-- A person may hold a personal account and join one organization. Organizations record who they are.
SET search_path = core, public;

ALTER TABLE organizations ADD account_type text NOT NULL DEFAULT 'organization' CHECK (account_type IN ('individual', 'organization')),
  ADD legal_name text, ADD business_type text, ADD contact_email text, ADD contact_phone text, ADD address text,
  ADD representative_name text, ADD representative_role text, ADD terms_accepted_at timestamptz;
ALTER TABLE users ADD address text, ADD date_of_birth date;
ALTER TABLE access_links ADD declined_at timestamptz;
-- Switching accounts moves the signed-in session to the other one.
GRANT UPDATE (org_id) ON sessions TO app_system;

-- A one-person business that calls itself an individual or a freelancer is a personal account.
UPDATE organizations o SET account_type = 'individual' WHERE o.kind = 'partner' AND o.partner_type IN ('individual', 'freelancer')
  AND (SELECT count(*) FROM memberships m WHERE m.org_id = o.id) = 1;

DO $$ BEGIN
  EXECUTE format('CREATE OR REPLACE VIEW partner_api.account WITH (security_barrier) AS SELECT v.*, o.account_type, o.legal_name, o.business_type, o.contact_email, o.contact_phone, o.address, o.representative_name, o.representative_role, o.terms_accepted_at FROM (%s) v JOIN core.organizations o ON o.id = v.id',
    rtrim(pg_get_viewdef('partner_api.account'::regclass), ';'));
END $$;
