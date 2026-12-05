-- Allow superadmin/admin accounts to be explicitly added as purchasers without losing their admin role,
-- while preserving the rule that admin/superadmin never automatically become buyers (default false).
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS is_buyer boolean NOT NULL DEFAULT false;
UPDATE app_users SET is_buyer = true WHERE role = 'buyer';

CREATE OR REPLACE FUNCTION sync_user_buyer_flag() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.role = 'buyer' THEN
  NEW.is_buyer := true;
 ELSIF NEW.role IN ('unassigned', 'supplier') THEN
  NEW.is_buyer := false;
 END IF;
 RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS app_users_sync_buyer_flag ON app_users;
CREATE TRIGGER app_users_sync_buyer_flag BEFORE INSERT OR UPDATE ON app_users
 FOR EACH ROW EXECUTE FUNCTION sync_user_buyer_flag();

ALTER TABLE app_users DROP CONSTRAINT IF EXISTS app_users_buyer_flag_check;
ALTER TABLE app_users ADD CONSTRAINT app_users_buyer_flag_check CHECK (
 (role = 'buyer' AND is_buyer = true) OR
 (role IN ('superadmin', 'admin')) OR
 (role IN ('unassigned', 'supplier') AND is_buyer = false)
);
