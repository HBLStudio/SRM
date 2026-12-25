import {test,expect} from './e2e-test';
import ExcelJS from 'exceljs';

async function makeXlsxBuffer(rows:Array<[number,string,string,string]>):Promise<Buffer>{
 const wb=new ExcelJS.Workbook();
 const ws=wb.addWorksheet('展晨珠宝-银');
 ws.getCell('A1').value='采 购 合 同';
 ws.getRow(3).values=['序号','采购单号','SKU','匹配码'];
 ws.getColumn(4).hidden=true;
 rows.forEach((values,idx)=>{
  ws.getRow(4+idx).values=values;
 });
 return Buffer.from(await wb.xlsx.writeBuffer());
}

test('采购订单删除批次批量改号入口并支持上传 Excel 按匹配码回填采购单号（桌面与 320px 窄屏）',async({page},testInfo)=>{
 let committedNumber='';
 const orders=()=>[
  {
   id:'ord-1',sourceId:'c-1',displayNo:committedNumber||'HT202612030001',purchaseNo:committedNumber||null,
   purchaseDate:null,sourceBatchNo:'26120301',orderSource:'aibj',supplierId:'sup-1',supplierName:'展晨珠宝',
   buyerName:'黄彬琳',buyerAvatarUrl:null,category:'银',contractType:'供应商合同-银',orderType:'大货',
   sku:'SKU-A',material:'S925',style:'戒指',unit:'件',quantity:'10',sourceQuantity:'10',effectiveQuantity:'10',
   shippedQuantity:'0',remainingQuantity:'10',dueDate:'2026-12-20',status:'review',productionState:'normal',
   sourceConflict:false,warnings:[],notices:[],needsAttention:true,follower:'跟单甲',followerAvatarUrl:null,
   requirements:'抛光',notes:'',laborFee:'10',versionFee:'0',silverPrice:'',stoneWeight:'',singleSilverWeight:'',
   totalSilverWeight:'',totalAmount:'100',productImageUrl:null,finalImageUrl:null,productImageState:'未填写',
   finalImageState:'未填写',updatedAt:'2026-12-03T09:00:00Z',
  },
 ];

 await page.route('**/api/auth/me',route=>route.fulfill({json:{id:'u-1',name:'黄彬琳',role:'superadmin',supplierId:null,avatarUrl:null,mustChangePassword:false}}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-03'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:1,review:1,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:1,supplierNames:['展晨珠宝']}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:orders(),total:1,totalGroups:1,page:1,pageSize:20}}));

 let previewCount=0;
 await page.route('**/api/orders/purchase-number/import/preview',async route=>{
  previewCount++;
  if(previewCount===1){
   return route.fulfill({json:{
    totalRows:2,updateCount:1,skipCount:0,errorCount:1,sheetNames:['展晨珠宝-银'],
    rows:[
     {sheetName:'展晨珠宝-银',row:4,matchCode:'HT202612030001',purchaseNo:'PO-20261203-01',sku:'SKU-A',supplierName:'展晨珠宝',batchNo:'26120301',orderId:'ord-1',previousNumber:null,status:'update',reason:'待回填',errors:[]},
     {sheetName:'展晨珠宝-银',row:5,matchCode:'HT999999999999',purchaseNo:'PO-20261203-02',sku:'SKU-MISS',supplierName:'',batchNo:'',orderId:null,previousNumber:null,status:'error',reason:'',errors:['未在 SRM 中找到对应尚达 PCM 订单，请确认该合同已推送到达']},
    ],
   }});
  }
  return route.fulfill({json:{
   totalRows:2,updateCount:1,skipCount:1,errorCount:0,sheetNames:['展晨珠宝-银'],
   rows:[
    {sheetName:'展晨珠宝-银',row:4,matchCode:'HT202612030001',purchaseNo:'PO-20261203-01',sku:'SKU-A',supplierName:'展晨珠宝',batchNo:'26120301',orderId:'ord-1',previousNumber:null,status:'update',reason:'待回填',errors:[]},
    {sheetName:'展晨珠宝-银',row:5,matchCode:'HT202612030002',purchaseNo:'',sku:'SKU-B',supplierName:'展晨珠宝',batchNo:'26120301',orderId:'ord-2',previousNumber:null,status:'skip',reason:'Excel 未填写采购单号，自动跳过',errors:[]},
   ],
  }});
 });

 await page.route('**/api/orders/purchase-number/import',async route=>{
  const body=route.request().postDataJSON();
  expect(body.publishAfterSave).toBeUndefined();
  expect(body.items).toEqual([{orderId:'ord-1',matchCode:'HT202612030001',purchaseNo:'PO-20261203-01',previousNumber:null}]);
  committedNumber='PO-20261203-01';
  return route.fulfill({json:{ok:true,updatedCount:1}});
 });

 await page.setViewportSize({width:1440,height:900});
 await page.goto('/orders');

 // Old batch dropdown & button must not exist
 await expect(page.getByRole('combobox',{name:'选择采购批次'})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'批量修改采购单号'})).toHaveCount(0);

 // Open new backfill modal
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 const openButton=page.getByRole('menuitem',{name:'上传回填采购单号'});
 await expect(openButton).toBeVisible();
 await openButton.click();

 const dialog=page.getByRole('dialog',{name:'上传 Excel 回填采购单号'});
 await expect(dialog).toBeVisible();
 const input=dialog.locator('input[type="file"]');

 // 1) Upload file with error -> confirm disabled, error tab shown
 const errBuffer=await makeXlsxBuffer([[1,'PO-20261203-01','SKU-A','HT202612030001'],[2,'PO-20261203-02','SKU-MISS','HT999999999999']]);
 await input.setInputFiles({name:'contract-err.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:errBuffer});
 await expect(dialog.getByRole('alert')).toContainText('存在 1 笔异常');
 await expect(dialog.getByRole('button',{name:'仅保存采购单号',exact:true})).toBeDisabled();
 await expect(dialog.getByRole('button',{name:/保存并立即下发/})).toHaveCount(0);
 await page.screenshot({path:testInfo.outputPath('backfill-error-desktop.png')});

 // 2) Upload valid file -> confirm enabled & succeeds
 const okBuffer=await makeXlsxBuffer([[1,'PO-20261203-01','SKU-A','HT202612030001'],[2,'','SKU-B','HT202612030002']]);
 await input.setInputFiles({name:'contract-ok.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:okBuffer});
 const confirmBtn=dialog.getByRole('button',{name:'仅保存采购单号（1 笔）'});
 await expect(confirmBtn).toBeEnabled();
 await expect(dialog).toContainText('Excel 未填写采购单号，自动跳过');
 await page.screenshot({path:testInfo.outputPath('backfill-valid-desktop.png')});

 // Check narrow 320px layout inside modal
 await page.setViewportSize({width:320,height:700});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
 await expect(confirmBtn).toBeInViewport();
 await page.screenshot({path:testInfo.outputPath('backfill-valid-narrow.png')});

 // Confirm and verify list updates
 await confirmBtn.click();
 await expect(dialog).toHaveCount(0);
 await expect(page.getByRole('status')).toContainText('已成功回填 1 笔订单的采购单号');
 await expect(page.locator('.order-table')).toContainText('PO-20261203-01');
});

test('桌面回填按供应商复核下发，回车安全返回，断线后保留同一次提交',async({page},info)=>{
 const rows=['展晨珠宝','星河首饰加工厂'].map((supplierName,index)=>({
  supplierName,orderId:`ord-${index}`,matchCode:`HT20261203000${index}`,purchaseNo:`CG-1215-0${index+1}`,sku:`SKU-${index}`,
  sheetName:'展晨珠宝-银',row:index+4,previousNumber:null,status:'update',errors:[],reason:'待回填',
  publishEligible:index===0,publishBlockers:index===0?[]:['供应商未分配账号'],
 }));
 const attempts:Array<{key:string|undefined;body:unknown}>=[];
 await page.route('**/api/**',route=>{
  const request=route.request();
  switch(new URL(request.url()).pathname){
   case '/api/auth/me':return route.fulfill({json:{role:'superadmin',id:'buyer',name:'测试采购'}});
   case '/api/auth/options':return route.fulfill({json:{feishuConfigured:true,environment:'development'}});
   case '/api/orders/summary':return route.fulfill({json:{metrics:{total:0,review:0},attention:[],supplierNames:[]}});
   case '/api/orders/purchase-number/import/preview':return route.fulfill({json:{rows,totalRows:2,updateCount:2,errorCount:0,skipCount:0,publishEligibleCount:1,sheetNames:['展晨珠宝-银']}});
   case '/api/orders/purchase-number/import':
    attempts.push({key:request.headers()['x-idempotency-key'],body:request.postDataJSON()});
    if(attempts.length===1)return route.abort('connectionreset');
    return route.fulfill({json:{updatedCount:2,publishedCount:1,skippedPublish:[rows[1]]}});
   default:return route.fulfill({json:{items:[],total:0,page:1,pageSize:10}});
  }
 });
 await page.setViewportSize({width:1366,height:768});
 await page.goto('/orders');
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'上传回填采购单号'}).click();
 const dialog=page.getByRole('dialog',{name:'上传 Excel 回填采购单号'});
 const buffer=await makeXlsxBuffer(rows.map(entry=>[entry.row-3,entry.purchaseNo,entry.sku,entry.matchCode]));
 await dialog.locator('input[type=file]').setInputFiles({name:'采购合同.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer});
 await dialog.getByRole('tab',{name:'全部 2'}).press('ArrowRight');
 await expect(dialog.getByRole('tab',{name:'待回填 2'})).toHaveAttribute('aria-selected','true');
 const submit=dialog.getByRole('button',{name:/^保存并下发/});
 await submit.click();
 const review=page.getByRole('dialog',{name:'确认保存并下发',exact:true});
 await expect(review.getByRole('button',{name:'返回核对'})).toBeFocused();
 await expect(review).toContainText('回填 2 笔，立即下发 1 笔');
 await expect(review).toContainText('展晨珠宝');
 await expect(review.getByRole('list',{name:'星河首饰加工厂暂不下发原因'})).toContainText('CG-1215-02 · SKU-1：供应商未分配账号');
 const confirm=review.getByRole('button',{name:'确认保存并立即下发'});
 await expect(confirm).toBeInViewport({ratio:1});
 await page.screenshot({path:info.outputPath('桌面回填下发核对.png')});
 await page.keyboard.press('Enter');
 await expect(review).toBeHidden();
 expect(attempts).toHaveLength(0);
 await submit.click();
 await confirm.click();
 await expect(dialog).toContainText('回填结果待确认');
 await expect(dialog.getByRole('button',{name:/仅保存/})).toHaveCount(0);
 await expect(dialog.getByRole('button',{name:'更换文件'})).toBeDisabled();
 await expect(dialog.getByRole('button',{name:'移除已选文件'})).toBeDisabled();
 await page.screenshot({path:info.outputPath('桌面回填断线重试.png')});
 await dialog.getByRole('button',{name:'重试保存并下发'}).click();
 await confirm.click();
 await expect(page.getByRole('status')).toContainText('并已立即下发其中 1 笔给供应商（另有 1 笔暂留在待下发）');
 expect(attempts).toHaveLength(2);
 expect(attempts[0]!.key).toBeTruthy();
 expect(attempts[0]!.body).toEqual({publishAfterSave:true,items:rows.map(({orderId,matchCode,purchaseNo,previousNumber})=>({orderId,matchCode,purchaseNo,previousNumber}))});
 expect(attempts[1]).toEqual(attempts[0]);
});
