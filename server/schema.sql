CREATE TABLE IF NOT EXISTS app_metadata (key text PRIMARY KEY, value text NOT NULL);
CREATE TABLE IF NOT EXISTS app_users (
 id text PRIMARY KEY, username text UNIQUE NOT NULL, display_name text NOT NULL,
 role text NOT NULL CHECK(role IN ('superadmin','admin','buyer','unassigned','supplier')), union_id text UNIQUE,
 supplier_id text, password_hash text, active boolean NOT NULL DEFAULT true,
 must_change_password boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS avatar_url text;
ALTER TABLE app_users DROP CONSTRAINT IF EXISTS app_users_role_check;
ALTER TABLE app_users ADD CONSTRAINT app_users_role_check CHECK(role IN ('superadmin','admin','buyer','unassigned','supplier'));
UPDATE app_users SET password_hash=NULL WHERE role<>'supplier';
CREATE TABLE IF NOT EXISTS suppliers (
 id text PRIMARY KEY, source_id text UNIQUE NOT NULL, name text NOT NULL,
 buyer_id text REFERENCES app_users(id), contact_name text NOT NULL DEFAULT '', phone text NOT NULL DEFAULT '',
 active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES app_users(id), auth_method text NOT NULL DEFAULT 'password' CHECK(auth_method IN ('feishu','password')), expires_at timestamptz NOT NULL
);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS auth_method text NOT NULL DEFAULT 'password';
ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_auth_method_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_auth_method_check CHECK(auth_method IN ('feishu','password'));
DELETE FROM sessions s USING app_users u WHERE s.user_id=u.id AND ((u.role='supplier' AND s.auth_method<>'password') OR (u.role<>'supplier' AND s.auth_method<>'feishu'));
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS oauth_states (
 state_hash text PRIMARY KEY, expires_at timestamptz NOT NULL
);
ALTER TABLE oauth_states DROP COLUMN IF EXISTS link_user_id;
CREATE TABLE IF NOT EXISTS orders (
 id text PRIMARY KEY, source_id text UNIQUE NOT NULL, display_no text NOT NULL, supplier_id text REFERENCES suppliers(id),
 source_supplier_id text NOT NULL, source_buyer_union_id text NOT NULL, source_seq bigint NOT NULL,
 source_snapshot jsonb NOT NULL, execution jsonb NOT NULL,
 source_quantity numeric(20,4), effective_quantity numeric(20,4), shipped_quantity numeric(20,4) NOT NULL DEFAULT 0,
 status text NOT NULL DEFAULT 'review' CHECK(status IN ('review','published')),
 production_state text NOT NULL DEFAULT 'normal' CHECK(production_state IN ('normal','pause_requested','resume_requested')),
 source_conflict boolean NOT NULL DEFAULT false, warnings jsonb NOT NULL DEFAULT '[]',
 linked_order_id text REFERENCES orders(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_supplier ON orders(supplier_id, status);
CREATE TABLE IF NOT EXISTS source_versions (
 id text PRIMARY KEY, contract_id text NOT NULL, seq bigint NOT NULL, digest text NOT NULL,
 snapshot jsonb NOT NULL, event_type text NOT NULL, received_at timestamptz NOT NULL DEFAULT now(), UNIQUE(contract_id,seq)
);
CREATE TABLE IF NOT EXISTS integration_receipts (
 event_id text PRIMARY KEY, envelope_digest text NOT NULL, contract_id text NOT NULL, seq bigint NOT NULL,
 receipt_id text UNIQUE NOT NULL, result text NOT NULL, business_status text NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS shipment_drafts (
 id text PRIMARY KEY, user_id text NOT NULL REFERENCES app_users(id), order_id text NOT NULL REFERENCES orders(id),
 quantity numeric(20,4) NOT NULL CHECK(quantity>0), shipped_on date NOT NULL, note text NOT NULL DEFAULT '',
 updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id,order_id)
);
CREATE TABLE IF NOT EXISTS shipments (
 id text PRIMARY KEY, order_id text NOT NULL REFERENCES orders(id), supplier_id text NOT NULL REFERENCES suppliers(id),
 actor_id text NOT NULL REFERENCES app_users(id), request_key text NOT NULL, request_digest text NOT NULL,
 quantity numeric(20,4) NOT NULL CHECK(quantity>0), shipped_on date NOT NULL, note text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(actor_id,request_key)
);
CREATE TABLE IF NOT EXISTS order_changes (
 id text PRIMARY KEY, order_id text NOT NULL REFERENCES orders(id), kind text NOT NULL CHECK(kind IN ('amend','cancel')),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','resuming','resumed')),
 before_value jsonb NOT NULL, proposed jsonb NOT NULL, reason text NOT NULL,
 actor_id text NOT NULL REFERENCES app_users(id), notified_at timestamptz, notified_by text REFERENCES app_users(id),
 received_at timestamptz, received_by text REFERENCES app_users(id),
 resolved_at timestamptz, resolved_by text REFERENCES app_users(id),
 resume_notified_at timestamptz, resume_notified_by text REFERENCES app_users(id),
 resume_received_at timestamptz, resume_received_by text REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_change ON order_changes(order_id) WHERE status IN ('pending','resuming');
CREATE TABLE IF NOT EXISTS audit_logs (
 id bigserial PRIMARY KEY, actor_id text REFERENCES app_users(id), action text NOT NULL, order_id text REFERENCES orders(id),
 supplier_id text, detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
