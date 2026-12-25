import {randomUUID} from 'node:crypto';
import ExcelJS from 'exceljs';
import {test,expect} from './e2e-test';
import {fixture,headers} from '../helpers';
import {seedUsers,login} from '../fixtures';
import {digest,event,signed} from '../events';
import {beijingDate} from '../../server/context';

for(const width of [1440,320])test(`合同通知、知悉与收退货分开办理（${width} 像素）`,async({page,baseURL},testInfo)=>{
 test.setTimeout(180000);
 const preview=new URL(baseURL!);
 expect(preview.hostname).toBe('127.0.0.1');
 const setup=await fixture();
 const {app,db,config}=setup;
 try{
  await seedUsers(db);
  const buyer=await login(app,'buyer');
  const supplier=await login(app,'supplier');
  let actor=buyer;
  const push=async(sequence:number,quantity:string)=>{
   const payload=event(`contract-${sequence}`,sequence,quantity);
   payload.合同快照.最近相关导出批次=`issue-${sequence}`;
   payload.内容摘要=digest(payload.合同快照);
   const response=await app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(config,payload),payload});
   expect(response.statusCode,response.body).toBe(200);
  };
  await push(1,'120');
  const {id}=(await db.query('SELECT id FROM orders')).rows[0];
  const published=await app.inject({method:'POST',url:`/api/orders/${id}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-RECEIVE'}});
  expect(published.statusCode,published.body).toBe(200);
  await push(2,'110');
  await page.route('**/api/**',async route=>{
   const request=route.request();
   const url=new URL(request.url());
   expect(url.origin).toBe(preview.origin);
   const response=await app.inject({method:request.method() as 'GET'|'POST',url:url.pathname+url.search,
    headers:{...headers(actor),...(request.postData()?{'content-type':'application/json'}:{})},payload:request.postData()??undefined});
   await route.fulfill({status:response.statusCode,contentType:String(response.headers['content-type']),body:response.rawPayload});
  });
  await page.setViewportSize({width,height:850});
  const table=page.getByRole('table');
  const row=table.locator('tbody tr.order-row').filter({hasText:'S925-001'});
  const capture=async(name:string)=>{
   expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
   await page.screenshot({path:testInfo.outputPath(`${name}-${width}.png`)});
  };
  const choose=async(name:string)=>{
   await row.getByText('S925-001',{exact:true}).click({button:'right'});
   await page.getByRole('menuitem',{name,exact:true}).click();
  };
  await page.goto('/changes?tab=contract');
  const changedQuantity=/采购数量 120(?:\.0+)? → 110(?:\.0+)?$/;
  await expect(row.getByText(changedQuantity)).toBeVisible({timeout:20000});
  await expect(table).toContainText('供应商确认周期');
  await choose('确认已通知供应商');
  await expect(page.getByRole('dialog',{name:'核对通知内容'})).toContainText('不代替供应商确认');
  await page.getByRole('button',{name:'确认已通知供应商'}).click();
  await expect(row).not.toContainText('待通知');
  await expect(row).toContainText('待确认');
  actor=supplier;
  await page.goto('/orders');
  await page.getByRole('link',{name:'有待确认变更'}).click();
  await expect(row.getByText(changedQuantity)).toBeVisible();
  await expect(table).not.toContainText('采购通知时间');
  await choose('确认变更');
  await expect(page.getByRole('dialog',{name:'核对合同变更'})).toContainText('合同变更已生效');
  await capture('确认前核对');
  await page.getByRole('dialog',{name:'核对合同变更'}).getByRole('button',{name:'取消',exact:true}).click();
  await expect(row).toContainText('待确认');
  await choose('确认变更');
  await page.getByRole('button',{name:'确认已知悉'}).click();
  await expect(page.getByText('PO-RECEIVE · S925-001 已确认知悉')).toBeVisible();
  await expect(page.getByText('暂无合同变更',{exact:true})).toBeVisible({timeout:20000});
  await expect(row).toHaveCount(0);
  const confirmed=page.waitForResponse(response=>{
   const url=new URL(response.url());
   return url.pathname==='/api/contract-notices'&&url.searchParams.get('status')==='已确认'&&url.searchParams.get('q')==='PO-RECEIVE';
  });
  await page.goto('/changes?status=已确认&q=PO-RECEIVE');
  expect((await confirmed).status()).toBe(200);
  await expect(row).toContainText('PO-RECEIVE');
  await expect(row).not.toContainText('待确认');
  await page.goto('/orders');
  await expect(table).toContainText('PO-RECEIVE');
  await expect(table).not.toContainText('有待确认变更');
  actor=buyer;
  await page.goto('/changes?tab=contract');
  const cycle=row.locator('td[data-record-field="duration"]');
  await expect(cycle).toHaveText(/^\d+天(?: \d+小时)?(?: \d+分)?(?: \d+秒)?$/);
  await capture('合同变更');
  const sent=await app.inject({method:'POST',url:'/api/shipment-workbench/commit',headers:headers(supplier),payload:{shippedOn:beijingDate(),note:'',requestKey:randomUUID(),items:[{orderId:id,quantity:'100',nextShipmentDate:beijingDate(),singleSilverWeight:'2',totalSilverWeight:'111',stoneWeight:'0',note:''}]}});
  expect(sent.statusCode,sent.body).toBe(200);
  const shipment=(await db.query('SELECT shipment_no FROM shipments')).rows[0];
  await page.goto('/receipt-workbench');
  await expect(page.getByRole('link',{name:'下载收货模板'})).toBeVisible();
  await expect(page.locator('main table')).toHaveCount(0);
  const link=page.locator('a[download="收货登记模板.xlsx"]');
  await expect(link).toHaveAttribute('download','收货登记模板.xlsx');
  const url=await link.getAttribute('href');
  expect(url).toBe('/api/goods/template');
  const template=await app.inject({url:url!,headers:headers(buyer)});
  expect(template.statusCode).toBe(200);
  expect(template.headers['content-disposition']).toContain(encodeURIComponent('收货登记模板.xlsx'));
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(template.rawPayload).buffer);
  workbook.worksheets[0].addRow([shipment.shipment_no,'S925-001','',92,5,'划痕']);
  const imported=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/goods/receipt/preview');
  const chooser=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'导入 Excel'}).click();
  await (await chooser).setFiles({name:'收货.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(await workbook.xlsx.writeBuffer())});
  expect((await imported).status()).toBe(200);
  const remaining=row.locator('td[data-record-field="remaining"]');
  await expect(remaining).toHaveText('8');
  await page.getByLabel('选择收货文件').setInputFiles({name:'错误文件.txt',mimeType:'text/plain',buffer:Buffer.from('无效')});
  await expect(page.getByRole('button',{name:'确认收货（1 行）'})).toBeDisabled();
  await expect(remaining).toHaveText('8');
  await expect(page.getByRole('status').filter({hasText:'保留原预览'})).toContainText('收货.xlsx');
  await page.getByRole('button',{name:'继续使用原文件'}).click();
  if(width===320){
   const values=row.locator('.receipt-amounts b');
   await expect(values).toHaveText(['92','5','8']);
   for(const value of await values.all())await expect(value).toBeInViewport({ratio:1});
   await expect(row.locator('.receipt-identity b')).toBeInViewport({ratio:1});
   expect(await row.locator('.record-fixed-col .record-cell-content').evaluate(cell=>cell.scrollHeight<=cell.clientHeight)).toBe(true);
  }else{
   await page.setViewportSize({width:1366,height:768});
   for(const field of ['shipped','quantity','defective','remaining']){
    await expect(row.locator(`td[data-record-field="${field}"]`)).toBeInViewport({ratio:1});
    await expect(table.locator(`th[data-record-field="${field}"]`)).toBeInViewport({ratio:1});
   }
   await page.screenshot({path:testInfo.outputPath('收货预览-1366.png')});
   await page.setViewportSize({width,height:850});
  }
  await capture('收货预览');
  await page.getByRole('button',{name:'确认收货（1 行）'}).click();
  await expect(page.getByText('已登记 1 条收货明细。')).toBeVisible();
  await page.getByRole('link',{name:'查看收货记录'}).click();
  await expect(remaining).toHaveText('8');
  await page.goto('/return-workbench');
  await choose('登记退货');
  await expect(page.getByRole('dialog',{name:'登记退货'})).toContainText('PO-RECEIVE');
  await page.getByLabel('退货数量',{exact:false}).fill('5');
  await page.getByLabel('退货原因').fill('划痕');
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'继续填写'}).click();
  await expect(page.getByLabel('退货原因')).toHaveValue('划痕');
  await capture('登记退货');
  await page.getByRole('button',{name:'确认退货'}).click();
  await page.getByRole('link',{name:'查看退货记录'}).click();
  await expect(row.getByText('5',{exact:true})).toBeVisible();
  await page.goto('/receipts');
  await expect(remaining).toHaveText('8');
 }finally{
  await page.close();
  await setup.close();
 }
});
