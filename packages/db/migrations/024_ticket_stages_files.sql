-- Attachments on support requests, the stage a request has reached, and escalating one that is late.
SET search_path = core, public;

ALTER TABLE tickets ADD investigating_at timestamptz, ADD escalated_at timestamptz;
ALTER TABLE files ADD ticket_id uuid REFERENCES tickets;
ALTER TABLE files DROP CONSTRAINT files_purpose_check, ADD CONSTRAINT files_purpose_check
  CHECK (purpose IN ('content', 'image', 'verification', 'requirement', 'proposal', 'contract', 'purchase_order', 'nda', 'other', 'ticket'));
CREATE INDEX ON files (ticket_id) WHERE ticket_id IS NOT NULL;

DO $$
BEGIN
  EXECUTE format('CREATE OR REPLACE VIEW partner_api.tickets WITH (security_barrier) AS SELECT v.*, t.assignee_id IS NOT NULL AS assigned, t.investigating_at, t.escalated_at, t.resolved_at FROM (%s) v JOIN core.tickets t ON t.id = v.id', rtrim(pg_get_viewdef('partner_api.tickets'::regclass), ';'));
  EXECUTE format('CREATE OR REPLACE VIEW partner_api.files WITH (security_barrier) AS SELECT v.*, f.ticket_id FROM (%s) v JOIN core.files f ON f.id = v.id', rtrim(pg_get_viewdef('partner_api.files'::regclass), ';'));
END $$;
