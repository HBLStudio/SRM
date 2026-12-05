-- 002: Database-level business invariants, query indexes, and table-level data_scope reservation.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS data_scope text NOT NULL DEFAULT '正式业务';
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS data_scope text NOT NULL DEFAULT '正式业务';
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS data_scope text NOT NULL DEFAULT '正式业务';
ALTER TABLE order_changes ADD COLUMN IF NOT EXISTS data_scope text NOT NULL DEFAULT '正式业务';

DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='orders'::regclass AND conname = 'orders_shipped_nonnegative') THEN
  ALTER TABLE orders ADD CONSTRAINT orders_shipped_nonnegative CHECK (shipped_quantity >= 0);
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='orders'::regclass AND conname = 'orders_shipped_lte_effective') THEN
  ALTER TABLE orders ADD CONSTRAINT orders_shipped_lte_effective CHECK (effective_quantity IS NULL OR shipped_quantity <= effective_quantity);
 END IF;
END $$;

CREATE INDEX IF NOT EXISTS suppliers_buyer_idx ON suppliers(buyer_id);
CREATE INDEX IF NOT EXISTS orders_updated_idx ON orders(updated_at DESC);
CREATE INDEX IF NOT EXISTS shipments_order_created_idx ON shipments(order_id, created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS shipments_shipped_on_idx ON shipments(shipped_on DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS order_changes_order_created_idx ON order_changes(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS order_changes_status_created_idx ON order_changes(status, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_order_idx ON audit_logs(order_id);
CREATE INDEX IF NOT EXISTS audit_logs_supplier_idx ON audit_logs(supplier_id);
CREATE INDEX IF NOT EXISTS integration_receipts_contract_idx ON integration_receipts(contract_id, received_at DESC);
