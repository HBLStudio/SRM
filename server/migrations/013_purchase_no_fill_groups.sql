ALTER TABLE orders ADD COLUMN IF NOT EXISTS purchase_no_fill_group_id text;
CREATE INDEX IF NOT EXISTS orders_purchase_no_fill_group_idx ON orders (purchase_no_fill_group_id) WHERE purchase_no_fill_group_id IS NOT NULL;
