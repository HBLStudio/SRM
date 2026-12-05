CREATE INDEX IF NOT EXISTS orders_purchase_no_lookup_idx ON orders (lower(btrim(purchase_no))) WHERE purchase_no IS NOT NULL AND btrim(purchase_no) <> '';
DROP INDEX IF EXISTS orders_purchase_no_uniq;
