-- The platform owner sells their own catalogue. Suppliers become private records without a login.
-- Nothing that records money, orders or history is deleted here.
SET search_path = core, public;

-- What the desk keeps about a supplier, next to its organization row.
CREATE TABLE supplier_records (
  org_id uuid PRIMARY KEY REFERENCES organizations,
  contact_name text NOT NULL DEFAULT '',
  contact_email text NOT NULL DEFAULT '',
  contact_phone text NOT NULL DEFAULT '',
  payment_terms text NOT NULL DEFAULT '',
  contract_until date,
  notes text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Contracts and price lists of a supplier. Shown to the desk only.
ALTER TABLE files ADD supplier_org_id uuid REFERENCES organizations, ADD CHECK (supplier_org_id IS NULL OR (opportunity_id IS NULL AND product_id IS NULL AND visible_to = '{}'));
CREATE INDEX ON files (supplier_org_id) WHERE supplier_org_id IS NOT NULL;

-- The first administrator of each company account becomes the contact person.
INSERT INTO supplier_records (org_id, contact_name, contact_email, contact_phone)
SELECT o.id, coalesce(u.name, ''), coalesce(u.email, ''), coalesce(u.phone, '')
FROM organizations o LEFT JOIN LATERAL (
  SELECT u.* FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = o.id ORDER BY m.role = 'admin' DESC, m.joined_at LIMIT 1) u ON true
WHERE o.kind = 'supplier';

-- Sign-in, keys, webhooks, invitations and plans end. The people stay on record because old entries name them.
CREATE TEMP TABLE gone ON COMMIT DROP AS SELECT id FROM organizations WHERE kind = 'supplier';
DELETE FROM sessions WHERE org_id IN (SELECT id FROM gone);
DELETE FROM memberships WHERE org_id IN (SELECT id FROM gone);
UPDATE access_links SET used_at = now() WHERE org_id IN (SELECT id FROM gone) AND used_at IS NULL;
UPDATE api_keys SET revoked_at = now() WHERE org_id IN (SELECT id FROM gone) AND revoked_at IS NULL;
UPDATE webhooks SET active = false WHERE org_id IN (SELECT id FROM gone);
UPDATE outbox SET status = 'failed', error = 'Supplier accounts were closed' WHERE org_id IN (SELECT id FROM gone) AND status = 'queued';
UPDATE organizations SET plan_id = NULL, plan_since = NULL, status = CASE status WHEN 'pending' THEN 'active' ELSE status END WHERE kind = 'supplier';
UPDATE plans SET active = false, is_default = false WHERE kind = 'supplier';
UPDATE payout_requests SET status = 'done' WHERE org_id IN (SELECT id FROM gone) AND status = 'open';

-- Work that waited for a supplier now waits for the desk.
INSERT INTO tasks (dedupe_key, kind, title, lead_id, due_at)
SELECT 'decide:' || l.id, 'decide_lead', 'Decide on ' || l.ref, l.id, now() + interval '1 day' FROM leads l
WHERE l.status = 'submitted' AND EXISTS (SELECT 1 FROM tasks t WHERE t.dedupe_key = 'supplier-response:' || l.id AND t.status = 'open')
ON CONFLICT (dedupe_key) DO NOTHING;
UPDATE tasks SET status = 'done', done_at = now() WHERE status = 'open' AND (kind IN ('supplier_response', 'review_content')
  OR (kind = 'verify_organization' AND split_part(dedupe_key, ':', 2) IN (SELECT id::text FROM gone)));
UPDATE tasks t SET org_id = NULL, assignee_id = NULL, title = CASE t.kind WHEN 'add_payout_account' THEN 'Add the bank account of ' || o.name ELSE t.title END
FROM organizations o WHERE o.id = t.org_id AND o.kind = 'supplier' AND t.status = 'open';

-- An offer is now simply what the desk pays per sale. Whether it is sold is decided by listing it.
UPDATE supplier_offers SET status = 'approved' WHERE status = 'submitted';
UPDATE content_items SET status = 'retired', decision_note = 'Never published. Supplier accounts were closed before it was checked.' WHERE status = 'submitted';

UPDATE settings SET key = 'lead_decision_days', label = 'Working days to decide on a new lead' WHERE key = 'supplier_response_days';
UPDATE message_templates SET label = 'News for partners' WHERE key = 'update' AND label = 'News for partners and companies';

DROP SCHEMA supplier_api CASCADE;
DROP VIEW customer_api.companies;

GRANT SELECT, INSERT, UPDATE ON supplier_records TO app_system;
GRANT UPDATE ON supplier_offers, organizations TO app_system;
ALTER TABLE supplier_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON supplier_records TO app_system USING (true) WITH CHECK (true);
