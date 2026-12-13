ALTER TABLE auth_users ADD COLUMN terms_version TEXT;
ALTER TABLE auth_users ADD COLUMN terms_accepted_at TIMESTAMP;
