ALTER TABLE orders ADD COLUMN IF NOT EXISTS source_batch_no text;
CREATE INDEX IF NOT EXISTS orders_source_batch_no_idx ON orders (source_batch_no, created_at, id) WHERE source_batch_no IS NOT NULL;
