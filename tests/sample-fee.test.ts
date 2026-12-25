import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { fixture, headers } from './helpers.js';
import { login, seedUsers } from './fixtures.js';
import { digest, event, signed, value } from './events.js';

test('SRM 接收尚达 PCM 样品费，兼容历史无样品费快照，支持筛选排序、自建编辑、来源变更与导出', async () => {
 const f = await fixture();
 try {
  await seedUsers(f.db);
  const buyerCookie = await login(f.app, 'buyer');
  const supplierCookie = await login(f.app, 'supplier');
  const otherSupplierCookie = await login(f.app, 'supplier2');

  // 1. 推送带样品费的新版本合同快照
  const eWithSample = event('evt-sample-1', 1, '10', '供应商合同-银');
  eWithSample.合同永久编号 = 'contract-sample-1';
  eWithSample.合同快照 = {
   ...eWithSample.合同快照,
   合同永久编号: 'contract-sample-1',
   合同显示编号: 'HT-SAMPLE-1',
   明细永久编号: 'contract-sample-1-line',
   SKU: 'SKU-SF-01',
   样品费: value('88.5'),
  };
  eWithSample.内容摘要 = digest(eWithSample.合同快照);
  const push1 = await f.app.inject({
   method: 'POST',
   url: '/api/integrations/aibj/contract-events',
   headers: signed(f.config, eWithSample),
   payload: eWithSample,
  });
  assert.equal(push1.statusCode, 200);

  // 2. 推送不含样品费字段的历史兼容快照
  const eLegacy = event('evt-sample-legacy', 1, '20', '金货');
  eLegacy.合同永久编号 = 'contract-sample-legacy';
  eLegacy.合同快照 = {
   ...eLegacy.合同快照,
   合同永久编号: 'contract-sample-legacy',
   合同显示编号: 'HT-SAMPLE-2',
   明细永久编号: 'contract-sample-legacy-line',
   SKU: 'SKU-SF-02',
  };
  delete (eLegacy.合同快照 as Record<string, unknown>).样品费;
  eLegacy.内容摘要 = digest(eLegacy.合同快照);
  const push2 = await f.app.inject({
   method: 'POST',
   url: '/api/integrations/aibj/contract-events',
   headers: signed(f.config, eLegacy),
   payload: eLegacy,
  });
  assert.equal(push2.statusCode, 200);

  // 3. 采购员自建带样品费订单并修改样品费
  const createManual = await f.app.inject({
   method: 'POST',
   url: '/api/orders',
   headers: headers(buyerCookie),
   payload: {
    number: 'PO-MANUAL-SF',
    category: '非银',
    orderType: '样品',
    supplierId: 'supplier',
    sku: 'SKU-SF-MANUAL',
    quantity: '5',
    laborFee: '12',
    versionFee: '0',
    sampleFee: '30',
   },
  });
  assert.equal(createManual.statusCode, 200);
  const manualId = createManual.json().id as string;

  const updateManual = await f.app.inject({
   method: 'PATCH',
   url: `/api/orders/${manualId}`,
   headers: headers(buyerCookie),
   payload: { sampleFee: '45.5' },
  });
  assert.equal(updateManual.statusCode, 200);

  // 4. 列表按样品费排序与数字筛选
  const listRes = await f.app.inject({
   method: 'GET',
   url: '/api/orders?sort=sampleFee:desc',
   headers: headers(buyerCookie),
  });
  assert.equal(listRes.statusCode, 200);
  const orders = listRes.json() as Array<{ id: string; sku: string; sampleFee?: string }>;
  assert.deepEqual(orders.map((o) => [o.sku, o.sampleFee ?? '']), [
   ['SKU-SF-01', '88.5'],
   ['SKU-SF-MANUAL', '45.5'],
   ['SKU-SF-02', ''],
  ]);

  const filterParam = encodeURIComponent(JSON.stringify([{ field: 'sampleFee', operator: 'greaterOrEqual', values: ['50'] }]));
  const filteredRes = await f.app.inject({
   method: 'GET',
   url: `/api/orders?filters=${filterParam}`,
   headers: headers(buyerCookie),
  });
  assert.equal(filteredRes.statusCode, 200);
  const filtered = filteredRes.json() as Array<{ sku: string; sampleFee?: string }>;
  assert.deepEqual(filtered.map((o) => o.sku), ['SKU-SF-01']);

  // 5. 发布带样品费的订单后，对应供应商可见样品费、其他供应商隔离
  const withSampleOrder = orders.find((o) => o.sku === 'SKU-SF-01')!;
  const publishRes = await f.app.inject({
   method: 'POST',
   url: `/api/orders/${withSampleOrder.id}/publish`,
   headers: headers(buyerCookie),
   payload: { purchaseNo: 'PO-SF-01' },
  });
  assert.equal(publishRes.statusCode, 200);

  const supplierDetail = await f.app.inject({
   method: 'GET',
   url: `/api/orders/${withSampleOrder.id}`,
   headers: headers(supplierCookie),
  });
  assert.equal(supplierDetail.statusCode, 200);
  assert.equal(supplierDetail.json().sampleFee, '88.5');

  const otherDetail = await f.app.inject({
   method: 'GET',
   url: `/api/orders/${withSampleOrder.id}`,
   headers: headers(otherSupplierCookie),
  });
  assert.equal(otherDetail.statusCode, 404);

  // 6. 采购员导出 Excel 包含样品费列，有值导出值、无值留空
  const exportRes = await f.app.inject({
   method: 'GET',
   url: '/api/orders/export?fields=sku,versionFee,sampleFee&sort=sampleFee:desc',
   headers: headers(buyerCookie),
  });
  assert.equal(exportRes.statusCode, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(exportRes.rawPayload as never);
  const sheet = wb.getWorksheet('采购订单')!;
  assert.deepEqual((sheet.getRow(1).values as unknown[]).slice(1), ['SKU', '版费', '样品费']);
  assert.deepEqual((sheet.getRow(2).values as unknown[]).slice(1), ['SKU-SF-01', '0', '88.5']);
  assert.deepEqual((sheet.getRow(3).values as unknown[]).slice(1), ['SKU-SF-MANUAL', '0', '45.5']);
  assert.deepEqual((sheet.getRow(4).values as unknown[]).slice(1), ['SKU-SF-02', '', '']);

  // 7. 尚达 PCM 正式重发样品费变更，立即更新订单并生成记录
  const eUpdated = event('evt-sample-2', 2, '10', '供应商合同-银');
  eUpdated.合同永久编号 = 'contract-sample-1';
  eUpdated.合同快照 = {
   ...eWithSample.合同快照,
   样品费: value('120'),
   最近相关导出批次: 'batch-sample-fee-reissue',
  };
  eUpdated.内容摘要 = digest(eUpdated.合同快照);
  const pushUpdate = await f.app.inject({
   method: 'POST',
   url: '/api/integrations/aibj/contract-events',
   headers: signed(f.config, eUpdated),
   payload: eUpdated,
  });
  assert.equal(pushUpdate.statusCode, 200);

  const refreshed = await f.app.inject({url: `/api/orders/${withSampleOrder.id}`, headers: headers(supplierCookie)});
  assert.equal(refreshed.json().sampleFee, '120');
  const notices = await f.app.inject({url: '/api/contract-notices', headers: headers(supplierCookie)});
  const notice = notices.json().items.find((item: {orderId: string}) => item.orderId === withSampleOrder.id);
  assert.equal(notice.confirmedAt, null);
  assert.deepEqual(notice.changes.find((item: {label: string}) => item.label === '样品费'), {label: '样品费', before: '88.5', after: '120'});
 } finally {
  await f.close();
 }
});
