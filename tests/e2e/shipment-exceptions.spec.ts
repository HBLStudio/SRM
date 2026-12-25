import {test,expect} from './e2e-test';
import {randomUUID,randomBytes} from 'node:crypto';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {loadLocalConfig} from '../../scripts/local-config.js';
import {Database} from '../../server/db.js';
import {createUser,sha} from '../../server/auth.js';

const SHOT_DIR=path.resolve('test-results/shipment-exceptions-verify/shots');

test('SKU 级超发审批与短缺结单（≤3件）全流程（桌面与 320px 窄屏）',async({page,browser})=>{
 await mkdir(SHOT_DIR,{recursive:true});
 const config=loadLocalConfig();
 if(config.env!=='development'||config.dataScope!=='隔离测试'){
  throw new Error('仅在本机开发隔离库执行浏览器验收');
 }
 const db=new Database(config.databaseUrl);
 const tag=randomUUID().slice(0,8);
 const supplierId=`e2e-ex-sup-${tag}`;
 const supplierName=`异常验收厂${tag}`;
 const username=`e2e-ex-user-${tag}`;
 const password=randomBytes(18).toString('base64url');
 const po=`PO-EX-${tag}`;
 const skuOverId=`e2e-ex-over-${tag}`;
 const skuShortId=`e2e-ex-short-${tag}`;
 const skuOpenId=`e2e-ex-open-${tag}`;
 const skuOverCode=`SKU-OVER-${tag}`;
 const skuShortCode=`SKU-SHORT-${tag}`;
 const skuOpenCode=`SKU-OPEN-${tag}`;
 let supplierUserId='';
 let buyerUserId='';
 let buyerToken='';
 const pageErrors:string[]=[];
 page.on('pageerror',e=>pageErrors.push(e.message));

 try{
  const buyerRow=(await db.query(
   "SELECT id FROM app_users WHERE role IN ('superadmin','admin','buyer') AND active ORDER BY (role='buyer') DESC, created_at ASC LIMIT 1"
  )).rows[0];
  if(!buyerRow)throw new Error('缺少可用的内部采购/管理员账号');
  buyerUserId=buyerRow.id;

  await db.query(
   `INSERT INTO suppliers(id,source_id,name,buyer_id,active) VALUES($1,$2,$3,$4,true)`,
   [supplierId,`src-${supplierId}`,supplierName,buyerUserId]
  );
  supplierUserId=await createUser(db,{username,password,name:'异常验收文员',role:'supplier',supplierId});

  const insertSku=async(id:string,sku:string,eff:string,shipped:string)=>{
   await db.query(
    `INSERT INTO orders(
      id,source_id,display_no,purchase_no,order_source,supplier_id,source_supplier_id,source_buyer_union_id,
      source_seq,source_snapshot,execution,source_quantity,effective_quantity,shipped_quantity,status,purchase_date,published_at,warnings,data_scope
     ) VALUES($1,$2,$3,$3,'manual',$4,$5,'',0,'{}'::jsonb,$6,$7,$7,$8,'published',current_date,now(),'[]'::jsonb,$9)`,
    [
     id,`manual:${id}`,po,supplierId,`src-${supplierId}`,
     JSON.stringify({contractType:'供应商合同-银',sku,orderType:'大货',unit:'件',material:'S925银',singleSilverWeight:'2.5',laborFee:'10',versionFee:'0',dueDate:'2026-12-30'}),
     eff,shipped,config.dataScope
    ]
   );
  };
  await insertSku(skuOverId,skuOverCode,'10','0');
  await insertSku(skuShortId,skuShortCode,'10','7'); // remaining = 3 -> eligible for shortage close
  await insertSku(skuOpenId,skuOpenCode,'10','5');   // remaining = 5 -> NOT eligible for shortage close

  // === Part 1: Supplier in 发货工作台 ===
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/shipment-workbench');
  await page.getByRole('textbox',{name:'公司分配的账号'}).fill(username);
  await page.getByLabel('密码',{exact:true}).fill(password);
  await page.getByRole('button',{name:'登录系统'}).click();
  await expect(page.getByRole('link',{name:'发货工作台'})).toBeVisible();
  for(const width of [1440,320]){
   await page.setViewportSize({width,height:900});
   await page.route('**/api/dispatch-batches?**',route=>route.fulfill({json:{items:[{id:'short',purchaseNos:['PO-SHORT'],supplierName,dispatchedAt:new Date().toISOString(),fileName:'短缺订单.xlsx'}],total:1,page:1,pageSize:10}}));
   await page.route('**/api/dispatch-batches/short',route=>route.fulfill({json:{orders:[{id:skuShortId},{id:skuOpenId},{id:skuOverId}]}}));
   await page.goto('/orders');
   await page.getByRole('button',{name:'PO-SHORT'}).click({button:'right'});
   await page.getByRole('menuitem',{name:'申请短缺结单',exact:true}).click();
   const shortModal=page.locator('dialog[open]');
   await expect(shortModal.getByRole('radio',{name:new RegExp(skuShortCode)})).toBeVisible();
   await expect(shortModal.getByRole('radio',{name:new RegExp(`${skuOpenCode}|${skuOverCode}`)})).toHaveCount(0);
   await shortModal.getByRole('radio',{name:new RegExp(skuShortCode)}).click();
   await page.screenshot({path:path.join(SHOT_DIR,`my-orders-shortage-${width}.png`),fullPage:true});
   if(width===1440){
    await shortModal.getByRole('button',{name:'取消'}).click();
   }else{
    await shortModal.locator('textarea').fill('尾数损耗 3 件，不再补产，申请短缺结单');
    await shortModal.getByRole('button',{name:'提交采购审批'}).click();
    await expect(shortModal).toHaveCount(0);
    await expect(page.getByText(new RegExp(`已提交 SKU ${skuShortCode}`))).toBeVisible();
   }
  }
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('link',{name:'发货工作台'}).click();
  await expect(page).toHaveURL(/\/shipment-workbench/);

  await page.getByRole('button',{name:'第 1 行选择采购单号与 SKU'}).click();
  const skuDialog=page.getByRole('dialog',{name:'选择采购单号与 SKU'});
  await skuDialog.getByRole('searchbox',{name:'搜索采购单号、SKU、供应商'}).fill(po);
  await skuDialog.getByRole('button',{name:new RegExp(po)}).click();
  await skuDialog.getByRole('button',{name:'全选当前结果'}).click();
  await skuDialog.getByRole('button',{name:'确认选择'}).click();
  await expect(skuDialog).toHaveCount(0);

  // Locate each SKU's row
  const tableRows=page.locator('table.sw-grid-table tbody tr');
  const shortRow=tableRows.filter({hasText:skuShortCode});
  const openRow=tableRows.filter({hasText:skuOpenCode});
  const overRow=tableRows.filter({hasText:skuOverCode});

  await expect(shortRow).toHaveCount(1);
  await expect(openRow).toHaveCount(1);
  await expect(overRow).toHaveCount(1);

  await expect(page.getByRole('button',{name:'申请短缺结单'})).toHaveCount(0);

  // Remove SKU-SHORT row from workbench; set SKU-OVER qty = 12 (+2 over-ship), SKU-OPEN qty = 2 (normal)
  await shortRow.getByRole('button',{name:/删除第 \d+ 行/}).click();
  await overRow.locator('td.sw-col-qty > input').fill('12');
  await expect(overRow.locator('.sw-col-qty')).toContainText('超发 +2');
  await expect(overRow.locator('.sw-col-reason')).toContainText('需采购批准');
  await overRow.locator('input.sw-overship-reason').fill('尾数多产 2 件，申请超发审批');
  await openRow.locator('td.sw-col-qty > input').fill('2');

  await page.screenshot({path:path.join(SHOT_DIR,'workbench-overship-desktop.png'),fullPage:true});

  // Submit mixed normal + over-shipment
  for(const input of await page.getByRole('textbox',{name:/行预计下次发货日期/}).all())await input.fill('2099-12-25');
  await page.getByRole('button',{name:'核对发货明细'}).click();
  await page.getByRole('button',{name:'确认发货并申请超发'}).click();
  const resultModal=page.locator('dialog[open]');
  await expect(resultModal).toContainText('已成功写入 1 行发货记录');
  await expect(resultModal).toContainText('已转为超发审批申请');
  await expect(resultModal).toContainText(skuOverCode);
  await resultModal.getByRole('button',{name:'查看超发审批'}).click();
  await expect(page).toHaveURL(/\/shipment-exceptions$/);

  await expect(page.getByRole('button',{name:/申请.*短缺结单/})).toHaveCount(0);
  await expect(page.locator('table.approval-table')).toContainText(skuOverCode);
  await expect(page.locator('table.approval-table')).toContainText(skuShortCode);
  await page.screenshot({path:path.join(SHOT_DIR,'supplier-exceptions-desktop.png'),fullPage:true});

  await page.setViewportSize({width:320,height:680});
  await expect(page.getByRole('navigation',{name:'手机导航'}).getByRole('link')).toHaveText(['我的订单','变更记录','发货记录','发货登记']);
  await page.screenshot({path:path.join(SHOT_DIR,'exceptions-320.png'),fullPage:true});

  buyerToken=randomBytes(32).toString('hex');
  await db.query(
   "INSERT INTO sessions(token_hash,user_id,auth_method,expires_at) VALUES($1,$2,'feishu',now()+interval '2 hours')",
   [sha(buyerToken),buyerUserId]
  );
  const buyerCtx=await browser.newContext({viewport:{width:1440,height:900}});
  await buyerCtx.addCookies([{name:'session',value:buyerToken,url:process.env.E2E_BASE_URL??'http://127.0.0.1:4327',httpOnly:true,sameSite:'Lax'}]);
  const buyerPage=await buyerCtx.newPage();
  buyerPage.on('pageerror',e=>pageErrors.push(e.message));

  await buyerPage.goto('/shipments?tab=exceptions');
  await expect(buyerPage).toHaveURL(/\/shipment-exceptions$/);
  const buyerTable=buyerPage.locator('table.approval-table');
  await expect(buyerTable).toContainText(skuOverCode,{timeout:15000});
  await expect(buyerTable).toContainText(skuShortCode);
  await buyerPage.screenshot({path:path.join(SHOT_DIR,'buyer-exceptions-desktop.png'),fullPage:true});

  // Approve SKU-OVER over-shipment
  const overExRow=buyerTable.locator('tbody tr').filter({hasText:skuOverCode});
  await overExRow.locator('td[data-record-field=sku]').click({button:'right'});
  await buyerPage.getByRole('menuitem',{name:'批准',exact:true}).click();
  const reviewDlg1=buyerPage.locator('dialog[open]');
  await reviewDlg1.locator('textarea').fill('同意超发 2 件');
  await reviewDlg1.getByRole('button',{name:'确认批准'}).click();
  await expect(reviewDlg1).toHaveCount(0);
  await expect(buyerPage.getByText(new RegExp(`已批准 SKU ${skuOverCode}`))).toBeVisible();

  // Approve SKU-SHORT shortage close
  const shortExRow=buyerTable.locator('tbody tr').filter({hasText:skuShortCode});
  await shortExRow.locator('td[data-record-field=sku]').click({button:'right'});
  await buyerPage.getByRole('menuitem',{name:'批准',exact:true}).click();
  const reviewDlg2=buyerPage.locator('dialog[open]');
  await reviewDlg2.locator('textarea').fill('同意短缺 3 件结单');
  await reviewDlg2.getByRole('button',{name:'确认批准'}).click();
  await expect(reviewDlg2).toHaveCount(0);
  await expect(buyerPage.getByText(new RegExp(`已批准 SKU ${skuShortCode}`))).toBeVisible();

  for(const width of [1440,320]){
   await page.setViewportSize({width,height:900});
   await page.goto('/shipments');
   await expect(page.getByText('显示 1–2 条，共 2 条',{exact:true})).toBeVisible();
   const records=page.getByRole('table',{name:'出货单明细表格'});
   const row=records.getByRole('row').filter({hasText:skuOpenCode});
   await expect(row.locator('[data-record-field="shipmentNo"]')).toHaveText(/^SH-\d+-\d+$/);
   await expect(row.locator('[data-record-field="quantity"]')).toHaveText('2 件');
   await expect(row.locator('[data-record-field="orderShippedQuantity"]')).toHaveText('7 件');
   await expect(row.locator('[data-record-field="shippedOn"]')).toHaveText(/^\d{4}-\d{2}-\d{2}$/);
   await expect(row.locator('[data-record-field="confirmedAt"]')).toHaveText(/\d{2}:\d{2}/);
   await expect(records.getByRole('columnheader',{name:'登记人'})).toBeVisible();
   await expect(records).not.toContainText('第1批');
   await row.locator('[data-record-field="orderShippedQuantity"]').scrollIntoViewIfNeeded();
   await page.screenshot({path:path.join(SHOT_DIR,`formal-shipments-${width}.png`),fullPage:true});
  }

  await buyerPage.goto(`/shipment-exceptions?order=${encodeURIComponent(skuOverId)}`);
  await expect(buyerPage.getByRole('table')).toContainText('SKU-OVER');
  await expect(buyerPage.getByRole('table')).toContainText('超发');
  await buyerPage.goto(`/shipment-exceptions?order=${encodeURIComponent(skuShortId)}`);
  await expect(buyerPage.getByRole('table')).toContainText('短缺结单');
  await buyerPage.goto(`/shipment-exceptions?order=${encodeURIComponent(skuOpenId)}`);
  await expect(buyerPage.getByRole('table')).not.toContainText('短缺结单');

  await buyerCtx.close();
  expect(pageErrors).toEqual([]);
 }finally{
  if(buyerToken)await db.query('DELETE FROM sessions WHERE token_hash=$1',[sha(buyerToken)]);
  await db.query('DELETE FROM audit_logs WHERE order_id=ANY($1::text[]) OR supplier_id=$2',[[skuOverId,skuShortId,skuOpenId],supplierId]);
  await db.query('DELETE FROM shipment_exception_requests WHERE order_id=ANY($1::text[])',[[skuOverId,skuShortId,skuOpenId]]);
  await db.query('DELETE FROM shipments WHERE order_id=ANY($1::text[])',[[skuOverId,skuShortId,skuOpenId]]);
  await db.query('DELETE FROM shipment_batches WHERE supplier_id=$1',[supplierId]);
  if(supplierUserId){
   await db.query('DELETE FROM shipment_workbench_drafts WHERE user_id=$1',[supplierUserId]);
   await db.query('DELETE FROM sessions WHERE user_id=$1',[supplierUserId]);
  }
  await db.query('DELETE FROM orders WHERE id=ANY($1::text[])',[[skuOverId,skuShortId,skuOpenId]]);
  if(supplierUserId)await db.query('DELETE FROM app_users WHERE id=$1',[supplierUserId]);
  await db.query('DELETE FROM suppliers WHERE id=$1',[supplierId]);
  await db.close();
 }
});
