-- 020: SRM improvements (batch shipments, delivery promise/progress, source-to-change, escalation & delivery alerts)

CREATE TABLE IF NOT EXISTS shipment_batches (
  id text PRIMARY KEY,
  shipment_no text UNIQUE NOT NULL,
  supplier_id text NOT NULL REFERENCES suppliers(id),
  actor_id text NOT NULL REFERENCES app_users(id),
  request_key text NOT NULL,
  request_digest text NOT NULL,
  shipped_on date NOT NULL,
  total_items integer NOT NULL CHECK (total_items > 0),
  total_quantity numeric(20,4) NOT NULL CHECK (total_quantity > 0),
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_id, request_key)
);

ALTER TABLE shipments ADD COLUMN IF NOT EXISTS batch_id text REFERENCES shipment_batches(id);
DROP INDEX IF EXISTS shipments_shipment_no_uniq;
CREATE UNIQUE INDEX IF NOT EXISTS shipments_single_shipment_no_uniq ON shipments(shipment_no) WHERE batch_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS shipments_batch_order_uniq ON shipments(batch_id, order_id) WHERE batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_shipments_batch_id ON shipments(batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_shipments_shipment_no ON shipments(shipment_no);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS promised_ship_date date;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS first_promised_ship_date date;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS progress_note text NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS progress_updated_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_orders_published_due
  ON orders (supplier_id, status, ((NULLIF(btrim(execution->>'dueDate'), ''))))
  WHERE status = 'published';

CREATE INDEX IF NOT EXISTS idx_orders_promised_ship_date
  ON orders (promised_ship_date)
  WHERE status = 'published' AND promised_ship_date IS NOT NULL;

ALTER TABLE order_changes ADD COLUMN IF NOT EXISTS source_seq bigint;
ALTER TABLE order_changes ADD COLUMN IF NOT EXISTS change_items jsonb;
ALTER TABLE order_changes ADD COLUMN IF NOT EXISTS escalated_24h_at timestamptz;
ALTER TABLE order_changes ADD COLUMN IF NOT EXISTS escalated_48h_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_order_changes_pending_notified
  ON order_changes (status, notified_at)
  WHERE status IN ('pending', 'resuming') AND notified_at IS NOT NULL;
