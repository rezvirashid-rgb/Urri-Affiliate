-- A team member may be invited by mobile number; they give their email address when they accept (US-082).
ALTER TABLE core.access_links ALTER COLUMN email DROP NOT NULL;
ALTER TABLE core.access_links ADD COLUMN phone text;
ALTER TABLE core.access_links ADD CONSTRAINT access_links_someone CHECK (email IS NOT NULL OR phone IS NOT NULL);
CREATE OR REPLACE VIEW partner_api.invites WITH (security_barrier) AS SELECT id, email, role, override_bps, created_at, expires_at, phone FROM core.access_links WHERE org_id = core.me() AND kind = 'invite' AND used_at IS NULL;
