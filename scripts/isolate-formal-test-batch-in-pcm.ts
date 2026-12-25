import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const batch = 'srm-formal-test-20261221';
const project = path.resolve('D:/AIBJ');
const environment = dotenv.parse(await readFile(path.join(project, '.env'), 'utf8'));
const {TEST_RECORD_OWNER_UNION_ID} = await import(pathToFileURL(path.join(project, 'shared/test-records.ts')).href);
const database = new pg.Pool({connectionString: environment.DATABASE_URL, max: 2});

try {
  await database.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  const owner = await database.query('SELECT id FROM users WHERE feishu_union_id=$1 AND is_active', [TEST_RECORD_OWNER_UNION_ID]);
  assert.equal(owner.rowCount, 1, '隔离测试范围的授权人员无法核实，停止标记');
  const targets = await database.query(`SELECT c.id AS contract_id, pq.id AS quote_id, pq.production_order_id AS order_id
    FROM supplier_contracts c JOIN production_quotes pq ON pq.id=c.production_quote_id
    JOIN production_orders po ON po.id=pq.production_order_id
    WHERE c.feishu_record_id ~ $1 AND pq.source_base_token=$2
      AND (pq.payload#>>'{source,origin}')='srm_formal_test'
    ORDER BY c.feishu_record_id FOR UPDATE OF c,pq,po`, [`^${batch}-contract-[1-8]-0[1-6]$`, batch]);
  assert.equal(targets.rowCount, 48, '测试合同范围与预期不符，停止标记');
  const contractIds = targets.rows.map(row => row.contract_id);
  const quoteIds = targets.rows.map(row => row.quote_id);
  const orderIds = targets.rows.map(row => row.order_id);
  const mark = {testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID};
  await database.query(`UPDATE production_quotes SET payload=payload || $2::jsonb
    WHERE id=ANY($1::uuid[])`, [quoteIds, JSON.stringify(mark)]);
  await database.query(`UPDATE production_orders SET payload=payload || $2::jsonb
    WHERE id=ANY($1::uuid[])`, [orderIds, JSON.stringify(mark)]);
  await database.query(`UPDATE supplier_contracts SET payload=payload || $2::jsonb
    WHERE id=ANY($1::uuid[])`, [contractIds, JSON.stringify(mark)]);
  const result = await database.query(`SELECT count(*)::int AS contracts,
      count(*) FILTER (WHERE aibj_is_test_record(to_jsonb(pq)))::int AS test_quotes,
      count(*) FILTER (WHERE aibj_is_test_record(to_jsonb(po)))::int AS test_orders,
      count(*) FILTER (WHERE aibj_is_test_record(to_jsonb(c)))::int AS test_contracts
    FROM supplier_contracts c JOIN production_quotes pq ON pq.id=c.production_quote_id
    JOIN production_orders po ON po.id=pq.production_order_id
    WHERE c.id=ANY($1::uuid[])`, [contractIds]);
  assert.deepEqual(result.rows[0], {contracts: 48, test_quotes: 48, test_orders: 48, test_contracts: 48});
  await database.query('COMMIT');
  console.log(JSON.stringify({batch, ...result.rows[0], isolatedAs: '尚达 PCM 测试数据'}));
} catch (error) {
  await database.query('ROLLBACK');
  throw error;
} finally {
  await database.end();
}
