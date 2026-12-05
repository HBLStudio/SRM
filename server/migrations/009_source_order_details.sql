ALTER TABLE orders ADD COLUMN source_details_accepted_seq bigint NOT NULL DEFAULT 0;
ALTER TABLE order_attachments ADD COLUMN adopted boolean NOT NULL DEFAULT false;
ALTER TABLE order_attachments ADD COLUMN source_import boolean NOT NULL DEFAULT true;
ALTER TABLE order_attachments ADD COLUMN display_order integer NOT NULL DEFAULT 0;
ALTER TABLE order_attachments DROP CONSTRAINT order_attachments_order_id_attachment_id_version_key;
ALTER TABLE order_attachments ADD UNIQUE (order_id, attachment_id, version, category);

UPDATE order_attachments
SET source_import=false, adopted=true
WHERE replace(storage_path,chr(92),'/') LIKE 'manual/%';

WITH initial AS (
 SELECT DISTINCT ON (contract_id) contract_id,seq,snapshot
 FROM source_versions ORDER BY contract_id,seq
)
UPDATE orders o SET source_details_accepted_seq=initial.seq
FROM initial WHERE o.order_source='aibj' AND o.source_id=initial.contract_id;

UPDATE order_attachments a SET adopted=true,display_order=entry.ordinal-1
FROM orders o JOIN source_versions v ON v.contract_id=o.source_id AND v.seq=o.source_details_accepted_seq
CROSS JOIN LATERAL jsonb_array_elements(v.snapshot->'附件清单') WITH ORDINALITY AS entry(item,ordinal)
WHERE a.order_id=o.id AND a.source_import
 AND a.attachment_id=item->>'附件编号' AND a.version=item->>'资料版本'
 AND a.category=item->>'分类' AND a.expected_digest=item->>'内容摘要';

CREATE INDEX order_attachments_adopted_idx ON order_attachments(order_id,category,created_at DESC)
WHERE adopted AND status='verified';
