-- The language each person reads, so that emails match the screens.
ALTER TABLE core.users ADD language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'bn'));
