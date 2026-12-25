-- 按 PCM 图片栏规则修正待核对订单：现代来源只把「最终确认」作为最终确认图，
-- 明确清空时移除旧图，未填写/不提供保留订单类型。
UPDATE orders o
SET execution=jsonb_set(
      o.execution,
      '{orderType}',
      to_jsonb(CASE
        WHEN o.source_snapshot->'订单类型'->>'状态'='有值' THEN o.source_snapshot->'订单类型'->>'值'
        WHEN o.source_snapshot->'订单类型'->>'状态'='已清空' THEN ''
        ELSE COALESCE(
          (SELECT CASE
            WHEN v.snapshot->'订单类型'->>'状态'='有值' THEN v.snapshot->'订单类型'->>'值'
            WHEN v.snapshot->'订单类型'->>'状态'='已清空' THEN ''
          END
          FROM source_versions v
          WHERE v.contract_id=o.source_id
            AND v.seq<o.source_seq
            AND v.snapshot->'订单类型'->>'状态' IN ('有值','已清空')
          ORDER BY v.seq DESC LIMIT 1),
          o.execution->>'orderType',
          ''
        )
      END),
      true
    ),
    updated_at=now()
WHERE o.order_source='aibj'
  AND o.status='review';

-- 有图片栏状态的现代来源不再把 CAD 图当作最终确认图。
UPDATE order_attachments oa
SET adopted=false
FROM orders o
WHERE o.id=oa.order_id
  AND o.order_source='aibj'
  AND o.status='review'
  AND oa.source_import
  AND oa.category='CAD'
  AND o.source_snapshot ? '图片栏状态';

-- 明确清空产品图时，即使快照里仍带旧附件，也不再显示。
UPDATE order_attachments oa
SET adopted=false
FROM orders o
WHERE o.id=oa.order_id
  AND o.order_source='aibj'
  AND o.status='review'
  AND oa.source_import
  AND oa.category='产品'
  AND o.source_snapshot #>> '{图片栏状态,产品图}'='已清空';

-- 明确清空最终确认图片时，清除最终确认和旧版 CAD 图。
UPDATE order_attachments oa
SET adopted=false
FROM orders o
WHERE o.id=oa.order_id
  AND o.order_source='aibj'
  AND o.status='review'
  AND oa.source_import
  AND oa.category IN ('最终确认','CAD')
  AND o.source_snapshot #>> '{图片栏状态,最终确认图片}'='已清空';
