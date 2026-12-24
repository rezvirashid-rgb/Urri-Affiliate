-- Tables for enablement, partner CRM, demos, quotes, customer success, support, growth and administration.
SET search_path = core, public;

-- People, teams and access ------------------------------------------------------
ALTER TABLE memberships DROP CONSTRAINT memberships_role_check;
ALTER TABLE memberships ADD CHECK (role IN ('admin', 'coordinator', 'finance', 'sales', 'product_manager', 'marketing', 'sales_manager', 'presales', 'success'));
ALTER TABLE memberships ADD joined_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE users ADD phone text, ADD email_verified_at timestamptz, ADD notify_email boolean NOT NULL DEFAULT true;

ALTER TABLE organizations
  ADD partner_type text CHECK (partner_type IN ('individual', 'freelancer', 'consultant', 'agency', 'implementer', 'reseller', 'distributor', 'creator', 'specialist', 'customer')),
  ADD segments text[] NOT NULL DEFAULT '{}',
  ADD coverage char(2)[] NOT NULL DEFAULT '{}',
  ADD public_profile boolean NOT NULL DEFAULT false,
  ADD verification text NOT NULL DEFAULT 'none' CHECK (verification IN ('none', 'submitted', 'verified', 'rejected')),
  ADD verification_note text,
  -- One level only: a partner with a lead partner cannot lead others.
  ADD lead_partner_id uuid REFERENCES organizations,
  ADD override_bps integer NOT NULL DEFAULT 0 CHECK (override_bps BETWEEN 0 AND 5000),
  ADD payout_schedule text NOT NULL DEFAULT 'automatic' CHECK (payout_schedule IN ('automatic', 'on_request')),
  ADD withholding_bps integer NOT NULL DEFAULT 0 CHECK (withholding_bps BETWEEN 0 AND 10000),
  ADD CHECK (lead_partner_id IS NULL OR (kind = 'partner' AND lead_partner_id <> id));

-- Links sent by email: joining a team, a new password, proof of an address. Used once.
CREATE TABLE access_links (
  token_hash bytea PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('invite', 'reset', 'verify')),
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users,
  org_id uuid REFERENCES organizations,
  email text NOT NULL,
  role text,
  -- An invitation that creates a sub-partner instead of a team member.
  override_bps integer,
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_hash bytea NOT NULL UNIQUE,
  org_id uuid NOT NULL REFERENCES organizations,
  user_id uuid NOT NULL REFERENCES users,
  name text NOT NULL,
  hint text NOT NULL,
  role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE TABLE webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  url text NOT NULL CHECK (url LIKE 'https://%'),
  secret text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Everything waiting to leave the platform. The sweep sends it and retries.
CREATE TABLE outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL CHECK (channel IN ('email', 'webhook')),
  recipient text NOT NULL,
  webhook_id uuid REFERENCES webhooks,
  org_id uuid REFERENCES organizations,
  subject text NOT NULL,
  -- Cleared once delivered, because it can hold a private link.
  body text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_try_at timestamptz NOT NULL DEFAULT now(),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX ON outbox (next_try_at) WHERE status = 'queued';
CREATE TABLE notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users,
  org_id uuid NOT NULL REFERENCES organizations,
  title text NOT NULL,
  opportunity_id uuid REFERENCES opportunities,
  place text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX ON notifications (user_id, id DESC);
CREATE TABLE message_templates (key text PRIMARY KEY, label text NOT NULL, subject text NOT NULL, body text NOT NULL);

-- Plans and fees ------------------------------------------------------------------
CREATE TABLE plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('supplier', 'partner')),
  name text NOT NULL,
  monthly_minor bigint NOT NULL CHECK (monthly_minor >= 0),
  currency char(3) NOT NULL,
  -- NULL means no limit.
  max_products integer, max_team integer,
  api_access boolean NOT NULL DEFAULT false,
  is_default boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  UNIQUE (kind, name)
);
CREATE UNIQUE INDEX one_default_plan ON plans (kind) WHERE is_default;
ALTER TABLE organizations ADD plan_id uuid REFERENCES plans, ADD plan_since timestamptz;
CREATE TABLE currency_rules (currency char(3) PRIMARY KEY, min_payout_minor bigint NOT NULL CHECK (min_payout_minor >= 0));
CREATE TABLE tax_rates (country char(2) PRIMARY KEY, rate_bps integer NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000), note text NOT NULL);

CREATE TABLE payout_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  method text NOT NULL CHECK (method IN ('bank', 'mobile_wallet')),
  holder text NOT NULL,
  institution text NOT NULL,
  country char(2) NOT NULL,
  hint text NOT NULL,
  -- Encrypted by the API. The database never sees the number.
  details_encrypted text NOT NULL,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'verified', 'rejected', 'replaced')),
  created_by uuid NOT NULL REFERENCES users,
  decided_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_verified_account ON payout_accounts (org_id) WHERE status = 'verified';
CREATE TABLE payout_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  created_by uuid NOT NULL REFERENCES users,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_open_request ON payout_requests (org_id) WHERE status = 'open';
ALTER TABLE payouts
  ADD tax_minor bigint NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  ADD created_by uuid REFERENCES users, ADD account_id uuid REFERENCES payout_accounts, ADD CHECK (tax_minor < amount_minor);

-- Catalogue ------------------------------------------------------------------------
ALTER TABLE categories ADD active boolean NOT NULL DEFAULT true;
ALTER TABLE supplier_offers ADD details jsonb NOT NULL DEFAULT '{}';
ALTER TABLE products
  ADD product_type text NOT NULL DEFAULT 'service' CHECK (product_type IN ('saas', 'software', 'hardware', 'goods', 'service', 'training')),
  ADD industries text[] NOT NULL DEFAULT '{}', ADD segments text[] NOT NULL DEFAULT '{}', ADD countries char(2)[] NOT NULL DEFAULT '{}',
  -- problems, features[], alternatives, requirements, support: text shown to partners and the public.
  ADD details jsonb NOT NULL DEFAULT '{}',
  ADD price_on_request boolean NOT NULL DEFAULT false,
  ADD volume_breaks jsonb NOT NULL DEFAULT '[]',
  -- What a partner may offer without asking.
  ADD max_discount_bps integer NOT NULL DEFAULT 0 CHECK (max_discount_bps BETWEEN 0 AND 9000),
  ADD recruitment text NOT NULL DEFAULT 'approval' CHECK (recruitment IN ('open', 'approval', 'invite')),
  ADD training_required boolean NOT NULL DEFAULT false,
  ADD allow_competing boolean NOT NULL DEFAULT true,
  ADD allow_sub_partners boolean NOT NULL DEFAULT true,
  ADD attribution text NOT NULL DEFAULT 'lead_owner' CHECK (attribution IN ('lead_owner', 'first_touch', 'last_touch')),
  ADD featured_until timestamptz,
  ADD onboarding text[] NOT NULL DEFAULT '{}';
CREATE TABLE workflow_templates (
  key text PRIMARY KEY, name text NOT NULL UNIQUE, stages jsonb NOT NULL, created_by uuid REFERENCES users, created_at timestamptz NOT NULL DEFAULT now()
);
-- Extra things a customer can add: users, modules, setup, training.
CREATE TABLE product_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor > 0),
  unit_net_minor bigint CHECK (unit_net_minor >= 0),
  recurring boolean NOT NULL,
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE exclusivities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products,
  partner_org_id uuid NOT NULL REFERENCES organizations,
  country char(2), industry text,
  ends_at timestamptz NOT NULL,
  CHECK (country IS NOT NULL OR industry IS NOT NULL)
);
ALTER TABLE partnerships DROP CONSTRAINT partnerships_status_check;
ALTER TABLE partnerships ADD CHECK (status IN ('invited', 'applied', 'approved', 'rejected', 'suspended'));
ALTER TABLE partnerships
  ADD supplier_opinion text NOT NULL DEFAULT 'pending' CHECK (supplier_opinion IN ('pending', 'yes', 'no')), ADD supplier_note text, ADD flags text[] NOT NULL DEFAULT '{}';

-- One store for every file: brochures, identity papers, contracts, recordings of a deal.
CREATE TABLE files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES organizations,
  user_id uuid REFERENCES users,
  purpose text NOT NULL CHECK (purpose IN ('content', 'image', 'verification', 'requirement', 'proposal', 'contract', 'purchase_order', 'nda', 'other')),
  label text NOT NULL,
  mime text NOT NULL,
  size integer NOT NULL CHECK (size > 0),
  sha256 text NOT NULL,
  bytes bytea NOT NULL,
  opportunity_id uuid REFERENCES opportunities,
  product_id uuid REFERENCES products,
  visible_to text[] NOT NULL DEFAULT '{}',
  -- A file cannot be read by a filter, so files that cross sides on a hidden product wait for a person.
  status text NOT NULL DEFAULT 'delivered' CHECK (status IN ('delivered', 'held', 'blocked')),
  decided_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON files (opportunity_id);
CREATE INDEX ON files (org_id);
ALTER TABLE products ADD image_file_id uuid REFERENCES files;

CREATE TABLE content_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid REFERENCES products,
  offer_id uuid REFERENCES supplier_offers,
  org_id uuid NOT NULL REFERENCES organizations,
  kind text NOT NULL CHECK (kind IN ('overview', 'deck', 'video', 'use_case', 'success_story', 'comparison', 'pricing_guide', 'objection', 'faq', 'script', 'email', 'social', 'brochure', 'technical')),
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  link text,
  file_id uuid REFERENCES files,
  industry text,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'published', 'rejected', 'retired')),
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (product_id IS NOT NULL OR offer_id IS NOT NULL)
);
CREATE INDEX ON content_items (product_id);

CREATE TABLE courses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL: general sales training, not tied to a product.
  product_id uuid REFERENCES products,
  title text NOT NULL, summary text NOT NULL,
  pass_bps integer NOT NULL DEFAULT 8000 CHECK (pass_bps BETWEEN 1 AND 10000),
  valid_months integer CHECK (valid_months > 0),
  lessons jsonb NOT NULL,
  -- [{prompt, options[], answer}]. The answers never leave the server.
  questions jsonb NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'retired')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE lesson_progress (user_id uuid NOT NULL REFERENCES users, course_id uuid NOT NULL REFERENCES courses, lesson integer NOT NULL, done_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, course_id, lesson));
CREATE TABLE course_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT next_ref('CERT'),
  course_id uuid NOT NULL REFERENCES courses, user_id uuid NOT NULL REFERENCES users, org_id uuid NOT NULL REFERENCES organizations,
  score_bps integer NOT NULL, passed boolean NOT NULL,
  taken_at timestamptz NOT NULL, expires_at timestamptz
);
CREATE INDEX ON course_results (org_id, course_id);

-- Partner CRM -----------------------------------------------------------------------
-- A partner's own address book. The platform does not use it, except through a lead the partner registers.
CREATE TABLE prospects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_org_id uuid NOT NULL REFERENCES organizations,
  owner_user_id uuid REFERENCES users,
  name text NOT NULL, country char(2) NOT NULL,
  website text, reg_no text, industry text, size text, city text,
  requirement text NOT NULL DEFAULT '', budget text, timeline text, origin text,
  product_id uuid REFERENCES products,
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'interested', 'registered', 'not_now')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON prospects (partner_org_id);
CREATE TABLE prospect_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prospect_id uuid NOT NULL REFERENCES prospects,
  name text NOT NULL, title text, email text, phone text,
  buying_role text NOT NULL DEFAULT 'unknown' CHECK (buying_role IN ('decision_maker', 'influencer', 'technical', 'finance', 'user', 'unknown')),
  preferred_channel text CHECK (preferred_channel IN ('email', 'phone', 'whatsapp', 'meeting')),
  consent boolean NOT NULL DEFAULT false, consent_at timestamptz
);
CREATE INDEX ON prospect_contacts (prospect_id);

CREATE TABLE referral_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  partner_org_id uuid NOT NULL REFERENCES organizations,
  product_id uuid NOT NULL REFERENCES products,
  campaign text NOT NULL,
  headline text, message text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE link_visits (link_id uuid NOT NULL REFERENCES referral_links, day date NOT NULL, visits integer NOT NULL, PRIMARY KEY (link_id, day));
CREATE TABLE enquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT next_ref('EN'),
  product_id uuid NOT NULL REFERENCES products,
  -- NULL when the enquiry came straight from the storefront; the platform then assigns a partner.
  partner_org_id uuid REFERENCES organizations,
  link_id uuid REFERENCES referral_links,
  referred_by_customer_id uuid REFERENCES customers,
  company_name text NOT NULL, country char(2) NOT NULL, website text,
  contact_name text NOT NULL, contact_email text NOT NULL, contact_phone text,
  message text NOT NULL,
  wants_demo boolean NOT NULL DEFAULT false,
  prospect_id uuid REFERENCES prospects,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE leads
  ADD prospect_id uuid REFERENCES prospects, ADD enquiry_id uuid REFERENCES enquiries, ADD industry text, ADD company_size text, ADD origin text, ADD expected_close date, ADD notes text,
  ADD score integer NOT NULL DEFAULT 0, ADD score_reasons text[] NOT NULL DEFAULT '{}', ADD risks text[] NOT NULL DEFAULT '{}';

ALTER TABLE opportunities
  ADD partner_user_id uuid REFERENCES users, ADD supplier_rep_id uuid REFERENCES users, ADD supplier_tech_id uuid REFERENCES users,
  ADD last_activity_at timestamptz NOT NULL DEFAULT now();
-- Notes a side keeps to itself.
CREATE TABLE comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id uuid NOT NULL REFERENCES opportunities,
  org_id uuid NOT NULL REFERENCES organizations, user_id uuid NOT NULL REFERENCES users,
  body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON comments (opportunity_id, org_id);
ALTER TABLE activities DROP CONSTRAINT activities_kind_check;
ALTER TABLE activities ADD CHECK (kind IN ('call', 'email', 'whatsapp', 'meeting', 'demo', 'visit', 'note', 'proposal', 'feedback', 'negotiation', 'objection'));

ALTER TABLE tasks
  ADD notes text, ADD priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  ADD assignee_id uuid REFERENCES users, ADD created_by uuid REFERENCES users, ADD prospect_id uuid REFERENCES prospects,
  ADD evidence text, ADD done_by uuid REFERENCES users, ADD done_at timestamptz;

-- Demos -----------------------------------------------------------------------------
CREATE TABLE demo_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id uuid NOT NULL REFERENCES supplier_offers,
  starts_at timestamptz NOT NULL, minutes integer NOT NULL CHECK (minutes BETWEEN 10 AND 480),
  mode text NOT NULL CHECK (mode IN ('online', 'in_person')),
  place text,
  cancelled boolean NOT NULL DEFAULT false
);
CREATE TABLE demos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT next_ref('DM'),
  opportunity_id uuid NOT NULL REFERENCES opportunities,
  slot_id uuid REFERENCES demo_slots,
  requested_by uuid REFERENCES users,
  mode text NOT NULL CHECK (mode IN ('online', 'in_person')),
  attendees text NOT NULL, focus text NOT NULL, preferred_times text,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'scheduled', 'confirmed', 'completed', 'no_show', 'cancelled')),
  starts_at timestamptz, minutes integer, place text, meeting_link text,
  presenter_id uuid REFERENCES users,
  attended text, outcome text, questions text, next_step text, recording_link text,
  rating integer CHECK (rating BETWEEN 1 AND 5), feedback text,
  reminded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz
);
CREATE INDEX ON demos (opportunity_id);
CREATE UNIQUE INDEX one_booking_per_slot ON demos (slot_id) WHERE slot_id IS NOT NULL AND status NOT IN ('cancelled');

-- Quotes ----------------------------------------------------------------------------
CREATE TABLE quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT next_ref('QT'),
  opportunity_id uuid NOT NULL REFERENCES opportunities,
  version integer NOT NULL,
  offer_id uuid NOT NULL REFERENCES supplier_offers,
  price_version_id uuid NOT NULL REFERENCES price_versions,
  org_id uuid NOT NULL REFERENCES organizations, created_by uuid NOT NULL REFERENCES users,
  -- [{optionId, name, quantity, unitPriceMinor, unitNetMinor, recurring}]. The product itself is the line without optionId.
  lines jsonb NOT NULL,
  currency char(3) NOT NULL,
  discount_bps integer NOT NULL CHECK (discount_bps BETWEEN 0 AND 9000),
  tax_bps integer CHECK (tax_bps BETWEEN 0 AND 10000),
  subtotal_minor bigint NOT NULL, discount_minor bigint NOT NULL, base_minor bigint NOT NULL,
  recurring_base_minor bigint NOT NULL,
  scope text NOT NULL, terms text NOT NULL,
  valid_until timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('waiting_approval', 'approved', 'rejected', 'sent', 'viewed', 'accepted', 'declined', 'replaced', 'expired')),
  approval_reasons text[] NOT NULL DEFAULT '{}',
  decided_by uuid REFERENCES users, decision_note text,
  sent_at timestamptz, viewed_at timestamptz,
  accepted_at timestamptz, accepted_name text, accepted_title text, accepted_from text,
  -- Fingerprint of exactly what the customer agreed to.
  accepted_hash text,
  decline_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (opportunity_id, version),
  CHECK (status <> 'accepted' OR (accepted_at IS NOT NULL AND accepted_name IS NOT NULL AND accepted_hash IS NOT NULL AND tax_bps IS NOT NULL)),
  CHECK (base_minor = subtotal_minor - discount_minor AND base_minor > 0)
);
CREATE UNIQUE INDEX one_accepted_quote ON quotes (opportunity_id) WHERE status = 'accepted';
ALTER TABLE orders ADD quote_id uuid REFERENCES quotes;
ALTER TABLE invoices ADD lines jsonb NOT NULL DEFAULT '[]', ADD discount_minor bigint NOT NULL DEFAULT 0;
CREATE FUNCTION protect_quote() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE open text[] := '{status,approval_reasons,decided_by,decision_note,tax_bps,sent_at,viewed_at,accepted_at,accepted_name,accepted_title,accepted_from,accepted_hash,decline_reason}';
BEGIN
  IF OLD.status = 'accepted' THEN RAISE EXCEPTION 'An accepted quote cannot change' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (to_jsonb(NEW) - open) <> (to_jsonb(OLD) - open) THEN RAISE EXCEPTION 'A quote cannot be edited; make a new version' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect BEFORE UPDATE ON quotes FOR EACH ROW EXECUTE FUNCTION protect_quote();

-- Customer success ------------------------------------------------------------------
-- A customer's private page. It shows only what came through one partner, so a wrong contact
-- address on one lead can never open another partner's deals.
CREATE TABLE customer_links (
  token_hash bytea PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES customers, partner_org_id uuid NOT NULL REFERENCES organizations,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, revoked_at timestamptz
);
CREATE TABLE onboarding_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders, position integer NOT NULL, title text NOT NULL,
  owner text NOT NULL CHECK (owner IN ('supplier', 'customer')),
  done_at timestamptz, UNIQUE (order_id, position)
);
CREATE TABLE ratings (
  order_id uuid PRIMARY KEY REFERENCES orders,
  stars integer NOT NULL CHECK (stars BETWEEN 1 AND 5), comment text, created_at timestamptz NOT NULL DEFAULT now()
);
-- What a customer said about being contacted. The latest row counts.
CREATE TABLE consents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES customers, partner_org_id uuid NOT NULL REFERENCES organizations,
  channel text NOT NULL CHECK (channel IN ('email', 'phone', 'whatsapp')), allowed boolean NOT NULL,
  given_by text NOT NULL CHECK (given_by IN ('customer', 'partner')), at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT next_ref('TK'),
  kind text NOT NULL CHECK (kind IN ('support', 'expansion', 'renewal', 'lead_dispute', 'attribution_dispute', 'commission_dispute', 'violation', 'appeal', 'co_marketing', 'privacy', 'other')),
  opened_by text NOT NULL CHECK (opened_by IN ('platform', 'partner', 'supplier', 'customer')),
  org_id uuid REFERENCES organizations, user_id uuid REFERENCES users, customer_id uuid REFERENCES customers,
  opportunity_id uuid REFERENCES opportunities, order_id uuid REFERENCES orders, payable_id uuid REFERENCES payables, lead_id uuid REFERENCES leads,
  -- An appeal points at the decision it questions.
  appeals_id uuid REFERENCES tickets,
  subject text NOT NULL,
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'waiting', 'resolved')),
  assignee_id uuid REFERENCES users,
  shared_with_supplier boolean NOT NULL DEFAULT false, shared_with_partner boolean NOT NULL DEFAULT false,
  due_at timestamptz NOT NULL, first_reply_at timestamptz, resolved_at timestamptz, resolution text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'resolved' OR resolution IS NOT NULL)
);
CREATE INDEX ON tickets (org_id);
CREATE INDEX ON tickets (customer_id);
CREATE TABLE ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES tickets,
  sender_kind text NOT NULL CHECK (sender_kind IN ('platform', 'partner', 'supplier', 'customer')),
  org_id uuid REFERENCES organizations, user_id uuid REFERENCES users,
  body text NOT NULL,
  internal boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'delivered' CHECK (status IN ('delivered', 'held', 'blocked')),
  released_body text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT internal OR sender_kind = 'platform')
);
CREATE INDEX ON ticket_messages (ticket_id);

-- Money -----------------------------------------------------------------------------
-- Milestone commission has no customer payment behind it; plan fees have no deal behind them.
ALTER TABLE payables DROP CONSTRAINT payables_kind_check, DROP CONSTRAINT payables_check, DROP CONSTRAINT payables_check1;
ALTER TABLE payables
  ALTER order_id DROP NOT NULL, ALTER invoice_id DROP NOT NULL, ALTER payment_id DROP NOT NULL,
  ADD opportunity_id uuid REFERENCES opportunities,
  ADD CONSTRAINT payables_kind_check CHECK (kind IN ('supplier', 'commission', 'milestone', 'fee')),
  ADD CONSTRAINT payables_entitlement CHECK ((kind = 'commission') = (entitlement_id IS NOT NULL)),
  ADD CONSTRAINT payables_sign CHECK (CASE WHEN kind = 'fee' THEN amount_minor < 0 AND reverses_id IS NULL ELSE (reverses_id IS NULL) = (amount_minor > 0) END),
  ADD CONSTRAINT payables_origin CHECK (CASE WHEN kind IN ('supplier', 'commission') THEN order_id IS NOT NULL AND invoice_id IS NOT NULL AND payment_id IS NOT NULL
                                             WHEN kind = 'milestone' THEN opportunity_id IS NOT NULL AND payment_id IS NULL ELSE payment_id IS NULL END);
CREATE UNIQUE INDEX one_milestone ON payables (opportunity_id, org_id, component_key) WHERE kind = 'milestone';
CREATE UNIQUE INDEX one_fee ON payables (org_id, component_key) WHERE kind = 'fee';
ALTER TABLE refunds ADD kind text NOT NULL DEFAULT 'refund' CHECK (kind IN ('refund', 'chargeback')), ADD fee_minor bigint NOT NULL DEFAULT 0 CHECK (fee_minor >= 0);
ALTER TABLE ledger_transactions DROP CONSTRAINT ledger_transactions_kind_check;
ALTER TABLE ledger_transactions ADD CHECK (kind IN ('payment', 'unapplied_payment', 'release', 'refund', 'payout', 'milestone', 'fee'));

CREATE TABLE assistant_uses (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id uuid NOT NULL REFERENCES organizations, user_id uuid NOT NULL REFERENCES users, purpose text NOT NULL, tokens integer NOT NULL, at timestamptz NOT NULL DEFAULT now());

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['course_results', 'consents', 'ratings', 'comments'] LOOP
    EXECUTE format('CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION refuse_change()', t);
  END LOOP;
END $$;
