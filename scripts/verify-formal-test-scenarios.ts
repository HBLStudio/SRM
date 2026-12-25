import assert from 'node:assert/strict';
import {readdir, readFile} from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import dotenv from 'dotenv';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {issueSession} from '../server/auth.js';

const batch = 'srm-formal-test-20261221';
const srm = dotenv.parse(await readFile('.env.production', 'utf8'));
const pcm = dotenv.parse(await readFile('D:/AIBJ/.env', 'utf8'));
const srmDb = new pg.Pool({connectionString: srm.DATABASE_URL});
const pcmDb = new pg.Pool({connectionString: pcm.DATABASE_URL});
const origin = new URL(srm.APP_ORIGIN).origin;

async function readWorkbook(file: string) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await readFile(file)) as never);
  return workbook;
}

async function readWorkbookBuffer(buffer: Buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as never);
  return workbook;
}

const sessions = new Map<string, string>();
async function userCookie(userId: string, authMethod: 'feishu' | 'password') {
  const key = `${userId}:${authMethod}`;
  const existing = sessions.get(key);
  if (existing) return existing;
  const user = (await srmDb.query('SELECT * FROM app_users WHERE id=$1', [userId])).rows[0];
  assert.ok(user, `正式测试账号 ${userId} 不存在`);
  const token = await issueSession(srmDb, user, {
    sessionHours: 12, origin, env: 'production', sourceEnv: '正式', dataScope: '正式业务',
  } as never, authMethod);
  const cookie = `session=${token}`;
  sessions.set(key, cookie);
  return cookie;
}

async function requestApi<T>(pathname: string, method: 'GET' | 'POST', userId: string,
  authMethod: 'feishu' | 'password', body?: unknown): Promise<T> {
  const response = await fetch(`${origin}${pathname}`, {
    method,
    headers: {
      Origin: origin,
      Cookie: await userCookie(userId, authMethod),
      ...(body ? {'Content-Type': 'application/json'} : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  assert.ok(response.ok, `${method} ${pathname} 失败（${response.status}）：${text.slice(0, 500)}`);
  return text ? JSON.parse(text) as T : undefined as T;
}

try {
  const response = await fetch(`${origin}/api/readyz`);
  assert.ok(response.ok, `正式入口就绪检查失败（${response.status}）`);
  const status = await response.json();
  assert.equal(status.env, 'production');
  assert.equal(status.dataScope, '正式业务');
  console.log(JSON.stringify({正式入口: origin, 就绪: status}));

  const contractCounts = (await pcmDb.query(`SELECT count(*)::int AS "演示合同",
    count(*) FILTER (WHERE aibj_is_test_record(to_jsonb(c)))::int AS "测试数据中的合同",
    count(*) FILTER (WHERE aibj_is_test_record(to_jsonb(pq)))::int AS "测试数据中的报价",
    count(*) FILTER (WHERE aibj_is_test_record(to_jsonb(po)))::int AS "测试数据中的生产单"
   FROM supplier_contracts c JOIN production_quotes pq ON pq.id=c.production_quote_id
   JOIN production_orders po ON po.id=pq.production_order_id
   WHERE c.feishu_record_id ~ $1 AND pq.source_base_token=$2 AND (pq.payload#>>'{source,origin}')='srm_formal_test'`,
  [`^${batch}-contract-[1-8]-0[1-6]$`, batch])).rows[0];
  assert.equal(contractCounts.演示合同, 48);
  assert.equal(contractCounts.测试数据中的合同, 48);
  assert.equal(contractCounts.测试数据中的报价, 48);
  assert.equal(contractCounts.测试数据中的生产单, 48);
  console.log(JSON.stringify(contractCounts));

  const files = path.join(process.cwd(), 'data', 'formal-test-pack-20261221');
  const packFiles = await readdir(files);
  const accountBook = await readWorkbook(path.join(files, '正式入口测试账号.xlsx'));
  assert.equal(accountBook.worksheets.length, 1);
  const accountRows = Array.from({length: 8}, (_, index) =>
    [1, 2, 3, 4].map(column => accountBook.worksheets[0]!.getCell(index + 2, column).text));
  assert.equal(accountRows.length, 8);
  assert.equal(new Set(accountRows.map(row => row[2])).size, 8);
  assert.ok(accountRows.every(row => row[3] === '123456'));

  const receiptFiles = packFiles.filter(file => /^收货登记-.+\.xlsx$/u.test(file));
  const backfillFiles = packFiles.filter(file => /^采购单号回填-待下发-.+\.xlsx$/u.test(file));
  assert.equal(receiptFiles.length, 8);
  assert.equal(backfillFiles.length, 8);
  for (const file of receiptFiles) {
    const workbook = await readWorkbook(path.join(files, file));
    const sheet = workbook.worksheets[0];
    assert.equal(workbook.worksheets.length, 1);
    assert.deepEqual(['发货单号', 'SKU', '采购单号', '实收数量', '次品数量', '次品原因']
      .map((_, index) => sheet!.getCell(1, index + 1).text), ['发货单号', 'SKU', '采购单号', '实收数量', '次品数量', '次品原因']);
    assert.equal(sheet!.rowCount, 2);
  }
  for (const file of backfillFiles) {
    const workbook = await readWorkbook(path.join(files, file));
    assert.ok(workbook.worksheets.length > 0);
    assert.ok(workbook.worksheets.some(sheet => {
      for (let row = 1; row <= Math.min(sheet.rowCount, 8); row += 1) {
        for (let column = 1; column <= sheet.columnCount; column += 1) {
          if (sheet.getCell(row, column).text.trim() === '采购单号') return true;
        }
      }
      return false;
    }), `${file} 缺少采购单号表头`);
  }
  const packagesDirectory = path.join(files, '各采购员资料');
  const packageNames = (await readdir(packagesDirectory)).filter(file => file.endsWith('.zip'));
  assert.equal(packageNames.length, 8);
  for (const packageName of packageNames) {
    const archive = await JSZip.loadAsync(await readFile(path.join(packagesDirectory, packageName)));
    const contents = Object.values(archive.files).filter(file => !file.dir);
    const purchaserName = packageName.replace(/^采购员测试资料-/u, '').replace(/\.zip$/u, '');
    const workbookNames = [`采购单号回填-待下发-${purchaserName}.xlsx`, `收货登记-${purchaserName}.xlsx`];
    const screenshotNames = ['模拟聊天截图-1.png', '模拟聊天截图-2.png'];
    assert.deepEqual(contents.map(file => file.name).sort(),
      [...workbookNames, ...screenshotNames, '测试账号.xlsx', '测试步骤.txt'].sort());
    for (const name of workbookNames) {
      assert.deepEqual(await archive.file(name)!.async('nodebuffer'), await readFile(path.join(files, name)));
    }
    const personalWorkbookFile = archive.file('测试账号.xlsx');
    assert.ok(personalWorkbookFile);
    const personalWorkbook = await readWorkbookBuffer(await personalWorkbookFile.async('nodebuffer'));
    const personalAccountRow = [1, 2, 3, 4].map(column => personalWorkbook.worksheets[0]!.getCell(2, column).text);
    assert.deepEqual(personalAccountRow, accountRows.find(row => row[0] === purchaserName));
    const guide = await archive.file('测试步骤.txt')!.async('string');
    assert.ok(guide.includes(personalAccountRow[1]!) && guide.includes(origin));
    assert.ok(accountRows.every(row => row[0] === purchaserName || !guide.includes(row[1]!)));
    for (const name of screenshotNames) {
      const image = await archive.file(name)!.async('nodebuffer');
      assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.ok(image.length < 5 * 1024 * 1024);
    }
  }
  console.log(JSON.stringify({账号工作簿账号: accountRows.length, 采购单号回填文件: backfillFiles.length,
    收货登记文件: receiptFiles.length, 采购员个人资料包: packageNames.length}));

  if (process.argv.includes('--exercise-system-receipt-excel')) {
    const buyers = (await srmDb.query(`SELECT u.id AS buyer_id,u.display_name AS buyer_name,
        su.id AS supplier_user_id,s.id AS supplier_id,o.id AS order_id,
        o.execution->>'sku' AS sku,o.purchase_no AS purchase_no,o.effective_quantity AS effective_quantity
      FROM suppliers s JOIN app_users u ON u.id=s.buyer_id
      JOIN app_users su ON su.supplier_id=s.id AND su.role='supplier' AND su.active
      JOIN orders o ON o.supplier_id=s.id AND o.execution->>'sku'='SRM-DEMO-03'
      WHERE s.id ~ $1 ORDER BY s.id`, [`^${batch}-supplier-[1-8]$`])).rows;
    assert.equal(buyers.length, 8);
    for (const buyer of buyers) {
      const known = (await srmDb.query(`SELECT sh.shipment_no,sh.quantity::text AS quantity,
          COALESCE(sum(g.quantity) FILTER(WHERE g.kind='receipt'),0)::text AS received
        FROM shipments sh LEFT JOIN goods_records g ON g.shipment_id=sh.id
        WHERE sh.order_id=$1 GROUP BY sh.id ORDER BY sh.created_at,sh.id LIMIT 1`, [buyer.order_id])).rows[0];
      let shipmentNo = known?.shipment_no as string | undefined;
      if (!shipmentNo) {
        const shipped = await requestApi<{shipmentNo: string}>('/api/shipments/batch', 'POST', buyer.supplier_user_id, 'password', {
          shippedOn: status.serverDate,
          note: '演示测试收货导入',
          requestKey: randomUUID(),
          items: [{
            orderId: buyer.order_id,
            quantity: '5',
            nextShipmentDate: '2026-12-28',
            singleSilverWeight: '2',
            totalSilverWeight: '10',
            stoneWeight: '0',
            note: '演示测试收货导入',
          }],
        });
        shipmentNo = shipped.shipmentNo;
      }
      const current = (await srmDb.query(`SELECT sh.quantity::text AS quantity,
          COALESCE(sum(g.quantity) FILTER(WHERE g.kind='receipt'),0)::text AS received
        FROM shipments sh LEFT JOIN goods_records g ON g.shipment_id=sh.id
        WHERE sh.shipment_no=$1 GROUP BY sh.id`, [shipmentNo])).rows[0]!;
      const available = Number(current.quantity) - Number(current.received);
      assert.ok(available >= 1, `${buyer.buyer_name} 没有可收货测试数量`);

      const downloadResponse = await fetch(`${origin}/api/goods/template`, {
        headers: {Cookie: await userCookie(buyer.buyer_id, 'feishu')},
      });
      assert.ok(downloadResponse.ok, `${buyer.buyer_name} 无法从正式入口下载收货模板`);
      assert.match(downloadResponse.headers.get('content-type') ?? '', /spreadsheetml\.sheet/);
      const sourceTemplate = Buffer.from(await downloadResponse.arrayBuffer());
      const first = new ExcelJS.Workbook();
      await first.xlsx.load(sourceTemplate as never);
      assert.deepEqual(['发货单号', 'SKU', '采购单号', '实收数量', '次品数量', '次品原因']
        .map((_, index) => first.worksheets[0]!.getCell(1, index + 1).text),
      ['发货单号', 'SKU', '采购单号', '实收数量', '次品数量', '次品原因']);
      if (Number(current.received) === 0) {
        first.worksheets[0]!.addRow([shipmentNo, buyer.sku, buyer.purchase_no, '3', '0', '']);
        const uploadFile = Buffer.from(await first.xlsx.writeBuffer());
        const encoded = uploadFile.toString('base64');
        const preview = await requestApi<{items: Array<{shipmentNo: string; sku: string; quantity: string}>}>(
          '/api/goods/receipt/preview', 'POST', buyer.buyer_id, 'feishu', {file: encoded},
        );
        assert.equal(preview.items.length, 1);
        assert.equal(preview.items[0]?.shipmentNo, shipmentNo);
        await requestApi('/api/goods/receipt/commit', 'POST', buyer.buyer_id, 'feishu', {file: encoded});
      }

      const readyToUpload = new ExcelJS.Workbook();
      await readyToUpload.xlsx.load(sourceTemplate as never);
      readyToUpload.worksheets[0]!.addRow([shipmentNo, buyer.sku, buyer.purchase_no, '1', '0', '']);
      await readyToUpload.xlsx.writeFile(path.join(files, `收货登记-${buyer.buyer_name}.xlsx`));
      console.log(`${buyer.buyer_name} 从正式入口下载模板并导入成功，保留1件待收测试Excel`);
    }
  }

  if (process.argv.includes('--confirm-supplier-scenario')) {
    const loginPassword = process.env.SRM_TEST_BATCH_PASSWORD;
    assert.ok(loginPassword, '请先提供本批演示账号密码');
    const testAccounts = (await srmDb.query(`SELECT u.username,u.id AS user_id,o.id AS order_id,n.id AS notice_id,
        n.confirmation_method,n.confirmed_at
      FROM app_users u JOIN orders o ON o.supplier_id=u.supplier_id
      JOIN contract_notices n ON n.order_id=o.id
      WHERE u.id ~ $1 AND o.execution->>'sku'='SRM-DEMO-05' ORDER BY u.username`,
    [`^${batch}-user-[1-8]$`])).rows;
    assert.equal(testAccounts.length, 8);
    for (const account of testAccounts) {
      if (account.confirmed_at) {
        assert.equal(account.confirmation_method, 'supplier');
        continue;
      }
      const loginResponse: Response = await fetch(`${origin}/api/auth/login`, {
        method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'},
        body: JSON.stringify({username: account.username, password: loginPassword}),
      });
      assert.ok(loginResponse.ok, `${account.username} 登录失败（${loginResponse.status}）`);
      const cookie = loginResponse.headers.getSetCookie().find(value => value.startsWith('session='))?.split(';', 1)[0];
      assert.ok(cookie, `${account.username} 登录回执缺少会话`);
      const headers = {Cookie: cookie};
      try {
        const confirmation = await fetch(`${origin}/api/contract-notices/${encodeURIComponent(account.notice_id)}/confirm`, {
          method: 'POST', headers: {...headers, Origin: origin},
        });
        assert.ok(confirmation.ok, `${account.username} 变更确认失败（${confirmation.status}）：${await confirmation.text()}`);
        const result = (await srmDb.query('SELECT confirmation_method FROM contract_notices WHERE id=$1 AND confirmed_at IS NOT NULL', [account.notice_id])).rows[0];
        assert.equal(result?.confirmation_method, 'supplier');
      } finally {
        await fetch(`${origin}/api/auth/logout`, {method: 'POST', headers: {...headers, Origin: origin}});
      }
      console.log(`${account.username} 已从正式入口确认演示变更`);
    }
  }

  const scenarios = (await srmDb.query(`SELECT u.display_name AS "采购员", s.name AS "测试供应商",
    o.execution->>'sku' AS "SKU", o.purchase_no AS "采购单号", o.status AS "订单状态", n.id AS notice_id,
    n.buyer_confirmed_at IS NOT NULL AS "采购已确认并通知", n.confirmed_at IS NOT NULL AS "供应商阶段已确认",
    n.confirmation_method AS "确认方式", n.changes AS notice_changes,
    (SELECT count(*)::int FROM contract_notice_evidence ev WHERE ev.notice_id=n.id) AS "聊天截图数",
    sh.shipment_no AS "发货单号", sh.quantity AS "发货数量",
    (SELECT count(*)::int FROM goods_records g WHERE g.shipment_id=sh.id AND g.kind='receipt') AS "收货记录数",
    (SELECT coalesce(sum(g.quantity),0)::text FROM goods_records g WHERE g.shipment_id=sh.id AND g.kind='receipt') AS "实收合格数量"
   FROM orders o JOIN suppliers s ON s.id=o.supplier_id JOIN app_users u ON u.id=s.buyer_id
   LEFT JOIN LATERAL (SELECT * FROM contract_notices n WHERE n.order_id=o.id ORDER BY seq DESC LIMIT 1) n ON true
   LEFT JOIN LATERAL (SELECT * FROM shipments sh WHERE sh.order_id=o.id ORDER BY created_at LIMIT 1) sh ON true
   WHERE s.id ~ $1 ORDER BY s.id, o.execution->>'sku'`, [`^${batch}-supplier-[1-8]$`])).rows;
  assert.equal(scenarios.length, 48);
  console.table(scenarios.map(({notice_id: _noticeId, notice_changes: _changes, ...row}) => row));
  const published = scenarios.filter(row => row.订单状态 === 'published');
  assert.equal(published.length, 40);
  assert.equal(scenarios.filter(row => row.订单状态 !== 'published').length, 8);
  assert.equal(scenarios.filter(row => row.SKU === 'SRM-DEMO-06' && row.采购单号 === null).length, 8);
  assert.equal(scenarios.filter(row => row['采购已确认并通知']).length, 32);
  assert.equal(scenarios.filter(row => row.供应商阶段已确认).length, 24);
  assert.equal(scenarios.filter(row => row.确认方式 === 'supplier').length, 16);
  assert.equal(scenarios.filter(row => row.确认方式 === 'buyer_proxy').length, 8);
  assert.equal(scenarios.filter(row => row.聊天截图数 === 2).length, 8);
  const pasteScenarios = scenarios.filter(row => row.SKU === 'SRM-DEMO-02' && row.采购已确认并通知 && !row.供应商阶段已确认);
  assert.equal(pasteScenarios.length, 8);
  for (const row of pasteScenarios) {
    assert.ok(row.notice_changes.some((change: {before: string; after: string}) =>
      /^60(?:\.0+)?\s*件?$/u.test(String(change.before)) && /^66(?:\.0+)?\s*件?$/u.test(String(change.after))),
    `${row.采购单号}的变更数量与模拟聊天截图不符：${JSON.stringify(row.notice_changes)}`);
    const archive = await JSZip.loadAsync(await readFile(path.join(packagesDirectory, `采购员测试资料-${row.采购员}.zip`)));
    assert.ok((await archive.file('测试步骤.txt')!.async('string')).includes(row.采购单号));
  }
  assert.equal(scenarios.filter(row => row.发货单号).length, 16);
  assert.equal(scenarios.filter(row => Number(row.收货记录数) > 0).length, 16);
  assert.equal(scenarios.reduce((quantity, row) => quantity + Number(row.实收合格数量), 0), 88);
  if (process.argv.includes('--supplier-login')) {
    const accounts = (await srmDb.query(`SELECT u.username, u.supplier_id, u.all_suppliers, s.buyer_id,
      ARRAY(SELECT id FROM orders o WHERE o.supplier_id=u.supplier_id AND o.status='published' ORDER BY id) AS order_ids,
      (SELECT id FROM orders o WHERE o.supplier_id<>u.supplier_id AND o.supplier_id ~ $2 AND o.status='published' ORDER BY id LIMIT 1) AS other_order_id
     FROM app_users u JOIN suppliers s ON s.id=u.supplier_id
     WHERE u.id ~ $1 AND u.role='supplier' AND u.active ORDER BY u.id`,
    [`^${batch}-user-[1-8]$`, `^${batch}-supplier-[1-8]$`])).rows;
    assert.equal(accounts.length, 8);
    const loginPassword = process.env.SRM_TEST_BATCH_PASSWORD;
    assert.ok(loginPassword, '请先提供本批演示账号密码');

    for (const account of accounts) {
      assert.ok(!account.all_suppliers && account.other_order_id);
      const loginResponse: Response = await fetch(`${origin}/api/auth/login`, {
        method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'},
        body: JSON.stringify({username: account.username, password: loginPassword}),
      });
      assert.ok(loginResponse.ok, `${account.username} 登录失败（${loginResponse.status}）`);
      const cookie = loginResponse.headers.getSetCookie().find(value => value.startsWith('session='))?.split(';', 1)[0];
      assert.ok(cookie, `${account.username} 登录回执缺少会话`);
      const headers = {Cookie: cookie};
      try {
        const [ordersReply, otherReply, noticesReply] = await Promise.all([
          fetch(`${origin}/api/orders?paged=1&pageSize=100`, {headers}),
          fetch(`${origin}/api/orders/${encodeURIComponent(account.other_order_id)}`, {headers}),
          fetch(`${origin}/api/contract-notices?q=SRM-DEMO`, {headers}),
        ]);
        assert.ok(ordersReply.ok && noticesReply.ok);
        assert.equal(otherReply.status, 404);
        const orders = await ordersReply.json();
        assert.equal(orders.total, 5);
        assert.deepEqual(orders.items.map((row: {id: string}) => row.id).sort(), account.order_ids);
        const notices = await noticesReply.json();
        let evidenceCount = 0;
        for (const notice of notices.items) {
          for (const evidence of notice.evidence) {
            const image = await fetch(`${origin}/api/contract-notices/${encodeURIComponent(notice.id)}/evidence/${encodeURIComponent(evidence.id)}`, {headers});
            assert.ok(image.ok && image.headers.get('Content-Type')?.startsWith('image/'));
            assert.ok((await image.arrayBuffer()).byteLength > 0);
            evidenceCount += 1;
          }
        }
        assert.equal(evidenceCount, 2);
        assert.equal(notices.total, 4);
        console.log(`${account.username} 登录成功，可见 ${orders.items.length} 条专属订单，${notices.total} 条变更，${evidenceCount} 张截图`);
        const buyer = (await srmDb.query('SELECT display_name FROM app_users WHERE id=$1 AND active', [account.buyer_id])).rows[0];
        assert.ok(buyer, `${account.username} 未关联有效采购员`);
        const buyerOrders = await requestApi<{items: Array<{id: string; sku: string}>; total: number}>(
          '/api/orders?paged=1&pageSize=100', 'GET', account.buyer_id, 'feishu',
        );
        const buyerDemoOrders = buyerOrders.items.filter(row => row.sku.startsWith('SRM-DEMO-'));
        assert.equal(buyerDemoOrders.length, 6);
        assert.equal(buyerDemoOrders.filter(row => row.sku === 'SRM-DEMO-06').length, 1);
        const backfillFile = path.join(files, `采购单号回填-待下发-${buyer.display_name}.xlsx`);
        const pendingWorkbook = await readFile(backfillFile);
        const backfillPreview = await requestApi<{updateCount: number; errorCount: number}>(
          '/api/orders/purchase-number/import/preview', 'POST', account.buyer_id, 'feishu', {
            file: Buffer.from(pendingWorkbook).toString('base64'),
          },
        );
        assert.equal(backfillPreview.updateCount, 1);
        assert.equal(backfillPreview.errorCount, 0);
        console.log(`${buyer.display_name} 可见6笔演示订单，待下发采购单号Excel校验通过`);
      } finally {
        await fetch(`${origin}/api/auth/logout`, {method: 'POST', headers: {...headers, Origin: origin}});
      }
    }
  }
} finally {
  await Promise.all([srmDb.end(), pcmDb.end()]);
}
