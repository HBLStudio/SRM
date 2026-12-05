import {test} from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {receiveEvent} from '../server/integration.js';
import {digest,event as makeEvent} from './events.js';

async function buildAibjLikeWorkbook(sheets:Array<{
 name:string;
 headerRow:number;
 headers:string[];
 rows:Array<{values:(string|number)[];mergeRows?:number}>;
 includeImage?:boolean;
}>):Promise<string>{
 const wb=new ExcelJS.Workbook();
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=','base64');
 for(const spec of sheets){
  const ws=wb.addWorksheet(spec.name);
  if(spec.headerRow>1)ws.getCell(1,1).value='采 购 合 同';
  spec.headers.forEach((label,index)=>{
   ws.getCell(spec.headerRow,index+1).value=label;
   if(label==='匹配码')ws.getColumn(index+1).hidden=true;
  });
  let currentRow=spec.headerRow+1;
  for(const rowSpec of spec.rows){
   rowSpec.values.forEach((value,index)=>{
    ws.getCell(currentRow,index+1).value=value;
   });
   const span=rowSpec.mergeRows??1;
   if(span>1){
    for(let col=1;col<=spec.headers.length;col++){
     ws.mergeCells(currentRow,col,currentRow+span-1,col);
    }
   }
   currentRow+=span;
  }
  ws.getCell(currentRow,1).value='合计：';
  if(spec.includeImage){
   const imageId=wb.addImage({buffer:png as any,extension:'png'});
   ws.addImage(imageId,{tl:{col:2,row:spec.headerRow},ext:{width:20,height:20}});
  }
 }
 return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}

test('Excel 匹配码回填采购单号：支持多工作表、合并行、含图工作簿、同批同供应商共用与冲突拦截',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  await f.db.query(`INSERT INTO suppliers(id,source_id,name,buyer_id,active)
   VALUES('supplier-b','SUP-00002','第二供应商','buyer2',true) ON CONFLICT(id) DO NOTHING`);
  const buyer=await login(f.app,'buyer');
  const buyer2=await login(f.app,'buyer2');
  const admin=await login(f.app,'admin');
  const supplier=await login(f.app,'supplier');

  // Seed 4 AIBJ orders:
  // o1, o2: supplier 1, batch 26120301, review (same SKU allowed!)
  // o3: supplier 1, batch 26120301, published (already has PO-PUB)
  // o4: supplier 2, batch 26120301, review (different supplier!)
  // o5: supplier 1, batch 26120302, review (different batch!)
  const push=async(contractId:string,displayNo:string,sku:string,batchNo:string,supplierCode='source-supplier',supplierName='测试供应商')=>{
   const base=makeEvent(`evt-${contractId}`,1,'100');
   base.合同永久编号=contractId;
   base.合同快照={
    ...base.合同快照,
    合同永久编号:contractId,
    合同显示编号:displayNo,
    采购批次号:batchNo,
    供应商永久编号:supplierCode,
    供应商名称:supplierName,
    明细永久编号:`${contractId}-line`,
    SKU:sku,
   };
   base.内容摘要=digest(base.合同快照);
   await receiveEvent(f.db,base,f.config);
  };

  await push('c-1','HT202612030001','SKU-SAME','26120301');
  await push('c-2','HT202612030002','SKU-SAME','26120301');
  await push('c-3','HT202612030003','SKU-GOLD','26120301');
  await push('c-4','HT202612030004','SKU-OTHER-SUP','26120301','SUP-00002','第二供应商');
  await push('c-5','HT202612030005','SKU-NEXT-BATCH','26120302');
  // Mark c-3 as published with existing purchase_no PO-PUB
  await f.db.query(`UPDATE orders SET status='published',purchase_no='PO-PUB',display_no='PO-PUB' WHERE source_id='c-3'`);

  const preview=(file:string,session=buyer)=>f.app.inject({
   method:'POST',
   url:'/api/orders/purchase-number/import/preview',
   headers:headers(session),
   payload:{file},
  });
  const commit=(items:any[],session=buyer,key='backfill-key-1')=>f.app.inject({
   method:'POST',
   url:'/api/orders/purchase-number/import',
   headers:{...headers(session),'x-idempotency-key':key},
   payload:{items},
  });

  // 1. Supplier role forbidden
  const validWb=await buildAibjLikeWorkbook([
   {
    name:'军盛饰品-银',
    headerRow:3,
    headers:['序号','采购单号','SKU','图片','数量','匹配码'],
    includeImage:true,
    rows:[
     {values:[1,'PO-20261203-A','SKU-SAME','',10,'HT202612030001'],mergeRows:3},
     {values:[2,'PO-20261203-A','SKU-SAME','',20,'HT202612030002']},
    ],
   },
   {
    name:'金货',
    headerRow:2,
    headers:['序号','采购单号','CAD图','SKU','数量','匹配码'],
    rows:[
     {values:[1,'PO-PUB','','SKU-GOLD',5,'HT202612030003']},
     {values:[2,'','','SKU-NEXT-BATCH',8,'HT202612030005']},
    ],
   },
  ]);
  assert.equal((await preview(validWb,supplier)).statusCode,403);

  // 2. Legacy workbook without 匹配码 rejected cleanly
  const legacyWb=await buildAibjLikeWorkbook([
   {name:'军盛饰品-银',headerRow:3,headers:['序号','采购单号','SKU'],rows:[{values:[1,'PO-1','SKU-SAME']}]},
  ]);
  const legacyRes=await preview(legacyWb);
  assert.equal(legacyRes.statusCode,400);
  assert.match(legacyRes.json().message,/匹配码/);

  // 3. Valid multi-sheet workbook with merged rows & images previews cleanly:
  //    c-1 & c-2 -> update (sharing same PO-20261203-A in same batch & supplier)
  //    c-3 -> skip (published with same PO-PUB)
  //    c-5 -> skip (blank purchaseNo)
  const previewRes=await preview(validWb);
  assert.equal(previewRes.statusCode,200,previewRes.body);
  const previewBody=previewRes.json();
  assert.equal(previewBody.totalRows,4);
  assert.equal(previewBody.updateCount,2);
  assert.equal(previewBody.skipCount,2);
  assert.equal(previewBody.errorCount,0);
  assert.deepEqual(previewBody.sheetNames,['军盛饰品-银','金货']);

  const commitItems=previewBody.rows
   .filter((r:any)=>r.status==='update')
   .map((r:any)=>({orderId:r.orderId,matchCode:r.matchCode,purchaseNo:r.purchaseNo,previousNumber:r.previousNumber}));

  // Commit + idempotency replay
  const commitRes=await commit(commitItems);
  assert.equal(commitRes.statusCode,200,commitRes.body);
  assert.deepEqual(commitRes.json(),{ok:true,updatedCount:2});
  const replayRes=await commit(commitItems);
  assert.equal(replayRes.statusCode,200);
  assert.deepEqual(replayRes.json(),{ok:true,updatedCount:2});

  const saved=(await f.db.query(`SELECT source_id,purchase_no,display_no FROM orders WHERE source_id IN ('c-1','c-2','c-3','c-5') ORDER BY source_id`)).rows;
  assert.deepEqual(saved,[
   {source_id:'c-1',purchase_no:'PO-20261203-A',display_no:'PO-20261203-A'},
   {source_id:'c-2',purchase_no:'PO-20261203-A',display_no:'PO-20261203-A'},
   {source_id:'c-3',purchase_no:'PO-PUB',display_no:'PO-PUB'},
   {source_id:'c-5',purchase_no:null,display_no:'HT202612030005'},
  ]);

  // 4. Error scenarios block commit:
  //    - published order with DIFFERENT purchaseNo
  //    - unknown matchCode
  //    - buyer1 trying to backfill buyer2's supplier order (c-4)
  //    - cross-batch reuse of PO-20261203-A on review order c-5 IS ALLOWED
  const errorWb=await buildAibjLikeWorkbook([
   {
    name:'异常汇总',
    headerRow:3,
    headers:['序号','采购单号','SKU','匹配码'],
    rows:[
     {values:[1,'PO-CHANGED','SKU-GOLD','HT202612030003']},
     {values:[2,'PO-20261203-A','SKU-NEXT-BATCH','HT202612030005']},
     {values:[3,'PO-MISSING','SKU-NONE','HT999999999999']},
     {values:[4,'PO-OTHER-BUYER','SKU-OTHER-SUP','HT202612030004']},
    ],
   },
  ]);
  const errPreview=await preview(errorWb,buyer);
  assert.equal(errPreview.statusCode,200,errPreview.body);
  const errBody=errPreview.json();
  assert.equal(errBody.errorCount,3);
  assert.equal(errBody.updateCount,1);
  assert.match(errBody.rows[0].errors.join(';'),/已下发/);
  assert.equal(errBody.rows[1].status,'update');
  assert.match(errBody.rows[2].errors.join(';'),/未在 SRM 中找到/);
  assert.match(errBody.rows[3].errors.join(';'),/无权操作/);

  // 5. Cross-supplier & cross-batch same purchaseNo on review orders allowed for admin
  const crossSupplierWb=await buildAibjLikeWorkbook([
   {
    name:'混合',
    headerRow:3,
    headers:['序号','采购单号','SKU','匹配码'],
    rows:[
     {values:[1,'PO-CROSS','SKU-SAME','HT202612030001']},
     {values:[2,'PO-CROSS','SKU-OTHER-SUP','HT202612030004']},
     {values:[3,'PO-CROSS','SKU-NEXT-BATCH','HT202612030005']},
    ],
   },
  ]);
  const crossRes=await preview(crossSupplierWb,admin);
  assert.equal(crossRes.statusCode,200,crossRes.body);
  assert.equal(crossRes.json().errorCount,0);
  assert.equal(crossRes.json().updateCount,3);

  // 6. Optimistic concurrency conflict if order purchase_no changed after preview
  const c4Preview=await preview(await buildAibjLikeWorkbook([
   {name:'第二供应商-银',headerRow:3,headers:['序号','采购单号','SKU','匹配码'],rows:[{values:[1,'PO-B2-1','SKU-OTHER-SUP','HT202612030004']}]},
  ]),buyer2);
  assert.equal(c4Preview.json().updateCount,1);
  const c4Item=c4Preview.json().rows[0];
  await f.db.query(`UPDATE orders SET purchase_no='PO-CONCURRENT',display_no='PO-CONCURRENT' WHERE id=$1`,[c4Item.orderId]);
  const conflictRes=await commit([{orderId:c4Item.orderId,matchCode:c4Item.matchCode,purchaseNo:'PO-B2-1',previousNumber:null}],buyer2,'backfill-conflict');
  assert.equal(conflictRes.statusCode,409);
  assert.match(conflictRes.json().message,/已被其他人修改/);

  // 7. Fallback matching via permanent source_id (UUID) also works when business_id absent
  await push('c-uuid-only','','SKU-UUID','26120303');
  const uuidPreview=await preview(await buildAibjLikeWorkbook([
   {name:'历史回退',headerRow:3,headers:['序号','采购单号','SKU','匹配码'],rows:[{values:[1,'PO-UUID-1','SKU-UUID','c-uuid-only']}]},
  ]),buyer);
  assert.equal(uuidPreview.statusCode,200,uuidPreview.body);
  assert.equal(uuidPreview.json().updateCount,1);
  const uuidRow=uuidPreview.json().rows[0];
  const uuidCommit=await commit([{orderId:uuidRow.orderId,matchCode:'c-uuid-only',purchaseNo:'PO-UUID-1',previousNumber:null}],buyer,'backfill-uuid');
  assert.equal(uuidCommit.statusCode,200,uuidCommit.body);
 }finally{await f.close();}
});
