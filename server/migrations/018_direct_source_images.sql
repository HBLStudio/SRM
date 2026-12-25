-- 待核对订单直接采用来源订单类型与当前版本图片，不再要求人工核对图片。
UPDATE orders o
SET execution=jsonb_set(
      o.execution,
      '{orderType}',
      to_jsonb(CASE WHEN o.source_snapshot->'订单类型'->>'状态'='有值' THEN o.source_snapshot->'订单类型'->>'值' ELSE '' END),
      true
    ),
    source_details_accepted_seq=o.source_seq,
    updated_at=now()
WHERE o.order_source='aibj'
  AND o.status='review'
  AND o.source_details_accepted_seq<o.source_seq;

UPDATE order_attachments oa
SET adopted=false
FROM orders o
WHERE o.id=oa.order_id
  AND o.order_source='aibj'
  AND o.status='review'
  AND oa.source_import
  AND oa.category IN ('产品','最终确认','CAD')
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(o.source_snapshot->'附件清单') item
    WHERE item->>'附件编号'=oa.attachment_id
      AND item->>'资料版本'=oa.version
      AND item->>'分类'=oa.category
      AND item->>'内容摘要'=oa.expected_digest
  );

UPDATE order_attachments oa
SET adopted=true
FROM orders o
WHERE o.id=oa.order_id
  AND o.order_source='aibj'
  AND o.status='review'
  AND oa.source_import
  AND oa.status='verified'
  AND oa.actual_digest=oa.expected_digest
  AND oa.storage_path IS NOT NULL
  AND oa.category IN ('产品','最终确认','CAD')
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(o.source_snapshot->'附件清单') item
    WHERE item->>'附件编号'=oa.attachment_id
      AND item->>'资料版本'=oa.version
      AND item->>'分类'=oa.category
      AND item->>'内容摘要'=oa.expected_digest
  );
