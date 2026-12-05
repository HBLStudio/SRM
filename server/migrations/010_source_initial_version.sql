WITH corrected_orders AS (
 UPDATE orders o SET source_details_accepted_seq=initial.seq
 FROM source_versions initial
 WHERE o.order_source='aibj' AND initial.contract_id=o.source_id AND initial.received_at=o.created_at
  AND initial.seq>o.source_details_accepted_seq
  AND o.source_details_accepted_seq=(SELECT min(v.seq) FROM source_versions v WHERE v.contract_id=o.source_id)
 RETURNING o.id,initial.snapshot
), corrected_attachments AS (
 SELECT a.id,entry.ordinal
 FROM corrected_orders o JOIN order_attachments a ON a.order_id=o.id AND a.source_import
 LEFT JOIN LATERAL (
  SELECT item.ordinal FROM jsonb_array_elements(o.snapshot->'附件清单') WITH ORDINALITY AS item(value,ordinal)
  WHERE a.attachment_id=item.value->>'附件编号' AND a.version=item.value->>'资料版本'
   AND a.category=item.value->>'分类' AND a.expected_digest=item.value->>'内容摘要'
  ORDER BY item.ordinal LIMIT 1
 ) entry ON true
)
UPDATE order_attachments a SET adopted=entry.ordinal IS NOT NULL,display_order=COALESCE(entry.ordinal-1,0)
FROM corrected_attachments entry WHERE a.id=entry.id;
