import {test,expect} from './e2e-test';
import ExcelJS from 'exceljs';

for(const width of [1696,320])test(`订单和记录布局、右键与看图（${width} 像素）`,async({page},testInfo)=>{
 await page.setViewportSize({width,height:width===320?740:955});
 let role='supplier';
 const supplierName='易发配件（串珠款）';
 const batch={id:'first',supplierName,supplierId:'first-supplier',batchNo:'XF-20261211-0001',purchaseNos:['100'],fileName:`${supplierName}-银-20261211151733.xlsx`,dispatchedAt:'2026-12-11T07:17:33Z',actorName:'采购员',orderStatus:'待发货',downloadUrl:'/api/dispatch-batches/first/download'};
 const eligible={id:'sku-1',number:'100',sku:'ABC-001',supplierName,unit:'件',shortageQuantity:'2',effectiveQuantity:'10',shippedQuantity:'8'};
 const book=new ExcelJS.Workbook();
 book.addWorksheet('合同').addRow(['100','ABC-001']);
 const file=Buffer.from(await book.xlsx.writeBuffer());
 const shipments=['ABC-001','DEF-002'].map((sku,index)=>({id:`record-${index}`,shipmentNo:'SH-20261211-0002',orderNumber:'100',supplierName,sku,productImageUrl:'/brand/srm-app-icon.svg',quantity:'8',orderEffectiveQuantity:'10',orderShippedQuantity:'8',shippedOn:'2026-12-11',createdAt:batch.dispatchedAt}));
 const capture=async(name:string)=>{
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await page.screenshot({path:testInfo.outputPath(`${name}-${width}.png`)});
 };
 const called:string[]=[];
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  called.push(url.pathname);
  const result=(items:unknown[])=>route.fulfill({json:{items,total:items.length,page:1,pageSize:20}});
  switch(url.pathname){
   case '/api/auth/me':return route.fulfill({json:{id:role,name:'宋明',role,allSuppliers:true,mustChangePassword:false}});
   case '/api/auth/options':return route.fulfill({json:{feishuConfigured:true,serverDate:'2026-12-14'}});
   case '/api/orders/summary':return route.fulfill({json:{metrics:{total:0,review:0,pendingShip:0,complete:0,overdue:0},supplierNames:[]}});
   case '/api/dispatch-batches':return result([batch]);
   case '/api/dispatch-batches/first':return route.fulfill({json:{...batch,orders:[eligible]}});
   case '/api/dispatch-batches/first/download':return route.fulfill({contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',body:file});
   case '/api/shipment-exceptions/shortage-eligible':return result([eligible,{...eligible,id:'sku-2',sku:'DEF-002'}]);
   case '/api/shipments':return result(shipments);
   default:return result([]);
  }
 });
 await page.goto('/');
 await expect(page).toHaveURL(/\/orders$/);
 await expect(page.getByText('待我回复')).toHaveCount(0);
 const row=page.locator('.dispatch-batch-table tbody tr').first();
 await expect(row).toContainText(supplierName);
 await expect(page.getByRole('columnheader',{name:/首次下载时间|订单状态|加急|变更提醒/})).toHaveCount(0);
 await expect(page.locator('.list-actions')).toHaveCount(0);
 const supplierCell=row.locator('[data-record-field="supplierName"] .record-cell-content');
 expect(await supplierCell.evaluate(cell=>cell.scrollWidth-cell.clientWidth)).toBeLessThanOrEqual(1);
 await capture('orders');
 await row.locator('[data-record-field="purchaseNo"]').click({button:'right'});
 const shortage=page.getByRole('menuitem',{name:'申请短缺结单'});
 await expect(shortage).toBeInViewport();
 await capture('menu');
 await shortage.click();
 const dialog=page.getByRole('dialog');
 await expect(dialog).toContainText('ABC-001');
 await expect(dialog).not.toContainText('DEF-002');
 const submit=dialog.getByRole('button',{name:'提交采购审批'});
 await expect(submit).toBeInViewport({ratio:1});
 await expect(submit).toBeDisabled();
 await dialog.getByRole('radio',{name:/ABC-001/}).click();
 await expect(dialog.locator('.se-chosen')).toContainText('ABC-001');
 await dialog.getByRole('textbox',{name:/短缺结单原因/}).fill('尾数短缺');
 await dialog.locator('.modal-body').evaluate(body=>{body.scrollTop=body.scrollHeight;});
 await expect(submit).toBeInViewport({ratio:1});
 await capture('shortage');
 await page.keyboard.press('Escape');
 for(const attempt of [1,2]){
  const pending=page.waitForEvent('download');
  if(attempt===1)await row.locator('.dispatch-excel-attachment').click();
  else{
   await row.locator('[data-record-field="purchaseNo"]').click({button:'right'});
   await page.getByRole('menuitem',{name:'下载附件 Excel'}).click();
  }
  const download=await pending;
  expect(download.suggestedFilename()).toBe(`${supplierName}-100-26121101.xlsx`);
  const downloaded=new ExcelJS.Workbook();
  await downloaded.xlsx.readFile(await download.path());
  expect(downloaded.worksheets[0].getCell('A1').value).toBe('100');
 }
 for(const path of ['changes','returns','shipments']){
  await page.goto(`/${path}`);
  const panel=page.locator('.order-workbench[data-fit-viewport]');
  await expect(panel.locator('.filter-row')).toHaveCount(1);
  for(const name of ['筛选','排序','显示设置','字段配置'])await expect(panel.getByRole('button',{name,exact:true})).toBeInViewport();
  if(path==='shipments')await expect(panel.locator('.table-foot')).toBeInViewport();
  else{
   await expect(panel.getByText(path==='changes'?'暂无合同变更':'暂无退货记录',{exact:true})).toBeInViewport();
   await expect(panel.locator('.table-foot')).toHaveCount(0);
  }
  await expect(page.getByText(/协商与取消|合同变更下发即生效|正式发货明细/)).toHaveCount(0);
  if(path==='shipments')await expect(panel.getByRole('tab')).toHaveCount(0);
  await capture(path);
 }
 const thumbnail=page.getByRole('button',{name:'查看ABC-001产品图片'});
 await thumbnail.click();
 await expect(page.locator('.image-preview-full')).toHaveCount(0);
 const viewport=page.locator('[data-image-viewer-viewport]');
 await expect(viewport).toBeVisible();
 await expect(dialog.getByRole('button',{name:'关闭图片预览'})).toBeInViewport();
 await capture('viewer');
 await viewport.hover();
 await page.mouse.wheel(0,-110);
 const zoom=dialog.getByLabel('缩放比例');
 await expect(zoom).toHaveValue('120');
 await page.mouse.down();
 await page.mouse.move(width/2+40,370,{steps:5});
 await page.mouse.up();
 await expect(viewport.locator('.wb-image-viewer-stage')).not.toHaveAttribute('style',/translate3d\(0px, 0px/);
 await viewport.dblclick();
 await expect(zoom).toHaveValue('100');
 await viewport.dblclick();
 await expect(zoom).toHaveValue('200');
 await dialog.getByRole('button',{name:'下一张图片'}).click();
 await expect(dialog).toContainText('DEF-002');
 await expect(zoom).toHaveValue('100');
 await page.keyboard.press('ArrowLeft');
 await expect(dialog).toContainText('ABC-001');
 await page.keyboard.press('Escape');
 await expect(thumbnail).toBeFocused();
 role='superadmin';
 await page.goto('/orders');
 await expect(page.locator('[aria-label="订单筛选"]')).toBeVisible();
 await expect(page.getByText(/交期预警|供应商履约看板/)).toHaveCount(0);
 expect(called).not.toContain('/api/orders/delivery-summary');
 await capture('buyer');
});
