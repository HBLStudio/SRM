CREATE TABLE IF NOT EXISTS order_attachments (
 id text PRIMARY KEY,
 order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
 contract_id text NOT NULL,
 attachment_id text NOT NULL,
 category text NOT NULL,
 file_name text NOT NULL,
 content_type text NOT NULL,
 byte_size integer NOT NULL CHECK(byte_size > 0),
 expected_digest text NOT NULL,
 actual_digest text,
 version text NOT NULL,
 visibility text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verified','failed')),
 storage_path text,
 last_error text,
 fetched_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(order_id, attachment_id, version)
);
CREATE INDEX IF NOT EXISTS order_attachments_order_idx ON order_attachments(order_id, status);
