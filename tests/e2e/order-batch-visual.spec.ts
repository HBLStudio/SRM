import {test,expect} from './e2e-test';
import {randomUUID,randomBytes} from 'node:crypto';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {loadLocalConfig} from '../../scripts/local-config.js';
import {Database} from '../../server/db.js';
import {sha} from '../../server/auth.js';

const SHOT_DIR=path.resolve('test-results/batch-visual-verify/shots');

test('采购订单同批次视觉分组：冻结列连续色条、批次间粗分隔、贯通树线、首行胶囊、悬停整批联动与白灰权限底色保留',async({page})=>{
 await mkdir(SHOT_DIR,{recursive:true});
 const config=loadLocalConfig();
 if(config.env!=='development'||config.dataScope!=='隔离测试'){
  throw new Error('仅在本机开发隔离库执行浏览器验收');
 }
 const db=new Database(config.databaseUrl);
 const tag=randomUUID().slice(0,6).toUpperCase();
 const supplierId=`e2e-bv-sup-${tag}`;
 const supplierName=`视觉批次厂${tag}`;
 const bSingle=`99${tag}01`;
 const bMulti1=`99${tag}02`;
 const bMulti2=`99${tag}03`;
 const bMulti3=`99${tag}04`;
 const orderIds:string[]=[];
 let buyerToken='';
 const pageErrors:string[]=[];
 page.on('pageerror',e=>pageErrors.push(e.message));

 try{
  const buyerRow=(await db.query(
   "SELECT id FROM app_users WHERE role IN ('superadmin','admin') AND active ORDER BY (role='superadmin') DESC, created_at ASC LIMIT 1"
  )).rows[0];
  if(!buyerRow)throw new Error('缺少管理员账号');

  await db.query(
   `INSERT INTO suppliers(id,source_id,name,buyer_id,active) VALUES($1,$2,$3,$4,true)`,
   [supplierId,`src-${supplierId}`,supplierName,buyerRow.id]
  );

  const insertOrder=async(suffix:string,batchNo:string,sku:string,status:'review'|'published',purchaseNo:string|null,offsetSec:number)=>{
   const id=`e2e-bv-${tag}-${suffix}`;
   orderIds.push(id);
   await db.query(
    `INSERT INTO orders(
      id,source_id,display_no,purchase_no,source_batch_no,order_source,supplier_id,source_supplier_id,source_buyer_union_id,
      source_seq,source_snapshot,execution,source_quantity,effective_quantity,status,purchase_date,published_at,warnings,data_scope,updated_at
     ) VALUES($1,$2,$3,$4,$5,'manual',$6,$7,'',0,'{}'::jsonb,$8,10,10,$9,current_date,CASE WHEN $9='published' THEN now() ELSE NULL END,'[]'::jsonb,$10,now()+($11 * interval '1 second'))`,
    [
     id,`manual:${id}`,`DISP-${suffix}`,purchaseNo,batchNo,supplierId,`src-${supplierId}`,
     JSON.stringify({contractType:'供应商合同-银',sku,orderType:'大货',unit:'件',material:'S925银',style:'戒指',laborFee:'10',versionFee:'0',dueDate:'2026-12-28'}),
     status,config.dataScope,offsetSec
    ]
   );
  };

  // Top-most recently updated so our 4 batches appear at the top of page 1
  await insertOrder('s1',bSingle,`SKU-S1-${tag}`,'review',null,300);
  await insertOrder('m1a',bMulti1,`SKU-M1A-${tag}`,'review',null,260);
  await insertOrder('m1b',bMulti1,`SKU-M1B-${tag}`,'review',null,259);
  await insertOrder('m2a',bMulti2,`SKU-M2A-${tag}`,'review',null,220);
  await insertOrder('m2b',bMulti2,`SKU-M2B-${tag}`,'review',null,219);
  await insertOrder('m2c',bMulti2,`SKU-M2C-${tag}`,'published',`PO-${tag}-2C`,218);
  await insertOrder('m3a',bMulti3,`SKU-M3A-${tag}`,'review',null,180);
  await insertOrder('m3b',bMulti3,`SKU-M3B-${tag}`,'review',null,179);

  buyerToken=randomBytes(32).toString('hex');
  await db.query(
   "INSERT INTO sessions(token_hash,user_id,auth_method,expires_at) VALUES($1,$2,'feishu',now()+interval '2 hours')",
   [sha(buyerToken),buyerRow.id]
  );
  await page.context().addCookies([{name:'session',value:buyerToken,url:process.env.E2E_BASE_URL??'http://127.0.0.1:4327',httpOnly:true,sameSite:'Lax'}]);

  await page.setViewportSize({width:1440,height:900});
  await page.goto(`/orders?q=${encodeURIComponent(tag)}`);
  await expect(page.locator('table.order-table')).toContainText(bMulti1,{timeout:15000});

  // Expand all 3 multi-row batches
  for(const b of [bMulti1,bMulti2,bMulti3]){
   await page.getByRole('button',{name:new RegExp(`展开采购批次 ${b}`)}).click();
  }

  // Verify tones cycle distinctly across consecutive multi-row batches
  const m1Rows=page.locator('tr.order-row').filter({hasText:bMulti1});
  const m2Rows=page.locator('tr.order-row').filter({hasText:bMulti2});
  const m3Rows=page.locator('tr.order-row').filter({hasText:bMulti3});
  await expect(m1Rows).toHaveCount(2);
  await expect(m2Rows).toHaveCount(3);
  await expect(m3Rows).toHaveCount(2);

  const tone1=await m1Rows.first().getAttribute('data-batch-tone');
  const tone2=await m2Rows.first().getAttribute('data-batch-tone');
  const tone3=await m3Rows.first().getAttribute('data-batch-tone');
  expect(tone1).toBe('0');
  expect(tone2).toBe('1');
  expect(tone3).toBe('2');

  // Verify positions & end separator
  await expect(m2Rows.nth(0)).toHaveAttribute('data-batch-pos','first');
  await expect(m2Rows.nth(1)).toHaveAttribute('data-batch-pos','middle');
  await expect(m2Rows.nth(2)).toHaveAttribute('data-batch-pos','last');
  await expect(m2Rows.nth(2)).toHaveAttribute('data-batch-end','true');

  // Verify editable white cell vs readonly gray cell colors are preserved!
  const editableBg=await m2Rows.nth(0).locator('td[data-column-id="number"]').evaluate(el=>getComputedStyle(el).backgroundColor);
  const readonlyBg=await m2Rows.nth(0).locator('td[data-column-id="sourceBatchNo"]').evaluate(el=>getComputedStyle(el).backgroundColor);
  expect(editableBg).toBe('rgb(255, 255, 255)');
  expect(readonlyBg).toBe('rgb(246, 248, 249)');

  // Verify left colored rail exists on ::before of frozen checkbox column with distinct colors
  const rail1=await m1Rows.nth(0).locator('td.order-select-col').evaluate(el=>getComputedStyle(el,'::before').backgroundColor);
  const rail2=await m2Rows.nth(0).locator('td.order-select-col').evaluate(el=>getComputedStyle(el,'::before').backgroundColor);
  expect(rail1).not.toBe(rail2);
  expect(rail1).not.toBe('rgba(0, 0, 0, 0)');

  await page.screenshot({path:path.join(SHOT_DIR,'batch-visual-desktop.png')});

  // Hover middle child of m2 -> ALL 3 rows of m2 must get data-batch-hover="true"
  await m2Rows.nth(1).locator('td[data-column-id="sku"]').hover();
  await expect(m2Rows.nth(0)).toHaveAttribute('data-batch-hover','true');
  await expect(m2Rows.nth(1)).toHaveAttribute('data-batch-hover','true');
  await expect(m2Rows.nth(2)).toHaveAttribute('data-batch-hover','true');
  await expect(m1Rows.nth(0)).not.toHaveAttribute('data-batch-hover','true');
  await page.screenshot({path:path.join(SHOT_DIR,'batch-visual-hover.png')});

  // Narrow 320px check
  await page.setViewportSize({width:320,height:680});
  await expect(page.locator('table.order-table')).toBeVisible();
  await m1Rows.first().scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(SHOT_DIR,'batch-visual-320.png')});

  expect(pageErrors).toEqual([]);
 }finally{
  if(buyerToken)await db.query('DELETE FROM sessions WHERE token_hash=$1',[sha(buyerToken)]);
  if(orderIds.length){
   await db.query('DELETE FROM audit_logs WHERE order_id=ANY($1::text[])',[orderIds]);
   await db.query('DELETE FROM orders WHERE id=ANY($1::text[])',[orderIds]);
  }
  await db.query('DELETE FROM suppliers WHERE id=$1',[supplierId]);
  await db.close();
 }
});
