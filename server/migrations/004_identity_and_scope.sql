-- Preserve old internal-password cleanup as a one-time, versioned migration.
UPDATE app_users SET password_hash=NULL WHERE role<>'supplier';
DELETE FROM sessions s USING app_users u WHERE s.user_id=u.id
 AND ((u.role='supplier' AND s.auth_method<>'password') OR (u.role<>'supplier' AND (s.auth_method<>'feishu' OR u.role='unassigned')));

CREATE FUNCTION protect_internal_password() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.role <> 'supplier' THEN NEW.password_hash := NULL; NEW.must_change_password := false; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER app_users_internal_identity BEFORE INSERT OR UPDATE ON app_users
 FOR EACH ROW EXECUTE FUNCTION protect_internal_password();

-- Scope is derived from the bound database, not a hard-coded production default.
DO $$
DECLARE scope text;
BEGIN
 SELECT split_part(value,'/',3) INTO scope FROM app_metadata WHERE key='environment';
 scope := coalesce(nullif(scope,''),'隔离测试');
 EXECUTE format('UPDATE suppliers SET data_scope=%L',scope);
 EXECUTE format('UPDATE orders SET data_scope=%L',scope);
 EXECUTE format('UPDATE shipments SET data_scope=%L',scope);
 EXECUTE format('UPDATE order_changes SET data_scope=%L',scope);
END $$;
CREATE FUNCTION enforce_database_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE scope text;
BEGIN
 SELECT split_part(value,'/',3) INTO scope FROM app_metadata WHERE key='environment';
 scope := coalesce(nullif(scope,''),'隔离测试');
 IF TG_OP='INSERT' THEN NEW.data_scope := scope;
 ELSIF NEW.data_scope IS DISTINCT FROM scope THEN RAISE EXCEPTION 'record scope does not match bound database' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER suppliers_database_scope BEFORE INSERT OR UPDATE ON suppliers FOR EACH ROW EXECUTE FUNCTION enforce_database_scope();
CREATE TRIGGER orders_database_scope BEFORE INSERT OR UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION enforce_database_scope();
CREATE TRIGGER shipments_database_scope BEFORE INSERT OR UPDATE ON shipments FOR EACH ROW EXECUTE FUNCTION enforce_database_scope();
CREATE TRIGGER changes_database_scope BEFORE INSERT OR UPDATE ON order_changes FOR EACH ROW EXECUTE FUNCTION enforce_database_scope();

ALTER TABLE outbox_tasks ADD COLUMN lease_token text;
ALTER TABLE outbox_tasks ADD COLUMN lease_expires_at timestamptz;
