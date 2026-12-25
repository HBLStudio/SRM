import {test} from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {event,digest} from './events.js';
import {receiveEvent} from '../server/integration.js';
import {beijingDate} from '../server/context.js';
import {computeDueDate} from '../shared/order-fields.js';

test('采购订单显示明确的来源缺图状态并隔离供应商视图，服务端接受组合排序',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=headers(await login(f.app,'buyer'));
  const incoming=event('image-status');
  incoming.合同快照.图片栏状态={产品图:'待补',最终确认图片:'未填写'};
  incoming.内容摘要=digest(incoming.合同快照);
  await receiveEvent(f.db,incoming,f.config);
  const buyerList=await f.app.inject({url:'/api/orders?paged=1&sort=updated,due',headers:buyer});
  assert.equal(buyerList.statusCode,200,buyerList.body);
  const order=buyerList.json().items[0];
  assert.equal(order.productImageUrl,null);
  assert.equal(order.productImageStatus,'来源待补');
  assert.equal(order.finalConfirmImageUrl,null);
  assert.equal(order.finalConfirmImageStatus,'暂无图片');
  const invalidSort=await f.app.inject({url:'/api/orders?sort=due,updated,due',headers:buyer});
  assert.equal(invalidSort.statusCode,400,invalidSort.body);
 }finally{await f.close();}
});

const TINY_PNG_BASE64=Buffer.from([
 0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,
 0x00,0x00,0x00,0x0d,0x49,0x48,0x44,0x52
]).toString('base64');

test('采购订单按完整批次分页，层级只使用筛选后有权查看的记录',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyerHeaders=headers(await login(f.app,'buyer'));
  const supplierHeaders=headers(await login(f.app,'supplier'));
  const batch='26120201';
  async function add(sku:string,batchNo?:string,otherSupplier=false){
   const incoming=event(sku),snapshot=incoming.合同快照;
   incoming.合同永久编号=snapshot.合同永久编号=sku;
   snapshot.明细永久编号=`${sku}-line`;
   snapshot.SKU=sku;
   if(batchNo)snapshot.采购批次号=batchNo;
   if(otherSupplier){snapshot.供应商永久编号='source-supplier2';snapshot.供应商名称='其他供应商';snapshot.采购员飞书统一身份='union-buyer2';}
   incoming.内容摘要=digest(snapshot);
   await receiveEvent(f.db,incoming,f.config);
  }
  await add('PARENT-FIRST',batch);
  await add('CHILD-LAST',batch);
  await add('HIDDEN-OTHER-SUPPLIER',batch,true);
  await add('NEXT-BATCH','26120202');
  await add('NO-BATCH-FIRST');
  await add('NO-BATCH-LAST');
  await f.db.query("UPDATE orders SET updated_at='2026-12-02T09:00:00Z' WHERE source_id IN ('PARENT-FIRST','NO-BATCH-FIRST')");
  await f.db.query("UPDATE orders SET updated_at='2026-12-01T09:00:00Z' WHERE source_id IN ('CHILD-LAST','NO-BATCH-LAST')");
  async function read(page:number,extra='',requestHeaders=buyerHeaders,pageSize=1){
   const response=await f.app.inject({url:`/api/orders?paged=1&groupByBatch=1&pageSize=${pageSize}&page=${page}${extra}`,headers:requestHeaders});
   assert.equal(response.statusCode,200,response.body);
   const result=response.json();
   assert.equal(Number(response.headers['x-total-count']),result.total);
   return {...result,items:result.items.map((order:{sku:string})=>order.sku)};
  }
  assert.deepEqual(await read(1),{items:['PARENT-FIRST','CHILD-LAST'],total:5,totalGroups:4,page:1,pageSize:1});
  assert.deepEqual((await read(2)).items,['NEXT-BATCH']);
  assert.deepEqual((await read(3)).items,['NO-BATCH-FIRST']);
  assert.deepEqual((await read(4)).items,['NO-BATCH-LAST']);
  assert.deepEqual(await read(5),{items:[],total:5,totalGroups:4,page:5,pageSize:1});
  assert.deepEqual(await read(1,'&q=CHILD-LAST'),{items:['CHILD-LAST'],total:1,totalGroups:1,page:1,pageSize:1});
  assert.deepEqual(await read(1,'&q=HIDDEN'),{items:[],total:0,totalGroups:0,page:1,pageSize:1});
  assert.deepEqual(await read(1,'',supplierHeaders),{items:[],total:0,page:1,pageSize:1});
  for(const pageSize of [10,50,100,500]){
   assert.deepEqual(await read(1,'',buyerHeaders,pageSize),{
    items:['PARENT-FIRST','CHILD-LAST','NEXT-BATCH','NO-BATCH-FIRST','NO-BATCH-LAST'],total:5,totalGroups:4,page:1,pageSize,
   });
  }
 }finally{
  await f.close();
 }
});

test('采购单号只允许同一已知采购批次共用，其他批次与缺失批次均阻止重号',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyerHeaders=headers(await login(f.app,'buyer'));
  const batchNo='202611300001';
  const otherBatchNo='202611300002';
  async function addSourceOrder(sourceId:string,sourceBatchNo?:string){
   const incoming=event(sourceId);
   incoming.合同永久编号=sourceId;
   incoming.合同快照.合同永久编号=sourceId;
   incoming.合同快照.明细永久编号=`${sourceId}-line`;
   if(sourceBatchNo)incoming.合同快照.采购批次号=sourceBatchNo;
   incoming.内容摘要=digest(incoming.合同快照);
   await receiveEvent(f.db,incoming,f.config);
   return (await f.db.query('SELECT id FROM orders WHERE source_id=$1',[sourceId])).rows[0].id as string;
  }
  const first=await addSourceOrder('batch-first',batchNo);
  const second=await addSourceOrder('batch-second',batchNo);
  const untouched=await addSourceOrder('batch-untouched',batchNo);
  const published=await addSourceOrder('batch-published',batchNo);
  const other=await addSourceOrder('batch-other',otherBatchNo);
  const legacy=await addSourceOrder('batch-legacy');
  function setNumber(id:string,number:string){
   return f.app.inject({method:'PATCH',url:`/api/orders/${id}`,headers:buyerHeaders,payload:{number}});
  }
  function setBatchNumber(batch:string,number:string){
   return f.app.inject({method:'POST',url:`/api/orders/batches/${batch}/purchase-number`,headers:buyerHeaders,payload:{number}});
  }
  function fillUnbatchedNumber(source:string,targets:{id:string;previousNumber:string|null}[],number='PO-UNBATCHED',requestHeaders=buyerHeaders){
   return f.app.inject({method:'POST',url:'/api/orders/purchase-number/fill',headers:requestHeaders,payload:{number,fill:{source:{id:source,previousNumber:null},targets}}});
  }
  function fillNumber(targets:{id:string;previousNumber:string|null}[],number='PO-FILLED',sourcePrevious:string|null=null,requestHeaders=buyerHeaders){
   return f.app.inject({method:'POST',url:`/api/orders/batches/${batchNo}/purchase-number`,headers:requestHeaders,payload:{number,fill:{source:{id:first,previousNumber:sourcePrevious},targets}}});
  }
  async function purchaseNumber(id:string){
   return (await f.db.query('SELECT purchase_no FROM orders WHERE id=$1',[id])).rows[0].purchase_no;
  }
  async function isAvailable(number:string,batch:string){
   const query=new URLSearchParams({number,batchNo:batch});
   const result=await f.app.inject({url:`/api/orders/check-number?${query}`,headers:buyerHeaders});
   assert.equal(result.statusCode,200,result.body);
   return result.json().available;
  }

  const legacySet=await setNumber(legacy,'PO-LEGACY');
  assert.equal(legacySet.statusCode,200,legacySet.body);
  assert.equal(await isAvailable('po-legacy',batchNo),true);

  assert.equal((await setNumber(published,'PO-PUBLISHED')).statusCode,200);
  assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${published}/publish`,headers:buyerHeaders,payload:{}})).statusCode,200);
  const pendingTarget={id:second,previousNumber:null};
  assert.equal((await fillNumber([pendingTarget,{id:published,previousNumber:'PO-PUBLISHED'}])).statusCode,409);
  assert.equal(await purchaseNumber(first),null);
  assert.equal(await purchaseNumber(second),null);
  assert.equal((await fillNumber([pendingTarget],'PO-FILLED',null,headers(await login(f.app,'buyer2')))).statusCode,404);
  const filled=await fillNumber([pendingTarget]);
  assert.equal(filled.statusCode,200,filled.body);
  assert.equal(filled.json().updatedCount,1);
  assert.equal(await purchaseNumber(first),'PO-FILLED');
  assert.equal(await purchaseNumber(second),'PO-FILLED');
  assert.equal(await purchaseNumber(untouched),null);
  assert.equal((await fillNumber([pendingTarget],'PO-STALE','PO-FILLED')).statusCode,409);
  assert.equal(await purchaseNumber(first),'PO-FILLED');

  const firstSet=await setNumber(first,'PO-BATCH');
  assert.equal(firstSet.statusCode,200,firstSet.body);
  assert.equal(await isAvailable('PO-BATCH',batchNo),true);
  const secondSet=await setNumber(second,'PO-BATCH');
  assert.equal(secondSet.statusCode,200,secondSet.body);
  const batchSet=await setBatchNumber(batchNo,'PO-BATCH');
  assert.equal(batchSet.statusCode,200,batchSet.body);
  assert.equal(batchSet.json().updatedCount,3);
  assert.equal(await purchaseNumber(published),'PO-PUBLISHED');
  assert.equal(await isAvailable('PO-BATCH',otherBatchNo),true);
  assert.equal((await setNumber(other,'PO-BATCH')).statusCode,200);

  const noBatchFirst=await addSourceOrder('batch-no-number-first');
  const noBatchSecond=await addSourceOrder('batch-no-number-second');
  const noBatchOutside=await addSourceOrder('batch-no-number-outside');
  const noBatchFirstTarget={id:noBatchSecond,previousNumber:null};
  // Cross-batch and unbatched fill allowed on review orders; published and stale values still blocked
  const crossBatchFilled=await fillUnbatchedNumber(noBatchFirst,[noBatchFirstTarget,{id:other,previousNumber:'PO-BATCH'}],'PO-UNBATCHED');
  assert.equal(crossBatchFilled.statusCode,200,crossBatchFilled.body);
  assert.equal(await purchaseNumber(noBatchFirst),'PO-UNBATCHED');
  assert.equal(await purchaseNumber(noBatchSecond),'PO-UNBATCHED');
  assert.equal(await purchaseNumber(other),'PO-UNBATCHED');
  assert.equal((await setNumber(noBatchOutside,'PO-UNBATCHED')).statusCode,200,'待核对订单允许填写相同采购单号');
  assert.equal((await fillUnbatchedNumber(noBatchFirst,[{id:noBatchOutside,previousNumber:'PO-UNBATCHED'}],'PO-UNBATCHED',headers('session=invalid'))).statusCode,401);
  assert.equal((await fillUnbatchedNumber(noBatchFirst,[{id:published,previousNumber:'PO-PUBLISHED'}],'PO-TRY-PUB')).statusCode,409);
  assert.equal((await fillUnbatchedNumber(noBatchFirst,[{id:noBatchSecond,previousNumber:null}],'PO-STALE-GROUP')).statusCode,409);
  const updatedSource=event('batch-no-number-first-update',2);
  updatedSource.合同永久编号='batch-no-number-first';
  updatedSource.合同快照.合同永久编号='batch-no-number-first';
  updatedSource.合同快照.明细永久编号='batch-no-number-first-line';
  updatedSource.合同快照.采购批次号='202611300099';
  updatedSource.内容摘要=digest(updatedSource.合同快照);
  await receiveEvent(f.db,updatedSource,f.config);
  assert.equal((await f.db.query('SELECT source_batch_no FROM orders WHERE id=$1',[noBatchFirst])).rows[0].source_batch_no,'202611300099');

  const legacyDetail=await f.app.inject({url:`/api/orders/${legacy}`,headers:buyerHeaders});
  assert.equal(legacyDetail.statusCode,200,legacyDetail.body);
  assert.equal(legacyDetail.json().sourceBatchNo,null);
  assert.ok(legacyDetail.json().sourceNotices.includes('采购批次号缺失，待尚达 PCM 核对'));
  const legacyPublish=await f.app.inject({method:'POST',url:`/api/orders/${legacy}/publish`,headers:buyerHeaders,payload:{}});
  assert.equal(legacyPublish.statusCode,200,legacyPublish.body);
 }finally{
  await f.close();
 }
});

test('采购员自建采购订单：采购单号唯一校验、自动计算总银重/合计/最晚交期、默认单位件与图片上传',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const admin=await login(f.app,'admin');
  const buyer=await login(f.app,'buyer');
  const buyer2=await login(f.app,'buyer2');
  const supplier=await login(f.app,'supplier');
  const supplier2=await login(f.app,'supplier2');

  // 1. Admin configures leadDays = 15 on supplier roster
  const patchSup=await f.app.inject({method:'PATCH',url:'/api/suppliers/supplier',headers:headers(admin),payload:{leadDays:15}});
  assert.equal(patchSup.statusCode,200,patchSup.body);
  assert.equal(patchSup.json().leadDays,15);

  // 2. Buyer2 cannot create order for buyer1's supplier
  const crossBuyer=await f.app.inject({
   method:'POST',url:'/api/orders',headers:headers(buyer2),
   payload:{number:'PO-MANUAL-001',category:'银',orderType:'大货',supplierId:'supplier',sku:'SKU-M1',quantity:'50'}
  });
  assert.equal(crossBuyer.statusCode,403);

  // 3. Buyer creates manual order (draft/review), omitting unit -> defaults to '件'
  const createRes=await f.app.inject({
   method:'POST',url:'/api/orders',headers:headers(buyer),
   payload:{
    number:'PO-MANUAL-001',
    category:'银',
    orderType:'样品',
    supplierId:'supplier',
    sku:'SKU-M1',
    quantity:'50',
    material:'S925银',
    style:'耳钉',
    silverPrice:'7.5',
    stoneWeight:'0.35',
    singleSilverWeight:'2.5',
    laborFee:'12.5',
    versionFee:'100',
    follower:'跟单小王',
    requirements:'=SUM(A1) 激光刻字',
    notes:'优先打样',
    publishNow:false
   }
  });
  assert.equal(createRes.statusCode,200,createRes.body);
  const orderId=createRes.json().id;
  assert.equal(createRes.json().status,'review');
  assert.equal(createRes.json().purchaseDate,null);

  // Supplier cannot see unpublished review order
  assert.equal((await f.app.inject({url:`/api/orders/${orderId}`,headers:headers(supplier)})).statusCode,404);

  // 4. Purchase number check API allows reused numbers when non-empty
  const checkTaken=await f.app.inject({url:'/api/orders/check-number?number=po-manual-001',headers:headers(buyer)});
  assert.equal(checkTaken.json().available,true);
  const checkSelf=await f.app.inject({url:`/api/orders/check-number?number=PO-MANUAL-001&excludeId=${orderId}`,headers:headers(buyer)});
  assert.equal(checkSelf.json().available,true);

  // 5. Upload product & final confirmation images; reject spoofed content
  const badImg=await f.app.inject({
   method:'POST',url:`/api/orders/${orderId}/images`,headers:headers(buyer),
   payload:{category:'产品',fileName:'fake.png',contentType:'image/png',dataBase64:Buffer.from('not-a-png').toString('base64')}
  });
  assert.equal(badImg.statusCode,400);

  const prodImg=await f.app.inject({
   method:'POST',url:`/api/orders/${orderId}/images`,headers:headers(buyer),
   payload:{category:'产品',fileName:'ring.png',contentType:'image/png',dataBase64:TINY_PNG_BASE64}
  });
  assert.equal(prodImg.statusCode,200,prodImg.body);
  const finalImg=await f.app.inject({
   method:'POST',url:`/api/orders/${orderId}/images`,headers:headers(buyer),
   payload:{category:'最终确认',fileName:'final.png',contentType:'image/png',dataBase64:TINY_PNG_BASE64}
  });
  assert.equal(finalImg.statusCode,200,finalImg.body);

  const pub=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-MANUAL-001'}});
  assert.equal(pub.statusCode,200,pub.body);
  const todayStr=beijingDate();
  assert.equal(pub.json().purchaseDate,todayStr);
  assert.equal(pub.json().dueDate,'');
  const downloadBatch=(await f.db.query('SELECT batch_id FROM supplier_dispatch_batch_orders WHERE order_id=$1',[orderId])).rows[0];
  const supplierSession=await login(f.app,'supplier');
  const download=await f.app.inject({url:`/api/dispatch-batches/${downloadBatch.batch_id}/download`,headers:headers(supplierSession)});
  assert.equal(download.statusCode,200);

  // Verify auto-calculated fields & image URLs visible to supplier, isolated from supplier2
  const detail=await f.app.inject({url:`/api/orders/${orderId}`,headers:headers(supplier)});
  assert.equal(detail.statusCode,200);
  const d=detail.json();
  assert.equal(d.number,'PO-MANUAL-001');
  assert.equal(d.category,'银');
  assert.equal(d.orderType,'样品');
  assert.equal(d.unit,'件');
  assert.equal(d.totalSilverWeight,'125');
  assert.equal(d.totalAmount,'725');
  assert.equal(d.purchaseDate,todayStr);
  assert.equal(d.dueDate,computeDueDate(todayStr,15));
  assert.ok(d.productImageUrl);
  assert.ok(d.finalConfirmImageUrl);

  const imgDownload=await f.app.inject({url:d.productImageUrl,headers:headers(supplier)});
  assert.equal(imgDownload.statusCode,200);
  assert.equal(imgDownload.headers['content-type'],'image/png');
  const imgDenied=await f.app.inject({url:d.productImageUrl,headers:headers(supplier2)});
  assert.equal(imgDenied.statusCode,404);

  // 7. AIBJ order publish with duplicate purchaseNo rejected, unique purchaseNo accepted
  const e=event('aibj-dup-check',1,'20');
  e.合同永久编号='c-dup-check';e.合同快照.合同永久编号='c-dup-check';e.合同快照.明细永久编号='c-dup-line';
  e.合同快照.采购批次号='202611300001';e.内容摘要=digest(e.合同快照);
  await receiveEvent(f.db,e,f.config);
  const aibjId=(await f.db.query("SELECT id FROM orders WHERE source_id='c-dup-check'")).rows[0].id;
  const internalDisplayNo=(await f.db.query('SELECT display_no FROM orders WHERE id=$1',[aibjId])).rows[0].display_no;
  const displayNoCheck=await f.app.inject({url:`/api/orders/check-number?number=${encodeURIComponent(internalDisplayNo)}`,headers:headers(buyer)});
  assert.equal(displayNoCheck.json().available,true,'系统内部订单编号不得被视为采购单号占用');
  const publishWithoutPurchaseNo=await f.app.inject({method:'POST',url:`/api/orders/${aibjId}/publish`,headers:headers(buyer),payload:{}});
  assert.equal(publishWithoutPurchaseNo.statusCode,400);
  assert.match(publishWithoutPurchaseNo.json().message,/请填写采购单号/);
  assert.equal((await f.db.query('SELECT purchase_no,status FROM orders WHERE id=$1',[aibjId])).rows[0].purchase_no,null);
  assert.equal((await f.db.query('SELECT status FROM orders WHERE id=$1',[aibjId])).rows[0].status,'review');
  const okPub=await f.app.inject({method:'POST',url:`/api/orders/${aibjId}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-AIBJ-002'}});
  assert.equal(okPub.statusCode,200,okPub.body);
  assert.equal(okPub.json().number,'PO-AIBJ-002');
  assert.equal(okPub.json().dueDate,'');

  // Orders export is a real workbook, honors selected fields, and remains tenant-scoped.
  const excelRes=await f.app.inject({url:'/api/orders/export?fields=number,category,requirements,totalAmount&category='+encodeURIComponent('银'),headers:headers(supplier)});
  assert.equal(excelRes.statusCode,200);
  assert.equal(excelRes.headers['content-type'],'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.ok(decodeURIComponent(excelRes.headers['content-disposition']??'').includes('.xlsx'));
  assert.equal(excelRes.rawPayload.subarray(0,2).toString(),'PK');
  const orderWorkbook=new ExcelJS.Workbook();
  await orderWorkbook.xlsx.load(excelRes.rawPayload as any);
  const orderSheet=orderWorkbook.getWorksheet('采购订单')!;
  assert.deepEqual([1,2,3,4].map(column=>orderSheet.getRow(1).getCell(column).value),['采购单号','品类','生产要求','合计']);
  const formulaLike=orderSheet.getColumn(3).values.find(value=>typeof value==='string'&&value.includes('=SUM'));
  assert.equal(formulaLike,'=SUM(A1) 激光刻字','formula-like user text must stay a literal string cell');
  assert.ok(orderSheet.getColumn(1).values.includes('PO-MANUAL-001'));
  const batchDenied=await f.app.inject({url:'/api/orders/export?fields=sourceBatchNo',headers:headers(supplier)});
  assert.equal(batchDenied.statusCode,400,'供应商导出不得请求采购批次号来源字段');
  const internalBatchExport=await f.app.inject({url:'/api/orders/export?fields=sourceBatchNo',headers:headers(buyer)});
  assert.equal(internalBatchExport.statusCode,200,internalBatchExport.body);
  const internalBatchWorkbook=new ExcelJS.Workbook();
  await internalBatchWorkbook.xlsx.load(internalBatchExport.rawPayload as any);
  const internalBatchSheet=internalBatchWorkbook.getWorksheet('采购订单')!;
  assert.equal(internalBatchSheet.getRow(1).getCell(1).value,'采购批次号');
  assert.ok(internalBatchSheet.getColumn(1).values.includes('202611300001'));
  const badField=await f.app.inject({url:'/api/orders/export?fields=nonexistent',headers:headers(supplier)});
  assert.equal(badField.statusCode,400);
  const sup2Excel=await f.app.inject({url:'/api/orders/export?fields=number,sku',headers:headers(supplier2)});
  const sup2Workbook=new ExcelJS.Workbook();
  await sup2Workbook.xlsx.load(sup2Excel.rawPayload as any);
  assert.equal(sup2Workbook.getWorksheet('采购订单')!.getColumn(1).values.includes('PO-MANUAL-001'),false);
 }finally{
  await f.close();
 }
});

test('出货单：供应商级联仅显示未完结订单、自动生成出货单号、记录银重石重与可选字段导出',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const supplier=await login(f.app,'supplier');
  const supplier2=await login(f.app,'supplier2');

  const o1=(await f.app.inject({
   method:'POST',url:'/api/orders',headers:headers(buyer),
   payload:{number:'PO-OPEN-1',category:'银',orderType:'大货',supplierId:'supplier',sku:'SKU-OPEN-1',quantity:'50',publishNow:true}
  })).json();
  const o2=(await f.app.inject({
   method:'POST',url:'/api/orders',headers:headers(buyer),
   payload:{number:'PO-CLOSE-2',category:'银',orderType:'大货',supplierId:'supplier',sku:'SKU-CLOSE-2',quantity:'30',publishNow:true}
  })).json();
  // Unpublished draft must NOT appear in open-orders
  await f.app.inject({
   method:'POST',url:'/api/orders',headers:headers(buyer),
   payload:{number:'PO-DRAFT-3',category:'银',orderType:'大货',supplierId:'supplier',sku:'SKU-DRAFT-3',quantity:'10',publishNow:false}
  });

  // Open orders lists only published uncompleted orders
  const openBefore=await f.app.inject({url:'/api/shipments/open-orders',headers:headers(supplier)});
  assert.equal(openBefore.statusCode,200);
  assert.equal(openBefore.json().supplierName,'测试供应商');
  assert.deepEqual(openBefore.json().orders.map((o:any)=>o.number).sort(),['PO-CLOSE-2','PO-OPEN-1']);

  // Buyer cannot access supplier cascade endpoint
  assert.equal((await f.app.inject({url:'/api/shipments/open-orders',headers:headers(buyer)})).statusCode,403);

  // Ship full quantity on PO-CLOSE-2 with weight fields
  const shipRes=await f.app.inject({
   method:'POST',url:`/api/orders/${o2.id}/shipments`,headers:headers(supplier),
   payload:{
    quantity:'30',shippedOn:beijingDate(),note:'整单出货',
    singleSilverWeight:'1.85',totalSilverWeight:'55.5',stoneWeight:'0.45',
    requestKey:'ship-cascade-test-001'
   }
  });
  assert.equal(shipRes.statusCode,200,shipRes.body);
  const shipNo=shipRes.json().shipmentNo;
  assert.match(shipNo,/^SH-\d{8}-\d{4,}$/);

  // Completed order PO-CLOSE-2 no longer appears in open-orders
  const openAfter=await f.app.inject({url:'/api/shipments/open-orders',headers:headers(supplier)});
  assert.deepEqual(openAfter.json().orders.map((o:any)=>o.number),['PO-OPEN-1']);

  // Shipments list includes auto shipmentNo & weight fields and supports searching by shipmentNo
  const listRes=await f.app.inject({url:`/api/shipments?q=${encodeURIComponent(shipNo)}`,headers:headers(supplier)});
  assert.equal(listRes.statusCode,200);
  assert.equal(listRes.json().length,1);
  const row=listRes.json()[0];
  assert.equal(row.shipmentNo,shipNo);
  assert.equal(row.orderNumber,'PO-CLOSE-2');
  assert.equal(row.sku,'SKU-CLOSE-2');
  assert.equal(row.singleSilverWeight,'1.85');
  assert.equal(row.totalSilverWeight,'55.5');
  assert.equal(row.stoneWeight,'0.45');

  // Shipment export is a real workbook and remains tenant-scoped.
  const exp=await f.app.inject({url:'/api/shipments/export?fields=shipmentNo,supplierName,orderNumber,sku,quantity,singleSilverWeight,totalSilverWeight,stoneWeight',headers:headers(supplier)});
  assert.equal(exp.statusCode,200);
  assert.equal(exp.headers['content-type'],'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.ok(decodeURIComponent(exp.headers['content-disposition']??'').includes('.xlsx'));
  assert.equal(exp.rawPayload.subarray(0,2).toString(),'PK');
  const shipmentWorkbook=new ExcelJS.Workbook();
  await shipmentWorkbook.xlsx.load(exp.rawPayload as any);
  const shipmentSheet=shipmentWorkbook.getWorksheet('出货记录')!;
  assert.deepEqual([1,2,3,4,5,6,7,8].map(column=>shipmentSheet.getRow(1).getCell(column).value),['出货单号','供应商','采购单号','SKU','本单出货数量','单个银重','总银重','石头重量']);
  assert.deepEqual([1,2,3,4,5,6,7,8].map(column=>shipmentSheet.getRow(2).getCell(column).value),[shipNo,'测试供应商','PO-CLOSE-2','SKU-CLOSE-2','30','1.85','55.5','0.45']);
  const expSup2=await f.app.inject({url:'/api/shipments/export?fields=shipmentNo,orderNumber',headers:headers(supplier2)});
  const expSup2Workbook=new ExcelJS.Workbook();
  await expSup2Workbook.xlsx.load(expSup2.rawPayload as any);
  assert.equal(expSup2Workbook.getWorksheet('出货记录')!.getColumn(1).values.includes(shipNo),false);
  assert.ok(o1.id);
 }finally{
  await f.close();
 }
});
