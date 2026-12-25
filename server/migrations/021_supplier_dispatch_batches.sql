-- 021: Supplier dispatch batches (SRM -> supplier split by supplier + category with Excel archive)
--      and supplier shipment workbench drafts

CREATE SEQUENCE IF NOT EXISTS supplier_dispatch_batch_seq START 1;

CREATE TABLE IF NOT EXISTS supplier_dispatch_batches (
  id text PRIMARY KEY,
  batch_no text UNIQUE NOT NULL,
  dispatch_group_id text NOT NULL,
  supplier_id text NOT NULL REFERENCES suppliers(id),
  supplier_name text NOT NULL,
  category text NOT NULL,
  dispatched_at timestamptz NOT NULL DEFAULT now(),
  actor_id text REFERENCES app_users(id),
  order_count integer NOT NULL DEFAULT 0 CHECK (order_count >= 0),
  total_quantity numeric(20,4),
  purchase_nos jsonb NOT NULL DEFAULT '[]',
  skus jsonb NOT NULL DEFAULT '[]',
  file_name text NOT NULL,
  storage_path text,
  file_size integer,
  file_digest text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_supplier_dispatch_batches_supplier_time
  ON supplier_dispatch_batches (supplier_id, dispatched_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_supplier_dispatch_batches_time
  ON supplier_dispatch_batches (dispatched_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_supplier_dispatch_batches_group
  ON supplier_dispatch_batches (dispatch_group_id);

CREATE TABLE IF NOT EXISTS supplier_dispatch_batch_orders (
  batch_id text NOT NULL REFERENCES supplier_dispatch_batches(id) ON DELETE CASCADE,
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  PRIMARY KEY (batch_id, order_id)
);

CREATE INDEX IF NOT EXISTS idx_supplier_dispatch_batch_orders_order
  ON supplier_dispatch_batch_orders (order_id);

-- Backfill existing published orders into supplier dispatch batches grouped by (supplier, category, minute)
WITH published_orders AS (
  SELECT
    o.id,
    o.supplier_id,
    COALESCE(NULLIF(btrim(s.name), ''), '未命名供应商') AS supplier_name,
    CASE COALESCE(btrim(o.execution->>'contractType'), '')
      WHEN '供应商合同-银' THEN '银'
      WHEN '银' THEN '银'
      WHEN '供应商合同-非银' THEN '非银'
      WHEN '非银' THEN '非银'
      WHEN '金货' THEN '金货'
      WHEN '易发配件' THEN '易发配件'
      ELSE CASE
        WHEN COALESCE(o.execution->>'material', '') ~ '银' OR COALESCE(o.execution->>'material', '') ~* '^S925' THEN '银'
        ELSE '非银'
      END
    END AS category,
    COALESCE(o.published_at, o.updated_at, o.created_at) AS dispatched_at,
    date_trunc('minute', COALESCE(o.published_at, o.updated_at, o.created_at)) AS dispatch_bucket,
    NULLIF(btrim(COALESCE(o.purchase_no, o.display_no, '')), '') AS purchase_no,
    NULLIF(btrim(COALESCE(o.execution->>'sku', '')), '') AS sku,
    o.effective_quantity,
    s.buyer_id AS actor_id
  FROM orders o
  JOIN suppliers s ON s.id = o.supplier_id
  WHERE o.status = 'published'
    AND NOT EXISTS (
      SELECT 1 FROM supplier_dispatch_batch_orders dbo WHERE dbo.order_id = o.id
    )
),
grouped AS (
  SELECT
    supplier_id,
    max(supplier_name) AS supplier_name,
    category,
    dispatch_bucket,
    max(dispatched_at) AS dispatched_at,
    max(actor_id) AS actor_id,
    count(*)::int AS order_count,
    sum(effective_quantity) AS total_quantity,
    COALESCE(jsonb_agg(DISTINCT purchase_no) FILTER (WHERE purchase_no IS NOT NULL), '[]'::jsonb) AS purchase_nos,
    COALESCE(jsonb_agg(DISTINCT sku) FILTER (WHERE sku IS NOT NULL), '[]'::jsonb) AS skus,
    array_agg(id ORDER BY id) AS order_ids,
    md5(supplier_id || '|' || category || '|' || dispatch_bucket::text) AS batch_id,
    md5('group|' || dispatch_bucket::text) AS dispatch_group_id,
    nextval('supplier_dispatch_batch_seq') AS seq_no
  FROM published_orders
  GROUP BY supplier_id, category, dispatch_bucket
),
inserted_batches AS (
  INSERT INTO supplier_dispatch_batches (
    id, batch_no, dispatch_group_id, supplier_id, supplier_name, category,
    dispatched_at, actor_id, order_count, total_quantity, purchase_nos, skus, file_name
  )
  SELECT
    g.batch_id,
    'XF-' || to_char(g.dispatched_at AT TIME ZONE 'Asia/Shanghai', 'YYYYMMDD') || '-' || lpad(g.seq_no::text, 4, '0'),
    g.dispatch_group_id,
    g.supplier_id,
    g.supplier_name,
    g.category,
    g.dispatched_at,
    g.actor_id,
    g.order_count,
    g.total_quantity,
    g.purchase_nos,
    g.skus,
    regexp_replace(g.supplier_name, '[\\/:*?"<>|]+', '-', 'g') || '-' || g.category || '-' || to_char(g.dispatched_at AT TIME ZONE 'Asia/Shanghai', 'YYYYMMDDHH24MISS') || '.xlsx'
  FROM grouped g
  ON CONFLICT (id) DO NOTHING
  RETURNING id
)
INSERT INTO supplier_dispatch_batch_orders (batch_id, order_id)
SELECT g.batch_id, unnest(g.order_ids)
FROM grouped g
JOIN inserted_batches ib ON ib.id = g.batch_id
ON CONFLICT DO NOTHING;

-- Supplier shipment workbench persistent draft box
CREATE TABLE IF NOT EXISTS shipment_workbench_drafts (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES app_users(id),
  supplier_id text REFERENCES suppliers(id),
  title text NOT NULL DEFAULT '',
  shipped_on date NOT NULL,
  note text NOT NULL DEFAULT '',
  rows jsonb NOT NULL DEFAULT '[]',
  row_count integer NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shipment_workbench_drafts_user_updated
  ON shipment_workbench_drafts (user_id, updated_at DESC, id);
