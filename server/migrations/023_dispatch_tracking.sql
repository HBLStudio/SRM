CREATE TABLE supplier_dispatch_days (
 supplier_id text REFERENCES suppliers(id),
 business_day date NOT NULL,
 last_number integer NOT NULL CHECK(last_number>0),
 PRIMARY KEY(supplier_id,business_day)
);
ALTER TABLE supplier_dispatch_batches ADD COLUMN first_download_at timestamptz,
 ADD COLUMN last_download_at timestamptz, ADD COLUMN last_download_by text REFERENCES app_users(id);
ALTER TABLE orders ADD COLUMN first_download_at timestamptz,
 ADD COLUMN last_download_at timestamptz, ADD COLUMN latest_change_seq bigint,
 ADD COLUMN pending_ack_count integer NOT NULL DEFAULT 0 CHECK(pending_ack_count>=0);
CREATE TABLE contract_notices (
 id text PRIMARY KEY, order_id text NOT NULL REFERENCES orders(id),
 supplier_id text NOT NULL REFERENCES suppliers(id), seq bigint NOT NULL,
 issue_id text NOT NULL, changes jsonb NOT NULL, issued_at timestamptz NOT NULL,
 notified_at timestamptz, notified_by text REFERENCES app_users(id),
 confirmed_at timestamptz, confirmed_by text REFERENCES app_users(id),
 UNIQUE(order_id,seq), UNIQUE(order_id,issue_id)
);
CREATE INDEX notices_supplier_time ON contract_notices(supplier_id,issued_at DESC);
