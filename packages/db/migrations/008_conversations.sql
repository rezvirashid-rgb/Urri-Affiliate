-- One place for everything people write to each other. A conversation of kind 'customer' is read by the customer, their partner and the desk;
-- one of kind 'team' only by the partner and the desk. Older deal messages were all between partner and desk, so they become 'team'.
SET search_path = core, public;

CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('customer', 'team')),
  subject text NOT NULL,
  product_id uuid REFERENCES products, opportunity_id uuid REFERENCES opportunities, enquiry_id uuid UNIQUE REFERENCES enquiries,
  -- NULL while only the desk looks after it.
  partner_org_id uuid REFERENCES organizations,
  contact_name text, contact_email text,
  -- Part of the address that answers by email are sent to. Knowing it is not enough: the sender must also belong here.
  mail_key text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz NOT NULL DEFAULT now(), last_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'team' OR contact_email IS NOT NULL)
);
CREATE UNIQUE INDEX ON conversations (opportunity_id, kind) WHERE opportunity_id IS NOT NULL;
CREATE INDEX ON conversations (partner_org_id, last_at DESC);
CREATE INDEX ON conversations (contact_email);
CREATE TABLE conversation_reads (conversation_id uuid NOT NULL REFERENCES conversations, user_id uuid NOT NULL REFERENCES users, read_at timestamptz NOT NULL, PRIMARY KEY (conversation_id, user_id));

ALTER TABLE messages ADD conversation_id uuid REFERENCES conversations, ADD sender_name text, ADD via text NOT NULL DEFAULT 'web' CHECK (via IN ('web', 'email')),
  ALTER opportunity_id DROP NOT NULL, ALTER user_id DROP NOT NULL, ALTER org_id DROP NOT NULL,
  DROP CONSTRAINT messages_sender_kind_check, ADD CONSTRAINT messages_sender_kind_check CHECK (sender_kind IN ('platform', 'partner', 'supplier', 'customer'));

INSERT INTO conversations (kind, subject, product_id, opportunity_id, partner_org_id, created_at, last_at)
  SELECT 'team', l.company_name || ': ' || p.name || ' (' || o.ref || ')', o.product_id, o.id, o.partner_org_id, m.first, m.last
  FROM (SELECT opportunity_id, min(created_at) AS first, max(created_at) AS last FROM messages GROUP BY 1) m JOIN opportunities o ON o.id = m.opportunity_id JOIN leads l ON l.id = o.lead_id JOIN products p ON p.id = o.product_id;
UPDATE messages m SET conversation_id = c.id FROM conversations c WHERE c.opportunity_id = m.opportunity_id;

-- Each earlier enquiry becomes the start of a conversation with that customer.
INSERT INTO conversations (kind, subject, product_id, opportunity_id, enquiry_id, partner_org_id, contact_name, contact_email, created_at, last_at)
  SELECT 'customer', p.name || ' (' || e.ref || ')', e.product_id, CASE WHEN row_number() OVER (PARTITION BY d.id ORDER BY e.created_at) = 1 THEN d.id END, e.id, e.partner_org_id, e.contact_name, e.contact_email, e.created_at, e.created_at
  FROM enquiries e JOIN products p ON p.id = e.product_id
  LEFT JOIN LATERAL (SELECT o.id FROM leads l JOIN opportunities o ON o.lead_id = l.id WHERE l.enquiry_id = e.id ORDER BY o.created_at LIMIT 1) d ON true;
INSERT INTO messages (conversation_id, sender_kind, sender_name, body, status, created_at)
  SELECT c.id, 'customer', e.contact_name, e.message, 'delivered', e.created_at FROM conversations c JOIN enquiries e ON e.id = c.enquiry_id
  -- A recommendation was written by the customer who made it, not by the person it is about.
  WHERE e.referred_by_customer_id IS NULL;
-- What is already there does not count as new.
INSERT INTO conversation_reads SELECT c.id, m.user_id, now() FROM conversations c JOIN memberships m ON m.org_id = c.partner_org_id OR m.org_id IN (SELECT id FROM organizations WHERE kind = 'platform') ON CONFLICT DO NOTHING;
ALTER TABLE messages ALTER conversation_id SET NOT NULL;
-- Keeps the order of messages written in the same instant.
ALTER TABLE messages ADD seq bigint GENERATED ALWAYS AS IDENTITY;
CREATE INDEX ON messages (conversation_id, created_at, seq);

-- Every email that arrives, what became of it, and why it waits if it does.
CREATE TABLE inbound_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL, provider_id text NOT NULL, UNIQUE (provider, provider_id),
  from_email text NOT NULL, from_name text, subject text NOT NULL, body text NOT NULL,
  status text NOT NULL CHECK (status IN ('posted', 'waiting', 'ignored')), reason text,
  conversation_id uuid REFERENCES conversations, decided_by uuid REFERENCES users, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON inbound_emails (created_at) WHERE status = 'waiting';
ALTER TABLE outbox ADD reply_to text;

-- Views -----------------------------------------------------------------------------
CREATE VIEW conversation_list AS
  SELECT c.*, p.name AS product_name, coalesce(l.company_name, e.company_name) AS customer_name, e.prospect_id, e.ref AS enquiry_ref, d.ref AS deal_ref,
         coalesce((SELECT r.read_at FROM core.conversation_reads r WHERE r.conversation_id = c.id AND r.user_id = core.my_user()), '-infinity') < c.last_at AS unread
  FROM core.conversations c LEFT JOIN core.products p ON p.id = c.product_id LEFT JOIN core.enquiries e ON e.id = c.enquiry_id
  LEFT JOIN core.opportunities d ON d.id = c.opportunity_id LEFT JOIN core.leads l ON l.id = d.lead_id;

CREATE VIEW partner_api.conversations WITH (security_barrier) AS
  SELECT c.id, c.kind, c.subject, c.opportunity_id, c.prospect_id, c.product_name, c.customer_name, c.contact_name, c.contact_email, c.created_at, c.last_at, c.unread
  FROM core.conversation_list c WHERE c.partner_org_id = core.me() OR (c.kind = 'team' AND c.opportunity_id IN (SELECT d.id FROM partner_api.deals d));
CREATE OR REPLACE VIEW partner_api.messages WITH (security_barrier) AS
  SELECT m.id, c.opportunity_id, m.created_at, m.org_id IS NOT DISTINCT FROM core.me() AS mine,
         CASE WHEN m.org_id = core.me() THEN u.name WHEN m.sender_kind = 'customer' THEN coalesce(m.sender_name, c.contact_name)
              WHEN m.sender_kind = 'supplier' THEN CASE WHEN p.brand_mode = 'supplier' THEN so.name ELSE 'Product Specialist' END
              WHEN m.sender_kind = 'platform' THEN 'Platform coordinator' ELSE po.name END AS sender,
         CASE WHEN m.org_id = core.me() THEN m.body ELSE coalesce(m.released_body, m.body) END AS body,
         CASE WHEN m.org_id = core.me() THEN m.status ELSE 'delivered' END AS status, m.conversation_id, c.kind, m.via, m.seq
  FROM core.messages m
  JOIN partner_api.conversations c ON c.id = m.conversation_id
  JOIN core.conversations x ON x.id = m.conversation_id
  LEFT JOIN core.products p ON p.id = x.product_id
  LEFT JOIN core.users u ON u.id = m.user_id
  LEFT JOIN core.organizations po ON po.id = m.org_id
  LEFT JOIN core.opportunities o ON o.id = c.opportunity_id LEFT JOIN core.organizations so ON so.id = o.supplier_org_id
  WHERE m.status = 'delivered' OR m.org_id = core.me();
-- The conversation says which deal a message belongs to.
ALTER TABLE messages DROP COLUMN opportunity_id;

CREATE VIEW customer_api.conversations WITH (security_barrier) AS
  SELECT c.id, c.subject, c.opportunity_id, c.enquiry_id, c.product_name, CASE WHEN c.partner_org_id <> core.house() THEN o.name END AS partner_name, c.created_at, c.last_at, c.unread
  FROM core.conversation_list c LEFT JOIN core.organizations o ON o.id = c.partner_org_id
  WHERE c.kind = 'customer' AND EXISTS (SELECT 1 FROM core.messages m WHERE m.conversation_id = c.id) AND (c.opportunity_id IN (SELECT d.id FROM customer_api.deals d)
    OR (core.my_account() IS NOT NULL AND c.contact_email IN (SELECT a.email FROM core.account_emails a WHERE a.org_id = core.my_account())));
-- The words of whoever recommended a business are not shown to that business.
CREATE OR REPLACE VIEW customer_api.enquiries WITH (security_barrier) AS
  SELECT e.id, e.ref, p.name AS product_name, p.slug AS product_slug, CASE WHEN e.referred_by_customer_id IS NULL THEN e.message END AS message, e.wants_demo, e.wants_quote, e.created_at,
         CASE WHEN e.partner_org_id <> core.house() THEN o.name END AS partner_name,
         (SELECT d.id FROM core.leads l JOIN core.opportunities d ON d.lead_id = l.id WHERE l.enquiry_id = e.id ORDER BY d.created_at DESC LIMIT 1) AS deal_id,
         (SELECT c.id FROM customer_api.conversations c WHERE c.enquiry_id = e.id) AS conversation_id
  FROM core.enquiries e JOIN core.products p ON p.id = e.product_id LEFT JOIN core.organizations o ON o.id = e.partner_org_id
  WHERE e.contact_email IN (SELECT a.email FROM core.account_emails a WHERE a.org_id = core.my_account());
-- A customer is not told that their own text waits for a check.
CREATE VIEW customer_api.messages WITH (security_barrier) AS
  SELECT m.id, m.conversation_id, m.created_at, m.sender_kind = 'customer' AS mine, m.via, m.seq,
         CASE m.sender_kind WHEN 'customer' THEN m.sender_name WHEN 'partner' THEN u.name || ', ' || o.name ELSE (SELECT h.name FROM core.organizations h WHERE h.kind = 'platform') END AS sender,
         CASE WHEN m.sender_kind = 'customer' THEN m.body ELSE coalesce(m.released_body, m.body) END AS body
  FROM core.messages m JOIN customer_api.conversations c ON c.id = m.conversation_id LEFT JOIN core.users u ON u.id = m.user_id LEFT JOIN core.organizations o ON o.id = m.org_id
  WHERE m.status = 'delivered' OR m.sender_kind = 'customer';

GRANT SELECT ON conversation_list TO app_system;
GRANT SELECT, INSERT, UPDATE ON conversations, conversation_reads, inbound_emails TO app_system;
GRANT SELECT ON partner_api.conversations TO app_partner;
GRANT SELECT ON customer_api.conversations, customer_api.messages TO app_customer;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['conversations', 'conversation_reads', 'inbound_emails'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY system_only ON %I TO app_system USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
