import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import dotenv from 'dotenv'
import ExcelJS from 'exceljs'
import pg from 'pg'
import { audit, hashPassword, type User } from '../server/auth.js'
import { getFeishuEmployeesByUnionIds } from '../server/feishu-directory.js'
import { AUDIT_ACTIONS } from '../shared/dictionary.js'
import type { Config } from '../server/config.js'

const root = path.resolve('.')
const env = dotenv.parse(await readFile(path.join(root, '.env.production'), 'utf8'))
const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 2 })
const config: Config = {
  env: 'production', origin: env.APP_ORIGIN ?? 'https://beta.u622068.nyat.app:53017', databaseUrl: env.DATABASE_URL,
  port: Number(env.PORT ?? 4317), host: env.HOST ?? '127.0.0.1', pushSecret: env.AIBJ_PUSH_SECRET ?? '',
  pushKeyId: env.AIBJ_KEY_ID ?? '', sourceEnv: env.AIBJ_SOURCE_ENV ?? '正式', dataScope: env.AIBJ_DATA_SCOPE ?? '正式业务',
  aibjBaseUrl: '', attachmentDir: '', sessionHours: 12, feishuAppId: env.FEISHU_APP_ID ?? '',
  feishuAppSecret: env.FEISHU_APP_SECRET ?? '', feishuRedirect: env.FEISHU_REDIRECT_URI ?? '', feishuNotifyEnabled: false,
}
const batch = 'srm-formal-test-20261223-v2'
const packagePath = path.join(root, 'data', 'formal-test-pack-20261223-v2')
const rosterSql = "SELECT r.id, i.supplier_code, r.payload#>>'{fields,供应商名称}' AS supplier_name, BTRIM(CASE WHEN jsonb_typeof(r.payload#>'{fields,采购员}')='array' THEN r.payload#>>'{fields,采购员,0}' ELSE r.payload#>>'{fields,采购员}' END) AS purchaser_union_id FROM reference_records r JOIN supplier_identities i ON i.source_roster_id=r.id WHERE r.category=$1 AND r.deleted_at IS NULL AND BTRIM(r.payload#>>'{fields,供应商名称}')=$2"

type Buyer = { id: string; union_id: string; display_name: string }
type SourceRecord = { id: string; supplier_code: string; supplier_name: string; purchaser_union_id: string }

async function main() {
  assert.equal(config.sourceEnv, '正式', '当前尚达 SRM 环境不是正式业务环境')
  assert.equal(config.dataScope, '正式业务', 'SRM 正式服务不接收正式业务范围')
  const buyers = (await pool.query<Buyer>(
    "SELECT id, union_id, display_name FROM app_users WHERE role='buyer' AND active AND union_id IS NOT NULL ORDER BY display_name, id",
  )).rows
  assert.equal(buyers.length, 8, '有效采购员人数不为 8，停止')
  const feishuEmployees: Map<string, { name: string } | null> = await getFeishuEmployeesByUnionIds(config, buyers.map(row => row.union_id), true)
  const verified = buyers.map(buyer => {
    const employee = feishuEmployees.get(buyer.union_id)
    assert(employee, '无法在飞书通讯录中核实采购员 ' + buyer.display_name)
    assert.equal(employee.name, buyer.display_name, '采购员姓名核对失败 ' + buyer.display_name)
    return { buyer, employee }
  })

  const originalPcmEnv = new Map<string, string | undefined>()
  const pcmEnv = dotenv.parse(await readFile(path.resolve('D:/AIBJ/.env'), 'utf8'))
  for (const [key, value] of Object.entries(pcmEnv)) {
    originalPcmEnv.set(key, process.env[key])
    process.env[key] = value
  }
  const aibjRoot = path.resolve('D:/AIBJ')
  const loadModule = (parts: string[]) => import(pathToFileURL(path.join(aibjRoot, ...parts)).href)
  const aibjConfig = (await loadModule(['shared', 'config.ts'])).loadConfig()
  const { createReferenceDataRecord } = await loadModule(['api', 'src', 'reference-data-write.ts'])
  const { SUPPLIER_ROSTER_TABLE, SUPPLIER_ROSTER_NAME_FIELD, SUPPLIER_ROSTER_PURCHASER_FIELD, SUPPLIER_ROSTER_LEAD_TIME_FIELD } = await loadModule(['shared', 'reference-config.ts'])
  const { listPurchaserUsers } = await loadModule(['api', 'src', 'purchaser-users.ts'])
  const { TEST_RECORD_OWNER_UNION_ID } = await loadModule(['shared', 'test-records.ts'])
  const pcmPool = new pg.Pool({ connectionString: aibjConfig.DATABASE_URL, max: 2 })
  const sourceSuppliers: SourceRecord[] = []
  try {
    const roster = await listPurchaserUsers(pcmPool) as { users: Array<{ unionId: string; name: string }> }
    const rosterByUnion = new Map<string, { unionId: string; name: string }>(roster.users.map((user: { unionId: string; name: string }) => [user.unionId, user]))
    for (const { buyer, employee } of verified) {
      const sourceBuyer = rosterByUnion.get(buyer.union_id)
      assert(sourceBuyer, '尚达 PCM 未确认采购员 ' + employee.name)
      assert.equal(sourceBuyer.name, employee.name, '尚达 PCM 与尚达 SRM 的采购员身份不一致 ' + employee.name)
    }
    const actorRow = (await pcmPool.query<{ id: string }>(
      'SELECT id FROM users WHERE feishu_union_id=$1 AND is_active', [TEST_RECORD_OWNER_UNION_ID],
    )).rows
    assert.equal(actorRow.length, 1, '无法核实尚达 PCM 测试数据管理员')
    const actorRole = await pcmPool.query(
      "SELECT 1 FROM role_assignments ra JOIN roles r ON r.id=ra.role_id WHERE ra.user_id=$1 AND ra.is_active AND r.code='super_admin' LIMIT 1",
      [actorRow[0]!.id],
    )
    assert.equal(actorRole.rowCount, 1, '尚达 PCM 测试数据管理员当前权限无法核实')

    for (const { buyer, employee } of verified) {
      const supplierName = '采购员测试供应商-20261223（' + employee.name + '）'
      const prior = await pcmPool.query<SourceRecord>(rosterSql, [SUPPLIER_ROSTER_TABLE, supplierName])
      assert((prior.rowCount ?? 0) <= 1, '尚达 PCM 出现重复的测试供应商 ' + supplierName)
      let source = prior.rows[0]
      if (source) {
        assert.equal(source.purchaser_union_id, buyer.union_id, '现有测试供应商采购员不匹配 ' + supplierName)
      } else {
        await createReferenceDataRecord(pcmPool, {
          category: SUPPLIER_ROSTER_TABLE,
          fields: {
            [SUPPLIER_ROSTER_NAME_FIELD]: supplierName,
            [SUPPLIER_ROSTER_PURCHASER_FIELD]: buyer.union_id,
            [SUPPLIER_ROSTER_LEAD_TIME_FIELD]: '7',
          },
          actor: { userId: actorRow[0]!.id, unionId: TEST_RECORD_OWNER_UNION_ID, actingAsRole: 'super_admin' },
        })
        const rows = await pcmPool.query<SourceRecord>(rosterSql, [SUPPLIER_ROSTER_TABLE, supplierName])
        assert.equal(rows.rowCount, 1, '尚达 PCM 供应商没有取得唯一编号 ' + supplierName)
        source = rows.rows[0]
      }
      assert(source?.supplier_code, '尚达 PCM 供应商编号缺失 ' + supplierName)
      assert.equal(source.purchaser_union_id, buyer.union_id, '尚达 PCM 供应商负责人不匹配 ' + supplierName)
      sourceSuppliers.push(source)
    }
  } finally {
    await pcmPool.end()
    for (const [key, value] of originalPcmEnv) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }

  const ownerUnionId = 'on_e9362053db85b48d80c567124032c039'
  const adminRows = await pool.query<User>(
    "SELECT * FROM app_users WHERE union_id=$1 AND role='superadmin' AND active", [ownerUnionId],
  )
  assert.equal(adminRows.rowCount, 1, '尚达 SRM 超级管理员身份无法核实')
  const actor = adminRows.rows[0]!
  const passwordHash = await hashPassword('123456')
  const completed: Array<{ purchaser: string; supplier: string; username: string; supplierCode: string; password: string }> = []
  for (const [index, { buyer, employee }] of verified.entries()) {
    const source = sourceSuppliers[index]!
    assert.equal(source.purchaser_union_id, buyer.union_id, '尚达 PCM 供应商与尚达 SRM 采购员不匹配 ' + employee.name)
    const supplierName = source.supplier_name
    const supplierId = batch + '-supplier-' + String(index + 1).padStart(2, '0')
    const username = 'srmdemotest' + String(index + 1).padStart(2, '0')
    const accountId = batch + '-account-' + String(index + 1).padStart(2, '0')
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const existing = await client.query<{ id: string; buyer_id: string; source_id: string; name: string }>(
        'SELECT id,buyer_id,source_id,name FROM suppliers WHERE source_id=$1 OR id=$2 FOR UPDATE',
        [source.supplier_code, supplierId],
      )
      assert((existing.rowCount ?? 0) <= 1, '尚达 SRM 供应商编号重复 ' + source.supplier_code)
      let activeSupplierId = supplierId
      if (existing.rows[0]) {
        const row = existing.rows[0]
        assert.equal(row.source_id, source.supplier_code, 'SRM 供应商永久编号不匹配')
        assert.equal(row.name, supplierName, 'SRM 供应商名称不匹配')
        assert.equal(row.buyer_id, buyer.id, 'SRM 供应商采购负责人不匹配')
        activeSupplierId = row.id
      } else {
        await client.query(
          "INSERT INTO suppliers(id,source_id,name,buyer_id,contact_name,lead_days,active,data_scope) VALUES($1,$2,$3,$4,$5,7,true,'正式业务')",
          [supplierId, source.supplier_code, supplierName, buyer.id, '测试供应商-' + String(index + 1).padStart(2, '0')],
        )
        await audit(client, actor.id, AUDIT_ACTIONS.CREATE_SUPPLIER, null, supplierId, {
          name: supplierName, purchaserName: employee.name, supplierCode: source.supplier_code, testBatch: batch,
        })
      }
      const accountRows = await client.query<{ id: string; role: string; supplier_id: string; active: boolean }>(
        'SELECT id,role,supplier_id,active FROM app_users WHERE username=$1 OR id=$2 FOR UPDATE', [username, accountId],
      )
      assert((accountRows.rowCount ?? 0) <= 1, '测试账号出现重复 ' + username)
      if (accountRows.rows[0]) {
        assert.equal(accountRows.rows[0].role, 'supplier', '测试账号角色不匹配 ' + username)
        assert.equal(accountRows.rows[0].supplier_id, activeSupplierId, '测试账号供应商不匹配 ' + username)
        await client.query(
          "UPDATE app_users SET password_hash=$2,must_change_password=false,active=true,display_name=$3 WHERE id=$1",
          [accountRows.rows[0].id, passwordHash, supplierName + '文员'],
        )
      } else {
        await client.query(
          "INSERT INTO app_users(id,username,display_name,role,password_hash,supplier_id,must_change_password,is_buyer,is_follower,active) VALUES($1,$2,$3,'supplier',$4,$5,false,false,false,true)",
          [accountId, username, supplierName + '文员', passwordHash, activeSupplierId],
        )
      }
      await client.query('COMMIT')
      completed.push({ purchaser: employee.name, supplier: supplierName, username, supplierCode: source.supplier_code, password: '123456' })
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }

  await mkdir(packagePath, { recursive: true })
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('测试供应商账号')
  sheet.columns = [
    { header: '采购员', key: 'purchaser', width: 22 },
    { header: '测试供应商', key: 'supplier', width: 38 },
    { header: '供应商账号', key: 'username', width: 22 },
    { header: '初始密码', key: 'password', width: 16 },
  ]
  for (const item of completed) sheet.addRow(item)
  await workbook.xlsx.writeFile(path.join(packagePath, '测试供应商账号.xlsx'))
  await writeFile(path.join(packagePath, '供应商名册.json'), JSON.stringify(sourceSuppliers, null, 2) + String.fromCharCode(10))
  console.log(JSON.stringify({ pcmSupplierRoster: sourceSuppliers.length, srmSuppliers: completed.length, accounts: completed, workbook: path.join(packagePath, '测试供应商账号.xlsx') }, null, 2))
}

try {
  await main()
} finally {
  await pool.end()
}
