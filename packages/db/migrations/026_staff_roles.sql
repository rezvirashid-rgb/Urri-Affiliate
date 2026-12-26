-- Specialist roles for the platform's own team.
SET search_path = core, public;

ALTER TABLE memberships DROP CONSTRAINT memberships_role_check, ADD CONSTRAINT memberships_role_check
  CHECK (role IN ('admin', 'coordinator', 'finance', 'sales', 'product_manager', 'marketing', 'sales_manager', 'presales', 'success', 'member', 'owner', 'leader', 'viewer', 'supplier_manager', 'compliance'));
