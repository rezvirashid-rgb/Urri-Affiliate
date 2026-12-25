-- Nobody starts a new sale before learning the product. Each person qualifies for themselves.
SET search_path = core, public;

ALTER TABLE courses ADD COLUMN published_at timestamptz, ADD COLUMN basic boolean NOT NULL DEFAULT false;
UPDATE courses SET published_at = now() WHERE status = 'published';
-- Every product needs its training unless the team records why not. A product with no course yet has nothing to pass.
ALTER TABLE products ADD COLUMN training_exception text;
ALTER TABLE products ALTER COLUMN training_required SET DEFAULT true;
UPDATE products SET training_required = true;

-- What this person still has to pass before selling this product for this organization.
CREATE FUNCTION missing_courses(p_user uuid, p_org uuid, p_product uuid, p_at timestamptz) RETURNS TABLE (id uuid, title text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  SELECT c.id, c.title FROM core.courses c
  WHERE c.status = 'published' AND (c.basic OR (c.product_id = p_product AND EXISTS (SELECT 1 FROM core.products p WHERE p.id = p_product AND p.training_required)))
    AND NOT EXISTS (SELECT 1 FROM core.course_results r WHERE r.course_id = c.id AND r.user_id = p_user AND r.passed AND (r.expires_at IS NULL OR r.expires_at > p_at))
    -- People already selling when a course came in have 30 days, so nobody stops on the first day.
    AND NOT (p_at < c.published_at + interval '30 days'
      AND EXISTS (SELECT 1 FROM core.memberships m WHERE m.user_id = p_user AND m.org_id = p_org AND m.joined_at < c.published_at)
      AND EXISTS (SELECT 1 FROM core.partnerships ps WHERE ps.partner_org_id = p_org AND ps.product_id = p_product AND ps.status = 'approved' AND ps.applied_at < c.published_at))
  ORDER BY c.basic DESC, c.title
$$;

-- The partner's product list says whether the person signed in may sell, not their organization.
DO $$
DECLARE def text := pg_get_viewdef('partner_api.products'::regclass); old text := 'x\.org_id = (core\.)?me\(\)';
BEGIN
  IF def !~ old THEN RAISE EXCEPTION 'partner_api.products has changed'; END IF;
  EXECUTE 'CREATE OR REPLACE VIEW partner_api.products WITH (security_barrier) AS ' || regexp_replace(def, old, 'x.user_id = core.my_user()', 'g');
END $$;
