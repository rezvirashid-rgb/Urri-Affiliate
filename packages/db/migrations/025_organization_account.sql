-- Contacts for an organization, documents that run out, turning a personal account into an organization, and announcements.
SET search_path = core, public;

CREATE TABLE org_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  purpose text NOT NULL CHECK (purpose IN ('finance', 'operations', 'legal')),
  name text NOT NULL, email text NOT NULL, phone text,
  -- Removed contacts are kept, so the record of who was told stays complete.
  removed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE files ADD expires_on date, ADD replaced_at timestamptz;
CREATE TABLE document_notices (file_id uuid NOT NULL REFERENCES files, days integer NOT NULL, sent_at timestamptz NOT NULL, PRIMARY KEY (file_id, days));
CREATE TABLE conversion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  user_id uuid NOT NULL REFERENCES users,
  name text NOT NULL, country char(2) NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'declined')),
  note text, created_org_id uuid REFERENCES organizations,
  requested_at timestamptz NOT NULL, decided_by uuid REFERENCES users, decided_at timestamptz
);
CREATE UNIQUE INDEX ON conversion_requests (org_id) WHERE status = 'requested';
CREATE TABLE announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL, body text NOT NULL,
  audience text NOT NULL CHECK (audience IN ('all', 'individual', 'organization')),
  starts_on date NOT NULL, ends_on date NOT NULL CHECK (ends_on >= starts_on),
  announced_at timestamptz, created_by uuid NOT NULL REFERENCES users, created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON org_contacts, document_notices, conversion_requests, announcements TO app_system;
ALTER TABLE org_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcements ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON org_contacts TO app_system USING (true) WITH CHECK (true);
CREATE POLICY system_only ON document_notices TO app_system USING (true) WITH CHECK (true);
CREATE POLICY system_only ON conversion_requests TO app_system USING (true) WITH CHECK (true);
CREATE POLICY system_only ON announcements TO app_system USING (true) WITH CHECK (true);

-- True while an organization's newest document of some kind is past its date.
CREATE FUNCTION core.documents_lapsed(org uuid, day date) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core, public AS $$
  SELECT EXISTS (SELECT 1 FROM core.files WHERE org_id = org AND purpose = 'verification' AND replaced_at IS NULL AND expires_on < day)
$$;
