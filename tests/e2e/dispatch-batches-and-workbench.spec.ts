import {test,expect} from './e2e-test';
import {randomUUID,randomBytes} from 'node:crypto';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {loadLocalConfig} from '../../scripts/local-config.js';
import {Database} from '../../server/db.js';
import {createUser} from '../../server/auth.js';
import {createSupplierDispatchBatches} from '../../server/dispatch-batches.js';

const SHOT_DIR=path.resolve('test-results/dispatch-workbench-verify/shots');

test('供应商下发批次列表、附件命名与右键菜单清理 + 独立发货工作台（级联搜索、多行录入、草稿箱、写入发货记录）',async({page})=>{
 test.setTimeout(120_000);
 await mkdir(SHOT_DIR,{recursive:true});
 const config=loadLocalConfig();
 if(config.env!=='development'||config.dataScope!=='隔离测试'){
  throw new Error('仅在本机开发隔离库执行浏览器验收');
 }
 const db=new Database(config.databaseUrl);
 const tag=randomUUID().slice(0,8);
 const supplierId=`e2e-sup-${tag}`;
 const supplierName=`验收珠宝${tag}`;
 const username=`e2e-sup-user-${tag}`;
 const password=randomBytes(18).toString('base64url');
 const orderId1=`e2e-ord-1-${tag}`;
 const orderId2=`e2e-ord-2-${tag}`;
 const orderId3=`e2e-ord-3-${tag}`;
 const po1=`PO-E2E-${tag}-1`;
 const po2=`PO-E2E-${tag}-2`;
 let userId='';
 const createdBatchIds:string[]=[];

 try{
  const buyerRow=(await db.query("SELECT id FROM app_users WHERE role IN ('superadmin','admin','buyer') AND active ORDER BY role='buyer' DESC LIMIT 1")).rows[0];
  const actorId=buyerRow?.id??null;
  await db.query(
   `INSERT INTO suppliers(id,source_id,name,buyer_id,active) VALUES($1,$2,$3,$4,true)`,
   [supplierId,`src-${supplierId}`,supplierName,actorId]
  );
  userId=await createUser(db,{username,password,name:'验收文员',role:'supplier',supplierId});

  const insertOrder=async(id:string,po:string,sku:string,contractType:string,qtyVal:string)=>{
   await db.query(
    `INSERT INTO orders(
      id,source_id,display_no,purchase_no,order_source,supplier_id,source_supplier_id,source_buyer_union_id,
      source_seq,source_snapshot,execution,source_quantity,effective_quantity,status,purchase_date,published_at,warnings,data_scope
     ) VALUES($1,$2,$3,$3,'manual',$4,$5,'',0,'{}'::jsonb,$6,$7,$7,'published',current_date,now(),'[]'::jsonb,$8)`,
    [
     id,`manual:${id}`,po,supplierId,`src-${supplierId}`,
     JSON.stringify({contractType,sku,orderType:'大货',unit:'件',material:contractType==='金货'?'14K金':'S925银',singleSilverWeight:'2.5',laborFee:'10',versionFee:'0',dueDate:'2026-12-30'}),
     qtyVal,config.dataScope
    ]
   );
  };
  await insertOrder(orderId1,po1,`SKU-E2E-${tag}-A`,'供应商合同-银','20');
  await insertOrder(orderId2,po1,`SKU-E2E-${tag}-B`,'供应商合同-银','15');
  await insertOrder(orderId3,po2,`SKU-E2E-${tag}-G`,'金货','10');

  const batches=await createSupplierDispatchBatches(db,config,actorId??userId,[orderId1,orderId2,orderId3],new Date());
  for(const b of batches)createdBatchIds.push(b.id);
  expect(batches.length).toBe(2); // 银(2款合并) + 金货(1款)

  // Desktop viewport
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/orders');

  // Login as supplier
  await page.getByRole('textbox',{name:'公司分配的账号'}).fill(username);
  await page.getByLabel('密码',{exact:true}).fill(password);
  await page.getByRole('button',{name:'登录系统'}).click();

  // Navigate to 我的订单
  await page.getByRole('link',{name:'我的订单'}).click();
  await expect(page).toHaveURL(/\/orders/);

  // Verify sidebar has 发货工作台 directly under 发货记录
  const navLinks=await page.locator('aside.sidebar nav a.nav-item').allInnerTexts();
  const shipIdx=navLinks.findIndex(t=>t.includes('发货记录'));
  const wbIdx=navLinks.findIndex(t=>t.includes('发货工作台'));
  expect(shipIdx).toBeGreaterThan(-1);
  expect(wbIdx).toBe(shipIdx+1);

  // Verify supplier /orders displays dispatch batches (not order details)
  await expect(page.getByText('采购下发批次',{exact:true})).toHaveCount(0);
  await expect(page.getByText('交期预警')).toHaveCount(0);
  const batchTable=page.locator('table.dispatch-batch-table');
  await expect(batchTable.getByRole('columnheader',{name:'包含采购单号'})).toHaveCount(0);
  await expect(batchTable.getByRole('columnheader',{name:'包含款数'})).toHaveCount(0);
  await expect(batchTable.getByRole('columnheader',{name:'采购总数量'})).toHaveCount(0);
  await expect(batchTable.locator('tbody .table-sub')).toHaveCount(0);
  const attachLinks=page.locator('a.dispatch-excel-attachment');
  await expect(attachLinks).toHaveCount(2,{timeout:20000});
  await expect(attachLinks.first()).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  await expect(attachLinks.first().locator('.dispatch-excel-size')).toHaveCount(0);
  await expect(attachLinks.first()).toHaveText('');
  const fileNames=batchTable.locator('tbody [data-record-field="fileName"]');
  await expect(fileNames).toHaveCount(0);
  await expect(batchTable.getByRole('columnheader',{name:/文件名|品类|下发批次/})).toHaveCount(0);
  await expect(batchTable.getByRole('columnheader',{name:/采购单号/})).toBeVisible();
  await page.screenshot({path:path.join(SHOT_DIR,'dispatch-batches-desktop.png')});

  // Verify clicking attachment downloads valid xlsx with matching filename
  const [download]=await Promise.all([
   page.waitForEvent('download'),
   attachLinks.first().click()
  ]);
  expect(download.suggestedFilename()).toMatch(new RegExp(`^${supplierName}-(${po1}|${po2})-\\d{8}\\.xlsx$`));
  const batchSearch=page.getByRole('searchbox',{name:'搜索采购订单'});
  await batchSearch.fill(po1);
  await expect(attachLinks).toHaveCount(1,{timeout:20000});
  await expect(batchTable.getByText(po1,{exact:true})).toBeVisible();
  await batchSearch.fill('');
  await expect(attachLinks).toHaveCount(2,{timeout:20000});

  for(const width of [1440,320]){
   await page.setViewportSize({width,height:900});
   const filters=page.locator('[aria-label="下载状态筛选"]');
   await filters.getByText('已下载',{exact:true}).click();
   await expect(attachLinks).toHaveCount(1,{timeout:20000});
   await expect(batchTable.getByText('已下载',{exact:true})).toHaveCount(1);
   await filters.getByText('全部',{exact:true}).click();
   await expect(attachLinks).toHaveCount(2,{timeout:20000});
  }
  await page.setViewportSize({width:1440,height:900});

  // Right-click on first batch row: verify Figure 2's 4 items are ABSENT!
  const firstRow=page.locator('table.dispatch-batch-table tbody tr').first();
  await firstRow.click({button:'right'});
  const menu=page.getByRole('menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem',{name:'下载附件 Excel'})).toBeVisible();
  await expect(menu.getByRole('menuitem',{name:'查看包含订单'})).toBeVisible();
  await expect(menu.getByText('登记发货')).toHaveCount(0);
  await expect(menu.getByText('处理协商')).toHaveCount(0);
  await expect(menu.getByText('批量合并发货')).toHaveCount(0);
  await expect(menu.getByText('导出 Excel')).toHaveCount(0);
  await page.screenshot({path:path.join(SHOT_DIR,'dispatch-batches-contextmenu.png')});

  // Open 查看包含订单 modal
  await menu.getByRole('menuitem',{name:'查看包含订单'}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button',{name:'关闭',exact:true}).click();

  // Narrow 320px screenshot of dispatch batches
  await page.setViewportSize({width:320,height:720});
  await expect(page.locator('a.dispatch-excel-attachment').first()).toBeVisible();
  await page.screenshot({path:path.join(SHOT_DIR,'dispatch-batches-320.png')});

  // Verify 发货记录 menu has ONLY 导出 Excel (NO shipment creation entries & NO 刷新!)
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('link',{name:'发货记录'}).click();
  await expect(page).toHaveURL(/\/shipments/);
  await page.getByRole('button',{name:'菜单'}).click();
  const shipMenu=page.getByRole('menu');
  await expect(shipMenu).toBeVisible();
  await expect(shipMenu.getByRole('menuitem',{name:/导出 Excel/})).toBeVisible();
  await expect(shipMenu.getByText('刷新')).toHaveCount(0);
  await expect(shipMenu.getByText('前往发货工作台')).toHaveCount(0);
  await expect(shipMenu.getByText('批量合并发货')).toHaveCount(0);
  await expect(shipMenu.getByText('单笔新建出货单')).toHaveCount(0);
  await page.screenshot({path:path.join(SHOT_DIR,'shipments-menu-desktop.png')});
  await page.keyboard.press('Escape');

  // Verify 变更记录 also has NO 刷新 button
  await page.getByRole('link',{name:'变更记录'}).click();
  await expect(page).toHaveURL(/\/changes/);
  await expect(page.getByRole('button',{name:'刷新'})).toHaveCount(0);

  // Switch to 发货工作台
  await page.getByRole('link',{name:'发货工作台'}).click();
  await expect(page).toHaveURL(/\/shipment-workbench/);
  // Verify NO 草稿箱 tab, NO 草稿名称, NO 刷新按钮, NO native date input, and ONLY ONE submit CTA
  await expect(page.getByRole('tab',{name:/草稿箱/})).toHaveCount(0);
  await expect(page.getByText('草稿名称')).toHaveCount(0);
  await expect(page.getByRole('button',{name:/刷新/})).toHaveCount(0);
  await expect(page.locator('input[type="date"]')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'核对发货明细'})).toHaveCount(1);

  await expect(page.getByRole('button',{name:'选择默认发货日期'})).toHaveCount(0);

  await page.getByRole('button',{name:'选择第 1 行发货日期'}).click();
  const rowCal=page.getByRole('dialog',{name:'选择第 1 行发货日期'});
  await expect(rowCal).toBeVisible();
  expect(await rowCal.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
  await page.screenshot({path:path.join(SHOT_DIR,'shipment-workbench-date-row.png')});
  await page.keyboard.press('Escape');
  await expect(rowCal).toHaveCount(0);

  await page.route('**/api/shipments/open-orders**',async route=>{
   const response=await route.fetch();
   const data=await response.json();
   const image='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2248%22 height=%2248%22%3E%3Ccircle cx=%2224%22 cy=%2224%22 r=%2215%22 fill=%22gold%22/%3E%3C/svg%3E';
   await route.fulfill({response,json:{...data,orders:data.orders.map((order:{id:string})=>order.id===orderId1?{...order,productImageUrl:image}:order)}});
  });
  await page.reload();
  await page.getByRole('button',{name:'第 1 行选择采购单号与 SKU'}).click();
  const picker=page.getByRole('dialog',{name:'选择采购单号与 SKU'});
  await expect(picker).toBeVisible();
  await picker.getByRole('searchbox',{name:'搜索采购单号、SKU、供应商'}).fill(po1);
  await picker.getByRole('button',{name:new RegExp(po1)}).click();
  const pickerThumb=picker.locator('[data-business-image]').first();
  await pickerThumb.hover({timeout:8000});
  const pickerPreview=picker.locator('[data-image-hover-preview]');
  await expect(pickerPreview).toBeVisible();
  await expect(pickerPreview).toHaveCSS('pointer-events','none');
  await expect(pickerPreview.locator('img')).toHaveCSS('object-fit','contain');
  await expect(pickerPreview.locator('img')).toHaveAttribute('src',await pickerThumb.getAttribute('src')??'');
  await page.screenshot({path:path.join(SHOT_DIR,'shipment-picker-hover.png')});
  await picker.getByRole('searchbox',{name:'搜索 SKU、材质、款式'}).hover();
  await expect(pickerPreview).toHaveCount(0);
  for(const suffix of ['A','B']){
   const sku=`SKU-E2E-${tag}-${suffix}`;
   await picker.locator('.sw-picker-sku').getByText(sku,{exact:true}).click();
   await expect(picker.getByRole('checkbox',{name:`选择 ${sku}`})).toBeChecked();
  }
  await page.screenshot({path:path.join(SHOT_DIR,'shipment-workbench-sku-multi.png')});
  await picker.getByRole('button',{name:'确认选择'}).click();
  await expect(page.locator('[data-image-hover-preview]')).toHaveCount(0);
  const workbenchThumb=page.locator('td.sw-col-img [data-business-image]').first();
  await workbenchThumb.hover({timeout:8000});
  await expect(page.locator('[data-image-hover-preview]')).toBeVisible();
  await page.screenshot({path:path.join(SHOT_DIR,'shipment-workbench-hover.png')});
  await page.getByLabel('第 1 行本单出货数量').hover();
  await expect(page.locator('[data-image-hover-preview]')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'第 1 行选择采购单号与 SKU'})).toContainText(`SKU-E2E-${tag}-A`);
  await expect(page.getByRole('button',{name:'第 2 行选择采购单号与 SKU'})).toContainText(`SKU-E2E-${tag}-B`);
  await page.getByLabel('第 1 行本单出货数量').fill('6');
  await page.getByLabel('第 2 行本单出货数量').fill('5');
  const rowTotal=page.getByLabel('第 1 行总银重',{exact:true});
  await expect(rowTotal).toHaveValue('');
  await rowTotal.fill('111');
  const singleWeight=page.getByLabel('第 1 行单个银重',{exact:true});
  await singleWeight.fill('');
  await expect(rowTotal).toHaveValue('111');
  await singleWeight.fill('0');
  await expect(rowTotal).toHaveValue('111');
  await singleWeight.fill('2.5');

  await page.getByRole('button',{name:'第 3 行选择采购单号与 SKU'}).click();
  await picker.getByRole('searchbox',{name:'搜索采购单号、SKU、供应商'}).fill(po2);
  await picker.getByRole('button',{name:new RegExp(po2)}).click();
  await picker.locator('.sw-picker-sku').getByText(`SKU-E2E-${tag}-G`,{exact:true}).click();
  await expect(picker.getByRole('checkbox',{name:`选择 SKU-E2E-${tag}-G`})).toBeChecked();
  await picker.getByRole('button',{name:'确认选择'}).click();
  await expect(page.getByRole('button',{name:'第 3 行选择采购单号与 SKU'})).toContainText(`SKU-E2E-${tag}-G`);
  await page.getByLabel('第 3 行本单出货数量').fill('4');
  for(const input of await page.getByRole('textbox',{name:/行预计下次发货日期/}).all())await input.fill('2099-12-25');
  await page.getByLabel('整批送货备注（选填）').fill(`自动草稿备注-${tag}`);
  await page.screenshot({path:path.join(SHOT_DIR,'shipment-workbench-desktop.png')});

  // Leave page to 我的订单, reload browser, return to 发货工作台 -> verify all 3 rows preserved!
  await page.getByRole('link',{name:'我的订单'}).click();
  await expect(page).toHaveURL(/\/orders/);
  await page.reload();
  await page.getByRole('link',{name:'发货工作台'}).click();
  await expect(page).toHaveURL(/\/shipment-workbench/);
  await expect(page.getByLabel('第 1 行本单出货数量')).toHaveValue('6');
  await expect(rowTotal).toHaveValue('111');
  await expect(page.getByLabel('第 2 行本单出货数量')).toHaveValue('5');
  await expect(page.getByLabel('第 3 行本单出货数量')).toHaveValue('4');
  await expect(page.getByLabel('整批送货备注（选填）')).toHaveValue(`自动草稿备注-${tag}`);

  // Narrow 320px screenshot of shipment workbench
  await page.setViewportSize({width:320,height:720});
  await page.screenshot({path:path.join(SHOT_DIR,'shipment-workbench-320.png')});
  await rowTotal.scrollIntoViewIfNeeded();
  await expect(rowTotal).toBeInViewport();
  await expect(rowTotal).toHaveValue('111');
  await page.screenshot({path:path.join(SHOT_DIR,'shipment-workbench-weight-320.png')});
  await page.setViewportSize({width:1440,height:900});

  // Submit workbench rows to formal 发货记录
  await page.route('**/api/shipment-workbench/commit',async route=>{
   const body=route.request().postDataJSON();
   const row=body.items.find((item:{orderId:string})=>item.orderId===orderId1);
   expect(row.totalSilverWeight).toBe('111');
   await route.continue();
  });
  await page.getByRole('button',{name:'核对发货明细'}).click();
  await page.getByRole('button',{name:'确认发货',exact:true}).click();
  await expect(page.getByText('发货已正式写入发货记录')).toBeVisible();
  await expect(page.getByText('已成功写入 3 行发货记录')).toBeVisible();

  // Jump to 发货记录 and verify committed shipments appear
  await page.getByRole('button',{name:'前往发货记录'}).click();
  await expect(page).toHaveURL(/\/shipments/);
  await expect(page.getByText(`SKU-E2E-${tag}-A`)).toBeVisible();
  await expect(page.getByText(`SKU-E2E-${tag}-B`)).toBeVisible();
  await expect(page.getByText(`SKU-E2E-${tag}-G`)).toBeVisible();
  const shippedWeight=await db.query('SELECT total_silver_weight FROM shipments WHERE order_id=$1',[orderId1]);
  expect(Number(shippedWeight.rows[0]?.total_silver_weight)).toBe(111);

  // Return to 发货工作台 -> verify draft was cleared after commit!
  await page.getByRole('link',{name:'发货工作台'}).click();
  await expect(page.getByLabel('第 1 行本单出货数量')).toHaveValue('');
 }finally{
  await db.transaction(async c=>{
   await c.query('DELETE FROM shipment_workbench_drafts WHERE user_id=$1',[userId]);
   await c.query('DELETE FROM audit_logs WHERE actor_id=$1 OR supplier_id=$2',[userId,supplierId]);
   await c.query('DELETE FROM shipments WHERE supplier_id=$1',[supplierId]);
   await c.query('DELETE FROM shipment_batches WHERE supplier_id=$1',[supplierId]);
   if(createdBatchIds.length){
    await c.query('DELETE FROM supplier_dispatch_batches WHERE id=ANY($1::text[])',[createdBatchIds]);
   }
   await c.query('DELETE FROM orders WHERE supplier_id=$1',[supplierId]);
   await c.query('DELETE FROM sessions WHERE user_id=$1',[userId]);
   if(userId)await c.query('DELETE FROM app_users WHERE id=$1',[userId]);
   await c.query('DELETE FROM supplier_dispatch_days WHERE supplier_id=$1',[supplierId]);
   await c.query('DELETE FROM suppliers WHERE id=$1',[supplierId]);
  });
  await db.close();
 }
});
