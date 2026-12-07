ALTER TABLE app_users ADD COLUMN IF NOT EXISTS all_suppliers boolean NOT NULL DEFAULT false;
ALTER TABLE app_users DROP CONSTRAINT IF EXISTS app_users_all_suppliers_check;
ALTER TABLE app_users ADD CONSTRAINT app_users_all_suppliers_check CHECK (NOT all_suppliers OR role='supplier');
