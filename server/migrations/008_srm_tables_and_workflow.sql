-- 008: SRM table fields, supplier lead days, manual orders, unique purchase_no, auto shipment_no & weights.
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS lead_days integer CHECK (lead_days IS NULL OR (lead_days >= 0 AND lead_days <= 3650));

ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_source text NOT NULL DEFAULT 'aibj' CHECK (order_source IN ('aibj', 'manual'));
ALTER TABLE orders ADD COLUMN IF NOT EXISTS purchase_no text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS purchase_date date;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS published_at timestamptz;

UPDATE orders
SET purchase_date = COALESCE((updated_at AT TIME ZONE 'Asia/Shanghai')::date, (created_at AT TIME ZONE 'Asia/Shanghai')::date),
    published_at = COALESCE(published_at, updated_at)
WHERE status = 'published' AND purchase_date IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS orders_purchase_no_uniq
 ON orders (lower(btrim(purchase_no)))
 WHERE purchase_no IS NOT NULL AND btrim(purchase_no) <> '';

CREATE INDEX IF NOT EXISTS orders_display_no_lower_idx
 ON orders (lower(btrim(display_no)));

CREATE SEQUENCE IF NOT EXISTS shipment_no_seq START 1;

ALTER TABLE shipments ADD COLUMN IF NOT EXISTS shipment_no text;
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS single_silver_weight text NOT NULL DEFAULT '';
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS total_silver_weight text NOT NULL DEFAULT '';
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS stone_weight text NOT NULL DEFAULT '';

UPDATE shipments
SET shipment_no = 'SH-' || to_char(created_at AT TIME ZONE 'Asia/Shanghai', 'YYYYMMDD') || '-' || lpad(nextval('shipment_no_seq')::text, 4, '0')
WHERE shipment_no IS NULL OR btrim(shipment_no) = '';

ALTER TABLE shipments ALTER COLUMN shipment_no SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS shipments_shipment_no_uniq ON shipments (shipment_no);

ALTER TABLE shipment_drafts ADD COLUMN IF NOT EXISTS single_silver_weight text NOT NULL DEFAULT '';
ALTER TABLE shipment_drafts ADD COLUMN IF NOT EXISTS total_silver_weight text NOT NULL DEFAULT '';
ALTER TABLE shipment_drafts ADD COLUMN IF NOT EXISTS stone_weight text NOT NULL DEFAULT '';
