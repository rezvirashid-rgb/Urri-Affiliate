-- Marketing material that partners make from the platform's templates. Every piece has its own tracked link.
SET search_path = core, public;

-- One for the platform, and one for each partner who wants their own name on material.
CREATE TABLE brand_kits (
  org_id uuid PRIMARY KEY REFERENCES organizations, logo_file_id uuid REFERENCES files, contact text,
  colour text NOT NULL CHECK (colour ~ '^#[0-9a-f]{6}$')
);
CREATE TABLE design_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
  -- NULL: for every product.
  product_id uuid REFERENCES products,
  format text NOT NULL CHECK (format IN ('square', 'story', 'landscape', 'a4')), layout text NOT NULL CHECK (layout IN ('statement', 'picture', 'frame')),
  colour text NOT NULL CHECK (colour ~ '^#[0-9a-f]{6}$'), picture_file_id uuid REFERENCES files,
  headline text NOT NULL, body text NOT NULL DEFAULT '', action text NOT NULL DEFAULT '', caption text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'retired')), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE designs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), partner_org_id uuid NOT NULL REFERENCES organizations, created_by uuid NOT NULL REFERENCES users,
  template_id uuid NOT NULL REFERENCES design_templates, link_id uuid NOT NULL UNIQUE REFERENCES referral_links,
  format text NOT NULL CHECK (format IN ('square', 'story', 'landscape', 'a4')), co_branded boolean NOT NULL DEFAULT true,
  headline text NOT NULL, body text NOT NULL DEFAULT '', action text NOT NULL DEFAULT '', caption text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON designs (partner_org_id);

CREATE OR REPLACE VIEW partner_api.content WITH (security_barrier) AS
  SELECT i.id, i.product_id, i.kind, i.title, i.body, i.link, i.file_id, i.industry, i.created_at FROM core.content_items i JOIN partner_api.products p ON p.id = i.product_id
  WHERE i.status = 'published' AND (p.partnership_status = 'approved' OR i.kind IN ('overview', 'video', 'use_case', 'success_story', 'faq', 'brochure'));
CREATE OR REPLACE VIEW partner_api.courses WITH (security_barrier) AS
  SELECT c.id, c.product_id, c.title, c.summary, c.pass_bps, c.valid_months, c.lessons,
         (SELECT jsonb_agg(q - 'answer') FROM jsonb_array_elements(c.questions) q) AS questions, p.name AS product_name,
         (SELECT coalesce(array_agg(l.lesson ORDER BY l.lesson), '{}') FROM core.lesson_progress l WHERE l.course_id = c.id AND l.user_id = core.my_user()) AS lessons_done, c.created_at
  FROM core.courses c LEFT JOIN partner_api.products p ON p.id = c.product_id WHERE c.status = 'published' AND (c.product_id IS NULL OR p.id IS NOT NULL);
CREATE VIEW partner_api.design_templates WITH (security_barrier) AS
  SELECT t.id, t.name, t.product_id, p.name AS product_name, t.format, t.layout, t.colour, t.picture_file_id, t.headline, t.body, t.action, t.caption, t.created_at
  FROM core.design_templates t LEFT JOIN partner_api.products p ON p.id = t.product_id
  WHERE t.status = 'published' AND (t.product_id IS NULL OR p.partnership_status = 'approved');
CREATE VIEW partner_api.designs WITH (security_barrier) AS
  SELECT d.id, d.format, d.co_branded, d.headline, d.body, d.action, d.caption, d.created_at, d.updated_at, t.layout, t.colour, t.picture_file_id, t.name AS template_name,
         l.id AS link_id, l.code, l.campaign, l.active, l.product_id, l.product_name, l.visits, l.enquiries, l.leads, l.won
  FROM core.designs d JOIN core.design_templates t ON t.id = d.template_id JOIN partner_api.referral_links l ON l.id = d.link_id WHERE d.partner_org_id = core.me();
CREATE VIEW partner_api.brands WITH (security_barrier) AS
  SELECT o.name, o.id = core.me() AS mine, b.logo_file_id, b.contact, b.colour FROM core.organizations o LEFT JOIN core.brand_kits b ON b.org_id = o.id WHERE o.kind = 'platform' OR o.id = core.me();
GRANT SELECT ON partner_api.design_templates, partner_api.designs, partner_api.brands TO app_partner;

GRANT SELECT, INSERT, UPDATE, DELETE ON brand_kits, design_templates, designs TO app_system;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['brand_kits', 'design_templates', 'designs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY system_only ON %I TO app_system USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
