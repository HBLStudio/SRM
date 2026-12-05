CREATE INDEX IF NOT EXISTS orders_source_contract_display_no_idx
 ON orders (upper(btrim(source_snapshot->>'合同显示编号')))
 WHERE order_source='aibj' AND NULLIF(btrim(COALESCE(source_snapshot->>'合同显示编号','')),'') IS NOT NULL;
