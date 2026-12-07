WITH excluded AS (
 SELECT ARRAY[
  '订单类型','图片栏状态','附件清单','附件资料状态',
  '供应商永久编号','供应商名称','采购员飞书统一身份','采购员姓名',
  '跟单员飞书统一身份','来源更新时间','最近相关导出批次','来源核对警告'
 ]::text[] AS keys
), normalized AS (
 SELECT o.id,o.warnings,o.source_details_accepted_seq,o.source_seq,
  jsonb_set(
   o.source_snapshot - e.keys,
   '{附件清单}',
   COALESCE((
    SELECT jsonb_agg(item.value ORDER BY item.ordinal)
    FROM jsonb_array_elements(
     CASE WHEN jsonb_typeof(o.source_snapshot->'附件清单')='array'
      THEN o.source_snapshot->'附件清单' ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS item(value,ordinal)
    WHERE NOT (
     COALESCE(item.value->>'实际类型','') LIKE 'image/%' AND (
      item.value->>'分类'='产品'
      OR item.value->>'分类'='最终确认'
      OR (
       ((o.source_snapshot->'图片栏状态') IS NULL OR o.source_snapshot->'图片栏状态'='null'::jsonb)
       AND item.value->>'分类' IN ('CAD','LOGO','包装')
      )
     )
    )
   ),'[]'::jsonb)
  ) AS current_content,
  jsonb_set(
   b.snapshot - e.keys,
   '{附件清单}',
   COALESCE((
    SELECT jsonb_agg(item.value ORDER BY item.ordinal)
    FROM jsonb_array_elements(
     CASE WHEN jsonb_typeof(b.snapshot->'附件清单')='array'
      THEN b.snapshot->'附件清单' ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS item(value,ordinal)
    WHERE NOT (
     COALESCE(item.value->>'实际类型','') LIKE 'image/%' AND (
      item.value->>'分类'='产品'
      OR item.value->>'分类'='最终确认'
      OR (
       ((b.snapshot->'图片栏状态') IS NULL OR b.snapshot->'图片栏状态'='null'::jsonb)
       AND item.value->>'分类' IN ('CAD','LOGO','包装')
      )
     )
    )
   ),'[]'::jsonb)
  ) AS baseline_content
 FROM orders o
 CROSS JOIN excluded e
 JOIN LATERAL (
  SELECT v.snapshot
  FROM source_versions v
  WHERE v.contract_id=o.source_id
  ORDER BY (v.received_at=o.created_at) DESC,v.received_at,v.seq
  LIMIT 1
 ) b ON true
 WHERE o.order_source='aibj' AND o.status='review' AND o.source_conflict
)
UPDATE orders o
SET source_conflict=false,updated_at=now()
FROM normalized n
WHERE o.id=n.id
 AND n.current_content=n.baseline_content
 AND NOT (n.warnings @> '["来源同步序号存在缺口"]'::jsonb)
 AND n.source_details_accepted_seq=n.source_seq;
