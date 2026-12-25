import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import ExcelJS from 'exceljs';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {beijingDate} from '../server/context.js';

test('同次下发按供应商、采购单号和模板拆分，每份 Excel 仅一个工作表和采购单号',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const admin=await login(f.app,'admin');
  const supplier1=await login(f.app,'supplier');
  const supplier2=await login(f.app,'supplier2');
  const supplierAll=await login(f.app,'supplier-all');

  // Create 5 draft (待下发) orders across 2 suppliers, multiple purchase numbers, and all 4 categories
  const createDraft=async(payload:Record<string,unknown>)=>{
   const r=await f.app.inject({method:'POST',url:'/api/orders',headers:headers(admin),payload});
   assert.equal(r.statusCode,200,r.body);
   return r.json().id as string;
  };

  const o1=await createDraft({number:'PO-101',category:'银',orderType:'大货',supplierId:'supplier',sku:'SKU-B2',quantity:'10',unit:'件',material:'S925银',laborFee:'5',versionFee:'20',singleSilverWeight:'2.5',publishNow:false});
  const o2=await createDraft({number:'PO-102',category:'银',orderType:'样品',supplierId:'supplier',sku:'SKU-A1',quantity:'5',unit:'件',material:'S925银',laborFee:'8',versionFee:'0',singleSilverWeight:'3',publishNow:false});
  const o3=await createDraft({number:'PO-103',category:'金货',orderType:'大货',supplierId:'supplier',sku:'GOLD-01',quantity:'4',unit:'件',material:'14K金',laborFee:'30',publishNow:false});
  const o4=await createDraft({number:'PO-104',category:'易发配件',orderType:'大货',supplierId:'supplier',sku:'CHAIN-01',quantity:'200',unit:'条',material:'S925银',laborFee:'1.5',publishNow:false});
  const o5=await createDraft({number:'PO-201',category:'非银',orderType:'大货',supplierId:'supplier2',sku:'STEEL-01',quantity:'50',unit:'件',material:'不锈钢',laborFee:'3',versionFee:'10',publishNow:false});

  // Single batch dispatch across all 5 orders
  const pubRes=await f.app.inject({
   method:'POST',
   url:'/api/orders/publish-batch',
   headers:headers(admin),
   payload:{items:[{id:o1,urgent:true},{id:o2},{id:o3},{id:o4},{id:o5}]}
  });
  assert.equal(pubRes.statusCode,200,pubRes.body);
  const pub=pubRes.json();
  assert.equal(pub.publishedCount,5);
  assert.equal(pub.dispatchBatches.length,5);

  const silverBatch=pub.dispatchBatches.find((batch:any)=>batch.fileName.includes('PO-101'));
  const goldBatch=pub.dispatchBatches.find((b:any)=>b.supplierId==='supplier'&&b.category==='金货');
  const yifaBatch=pub.dispatchBatches.find((b:any)=>b.supplierId==='supplier'&&b.category==='易发配件');
  const otherBatch=pub.dispatchBatches.find((b:any)=>b.supplierId==='supplier2'&&b.category==='非银');
  assert.ok(silverBatch&&goldBatch&&yifaBatch&&otherBatch);
  assert.equal(silverBatch.orderCount,1);
  assert.match(silverBatch.fileName,/^测试供应商-PO-101-\d{8}\.xlsx$/);
  assert.deepEqual(pub.dispatchBatches.filter((batch:any)=>batch.supplierId==='supplier').map((batch:any)=>batch.fileName.slice(-7,-5)),['01','02','03','04']);
  assert.match(otherBatch.fileName,/^其他供应商-PO-201-\d{6}01\.xlsx$/);
  const s1List=await f.app.inject({method:'GET',url:'/api/dispatch-batches?paged=1',headers:headers(supplier1)});
  assert.equal(s1List.statusCode,200);
  assert.equal(s1List.json().total,4);
  const s1Silver=s1List.json().items.find((b:any)=>b.id===silverBatch.id);
  assert.ok(s1Silver);
  assert.deepEqual(s1Silver.purchaseNos,['PO-101']);
  const oldName='测试供应商-银-20261211090315.xlsx';
  await f.db.query('UPDATE supplier_dispatch_batches SET file_name=$1 WHERE id=$2',[oldName,silverBatch.id]);
  const filtered=await f.app.inject({url:'/api/dispatch-batches?paged=1&pageSize=1&q=PO-101',headers:headers(supplier1)});
  assert.equal(filtered.json().items[0].fileName,silverBatch.fileName);
  const detail=await f.app.inject({url:`/api/dispatch-batches/${silverBatch.id}`,headers:headers(supplier1)});
  assert.equal(detail.json().fileName,silverBatch.fileName);
  assert.equal((await f.db.query('SELECT file_name FROM supplier_dispatch_batches WHERE id=$1',[silverBatch.id])).rows[0].file_name,oldName);

  const s1CrossDetail=await f.app.inject({method:'GET',url:`/api/dispatch-batches/${otherBatch.id}`,headers:headers(supplier1)});
  assert.equal(s1CrossDetail.statusCode,404);
  const s1CrossDl=await f.app.inject({method:'GET',url:`/api/dispatch-batches/${otherBatch.id}/download`,headers:headers(supplier1)});
  assert.equal(s1CrossDl.statusCode,404);

  // Verify supplier2 sees ONLY its 1 batch
  const s2List=await f.app.inject({method:'GET',url:'/api/dispatch-batches?paged=1',headers:headers(supplier2)});
  assert.equal(s2List.statusCode,200);
  assert.equal(s2List.json().total,1);

  const allList=await f.app.inject({method:'GET',url:'/api/dispatch-batches?paged=1',headers:headers(supplierAll)});
  assert.equal(allList.statusCode,200);
  assert.equal(allList.json().total,5);
  for(const batch of pub.dispatchBatches){
   const response=await f.app.inject({method:'GET',url:`/api/dispatch-batches/${batch.id}/download`,headers:headers(admin)});
   const book=new ExcelJS.Workbook();
   await book.xlsx.load(response.rawPayload as any);
   assert.equal(book.worksheets.length,1);
   const numbers=new Set<string>();
   book.worksheets[0].getColumn(2).eachCell(cell=>{if(cell.text.startsWith('PO-'))numbers.add(cell.text);});
   assert.equal(numbers.size,1);
   assert.ok(batch.fileName.includes([...numbers][0]));
  }
  assert.equal((await f.db.query('SELECT first_download_at FROM orders WHERE id=$1',[o1])).rows[0].first_download_at,null);

  const dlSilver=await f.app.inject({method:'GET',url:`/api/dispatch-batches/${silverBatch.id}/download`,headers:headers(supplier1)});
  assert.equal(dlSilver.statusCode,200);
  assert.match(String(dlSilver.headers['content-type']),/spreadsheetml/);
  assert.ok(String(dlSilver.headers['content-disposition']).includes(encodeURIComponent(silverBatch.fileName)));
  const wbSilver=new ExcelJS.Workbook();
  await wbSilver.xlsx.load(dlSilver.rawPayload as any);
  assert.equal(wbSilver.worksheets.length,1);
  const wsSilver=wbSilver.worksheets[0]!;
  assert.equal(wsSilver.name,'测试供应商-银');
  assert.equal(wsSilver.getCell('B4').value,'PO-101');
  assert.equal(wsSilver.getCell('C4').value,'SKU-B2');
  assert.equal(wsSilver.getCell('F4').value,10);
  const noteIndex=(wsSilver.getRow(3).values as unknown[]).indexOf('供应商备注汇总');
  const urgent=(wsSilver.getRow(4).getCell(noteIndex).value as ExcelJS.CellRichTextValue).richText.at(-1)!;
  assert.equal(urgent.text,'加急');
  assert.equal(urgent.font?.color?.argb,'FFFF0000');

  // Download & inspect Gold Excel (采购导出模板 -> 金货)
  const dlGold=await f.app.inject({method:'GET',url:`/api/dispatch-batches/${goldBatch.id}/download`,headers:headers(supplier1)});
  assert.equal(dlGold.statusCode,200);
  const wbGold=new ExcelJS.Workbook();
  await wbGold.xlsx.load(dlGold.rawPayload as any);
  assert.equal(wbGold.worksheets.length,1);
  assert.equal(wbGold.worksheets[0]!.name,'金货');
  assert.equal(wbGold.worksheets[0]!.getCell('B3').value,'PO-103');
  assert.equal(wbGold.worksheets[0]!.getCell('D3').value,'GOLD-01');

  // Download & inspect Yifa Excel (采购导出模板 -> 易发配件)
  const dlYifa=await f.app.inject({method:'GET',url:`/api/dispatch-batches/${yifaBatch.id}/download`,headers:headers(supplier1)});
  assert.equal(dlYifa.statusCode,200);
  const wbYifa=new ExcelJS.Workbook();
  await wbYifa.xlsx.load(dlYifa.rawPayload as any);
  assert.equal(wbYifa.worksheets.length,1);
  assert.equal(wbYifa.worksheets[0]!.name,'易发配件');
  assert.equal(wbYifa.worksheets[0]!.getCell('B4').value,'PO-104');
  assert.equal(wbYifa.worksheets[0]!.getCell('D4').value,'CHAIN-01');
 }finally{
  await f.close();
 }
});

test('发货工作台：多行级联录入、草稿箱持久化隔离、提交写入发货记录与幂等校验',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const supplier1=await login(f.app,'supplier');
  const supplier2=await login(f.app,'supplier2');

  // Create and immediately publish 2 orders with same supplier
  const createPublished=async(number:string,sku:string,quantity:string)=>{
   const r=await f.app.inject({
    method:'POST',
    url:'/api/orders',
    headers:headers(buyer),
    payload:{number,category:'银',orderType:'大货',supplierId:'supplier',sku,quantity,unit:'件',singleSilverWeight:'2',publishNow:true}
   });
   assert.equal(r.statusCode,200,r.body);
   return r.json().id as string;
  };
  const o1=await createPublished('PO-WB-1','WB-SKU-1','20');
  const o2=await createPublished('PO-WB-2','WB-SKU-2','15');

  // Open orders endpoint returns both with category & remainingQuantity
  const openRes=await f.app.inject({method:'GET',url:'/api/shipments/open-orders',headers:headers(supplier1)});
  assert.equal(openRes.statusCode,200);
  const openOrders=openRes.json().orders;
  assert.equal(openOrders.length,2);
  assert.equal(openOrders[0].category,'银');

  const today=beijingDate();
  const tomorrow=new Date(Date.parse(today)+86400000).toISOString().slice(0,10);
  // Auto-save working draft (PUT /api/shipment-workbench/draft) & verify isolation
  const saveActive=await f.app.inject({
   method:'PUT',
   url:'/api/shipment-workbench/draft',
   headers:headers(supplier1),
   payload:{
    title:'工作台草稿',
    shippedOn:today,
    note:'顺丰标快',
    rows:[
     {rowId:'r1',orderNumber:'PO-WB-1',orderId:o1,sku:'WB-SKU-1',quantity:'10',singleSilverWeight:'2',totalSilverWeight:'20',stoneWeight:'0.5',shippedOn:today,nextShipmentDate:tomorrow,note:'改发10件'},
     {rowId:'r2',orderNumber:'PO-WB-2',orderId:o2,sku:'WB-SKU-2',quantity:'5',singleSilverWeight:'2',totalSilverWeight:'10',stoneWeight:'',shippedOn:today,note:''}
    ]
   }
  });
  assert.equal(saveActive.statusCode,200,saveActive.body);
  assert.equal(saveActive.json().draft.rowCount,2);

  // Reading back active draft works for supplier1 and is isolated from supplier2
  const getActive1=await f.app.inject({method:'GET',url:'/api/shipment-workbench/draft',headers:headers(supplier1)});
  assert.equal(getActive1.statusCode,200);
  assert.equal(getActive1.json().draft.rows.length,2);
  assert.equal(getActive1.json().draft.rows[0].nextShipmentDate,tomorrow);
  assert.equal(getActive1.json().draft.rows[1].nextShipmentDate,undefined);
  const getActive2=await f.app.inject({method:'GET',url:'/api/shipment-workbench/draft',headers:headers(supplier2)});
  assert.equal(getActive2.statusCode,200);
  assert.equal(getActive2.json().draft,null);

  // Duplicate orderId rejected
  const dupRes=await f.app.inject({
   method:'POST',
   url:'/api/shipment-workbench/commit',
   headers:headers(supplier1),
   payload:{
    shippedOn:today,
    note:'',
    requestKey:randomUUID(),
    items:[
     {orderId:o1,quantity:'5',singleSilverWeight:'',totalSilverWeight:'',stoneWeight:'',note:''},
     {orderId:o1,quantity:'5',singleSilverWeight:'',totalSilverWeight:'',stoneWeight:'',note:''}
    ]
   }
  });
  assert.equal(dupRes.statusCode,400);

  for(const nextShipmentDate of [undefined,'','2026-02-30','2000-01-01']){
   const invalid=await f.app.inject({method:'POST',url:'/api/shipment-workbench/commit',headers:headers(supplier1),payload:{
    shippedOn:today,requestKey:randomUUID(),items:[{orderId:o1,quantity:'20'},{orderId:o2,quantity:'14.9999',nextShipmentDate}]
   }});
   assert.equal(invalid.statusCode,400,invalid.body);
   assert.match(invalid.body,/预计下次发货日期/);
  }
  assert.equal((await f.db.query('SELECT id FROM shipments')).rowCount,0);
  assert.equal((await f.db.query('SELECT id FROM shipment_workbench_drafts')).rowCount,1);

  // Commit workbench rows -> writes to shipments & automatically clears active draft!
  const reqKey=randomUUID();
  const commitRes=await f.app.inject({
   method:'POST',
   url:'/api/shipment-workbench/commit',
   headers:headers(supplier1),
   payload:{
    shippedOn:today,
    note:'顺丰标快 2箱',
    requestKey:reqKey,
    items:[
     {orderId:o1,quantity:'10',singleSilverWeight:'2',totalSilverWeight:'20',stoneWeight:'0.5',shippedOn:today,nextShipmentDate:tomorrow,note:'改发10件'},
     {orderId:o2,quantity:'5',singleSilverWeight:'2',totalSilverWeight:'10',stoneWeight:'',shippedOn:today,nextShipmentDate:today,note:''}
    ]
   }
  });
  assert.equal(commitRes.statusCode,200,commitRes.body);
  const committed=commitRes.json();
  assert.equal(committed.totalItems,2);
  assert.equal(committed.batches.length,1);
  assert.match(committed.batches[0].shipmentNo,/^SH-\d{8}-\d{4}$/);

  // Idempotent retry returns exact same shipmentNo
  const retryRes=await f.app.inject({
   method:'POST',
   url:'/api/shipment-workbench/commit',
   headers:headers(supplier1),
   payload:{
    shippedOn:today,
    note:'顺丰标快 2箱',
    requestKey:reqKey,
    items:[
     {orderId:o1,quantity:'10',singleSilverWeight:'2',totalSilverWeight:'20',stoneWeight:'0.5',shippedOn:today,nextShipmentDate:tomorrow,note:'改发10件'},
     {orderId:o2,quantity:'5',singleSilverWeight:'2',totalSilverWeight:'10',stoneWeight:'',shippedOn:today,nextShipmentDate:today,note:''}
    ]
   }
  });
  assert.equal(retryRes.statusCode,200);
  assert.equal(retryRes.json().batches[0].shipmentNo,committed.batches[0].shipmentNo);

  // Active working draft was cleared automatically on commit
  const afterActive=await f.app.inject({method:'GET',url:'/api/shipment-workbench/draft',headers:headers(supplier1)});
  assert.equal(afterActive.statusCode,200);
  assert.equal(afterActive.json().draft,null);

  // Shipments list contains both committed rows
  const shipList=await f.app.inject({method:'GET',url:'/api/shipments?paged=1',headers:headers(supplier1)});
  assert.equal(shipList.statusCode,200);
  assert.equal(shipList.json().total,2);
  for(const line of shipList.json().items)assert.equal(line.nextShipmentDate,line.orderId===o1?tomorrow:today);
  const post=(url:string,body:object)=>f.app.inject({method:'POST',url,headers:headers(supplier1),payload:{shippedOn:today,requestKey:randomUUID(),...body}});
  assert.equal((await post(`/api/orders/${o1}/shipments`,{quantity:'9'})).statusCode,400);
  assert.equal((await post('/api/shipments/batch',{items:[{orderId:o2,quantity:'9'}]})).statusCode,400);
  assert.equal((await post('/api/shipment-workbench/commit',{items:[{orderId:o1,quantity:'10'},{orderId:o2,quantity:'10'}]})).statusCode,200);
  const detail=(await f.app.inject({url:`/api/orders/${o1}`,headers:headers(buyer)})).json();
  assert.deepEqual(detail.shipments.map((line:{nextShipmentDate:string|null})=>line.nextShipmentDate),[null,tomorrow]);
  const exported=await f.app.inject({url:'/api/shipments/export?fields=sku,nextShipmentDate',headers:headers(buyer)});
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(exported.rawPayload as any);
  const dates=workbook.worksheets[0]!.getColumn(2).values;
  assert.ok(dates.includes('预计下次发货日期')&&dates.includes(tomorrow)&&dates.includes(today));
 }finally{
  await f.close();
 }
});
