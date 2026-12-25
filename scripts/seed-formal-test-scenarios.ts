import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import dotenv from 'dotenv'
import ExcelJS from 'exceljs'
import pg from 'pg'
import { hashPassword, issueSession } from '../server/auth.js'

type Buyer = { id: string; name: string; unionId: string }
type Scenario = { code: string; sku: string; before: string; after: string; change: boolean; publish: boolean; shipment: boolean }

const RUN = 'srm-formal-test-20261221'
const password = '123456'
const scenarios: Scenario[] = [
  { code: '01', sku: 'SRM-DEMO-01', before: '80', after: '80', change: false, publish: false, shipment: false },
  { code: '02', sku: 'SRM-DEMO-02', before: '60', after: '66', change: true, publish: true, shipment: false },
  { code: '03', sku: 'SRM-DEMO-03', before: '45', after: '50', change: true, publish: true, shipment: false },
  { code: '04', sku: 'SRM-DEMO-04', before: '36', after: '42', change: true, publish: true, shipment: false },
  { code: '05', sku: 'SRM-DEMO-05', before: '100', after: '110', change: true, publish: true, shipment: true },
  { code: '06', sku: 'SRM-DEMO-06', before: '72', after: '72', change: false, publish: false, shipment: false },
]
function purchaseBatch(index: number, code: string, version = '') {
  return `20261221${String(index + 1).padStart(2, '0')}${code}${version}`
}

const root = path.resolve('.')
const srmEnv = dotenv.parse(await readFile(path.join(root, '.env.production'), 'utf8'))
const srmPool = new pg.Pool({ connectionString: srmEnv.DATABASE_URL, max: 4 })

async function configureAibj() {
  const parsed = dotenv.parse(await readFile(path.resolve('D:/AIBJ/.env'), 'utf8'))
  for (const [key, value] of Object.entries(parsed)) process.env[key] = value
}

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function json(value: unknown) {
  return JSON.stringify(value)
}

async function getBuyers(): Promise<Buyer[]> {
  const rows = (await srmPool.query<{ id: string; display_name: string; union_id: string }>(
    `SELECT id, display_name, union_id FROM app_users
     WHERE role='buyer' AND active AND union_id IS NOT NULL ORDER BY display_name, id`,
  )).rows
  if (rows.length !== 8) throw new Error(`正式环境当前有效采购员数量为 ${rows.length}，预期 8，停止写入`)
  return rows.map(row => ({ id: row.id, name: row.display_name, unionId: row.union_id }))
}

async function ensureSrmSupplierAndUser(buyer: Buyer, index: number, supplierCode: string) {
  const supplierId = `${RUN}-supplier-${index + 1}`
  const username = `srmtest${String(index + 1).padStart(2, '0')}`
  const userId = `${RUN}-user-${index + 1}`
  const supplierName = `演示测试供应商-${String(index + 1).padStart(2, '0')}（${buyer.name}）`
  const passwordHash = await hashPassword(password)
  await srmPool.query(
    `INSERT INTO suppliers(id,source_id,name,buyer_id,contact_name,active,data_scope)
     VALUES($1,$2,$3,$4,$5,true,'正式业务')
     ON CONFLICT(id) DO UPDATE SET source_id=EXCLUDED.source_id,name=EXCLUDED.name,buyer_id=EXCLUDED.buyer_id,
       contact_name=EXCLUDED.contact_name,active=true,data_scope='正式业务'`,
    [supplierId, supplierCode, supplierName, buyer.id, `演示文员-${String(index + 1).padStart(2, '0')}`],
  )
  await srmPool.query(
    `INSERT INTO app_users(id,username,display_name,role,password_hash,supplier_id,must_change_password,is_buyer,is_follower,active)
     VALUES($1,$2,$3,'supplier',$4,$5,false,false,false,true)
     ON CONFLICT(id) DO UPDATE SET username=EXCLUDED.username,display_name=EXCLUDED.display_name,
       role='supplier',password_hash=EXCLUDED.password_hash,supplier_id=EXCLUDED.supplier_id,
       must_change_password=false,active=true`,
    [userId, username, `${supplierName}文员`, passwordHash, supplierId],
  )
  return { supplierId, supplierCode: `SRM-TEST-${String(index + 1).padStart(2, '0')}`, supplierName, username, userId }
}

async function ensurePcmSupplier(pool: pg.Pool, buyer: Buyer, index: number, supplierName: string) {
  const recordId = randomUUID()
  const feishuRecordId = `${RUN}-supplier-${index + 1}`
  const fields = { 序号: `SRM-TEST-${String(index + 1).padStart(2, '0')}`, 供应商名称: supplierName, 采购员: buyer.unionId, 货期: '7', 测试场景: '尚达 SRM 正式入口演示' }
  const existing = (await pool.query<{ id: string }>(
    `SELECT id FROM reference_records WHERE category='供应商花名册' AND feishu_record_id=$1`, [feishuRecordId],
  )).rows[0]
  const id = existing?.id ?? recordId
  await pool.query(
    `INSERT INTO reference_records(id,category,feishu_record_id,source_version,payload,synced_at,business_id,sync_status)
     VALUES($1,'供应商花名册',$2,1,$3::jsonb,now(),$2,'synced')
     ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload,feishu_record_id=EXCLUDED.feishu_record_id,
       business_id=EXCLUDED.business_id,deleted_at=NULL,updated_at=now()`,
    [id, feishuRecordId, json({ fields })],
  )
  const code = (await pool.query<{ supplier_code: string }>('SELECT supplier_code FROM supplier_identities WHERE source_roster_id=$1', [id])).rows[0]?.supplier_code
  if (!code) throw new Error(`PCM 未生成供应商永久编号 ${feishuRecordId}`)
  return code
}

async function createPcmContract(pool: pg.Pool, buyer: Buyer, index: number, supplierCode: string, supplierName: string, scenario: Scenario) {
  const contractRecordId = `${RUN}-contract-${index + 1}-${scenario.code}`
  const sourceToken = RUN
  const sourceTable = 'supplier-formal-test-contracts'
  const fields = {
    SKU: scenario.sku,
    供应商: supplierName,
    修改供应商: supplierName,
    材质: 'S925', 款式: '演示款式', 规格: '测试规格', 品质要求: '正式入口流程测试',
    生产要求: '仅用于演示测试，请勿用于实际生产', 订单类型: '大货', 下单数量: scenario.before, 数量单位: '件',
    采购员: buyer.unionId, 测试场景: '尚达 SRM 正式入口演示',
  }
  const existing = (await pool.query<{ id: string; production_quote_id: string; production_order_id: string | null }>(
    `SELECT c.id,c.production_quote_id,pq.production_order_id
       FROM supplier_contracts c JOIN production_quotes pq ON pq.id=c.production_quote_id
      WHERE c.feishu_record_id=$1`, [contractRecordId],
  )).rows[0]
  let contractId = existing?.id
  let productionQuoteId = existing?.production_quote_id
  let productionOrderId = existing?.production_order_id
  if (!existing) {
    productionOrderId = (await pool.query<{ id: string }>(
      `INSERT INTO production_orders(feishu_record_id,workflow_status,handler_union_id,supplier_code,order_type,payload,sync_status,create_method)
       VALUES($1,'已完成',$2,$3,'大货',$4::jsonb,'synced','manual') RETURNING id`,
      [`${contractRecordId}-order`, buyer.unionId, supplierCode, json({ supplier: supplierName, supplier_code: supplierCode, orderType: '大货', fields })],
    )).rows[0]!.id
    productionQuoteId = (await pool.query<{ id: string }>(
      `INSERT INTO production_quotes(source_base_token,source_table_id,feishu_record_id,production_record_id,production_order_id,
         status,labor_type,labor_status,contract_status,purchaser_union_id,supplier_name,supplier_code,final_amount,payload,sync_status)
       VALUES($1,$2,$3,$4,$5,'已完成','原始工费','审核通过','已下发',$6,$7,$8,100,$9::jsonb,'synced') RETURNING id`,
      [sourceToken, sourceTable, contractRecordId, `${contractRecordId}-production`, productionOrderId, buyer.unionId, supplierName, supplierCode, json({ source: { origin: 'srm_formal_test' }, fields })],
    )).rows[0]!.id
    const laborId = (await pool.query<{ id: string }>(
      `INSERT INTO labor_fee_confirmations(production_quote_id,status,owner_id,final_amount,final_price,final_plate_fee,snapshot,sync_status)
       VALUES($1,'审核通过',(SELECT id FROM users WHERE is_active ORDER BY created_at LIMIT 1),100,100,0,$2::jsonb,'synced') RETURNING id`,
      [productionQuoteId, json({ fields })],
    )).rows[0]!.id
    await pool.query('INSERT INTO labor_detail_sets(labor_fee_confirmation_id,rows) VALUES($1,\'[]\'::jsonb) ON CONFLICT DO NOTHING', [laborId])
    contractId = (await pool.query<{ id: string }>(
      `INSERT INTO supplier_contracts(feishu_record_id,production_quote_id,status,supplier_name,supplier_code,final_amount,payload,sync_status)
       VALUES($1,$2,'已下发',$3,$4,100,$5::jsonb,'synced') RETURNING id`,
      [contractRecordId, productionQuoteId, supplierName, supplierCode, json({ fields })],
    )).rows[0]!.id
  }
  return { contractId: contractId!, productionQuoteId: productionQuoteId!, productionOrderId: productionOrderId!, contractRecordId, fields }
}

async function createExcelPack(buyers: Buyer[], rows: Array<{ buyer: Buyer; supplierName: string; orderNo: string; sku: string; shipmentNo?: string }>) {
  const output = path.join(root, 'data', 'formal-test-pack-20261221')
  await mkdir(output, { recursive: true })
  const accounts = buyers.map((buyer, index) => ({ 采购员: buyer.name, 供应商: `演示测试供应商-${String(index + 1).padStart(2, '0')}（${buyer.name}）`, 供应商账号: `srmtest${String(index + 1).padStart(2, '0')}`, 初始密码: password }))
  const accountBook = new ExcelJS.Workbook(); const accountSheet = accountBook.addWorksheet('测试账号'); accountSheet.columns = Object.keys(accounts[0]!).map(key => ({ header: key, key, width: 24 })); accounts.forEach(row => accountSheet.addRow(row));
  await accountBook.xlsx.writeFile(path.join(output, '正式入口测试账号.xlsx'))
  for (const buyer of buyers) {
    const list = rows.filter(row => row.buyer.id === buyer.id && row.shipmentNo)
    if (!list.length) continue
      const receiptFile = path.join(output, `收货登记-${buyer.name}.xlsx`)
      if (await readFile(receiptFile).then(() => true, () => false)) continue
    const book = new ExcelJS.Workbook(); const sheet = book.addWorksheet('收货登记'); sheet.columns = [
      { header: '发货单号', key: 'shipmentNo', width: 26 }, { header: 'SKU', key: 'sku', width: 24 }, { header: '采购单号', key: 'purchaseNo', width: 24 },
      { header: '实收数量', key: 'received', width: 16 }, { header: '次品数量', key: 'defective', width: 16 }, { header: '次品原因', key: 'reason', width: 40 },
    ]; list.forEach(row => sheet.addRow({ shipmentNo: row.shipmentNo, sku: row.sku, purchaseNo: row.orderNo, received: 8, defective: 0, reason: '' }));
      await book.xlsx.writeFile(receiptFile)
  }
  return output
}

async function main() {
  const buyers = await getBuyers()
  await configureAibj()
  const { loadConfig } = await import(pathToFileURL('D:/AIBJ/shared/config.ts').href)
  const { TEST_RECORD_OWNER_UNION_ID } = await import(pathToFileURL('D:/AIBJ/shared/test-records.ts').href)
  const { loadCollaborationConfig, enqueueSupplierCollaborationEvent, dispatchSupplierCollaborationOutbox } = await import(pathToFileURL('D:/AIBJ/api/src/supplier-collaboration-outbox.ts').href)
  const { exportSupplierContracts } = await import(pathToFileURL('D:/AIBJ/api/src/contract-export.ts').href)
  const aibjConfig = loadConfig()
  const collabConfig = loadCollaborationConfig(aibjConfig)
  if (!collabConfig) throw new Error('尚达 PCM 协作配置不完整')
  const pcmPool = new pg.Pool({ connectionString: aibjConfig.DATABASE_URL, max: 3 })
  const created: Array<{ buyer: Buyer; supplierName: string; supplierId: string; supplierUserId: string; supplierCode: string; username: string; contracts: Array<{ scenario: Scenario; contract: Awaited<ReturnType<typeof createPcmContract>> }> }> = []
  const sessionCookies = new Map<string, string>()
  try {
    let firstEventsToSend = 0
    for (let index = 0; index < buyers.length; index += 1) {
      const buyer = buyers[index]!
      const supplierName = `演示测试供应商-${String(index + 1).padStart(2, '0')}（${buyer.name}）`
      const supplierCode = await ensurePcmSupplier(pcmPool, buyer, index, supplierName)
      const supplier = await ensureSrmSupplierAndUser(buyer, index, supplierCode)
      supplier.supplierCode = supplierCode
      const contracts = [] as Array<{ scenario: Scenario; contract: Awaited<ReturnType<typeof createPcmContract>> }>
      for (const scenario of scenarios) {
        const contract = await createPcmContract(pcmPool, buyer, index, supplier.supplierCode, supplier.supplierName, scenario)
        await pcmPool.query('UPDATE supplier_contracts SET status=\'已下发\',sync_status=\'synced\' WHERE id=$1', [contract.contractId])
        await pcmPool.query('UPDATE production_quotes SET contract_status=\'已下发\',sync_status=\'synced\' WHERE id=$1', [contract.productionQuoteId])
        const sent = (await pcmPool.query(`SELECT 1 FROM supplier_collaboration_outbox WHERE contract_id=$1 AND sync_seq=1 AND status='sent'`, [contract.contractId])).rowCount
        if (!sent) {
          await pcmPool.query('DELETE FROM supplier_collaboration_outbox WHERE contract_id=$1', [contract.contractId])
          await pcmPool.query('DELETE FROM supplier_contract_sync_state WHERE contract_id=$1', [contract.contractId])
          await pcmPool.query('UPDATE supplier_contracts SET updated_at=now() WHERE id=$1', [contract.contractId])
          const client = await pcmPool.connect()
          try {
            await client.query('BEGIN')
            await enqueueSupplierCollaborationEvent(client, { contractId: contract.contractId, env: '正式', eventType: '首次下发', config: aibjConfig, purchaseBatchNo: purchaseBatch(index, scenario.code), force: true, forceNoImages: true })
            await client.query('COMMIT')
            firstEventsToSend += 1
          } catch (error) { await client.query('ROLLBACK'); throw error } finally { client.release() }
        }
        contracts.push({ scenario, contract })
      }
      created.push({ buyer, supplierName: supplier.supplierName, supplierId: supplier.supplierId, supplierUserId: supplier.userId, supplierCode: supplier.supplierCode, username: supplier.username, contracts })
    }
    const dispatchAll = async () => {
      const summary = { processed: 0, sent: 0, failed: 0 }
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const result = await dispatchSupplierCollaborationOutbox(pcmPool, collabConfig)
        summary.processed += result.processed; summary.sent += result.sent; summary.failed += result.failed
        if (!result.processed || result.failed) break
      }
      return summary
    }
    const firstDispatch = await dispatchAll()
    const allContractIds = created.flatMap(item => item.contracts.map(({ contract }) => contract.contractId))
    const firstEventsVerified = Number((await pcmPool.query<{ count: string }>(
      `SELECT count(DISTINCT contract_id)::text AS count FROM supplier_collaboration_outbox
        WHERE contract_id=ANY($1::uuid[]) AND sync_seq=1 AND status='sent'`, [allContractIds],
    )).rows[0]?.count ?? 0)
    if (firstDispatch.failed || firstEventsVerified !== allContractIds.length) throw new Error(`PCM 下发未完成：${JSON.stringify({ dispatch: firstDispatch, expected: allContractIds.length, sent: firstEventsVerified, newlyQueued: firstEventsToSend })}`)

    const appOrigin = srmEnv.APP_ORIGIN!
    async function session(userId: string, auth: 'feishu' | 'password') {
      const key = `${userId}:${auth}`; const found = sessionCookies.get(key); if (found) return found
      const actor = (await srmPool.query('SELECT * FROM app_users WHERE id=$1', [userId])).rows[0]
      const token = await issueSession(srmPool, actor, { sessionHours: 12, origin: appOrigin, env: 'production', sourceEnv: '正式', dataScope: '正式业务' } as never, auth)
      const value = `session=${token}`; sessionCookies.set(key, value); return value
    }
    async function api(pathname: string, method: string, userId: string, auth: 'feishu' | 'password', body?: unknown, idempotencyKey?: string) {
      const response = await fetch(`${appOrigin}${pathname}`, { method, headers: { Origin: appOrigin, Cookie: await session(userId, auth), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}) }, body: body ? JSON.stringify(body) : undefined })
      const text = await response.text(); if (!response.ok) throw new Error(`${method} ${pathname} ${response.status}: ${text.slice(0, 500)}`); return text ? JSON.parse(text) : null
    }
    const srmRows: Array<{ buyer: Buyer; supplierName: string; orderNo: string; sku: string; shipmentNo?: string }> = []
    for (const item of created) {
      const buyerOrders: any[] = []
      for (const { scenario, contract } of item.contracts) {
        const order = (await srmPool.query('SELECT id,display_no,purchase_no,execution,status FROM orders WHERE source_id=$1', [contract.contractId])).rows[0]
        if (!order) throw new Error(`SRM 未收到合同 ${contract.contractId}`)
        if (scenario.publish) {
          await api(`/api/orders/${encodeURIComponent(order.id)}/publish`, 'POST', item.buyer.id, 'feishu', { purchaseNo: `演示-${String(created.indexOf(item) + 1).padStart(2, '0')}-${scenario.code}` })
          buyerOrders.push({ scenario, orderId: order.id })
        }
      }
      const changed = item.contracts.filter(({ scenario }) => scenario.change)
      for (const { scenario, contract } of changed) {
        const sentChange = (await pcmPool.query(`SELECT 1 FROM supplier_collaboration_outbox WHERE contract_id=$1 AND sync_seq>=3 AND status='sent'`, [contract.contractId])).rowCount
        if (sentChange) continue
        const fields = { ...contract.fields, 下单数量: scenario.after, 规格: `测试规格-${scenario.code}` }
        await pcmPool.query('UPDATE production_quotes SET payload=jsonb_set(payload,\'{fields}\',$2::jsonb,true),contract_status=\'已变更\',sync_status=\'synced\' WHERE id=$1', [contract.productionQuoteId, json(fields)])
        await pcmPool.query('UPDATE supplier_contracts SET status=\'已变更\',sync_status=\'synced\' WHERE id=$1', [contract.contractId])
        const client = await pcmPool.connect()
        try { await client.query('BEGIN'); await enqueueSupplierCollaborationEvent(client, { contractId: contract.contractId, env: '正式', eventType: '内容变化', config: aibjConfig, exportBatchId: `export-${purchaseBatch(created.indexOf(item), scenario.code, '3')}`, purchaseBatchNo: purchaseBatch(created.indexOf(item), scenario.code, '3'), force: true, forceNoImages: true }); await client.query('COMMIT') } catch (error) { await client.query('ROLLBACK'); throw error } finally { client.release() }
      }
    }
    for (let index = 0; index < created.length; index += 1) {
      const item = created[index]!
      const { contractRecordId } = item.contracts.find(({ scenario }) => scenario.code === '01')!.contract
      const existingOrder = (await srmPool.query<{ id: string; status: string; purchase_no: string | null }>(
        `SELECT o.id,o.status,o.purchase_no FROM orders o JOIN suppliers s ON s.id=o.supplier_id
          WHERE s.buyer_id=$1 AND o.execution->>'sku'='SRM-DEMO-01'`, [item.buyer.id],
      )).rows[0]
      if (existingOrder?.status === 'published' && existingOrder.purchase_no === `演示采购-${String(index + 1).padStart(2, '0')}-01`) continue
      const contractId = (await pcmPool.query<{ id: string }>('SELECT id FROM supplier_contracts WHERE feishu_record_id=$1', [contractRecordId])).rows[0]!.id
      const businessId = (await pcmPool.query<{ business_id: string }>(`SELECT business_id FROM business_record_ids WHERE module='contract' AND record_id=$1`, [contractId])).rows[0]!.business_id
      const workbookResult = await exportSupplierContracts(pcmPool, aibjConfig, {
        operation: 'export', recordIds: [businessId], roles: new Set(['purchaser']), unionId: item.buyer.unionId,
        userId: (await pcmPool.query<{ id: string }>('SELECT id FROM users WHERE feishu_union_id=$1 AND is_active', [item.buyer.unionId])).rows[0]!.id,
      })
      const book = new ExcelJS.Workbook(); await book.xlsx.load(workbookResult.buffer)
      let written = false
      for (const sheet of book.worksheets) {
        for (let rowIndex = 1; rowIndex <= Math.min(sheet.rowCount, 8); rowIndex += 1) {
          const row = sheet.getRow(rowIndex)
          let matchColumn = 0; let numberColumn = 0
          row.eachCell({ includeEmpty: true }, (cell, column) => {
            const text = String(cell.text ?? cell.value ?? '').trim()
            if (text === '匹配码') matchColumn = column
            if (text === '采购单号') numberColumn = column
          })
          if (!matchColumn || !numberColumn) continue
          for (let dataRow = rowIndex + 1; dataRow <= sheet.rowCount; dataRow += 1) {
            if (String(sheet.getRow(dataRow).getCell(matchColumn).text).trim() === businessId) {
              sheet.getRow(dataRow).getCell(numberColumn).value = `演示采购-${String(index + 1).padStart(2, '0')}-01`
              written = true
            }
          }
        }
      }
      if (!written) throw new Error(`尚达 PCM 导出文件未找到隐藏匹配码 ${businessId}`)
      const filePath = path.join(root, 'data', 'formal-test-pack-20261221', `采购单号回填-${item.buyer.name}.xlsx`)
      await book.xlsx.writeFile(filePath)
      const file = Buffer.from(await readFile(filePath)).toString('base64')
      const preview = await api('/api/orders/purchase-number/import/preview', 'POST', item.buyer.id, 'feishu', { file })
      if (preview.errorCount !== 0 || preview.updateCount !== 1) throw new Error(`${item.buyer.name} 回填预览异常：${JSON.stringify(preview)}`)
      const row = preview.rows.find((entry: any) => entry.status === 'update')
      if (!row?.orderId) throw new Error(`${item.buyer.name} 回填预览未返回待下发订单`)
      await api('/api/orders/purchase-number/import', 'POST', item.buyer.id, 'feishu', {
        publishAfterSave: true,
        items: [{ orderId: row.orderId, matchCode: row.matchCode, purchaseNo: row.purchaseNo, previousNumber: row.previousNumber }],
      }, randomUUID())
      const saved = (await srmPool.query<{ status: string; purchase_no: string }>('SELECT status,purchase_no FROM orders WHERE id=$1', [row.orderId])).rows[0]
      if (saved.status !== 'published' || saved.purchase_no !== `演示采购-${String(index + 1).padStart(2, '0')}-01`) throw new Error(`${item.buyer.name} 采购单号回填未完成`)
    }
    const secondDispatch = await dispatchAll()
    if (secondDispatch.failed) throw new Error(`PCM 变更下发失败：${JSON.stringify(secondDispatch)}`)
    const changedContractIds = created.flatMap(item => item.contracts
      .filter(({ scenario }) => scenario.change).map(({ contract }) => contract.contractId))
    const changedEventsVerified = Number((await pcmPool.query<{ count: string }>(
      `SELECT count(DISTINCT contract_id)::text AS count FROM supplier_collaboration_outbox
        WHERE contract_id=ANY($1::uuid[]) AND sync_seq>=3 AND status='sent'`, [changedContractIds],
    )).rows[0]?.count ?? 0)
    if (changedEventsVerified !== changedContractIds.length) {
      throw new Error(`合同变更尚未全部下发：预期${changedContractIds.length}份，已发送${changedEventsVerified}份`)
    }

    for (const item of created) {
      const contract = item.contracts.find(({ scenario }) => scenario.code === '06')!.contract
      const businessId = (await pcmPool.query<{ business_id: string }>(
        `SELECT business_id FROM business_record_ids WHERE module='contract' AND record_id=$1`, [contract.contractId],
      )).rows[0]?.business_id
      if (!businessId) throw new Error(`${item.buyer.name} 的待测试合同未找到正式编号`)
      const filePath = path.join(root, 'data', 'formal-test-pack-20261221', `采购单号回填-待下发-${item.buyer.name}.xlsx`)
      if (await readFile(filePath).then(() => true, () => false)) continue
      const userId = (await pcmPool.query<{ id: string }>(
        'SELECT id FROM users WHERE feishu_union_id=$1 AND is_active', [TEST_RECORD_OWNER_UNION_ID],
      )).rows[0]?.id
      if (!userId) throw new Error('尚达 PCM 测试资料核验人员身份未找到')
      const workbookResult = await exportSupplierContracts(pcmPool, aibjConfig, {
        operation: 'export', recordIds: [businessId], roles: new Set(['super_admin']),
        unionId: TEST_RECORD_OWNER_UNION_ID, userId,
      })
      const book = new ExcelJS.Workbook()
      await book.xlsx.load(workbookResult.buffer)
      let written = false
      for (const sheet of book.worksheets) {
        for (let rowIndex = 1; rowIndex <= Math.min(sheet.rowCount, 8); rowIndex += 1) {
          let matchColumn = 0
          let numberColumn = 0
          sheet.getRow(rowIndex).eachCell({ includeEmpty: true }, (cell, column) => {
            if (String(cell.text ?? cell.value ?? '').trim() === '匹配码') matchColumn = column
            if (String(cell.text ?? cell.value ?? '').trim() === '采购单号') numberColumn = column
          })
          if (!matchColumn || !numberColumn) continue
          const dataStartRow = rowIndex + 1
          for (let dataRowIndex = dataStartRow; dataRowIndex <= sheet.rowCount; dataRowIndex += 1) {
            if (String(sheet.getRow(dataRowIndex).getCell(matchColumn).text).trim() !== businessId) continue
            sheet.getRow(dataRowIndex).getCell(numberColumn).value = `演示采购-${String(created.indexOf(item) + 1).padStart(2, '0')}-06`
            written = true
          }
        }
      }
      if (!written) throw new Error(`${item.buyer.name} 的待下发合同未出现在 PCM 导出工作簿`)
      await book.xlsx.writeFile(filePath)
      const file = Buffer.from(await readFile(filePath)).toString('base64')
      const preview = await api('/api/orders/purchase-number/import/preview', 'POST', item.buyer.id, 'feishu', { file })
      if (preview.errorCount !== 0 || preview.updateCount !== 1) throw new Error(`${item.buyer.name} 待下发采购单号回填预览异常：${JSON.stringify(preview)}`)
    }
    const owner = JSON.stringify({ testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID })
    for (const item of created) {
      const contract = item.contracts.find(({ scenario }) => scenario.code === '06')!.contract
      await pcmPool.query('UPDATE production_quotes SET payload=payload || $2::jsonb WHERE id=$1', [contract.productionQuoteId, owner])
      await pcmPool.query('UPDATE production_orders SET payload=payload || $2::jsonb WHERE id=$1', [contract.productionOrderId, owner])
      await pcmPool.query('UPDATE supplier_contracts SET payload=payload || $2::jsonb WHERE id=$1', [contract.contractId, owner])
    }
    for (const item of created) {
      for (const { scenario, contract } of item.contracts.filter(value => value.scenario.change)) {
        const row = (await srmPool.query('SELECT id,display_no,purchase_no,execution FROM orders WHERE source_id=$1', [contract.contractId])).rows[0]
        if (!row || !scenario.publish) continue
        const notices = (await srmPool.query<{ id: string }>('SELECT id FROM contract_notices WHERE order_id=$1 ORDER BY seq DESC LIMIT 1', [row.id])).rows[0]
        if (!notices) continue
        await api(`/api/contract-notices/${encodeURIComponent(notices.id)}/purchase-confirm`, 'POST', item.buyer.id, 'feishu')
        if (scenario.code === '03') {
          await api(`/api/contract-notices/${encodeURIComponent(notices.id)}/confirm`, 'POST', item.supplierUserId, 'password')
        } else if (scenario.code === '04') {
          const evidence = ['data/attachments/contract-notices/demo-notice-105-03/demo-notice-105-03-image-1.png', 'data/attachments/contract-notices/demo-notice-105-03/demo-notice-105-03-image-2.png'].map((file, index) => ({ fileName: `演示聊天截图-${index + 1}.png`, contentType: 'image/png', dataBase64: Buffer.from(readFileSync(file)).toString('base64') }))
          await api(`/api/contract-notices/${encodeURIComponent(notices.id)}/proxy-confirm`, 'POST', item.buyer.id, 'feishu', { evidence })
        } else if (scenario.code === '05') {
          await api(`/api/contract-notices/${encodeURIComponent(notices.id)}/confirm`, 'POST', item.supplierUserId, 'password')
        }
        if (scenario.code === '05') {
          const existingShipment = (await srmPool.query<{ shipment_no: string }>('SELECT shipment_no FROM shipments WHERE order_id=$1 ORDER BY created_at LIMIT 1', [row.id])).rows[0]
          const shipmentNo = existingShipment?.shipment_no ?? (await api('/api/shipments/batch', 'POST', item.supplierUserId, 'password', { shippedOn: new Date().toISOString().slice(0, 10), note: '演示测试发货', requestKey: randomUUID(), items: [{ orderId: row.id, quantity: scenario.after, nextShipmentDate: new Date().toISOString().slice(0, 10), singleSilverWeight: '2', totalSilverWeight: String(Number(scenario.after) * 2), stoneWeight: '0', note: '演示测试' }] })).shipmentNo
          srmRows.push({ buyer: item.buyer, supplierName: item.supplierName, orderNo: row.purchase_no, sku: row.execution.sku, shipmentNo })
        }
      }
    }
    for (const item of created) {
      const login = await fetch(`${appOrigin}/api/auth/login`, { method: 'POST', headers: { Origin: appOrigin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: item.username, password }) })
      if (!login.ok) throw new Error(`${item.username} 正式供应商账号登录失败（${login.status}）`)
      const setCookie = login.headers.getSetCookie().find(value => value.startsWith('session='))
      if (!setCookie) throw new Error(`${item.username} 登录回执缺少会话`)
      sessionCookies.set(`${item.supplierUserId}:password`, setCookie.split(';', 1)[0]!)
      const supplierOrders = await api('/api/orders?paged=1&pageSize=100', 'GET', item.supplierUserId, 'password')
      const visibleTestOrders = supplierOrders.items.filter((row: any) => String(row.sku).startsWith('SRM-DEMO-'))
      if (visibleTestOrders.length !== 5 || visibleTestOrders.some((row: any) => row.supplierId !== item.supplierId)) {
        throw new Error(`${item.username} 测试订单隔离检查失败`)
      }
      const buyerOrders = await api('/api/orders?paged=1&pageSize=100', 'GET', item.buyer.id, 'feishu')
      const buyerTestOrders = buyerOrders.items.filter((row: any) => String(row.sku).startsWith('SRM-DEMO-'))
      if (buyerTestOrders.length !== 6 || buyerTestOrders.some((row: any) => row.supplierId !== item.supplierId)) {
        throw new Error(`${item.buyer.name} 测试订单隔离检查失败`)
      }
      const other = created.find(candidate => candidate.buyer.id !== item.buyer.id)!
      const otherOrder = (await srmPool.query<{ id: string }>(
        `SELECT id FROM orders WHERE supplier_id=$1 AND execution->>'sku'='SRM-DEMO-02'`, [other.supplierId],
      )).rows[0]!
      const forbidden = await fetch(`${appOrigin}/api/orders/${encodeURIComponent(otherOrder.id)}`, { headers: { Cookie: sessionCookies.get(`${item.supplierUserId}:password`)! } })
      if (forbidden.status !== 404) throw new Error(`${item.username} 可以读取其他演示供应商订单`)
    }
    for (const buyer of buyers) {
      const receiptRows = srmRows.filter(row => row.buyer.id === buyer.id)
      if (!receiptRows.length) continue
      const existing = (await srmPool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM goods_records g JOIN shipments sh ON sh.id=g.shipment_id
          JOIN orders o ON o.id=sh.order_id JOIN suppliers s ON s.id=o.supplier_id
         WHERE o.execution->>'sku'='SRM-DEMO-05' AND g.kind='receipt' AND s.buyer_id=$1`,
        [buyer.id],
      ).catch(() => ({ rows: [{ n: '0' }] }))).rows[0]?.n
      if (Number(existing) > 0) continue
      const book = new ExcelJS.Workbook(); const sheet = book.addWorksheet('收货登记')
      sheet.addRow(['发货单号', 'SKU', '采购单号', '实收数量', '次品数量', '次品原因'])
      receiptRows.forEach(row => sheet.addRow([row.shipmentNo, row.sku, row.orderNo, 8, 0, '']))
      const file = Buffer.from(await book.xlsx.writeBuffer()).toString('base64')
      await api('/api/goods/receipt/commit', 'POST', buyer.id, 'feishu', { file })
    }
    const output = await createExcelPack(buyers, srmRows)
    await writeFile(path.join(output, '说明.txt'), '此目录为尚达 SRM 正式入口演示资料。账号初始密码均为 123456。每个采购员只对应自己的演示测试供应商。收货登记文件可从系统“收货工作台”下载模板后按同列复制填写。\n', 'utf8')
    console.log(JSON.stringify({ run: RUN, buyers: created.map(item => ({ purchaser: item.buyer.name, supplier: item.supplierName, username: item.username, contracts: item.contracts.length })), outbox: { first: firstDispatch, second: secondDispatch }, excelDirectory: output }, null, 2))
  } finally {
    await pcmPool.end(); await srmPool.end()
  }
}

await main()
