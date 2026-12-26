-- Signed commitments, assigned training, course versions, exceptions and withdrawals.
SET search_path = core, public;

ALTER TABLE courses ADD COLUMN version integer NOT NULL DEFAULT 1, ADD COLUMN needs_version integer NOT NULL DEFAULT 1, ADD COLUMN redo_by timestamptz,
  ADD COLUMN ask integer, ADD COLUMN title_bn text;
ALTER TABLE course_results ADD COLUMN version integer NOT NULL DEFAULT 1, ADD COLUMN missed integer[] NOT NULL DEFAULT '{}';
-- Results are append-only, so a withdrawal is its own record.
CREATE TABLE certificate_withdrawals (result_id uuid PRIMARY KEY REFERENCES course_results, reason text NOT NULL, withdrawn_by uuid NOT NULL REFERENCES users, withdrawn_at timestamptz NOT NULL);
CREATE INDEX ON certificate_withdrawals (withdrawn_by);

CREATE TABLE commitments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users, org_id uuid NOT NULL REFERENCES organizations,
  product_id uuid NOT NULL REFERENCES products, wording text NOT NULL, signed_name text NOT NULL, signed_at timestamptz NOT NULL,
  UNIQUE (org_id, product_id, user_id));
CREATE TABLE training_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, user_id uuid NOT NULL REFERENCES users,
  course_id uuid NOT NULL REFERENCES courses, due_on date NOT NULL, assigned_by uuid NOT NULL REFERENCES users, assigned_at timestamptz NOT NULL,
  UNIQUE (org_id, user_id, course_id));
CREATE TABLE qualification_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users, course_id uuid NOT NULL REFERENCES courses,
  until timestamptz NOT NULL, reason text NOT NULL, given_by uuid NOT NULL REFERENCES users, given_at timestamptz NOT NULL);
CREATE TABLE test_papers (user_id uuid NOT NULL REFERENCES users, course_id uuid NOT NULL REFERENCES courses, picks integer[] NOT NULL, PRIMARY KEY (user_id, course_id));
CREATE TABLE training_reminders (user_id uuid NOT NULL REFERENCES users, course_id uuid NOT NULL REFERENCES courses, stops_on date NOT NULL, days integer NOT NULL, PRIMARY KEY (user_id, course_id, stops_on, days));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['commitments', 'training_assignments', 'qualification_exceptions', 'test_papers', 'training_reminders', 'certificate_withdrawals'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY system_only ON %I TO app_system USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
-- A signed commitment is never changed or removed.
GRANT SELECT, INSERT ON commitments, training_reminders, certificate_withdrawals TO app_system;
GRANT SELECT, INSERT, UPDATE, DELETE ON training_assignments, test_papers TO app_system;
GRANT SELECT, INSERT, UPDATE ON qualification_exceptions TO app_system;
CREATE INDEX ON commitments (user_id);
CREATE INDEX ON commitments (product_id);
CREATE INDEX ON training_assignments (user_id);
CREATE INDEX ON training_assignments (course_id);
CREATE INDEX ON training_assignments (assigned_by);
CREATE INDEX ON qualification_exceptions (user_id);
CREATE INDEX ON qualification_exceptions (course_id);
CREATE INDEX ON qualification_exceptions (given_by);
CREATE INDEX ON test_papers (course_id);
CREATE INDEX ON training_reminders (course_id);

CREATE OR REPLACE FUNCTION missing_courses(p_user uuid, p_org uuid, p_product uuid, p_at timestamptz) RETURNS TABLE (id uuid, title text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  SELECT c.id, c.title FROM core.courses c
  WHERE c.status = 'published' AND (c.basic OR (c.product_id = p_product AND EXISTS (SELECT 1 FROM core.products p WHERE p.id = p_product AND p.training_required)))
    AND NOT EXISTS (SELECT 1 FROM core.course_results r WHERE r.course_id = c.id AND r.user_id = p_user AND r.passed AND NOT EXISTS (SELECT 1 FROM core.certificate_withdrawals w WHERE w.result_id = r.id)
      AND (r.expires_at IS NULL OR r.expires_at > p_at) AND (r.version >= c.needs_version OR p_at < c.redo_by))
    AND NOT EXISTS (SELECT 1 FROM core.qualification_exceptions e WHERE e.user_id = p_user AND e.course_id = c.id AND e.until > p_at)
    AND NOT (p_at < c.published_at + interval '30 days'
      AND EXISTS (SELECT 1 FROM core.memberships m WHERE m.user_id = p_user AND m.org_id = p_org AND m.joined_at < c.published_at)
      AND EXISTS (SELECT 1 FROM core.partnerships ps WHERE ps.partner_org_id = p_org AND ps.product_id = p_product AND ps.status = 'approved' AND ps.applied_at < c.published_at))
  ORDER BY c.basic DESC, c.title
$$;

-- 'yours' or 'owner' while a signature is still missing. People already selling share the 30 days.
CREATE FUNCTION missing_commitment(p_user uuid, p_org uuid, p_product uuid, p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM core.courses c JOIN core.products p ON p.id = c.product_id WHERE p.id = p_product AND p.training_required AND c.status = 'published') THEN NULL
    WHEN EXISTS (SELECT 1 FROM core.partnerships ps JOIN core.memberships m ON m.org_id = ps.partner_org_id AND m.user_id = p_user
        WHERE ps.partner_org_id = p_org AND ps.product_id = p_product AND ps.status = 'approved'
          AND ps.applied_at < s.since AND m.joined_at < s.since AND p_at < s.since + interval '30 days') THEN NULL
    WHEN NOT EXISTS (SELECT 1 FROM core.commitments k WHERE k.org_id = p_org AND k.product_id = p_product AND k.user_id = p_user) THEN 'yours'
    WHEN NOT EXISTS (SELECT 1 FROM core.commitments k JOIN core.memberships m ON m.org_id = k.org_id AND m.user_id = k.user_id
        WHERE k.org_id = p_org AND k.product_id = p_product AND m.role = 'owner') THEN 'owner'
  END
  FROM (SELECT min(published_at) AS since FROM core.courses WHERE product_id = p_product AND status = 'published') s
$$;

-- A certificate belongs to the person and counts for the organization they are in now.
CREATE OR REPLACE VIEW core.certified AS
  SELECT DISTINCT ON (cr.user_id, cr.course_id, m.org_id) cr.id, cr.ref, cr.course_id, cr.user_id, m.org_id, cr.score_bps, cr.passed, cr.taken_at, cr.expires_at, c.product_id, c.title
  FROM core.course_results cr JOIN core.courses c ON c.id = cr.course_id JOIN core.memberships m ON m.user_id = cr.user_id AND m.status = 'active'
  WHERE cr.passed AND NOT EXISTS (SELECT 1 FROM core.certificate_withdrawals w WHERE w.result_id = cr.id) AND c.status = 'published' ORDER BY cr.user_id, cr.course_id, m.org_id, cr.taken_at DESC;
