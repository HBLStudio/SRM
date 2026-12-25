-- 022: SKU-level over-shipment approval and shortage close (<= 3 units) approval

ALTER TABLE orders ADD COLUMN IF NOT EXISTS approved_over_quantity numeric(20,4) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS short_closed_quantity numeric(20,4) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS short_closed_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS short_closed_by text REFERENCES app_users(id);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS short_closed_reason text NOT NULL DEFAULT '';

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_approved_over_nonnegative;
ALTER TABLE orders ADD CONSTRAINT orders_approved_over_nonnegative CHECK (approved_over_quantity >= 0);

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_short_closed_bounds;
ALTER TABLE orders ADD CONSTRAINT orders_short_closed_bounds CHECK (short_closed_quantity >= 0 AND short_closed_quantity <= 3);

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_shipped_lte_effective;
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_shipped_lte_approved;
ALTER TABLE orders ADD CONSTRAINT orders_shipped_lte_approved
  CHECK (effective_quantity IS NULL OR shipped_quantity <= effective_quantity + approved_over_quantity);

CREATE TABLE IF NOT EXISTS shipment_exception_requests (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('over_shipment', 'shortage_close')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  order_id text NOT NULL REFERENCES orders(id),
  supplier_id text NOT NULL REFERENCES suppliers(id),
  actor_id text NOT NULL REFERENCES app_users(id),
  request_key text NOT NULL,
  requested_quantity numeric(20,4) CHECK (requested_quantity IS NULL OR requested_quantity > 0),
  over_quantity numeric(20,4) CHECK (over_quantity IS NULL OR over_quantity > 0),
  shortage_quantity numeric(20,4) CHECK (shortage_quantity IS NULL OR (shortage_quantity > 0 AND shortage_quantity <= 3)),
  shipped_on date,
  single_silver_weight text NOT NULL DEFAULT '',
  total_silver_weight text NOT NULL DEFAULT '',
  stone_weight text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  reason text NOT NULL,
  reviewer_id text REFERENCES app_users(id),
  reviewed_at timestamptz,
  review_note text NOT NULL DEFAULT '',
  shipment_id text REFERENCES shipments(id),
  batch_id text REFERENCES shipment_batches(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_id, request_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS one_pending_shortage_close
  ON shipment_exception_requests (order_id)
  WHERE kind = 'shortage_close' AND status = 'pending';

CREATE INDEX IF NOT EXISTS idx_shipment_exceptions_status_created
  ON shipment_exception_requests (status, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_shipment_exceptions_order_created
  ON shipment_exception_requests (order_id, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_shipment_exceptions_supplier_status
  ON shipment_exception_requests (supplier_id, status, created_at DESC, id);
