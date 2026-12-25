-- Meetings that people book themselves from the team's free hours. A demo is one kind of meeting, and a meeting no longer needs a deal.
SET search_path = core, public;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

CREATE TABLE staff_calendars (
  user_id uuid PRIMARY KEY REFERENCES users,
  time_zone text NOT NULL, kinds text[] NOT NULL DEFAULT '{demo,call,setup,review}', meeting_link text,
  notice_hours integer NOT NULL DEFAULT 12 CHECK (notice_hours BETWEEN 0 AND 336), buffer_minutes integer NOT NULL DEFAULT 10 CHECK (buffer_minutes BETWEEN 0 AND 120)
);
CREATE TABLE staff_hours (user_id uuid NOT NULL REFERENCES staff_calendars, weekday integer NOT NULL CHECK (weekday BETWEEN 0 AND 6), from_minute integer NOT NULL, to_minute integer NOT NULL, CHECK (0 <= from_minute AND from_minute < to_minute AND to_minute <= 1440));
CREATE INDEX ON staff_hours (user_id);
CREATE TABLE time_off (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, note text, CHECK (starts_at < ends_at));
CREATE INDEX ON time_off (user_id, ends_at);

ALTER TABLE demos ALTER opportunity_id DROP NOT NULL,
  ADD kind text NOT NULL DEFAULT 'demo' CHECK (kind IN ('demo', 'call', 'setup', 'review')),
  ADD enquiry_id uuid REFERENCES enquiries, ADD product_id uuid REFERENCES products, ADD partner_org_id uuid REFERENCES organizations,
  ADD contact_name text, ADD contact_email text, ADD company_name text, ADD time_zone text NOT NULL DEFAULT 'UTC',
  -- Opens the page where this one meeting can be moved or cancelled without signing in.
  ADD manage_key text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  -- Counts changes, so calendar apps replace the earlier entry.
  ADD sequence integer NOT NULL DEFAULT 0, ADD busy tstzrange,
  DROP CONSTRAINT demos_mode_check, ADD CONSTRAINT demos_mode_check CHECK (mode IN ('online', 'in_person', 'phone')),
  ADD CONSTRAINT demos_about CHECK (opportunity_id IS NOT NULL OR contact_email IS NOT NULL);
CREATE INDEX ON demos (contact_email); CREATE INDEX ON demos (partner_org_id); CREATE INDEX ON demos (enquiry_id);

-- One person cannot be in two meetings. The database refuses it even if two bookings arrive in the same instant.
CREATE FUNCTION set_busy() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  NEW.busy := CASE WHEN NEW.status IN ('scheduled', 'confirmed') AND NEW.presenter_id IS NOT NULL AND NEW.starts_at IS NOT NULL THEN tstzrange(NEW.starts_at, NEW.starts_at + coalesce(NEW.minutes, 30) * interval '1 minute') END;
  RETURN NEW;
END $$;
CREATE TRIGGER set_busy BEFORE INSERT OR UPDATE OF status, presenter_id, starts_at, minutes ON demos FOR EACH ROW EXECUTE FUNCTION set_busy();
ALTER TABLE demos ADD CONSTRAINT one_meeting_at_a_time EXCLUDE USING gist (presenter_id WITH =, busy WITH &&);

ALTER TABLE outbox ADD calendar text;
-- Replaced by the template "meeting", which covers every kind and names the customer's own time zone.
DELETE FROM message_templates WHERE key = 'demo';

CREATE OR REPLACE VIEW partner_stats AS
  SELECT o.id AS partner_org_id,
    (SELECT count(*)::int FROM core.partnerships p WHERE p.partner_org_id = o.id AND p.status = 'approved') AS products,
    (SELECT count(*)::int FROM core.leads l WHERE l.partner_org_id = o.id) AS leads,
    (SELECT count(*)::int FROM core.opportunities d WHERE d.partner_org_id = o.id) AS accepted,
    (SELECT count(*)::int FROM core.opportunities d WHERE d.partner_org_id = o.id AND d.stage_type NOT IN ('won', 'lost')) AS active,
    (SELECT count(*)::int FROM core.opportunities d WHERE d.partner_org_id = o.id AND d.stage_type = 'won') AS won,
    (SELECT count(*)::int FROM core.opportunities d WHERE d.partner_org_id = o.id AND d.stage_type = 'lost') AS lost,
    (SELECT count(*)::int FROM core.demos m JOIN core.opportunities d ON d.id = m.opportunity_id WHERE d.partner_org_id = o.id AND m.status = 'completed' AND m.kind = 'demo') AS demos,
    (SELECT count(*)::int FROM core.activities a WHERE a.org_id = o.id AND a.occurred_at > now() - interval '90 days') AS activities,
    (SELECT round(avg(r.score_bps) / 100.0)::int FROM core.course_results r WHERE r.org_id = o.id AND r.passed) AS training_score,
    (SELECT count(*)::int FROM core.certified c WHERE c.org_id = o.id) AS certificates,
    (SELECT round(avg(r.stars), 1)::float FROM core.ratings r JOIN core.orders x ON x.id = r.order_id JOIN core.opportunities d ON d.id = x.opportunity_id WHERE d.partner_org_id = o.id) AS stars
  FROM core.organizations o WHERE o.kind = 'partner' AND o.id <> core.house();

CREATE OR REPLACE VIEW partner_api.demos WITH (security_barrier) AS
  SELECT m.id, m.ref, m.opportunity_id, coalesce(d.product_name, p.name) AS product_name, coalesce(d.customer_name, m.company_name) AS customer_name, m.mode, m.attendees, m.focus, m.preferred_times, m.status, m.starts_at, m.minutes, m.place, m.meeting_link, m.attended, m.outcome, m.questions, m.next_step, m.recording_link, m.rating, m.feedback, m.created_at,
         CASE WHEN d.brand_mode = 'supplier' THEN u.name WHEN m.presenter_id IS NOT NULL THEN 'Product Specialist' END AS presenter, m.kind, m.contact_name, e.prospect_id, m.sequence
  FROM core.demos m LEFT JOIN partner_api.deals d ON d.id = m.opportunity_id LEFT JOIN core.products p ON p.id = m.product_id LEFT JOIN core.enquiries e ON e.id = m.enquiry_id LEFT JOIN core.users u ON u.id = m.presenter_id
  WHERE d.id IS NOT NULL OR (m.opportunity_id IS NULL AND m.partner_org_id = core.me());
CREATE OR REPLACE VIEW customer_api.demos WITH (security_barrier) AS
  SELECT m.id, m.ref, m.opportunity_id, coalesce(d.product_name, p.name) AS product_name, m.mode, m.status, m.starts_at, m.minutes, m.place, m.meeting_link, m.recording_link, m.focus, m.rating, m.feedback, m.kind, m.sequence
  FROM core.demos m LEFT JOIN customer_api.deals d ON d.id = m.opportunity_id LEFT JOIN core.products p ON p.id = m.product_id
  WHERE d.id IS NOT NULL OR (m.opportunity_id IS NULL AND core.my_account() IS NOT NULL AND m.contact_email IN (SELECT a.email FROM core.account_emails a WHERE a.org_id = core.my_account()));

GRANT SELECT, INSERT, UPDATE, DELETE ON staff_calendars, staff_hours, time_off TO app_system;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['staff_calendars', 'staff_hours', 'time_off'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY system_only ON %I TO app_system USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
