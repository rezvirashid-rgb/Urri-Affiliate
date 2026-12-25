-- The money figures shipped with the platform are starting values until the owner confirms them.
INSERT INTO core.settings VALUES ('money_rules_confirmed', 0, 'The money figures have been checked and confirmed (1 = yes, 0 = no)', 100) ON CONFLICT DO NOTHING;
