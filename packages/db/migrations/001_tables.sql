-- Base tables live in "core". Only app_system can touch them.
-- Partner, supplier and customer sessions see the views in 002_views.sql and nothing else.
CREATE SCHEMA core;
SET search_path = core, public;

CREATE SEQUENCE ref_seq START 1001;
CREATE FUNCTION next_ref(prefix text) RETURNS text LANGUAGE sql AS $$ SELECT prefix || '-' || nextval('core.ref_seq') $$;

-- Identity ------------------------------------------------------------------
CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT next_ref('ORG'),
  kind text NOT NULL CHECK (kind IN ('platform', 'supplier', 'partner')),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  country char(2) NOT NULL,
  website text,
  -- Extra brand words that would reveal a supplier in text shown to partners.
  brand_words text[] NOT NULL DEFAULT '{}',
  industries text[] NOT NULL DEFAULT '{}',
  about text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_platform ON organizations (kind) WHERE kind = 'platform';

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  name text NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE memberships (
  user_id uuid NOT NULL REFERENCES users,
  org_id uuid NOT NULL REFERENCES organizations,
  role text NOT NULL CHECK (role IN ('admin', 'coordinator', 'sales', 'finance')),
  PRIMARY KEY (user_id, org_id)
);
CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users,
  org_id uuid NOT NULL REFERENCES organizations,
  expires_at timestamptz NOT NULL
);
CREATE TABLE settings (key text PRIMARY KEY, value integer NOT NULL, label text NOT NULL, position integer NOT NULL);

-- Legal entities and categories ----------------------------------------------
CREATE TABLE legal_entities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  -- Customer countries this entity serves. NULL means every country no other entity claims.
  countries char(2)[],
  currencies char(3)[] NOT NULL
);
CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  regulated boolean NOT NULL DEFAULT false,
  must_disclose_supplier boolean NOT NULL DEFAULT false
);
-- A regulated category can only be sold in a country listed here.
CREATE TABLE category_countries (
  category_id uuid NOT NULL REFERENCES categories,
  country char(2) NOT NULL,
  legal_note text NOT NULL,
  PRIMARY KEY (category_id, country)
);

-- Supply (hidden) and catalogue (visible) ------------------------------------
CREATE TABLE supplier_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT next_ref('OF'),
  supplier_org_id uuid NOT NULL REFERENCES organizations,
  title text NOT NULL,
  description text NOT NULL,
  category_id uuid NOT NULL REFERENCES categories,
  billing text NOT NULL CHECK (billing IN ('one_time', 'monthly', 'annual')),
  currency char(3) NOT NULL,
  pricing_model text NOT NULL CHECK (pricing_model IN ('net', 'share')),
  net_price_minor bigint CHECK (net_price_minor > 0),
  list_price_minor bigint CHECK (list_price_minor > 0),
  total_commission_bps integer CHECK (total_commission_bps BETWEEN 1 AND 10000),
  white_label_allowed boolean NOT NULL,
  delivery_terms text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'rejected', 'withdrawn')),
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((pricing_model = 'net' AND net_price_minor IS NOT NULL AND list_price_minor IS NULL AND total_commission_bps IS NULL)
      OR (pricing_model = 'share' AND net_price_minor IS NULL AND list_price_minor IS NOT NULL AND total_commission_bps IS NOT NULL))
);

CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  summary text NOT NULL,
  description text NOT NULL,
  category_id uuid NOT NULL REFERENCES categories,
  brand_mode text NOT NULL CHECK (brand_mode IN ('platform', 'supplier')),
  sales_control text NOT NULL DEFAULT 'shared' CHECK (sales_control IN ('shared', 'partner_led', 'supplier_led')),
  workflow_name text NOT NULL,
  workflow jsonb NOT NULL,
  currency char(3) NOT NULL,
  billing text NOT NULL CHECK (billing IN ('one_time', 'monthly', 'annual')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'paused')),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Which supplier stands behind a product. Replacing one closes the row and adds another.
CREATE TABLE product_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products,
  offer_id uuid NOT NULL REFERENCES supplier_offers,
  active_from timestamptz NOT NULL DEFAULT now(),
  active_to timestamptz
);
CREATE UNIQUE INDEX one_active_source ON product_sources (product_id) WHERE active_to IS NULL;

CREATE TABLE price_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products,
  version integer NOT NULL,
  price_minor bigint NOT NULL CHECK (price_minor > 0),
  -- Set when a finance user accepted a price below the margin guard.
  guard_override_reason text,
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, version)
);
CREATE TABLE commission_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products,
  version integer NOT NULL,
  components jsonb NOT NULL,
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, version)
);

-- Partnerships ----------------------------------------------------------------
CREATE TABLE agreements (version integer PRIMARY KEY, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE partnerships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_org_id uuid NOT NULL REFERENCES organizations,
  product_id uuid NOT NULL REFERENCES products,
  agreement_version integer NOT NULL REFERENCES agreements,
  pitch text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'approved', 'rejected', 'suspended')),
  applied_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (partner_org_id, product_id)
);

-- Customers and leads ---------------------------------------------------------
-- One record per real customer, visible to the platform only.
CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  name_key text NOT NULL,
  country char(2) NOT NULL,
  domain text,
  reg_no text,
  email text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON customers (domain);
CREATE INDEX ON customers (email);
CREATE INDEX ON customers (country, reg_no);

CREATE TABLE leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT next_ref('LD'),
  partner_org_id uuid NOT NULL REFERENCES organizations,
  created_by uuid NOT NULL REFERENCES users,
  product_id uuid NOT NULL REFERENCES products,
  customer_id uuid NOT NULL REFERENCES customers,
  -- The commission terms the partner saw when registering. Later policy versions do not affect this lead.
  policy_id uuid NOT NULL REFERENCES commission_policies,
  agreement_version integer NOT NULL REFERENCES agreements,
  company_name text NOT NULL,
  country char(2) NOT NULL,
  website text,
  reg_no text,
  contact_name text NOT NULL,
  contact_email text NOT NULL,
  contact_phone text,
  requirement text NOT NULL,
  expected_value_minor bigint CHECK (expected_value_minor >= 0),
  consent_confirmed boolean NOT NULL CHECK (consent_confirmed),
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'info_requested', 'accepted', 'rejected', 'expired')),
  -- Duplicate findings are for the platform only and appear in no partner or supplier view.
  conflict_level text NOT NULL DEFAULT 'none' CHECK (conflict_level IN ('none', 'similar', 'exact')),
  conflict_lead_ids uuid[] NOT NULL DEFAULT '{}',
  supplier_response text NOT NULL DEFAULT 'pending' CHECK (supplier_response IN ('pending', 'can_serve', 'cannot_serve')),
  supplier_note text,
  partner_message text,
  internal_note text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  protected_until timestamptz NOT NULL,
  decided_at timestamptz
);
CREATE INDEX ON leads (product_id, customer_id);
CREATE INDEX ON leads (partner_org_id);

-- Pipeline --------------------------------------------------------------------
CREATE TABLE opportunities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT next_ref('OP'),
  lead_id uuid NOT NULL UNIQUE REFERENCES leads,
  product_id uuid NOT NULL REFERENCES products,
  customer_id uuid NOT NULL REFERENCES customers,
  partner_org_id uuid NOT NULL REFERENCES organizations,
  supplier_org_id uuid NOT NULL REFERENCES organizations,
  -- Frozen, so editing a product's workflow never disturbs a live deal.
  workflow jsonb NOT NULL,
  stage_key text NOT NULL,
  stage_type text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE INDEX ON opportunities (partner_org_id);
CREATE INDEX ON opportunities (supplier_org_id);
-- Agreed commission split. Editable until the deal is won, then copied to entitlement_shares.
CREATE TABLE opportunity_shares (
  opportunity_id uuid NOT NULL REFERENCES opportunities,
  partner_org_id uuid NOT NULL REFERENCES organizations,
  role text NOT NULL,
  share_bps integer NOT NULL CHECK (share_bps BETWEEN 1 AND 10000),
  PRIMARY KEY (opportunity_id, partner_org_id)
);
CREATE TABLE activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id uuid NOT NULL REFERENCES opportunities,
  user_id uuid NOT NULL REFERENCES users,
  org_id uuid NOT NULL REFERENCES organizations,
  kind text NOT NULL CHECK (kind IN ('call', 'email', 'whatsapp', 'meeting', 'demo', 'visit', 'note')),
  summary text NOT NULL,
  next_step text,
  occurred_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON activities (opportunity_id);
CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id uuid NOT NULL REFERENCES opportunities,
  user_id uuid NOT NULL REFERENCES users,
  org_id uuid NOT NULL REFERENCES organizations,
  sender_kind text NOT NULL CHECK (sender_kind IN ('platform', 'partner', 'supplier')),
  body text NOT NULL,
  -- What the other side reads when a coordinator edited the text before releasing it.
  released_body text,
  status text NOT NULL CHECK (status IN ('delivered', 'held', 'blocked')),
  findings jsonb NOT NULL DEFAULT '[]',
  decided_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON messages (opportunity_id);
CREATE INDEX ON messages (status) WHERE status = 'held';

CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- One task per situation, however often the sweep runs.
  dedupe_key text NOT NULL UNIQUE,
  kind text NOT NULL,
  title text NOT NULL,
  -- NULL means the platform desk.
  org_id uuid REFERENCES organizations,
  lead_id uuid REFERENCES leads,
  opportunity_id uuid REFERENCES opportunities,
  due_at timestamptz NOT NULL,
  escalated_at timestamptz,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Orders and money ------------------------------------------------------------
CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT next_ref('OR'),
  opportunity_id uuid NOT NULL REFERENCES opportunities,
  entity_id uuid NOT NULL REFERENCES legal_entities,
  customer_id uuid NOT NULL REFERENCES customers,
  product_id uuid NOT NULL REFERENCES products,
  offer_id uuid NOT NULL REFERENCES supplier_offers,
  price_version_id uuid NOT NULL REFERENCES price_versions,
  kind text NOT NULL CHECK (kind IN ('first_sale', 'upsell', 'cross_sell')),
  billing text NOT NULL,
  currency char(3) NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  tax_bps integer NOT NULL CHECK (tax_bps BETWEEN 0 AND 10000),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
  delivered_at timestamptz,
  delivery_note text,
  periods_billed integer NOT NULL DEFAULT 0,
  starts_at timestamptz NOT NULL,
  customer_token_hash bytea NOT NULL UNIQUE,
  cancel_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON orders (opportunity_id);

CREATE TABLE entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id uuid NOT NULL UNIQUE REFERENCES opportunities,
  policy_id uuid NOT NULL REFERENCES commission_policies,
  agreement_version integer NOT NULL REFERENCES agreements,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE entitlement_shares (
  entitlement_id uuid NOT NULL REFERENCES entitlements,
  partner_org_id uuid NOT NULL REFERENCES organizations,
  role text NOT NULL,
  share_bps integer NOT NULL CHECK (share_bps BETWEEN 1 AND 10000),
  PRIMARY KEY (entitlement_id, partner_org_id)
);

CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT next_ref('INV'),
  order_id uuid NOT NULL REFERENCES orders,
  period_no integer NOT NULL,
  trigger text NOT NULL CHECK (trigger IN ('first_sale', 'recurring', 'renewal', 'upsell', 'cross_sell')),
  -- The supplier for this period, fixed when the invoice is issued.
  offer_id uuid NOT NULL REFERENCES supplier_offers,
  currency char(3) NOT NULL,
  base_minor bigint NOT NULL CHECK (base_minor > 0),
  tax_minor bigint NOT NULL CHECK (tax_minor >= 0),
  total_minor bigint NOT NULL,
  supplier_minor bigint NOT NULL CHECK (supplier_minor >= 0),
  refunded_minor bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'part_refunded', 'refunded', 'void')),
  due_at timestamptz NOT NULL,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, period_no),
  CHECK (total_minor = base_minor + tax_minor),
  CHECK (refunded_minor BETWEEN 0 AND total_minor)
);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES invoices,
  provider text NOT NULL,
  provider_ref text NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  fee_minor bigint NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  -- false when the invoice was already paid: the money is held as customer credit.
  applied boolean NOT NULL,
  received_at timestamptz NOT NULL,
  -- A provider may send the same notification many times. It can only be stored once.
  UNIQUE (provider, provider_ref)
);
CREATE UNIQUE INDEX one_applied_payment ON payments (invoice_id) WHERE applied;

CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES payments,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  reason text NOT NULL,
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT next_ref('PO'),
  entity_id uuid NOT NULL REFERENCES legal_entities,
  org_id uuid NOT NULL REFERENCES organizations,
  currency char(3) NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'paid', 'failed')),
  bank_reference text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  CHECK (status <> 'paid' OR bank_reference IS NOT NULL)
);

-- What the platform owes a supplier or partner. The amount never changes; refunds add negative rows.
CREATE TABLE payables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('supplier', 'commission')),
  org_id uuid NOT NULL REFERENCES organizations,
  entity_id uuid NOT NULL REFERENCES legal_entities,
  currency char(3) NOT NULL,
  order_id uuid NOT NULL REFERENCES orders,
  invoice_id uuid NOT NULL REFERENCES invoices,
  payment_id uuid NOT NULL REFERENCES payments,
  entitlement_id uuid REFERENCES entitlements,
  component_key text NOT NULL,
  base_minor bigint NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),
  explanation text NOT NULL,
  release_after timestamptz NOT NULL,
  -- True once the ledger has moved the amount from "held" to "released".
  released boolean NOT NULL DEFAULT false,
  status text NOT NULL CHECK (status IN ('pending', 'approved', 'payable', 'processing', 'paid', 'on_hold', 'disputed', 'reversed', 'clawed_back')),
  hold_reason text,
  reverses_id uuid REFERENCES payables,
  refund_id uuid REFERENCES refunds,
  payout_id uuid REFERENCES payouts,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'commission') = (entitlement_id IS NOT NULL)),
  CHECK ((reverses_id IS NULL) = (amount_minor > 0)),
  CHECK ((reverses_id IS NULL) = (refund_id IS NULL))
);
-- One payment can create a given earning once.
CREATE UNIQUE INDEX one_earning ON payables (payment_id, kind, org_id, component_key) WHERE reverses_id IS NULL;
CREATE UNIQUE INDEX one_reversal ON payables (refund_id, reverses_id) WHERE reverses_id IS NOT NULL;
CREATE INDEX ON payables (org_id);
CREATE INDEX ON payables (status);
CREATE INDEX ON payables (entitlement_id);

-- Ledger ----------------------------------------------------------------------
-- Positive is a debit, negative is a credit. Every transaction sums to zero.
CREATE TABLE ledger_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL REFERENCES legal_entities,
  currency char(3) NOT NULL,
  kind text NOT NULL CHECK (kind IN ('payment', 'unapplied_payment', 'release', 'refund', 'payout')),
  source_id uuid NOT NULL,
  posted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, source_id)
);
CREATE TABLE ledger_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id uuid NOT NULL REFERENCES ledger_transactions,
  account text NOT NULL CHECK (account IN ('cash', 'tax_payable', 'customer_credit', 'supplier_held', 'supplier_released', 'partner_held', 'partner_released', 'platform_margin', 'gateway_fees')),
  org_id uuid REFERENCES organizations,
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),
  CHECK ((org_id IS NOT NULL) = (account IN ('supplier_held', 'supplier_released', 'partner_held', 'partner_released')))
);
CREATE INDEX ON ledger_entries (transaction_id);
CREATE INDEX ON ledger_entries (org_id);

CREATE FUNCTION check_ledger_balance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = core AS $$
DECLARE tx uuid; total numeric; n int;
BEGIN
  IF TG_TABLE_NAME = 'ledger_transactions' THEN tx := NEW.id; ELSE tx := NEW.transaction_id; END IF;
  SELECT coalesce(sum(amount_minor), 0), count(*) INTO total, n FROM ledger_entries WHERE transaction_id = tx;
  IF n < 2 OR total <> 0 THEN
    RAISE EXCEPTION 'Ledger transaction % does not balance (off by %)', tx, total USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER balanced AFTER INSERT ON ledger_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_ledger_balance();
CREATE CONSTRAINT TRIGGER balanced AFTER INSERT ON ledger_transactions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_ledger_balance();

-- Events ----------------------------------------------------------------------
CREATE TABLE domain_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  type text NOT NULL,
  actor_user_id uuid REFERENCES users,
  actor_org_id uuid REFERENCES organizations,
  actor_kind text NOT NULL CHECK (actor_kind IN ('platform', 'partner', 'supplier', 'customer', 'system')),
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  opportunity_id uuid REFERENCES opportunities,
  partner_org_id uuid REFERENCES organizations,
  supplier_org_id uuid REFERENCES organizations,
  -- Who may read `summary`. `details` is for the platform only.
  visible_to text[] NOT NULL DEFAULT '{}',
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX ON domain_events (opportunity_id);
CREATE INDEX ON domain_events (subject_id);

-- Append-only records -----------------------------------------------------------
CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; add a correcting record instead', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE FUNCTION protect_payable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - '{status,released,hold_reason,payout_id}'::text[]) <> (to_jsonb(OLD) - '{status,released,hold_reason,payout_id}'::text[]) THEN
    RAISE EXCEPTION 'Only the status of a payable can change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect BEFORE UPDATE ON payables FOR EACH ROW EXECUTE FUNCTION protect_payable();
CREATE TRIGGER append_only BEFORE DELETE OR TRUNCATE ON payables FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ledger_transactions', 'ledger_entries', 'domain_events', 'price_versions', 'commission_policies',
                           'agreements', 'entitlements', 'entitlement_shares', 'payments', 'refunds'] LOOP
    EXECUTE format('CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION refuse_change()', t);
  END LOOP;
END $$;
