import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import dotenv from 'dotenv'
import pg from 'pg'

const batch = 'srm-formal-test-20261223-v2'
const names = ['伍培霖', '刘付玉霞', '布青童', '耿春兰', '赖雪霞', '邝春丽', '黄亚晓', '黄素君']
const apply = process.argv.includes('--apply')
const pcmRoot = 'D:/AIBJ'
const pcmEnv = dotenv.parse(await readFile(path.join(pcmRoot, '.env')))
const srmEnv = dotenv.parse(await readFile('.env.production'))
assert.equal(new URL(pcmEnv.PUBLIC_BASE_URL).origin, 'https://mongo.u622068.nyat.app:19092')
assert.equal(new URL(srmEnv.APP_ORIGIN).origin, 'https://beta.u622068.nyat.app:53017')
assert(pcmEnv.DATABASE_URL && srmEnv.DATABASE_URL)
const pcm = new pg.Pool({ connectionString: pcmEnv.DATABASE_URL })
const srm = new pg.Pool({ connectionString: srmEnv.DATABASE_URL })
const state = JSON.parse(await readFile(path.join(pcmRoot, 'deploy/state.json'), 'utf8'))
const { TEST_RECORD_OWNER_UNION_ID: ownerUnionId } = await import(pathToFileURL(path.join(pcmRoot, 'shared/test-records.ts')).href)

type Purchaser = { id: string; union_id: string; name: string; supplier_name: string; supplier_code: string }

async function prepare(client: pg.PoolClient) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [batch])
  const owner = (await client.query<{ id: string; name: string }>(
    `SELECT u.id, u.name FROM users u WHERE u.feishu_union_id=$1 AND u.is_active
     AND EXISTS (SELECT 1 FROM role_assignments a JOIN roles r ON r.id=a.role_id
                  WHERE a.user_id=u.id AND a.is_active AND r.code='super_admin')`, [ownerUnionId],
  )).rows[0]
  assert.equal(owner?.name, '黄彬琳', '无法核实安排测试的负责人')
  const buyers = (await srm.query<{ display_name: string; union_id: string; supplier_name: string; source_id: string; username: string }>(
    `SELECT b.display_name, b.union_id, s.name AS supplier_name, s.source_id, a.username
       FROM app_users b JOIN suppliers s ON s.buyer_id=b.id AND s.active AND s.data_scope='正式业务'
       JOIN app_users a ON a.supplier_id=s.id AND a.active AND a.role='supplier'
      WHERE b.role='buyer' AND b.active AND s.id LIKE $1`, [batch + '-supplier-%'],
  )).rows
  assert.equal(buyers.length, names.length, '专属测试供应商和有效账号数量有变化')
  const purchasers: Purchaser[] = []
  for (const [index, name] of names.entries()) {
    const number = String(index + 1).padStart(2, '0')
    const buyer = buyers.find(row => row.display_name === name)
    const code = 'SUP-' + String(2989 + index).padStart(5, '0')
    const supplierName = '采购员测试供应商-20261223（' + name + '）'
    assert(buyer?.union_id && buyer.source_id === code && buyer.supplier_name === supplierName && buyer.username === 'srmdemotest' + number, '测试供应商与采购员不匹配 ' + name)
    const source = await client.query<Purchaser>(
      `SELECT u.id, u.feishu_union_id AS union_id, u.name, rr.supplier_code,
              rr.payload #>> '{fields,供应商名称}' AS supplier_name
         FROM reference_records rr JOIN users u
           ON u.feishu_union_id=BTRIM(COALESCE(rr.payload #>> '{fields,采购员,0}', rr.payload #>> '{fields,采购员}'))
        WHERE rr.category='供应商花名册' AND rr.deleted_at IS NULL AND rr.supplier_code=$1
          AND rr.payload #>> '{fields,供应商名称}'=$2 AND u.is_active AND u.feishu_union_id=$3 AND u.name=$4
          AND EXISTS (SELECT 1 FROM role_assignments ra JOIN roles r ON r.id=ra.role_id
                      WHERE ra.user_id=u.id AND ra.is_active AND r.code='purchaser')`,
      [code, supplierName, buyer.union_id, name],
    )
    assert.equal(source.rowCount, 1, 'PCM 采购员或供应商归属无法核实 ' + name)
    purchasers.push(source.rows[0]!)
  }
  const existing = await client.query(
    `SELECT sku FROM production_orders WHERE payload->>'srmPurchaserTrainingBatch'=$1 AND deleted_at IS NULL`,
    [batch],
  )
  assert(existing.rowCount === 0 || existing.rowCount === 80, '发现不完整批次，停止写入')
  const skus = purchasers.flatMap((_, index) => Array.from({ length: 10 }, (_, row) =>
    '测试-1223-' + String(index + 1).padStart(2, '0') + '-' + String(row + 1).padStart(2, '0')))
  if (!existing.rowCount) {
    const collisions = await client.query('SELECT 1 FROM production_orders WHERE sku=ANY($1::text[]) LIMIT 1', [skus])
    assert.equal(collisions.rowCount, 0, '发现其他记录使用同款 SKU')
    for (const [index, purchaser] of purchasers.entries()) {
      for (let row = 0; row < 10; row++) {
        const sku = skus[index * 10 + row]!
        const quantity = 30 + row * 5
        const order = await createChain(client, purchaser, owner!, sku, quantity, row)
        assert(order.id, '未取得新合同 ' + sku)
      }
    }
  }
  const actual = await client.query<{ sku: string; name: string; production_no: string; labor_no: string; contract_no: string; valid: boolean; pending: boolean }>(
    `SELECT po.sku, buyer.name, pn.business_id AS production_no, ln.business_id AS labor_no, cn.business_id AS contract_no,
            COALESCE( aibj_is_test_record(to_jsonb(po)) AND aibj_is_test_record(to_jsonb(pq))
              AND aibj_is_test_record(to_jsonb(c)) AND pq.payload->>'srmPurchaserTrainingBatch'=$1
              AND po.supplier_code=pq.supplier_code AND c.supplier_code=pq.supplier_code
              AND pq.labor_status='审核通过' AND l.status='审核通过' AND pq.status='审核通过'
              AND po.handler_union_id=$2 AND po.salesperson_union_id=$2 AND pq.effective_quoter_union_id=$2
              AND po.created_by=$3 AND l.owner_id=$3 AND c.owner_id=buyer.id
              AND po.feishu_record_id IS NULL AND pq.feishu_record_id IS NULL AND c.feishu_record_id IS NULL, false) AS valid,
            (po.workflow_status='待合同下单' AND pq.contract_status='未下发' AND c.status='未下发'
              AND NOT EXISTS (SELECT 1 FROM supplier_collaboration_outbox o WHERE o.contract_id=c.id)) AS pending
       FROM production_orders po JOIN production_quotes pq ON pq.production_order_id=po.id AND pq.deleted_at IS NULL
       JOIN labor_fee_confirmations l ON l.production_quote_id=pq.id AND l.deleted_at IS NULL
       JOIN supplier_contracts c ON c.production_quote_id=pq.id AND c.deleted_at IS NULL
       JOIN users buyer ON buyer.feishu_union_id=pq.purchaser_union_id
       JOIN business_record_ids pn ON pn.module='production' AND pn.record_id=po.id
       JOIN business_record_ids ln ON ln.module='labor' AND ln.record_id=l.id
       JOIN business_record_ids cn ON cn.module='contract' AND cn.record_id=c.id
      WHERE po.payload->>'srmPurchaserTrainingBatch'=$1 AND po.deleted_at IS NULL ORDER BY po.sku`,
    [batch, ownerUnionId, owner!.id],
  )
  assert.equal(actual.rowCount, 80)
  for (const [index, item] of actual.rows.entries()) {
    assert.equal(item.sku, skus[index])
    assert.equal(item.name, purchasers[Math.floor(index / 10)]?.name)
    assert(item.valid && item.production_no && item.labor_no && item.contract_no, '单据归属或隔离校验失败 ' + item.sku)
    if (!existing.rowCount) assert(item.pending, '新合同必须保持未下发 ' + item.sku)
  }
  await client.query(apply ? 'COMMIT' : 'ROLLBACK')
  console.log(JSON.stringify({ mode: apply ? '已保存' : '演练已回滚', release: state.releaseId, records: actual.rows }, null, 2))
}

async function createChain(client: pg.PoolClient, purchaser: Purchaser, owner: { id: string; name: string }, sku: string, quantity: number, row: number) {
  const style = ['戒指', '吊坠', '耳饰', '手链', '项链'][row % 5]!
  const price = 12 + row
  const amount = quantity * price
  const mark = { testRecordOwnerUnionId: ownerUnionId, srmPurchaserTrainingBatch: batch }
  const requirement = '仅供流程测试，请勿生产。按样确认尺寸并抛光。'
  const person = (id: string, name: string) => [{ id, id_type: 'union_id', name }]
  const fields = {
    SKU: sku, 订单类型: ['大货'], 材质: 'S925', 款式: style, 规格: row % 2 === 0 ? '标准款' : '加长款',
    数量: quantity, 下单数量: quantity, 数量单位: '件', 供应商: purchaser.supplier_name, 修改供应商: purchaser.supplier_name,
    业务员: person(ownerUnionId, owner.name), 跟单员: person(ownerUnionId, owner.name), 报价员: person(ownerUnionId, owner.name),
    采购员: person(purchaser.union_id, purchaser.name), 生产要求: requirement, 确认工费状态: '审核通过', 合同状态: '未下发',
    老板已确认的时间: Date.now(), 合同模块进入时间: Date.now(), 产品图: [], CAD图: [],
  }
  const order = (await client.query<{ id: string }>(
    `INSERT INTO production_orders (created_by, handler_union_id, salesperson_union_id, sku, order_type,
       workflow_status, sync_status, create_method, supplier_code, payload)
     VALUES ($1,$2,$2,$3,'大货','待合同下单','synced','manual',$4,$5) RETURNING id`,
    [owner.id, ownerUnionId, sku, purchaser.supplier_code, { ...mark, sku, followerSku: sku, orderType: ['大货'],
      supplier: purchaser.supplier_name, purchaserUnionId: purchaser.union_id, purchaserName: purchaser.name,
      handlerId: ownerUnionId, quoterUnionId: ownerUnionId, creationRole: 'sales', material: 'S925', style,
      orderQuantity: quantity, expectedQuantity: quantity, skipLaborConfirmation: false, needsMold: false,
      needsCadConfirmation: false, needsProductImages: false, productImages: [], finalConfirmationImages: [],
      productionRequirements: requirement, followerRequirements: requirement, confirmedLaborFee: price }],
  )).rows[0]!
  const payload = { ...mark, source: { origin: 'local_production_order', production_order_id: order.id }, fields }
  const quote = (await client.query<{ id: string }>(
    `INSERT INTO production_quotes (source_base_token,source_table_id,production_order_id,status,labor_type,labor_status,
       contract_status,primary_quoter_union_id,effective_quoter_union_id,purchaser_union_id,supplier_name,supplier_code,final_amount,payload,sync_status)
     VALUES ('local','production_orders',$1,'审核通过','原始工费','审核通过','未下发',$2,$2,$3,$4,$5,$6,$7,'synced') RETURNING id`,
    [order.id, ownerUnionId, purchaser.union_id, purchaser.supplier_name, purchaser.supplier_code, amount, payload],
  )).rows[0]!
  const labor = (await client.query<{ id: string }>(
    `INSERT INTO labor_fee_confirmations (production_quote_id,status,owner_id,final_amount,final_price,final_plate_fee,snapshot,sync_status)
     VALUES ($1,'审核通过',$2,$3,$4,0,$5,'synced') RETURNING id`,
    [quote.id, owner.id, amount, price, { fields }],
  )).rows[0]!
  await client.query(`INSERT INTO labor_detail_sets (labor_fee_confirmation_id,rows,updated_by) VALUES ($1,'[]',$2)`, [labor.id, owner.id])
  return (await client.query<{ id: string }>(
    `INSERT INTO supplier_contracts (production_quote_id,status,supplier_name,supplier_code,owner_id,final_amount,payload,sync_status)
     VALUES ($1,'未下发',$2,$3,$4,$5,$6,'synced') RETURNING id`,
    [quote.id, purchaser.supplier_name, purchaser.supplier_code, purchaser.id, amount, payload],
  )).rows[0]!
}

const client = await pcm.connect()
try {
  await prepare(client)
} catch (error) {
  await client.query('ROLLBACK')
  if (error instanceof Error) console.error(error.message)
  process.exitCode = 1
} finally {
  client.release()
  await Promise.all([pcm.end(), srm.end()])
}
