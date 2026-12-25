-- A file is kept either in the database or in outside storage.
ALTER TABLE core.files ALTER bytes DROP NOT NULL;
ALTER TABLE core.files ADD storage_key text;
ALTER TABLE core.files ADD CONSTRAINT files_kept CHECK (bytes IS NOT NULL OR storage_key IS NOT NULL);
