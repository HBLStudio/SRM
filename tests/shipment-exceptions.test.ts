import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {beijingDate} from '../server/context.js';

async function insertPublishedSku(
 db:any,
 opts:{id:string;purchaseNo:string;sku:string;supplierId:string;quantity:string;dueDate?:string}
){
 await db.query(
  `INSERT INTO orders(
    id,source_id,display_no,purchase_no,order_source,supplier_id,source_supplier_id,source_buyer_union_id,
    source_seq,source_snapshot,execution,source_quantity,effective_quantity,status,purchase_date,published_at,warnings,data_scope
   ) VALUES($1,$2,$3,$3,'manual',$4,$5,'',0,'{}'::jsonb,$6,$7,$7,'published',current_date,now(),'[]'::jsonb,'隔离测试')`,
  [
   opts.id,
   `manual:${opts.id}`,
   opts.purchaseNo,
   opts.supplierId,
   `src-${opts.supplierId}`,
   JSON.stringify({
    contractType:'供应商合同-银',
    sku:opts.sku,
    orderType:'大货',
    unit:'件',
    material:'S925银',
    singleSilverWeight:'2.5',
    laborFee:'10',
    versionFee:'0',
    dueDate:opts.dueDate??'2026-12-30'
   }),
   opts.quantity
  ]
 );
}

test('SKU 级超发审批：任何超发均须采购批准，未批前不入账，批准后入账并显式展示超发量，驳回不入账，越权隔离',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const buyer2=await login(f.app,'buyer2');
  const supplier1=await login(f.app,'supplier');
  const supplier2=await login(f.app,'supplier2');
  const today=beijingDate();

  // Two SKUs under the SAME purchase_no
  const skuA=`ord-over-a-${randomUUID().slice(0,8)}`;
  const skuB=`ord-over-b-${randomUUID().slice(0,8)}`;
  await insertPublishedSku(f.db,{id:skuA,purchaseNo:'PO-OVER-SHARED',sku:'SKU-OVER-A',supplierId:'supplier',quantity:'10'});
  await insertPublishedSku(f.db,{id:skuB,purchaseNo:'PO-OVER-SHARED',sku:'SKU-OVER-B',supplierId:'supplier',quantity:'5'});

  // 1. Normal direct shipment API must still reject ANY over-shipment (even +0.5 or +1)
  const directOver=await f.app.inject({
   method:'POST',
   url:`/api/orders/${skuA}/shipments`,
   headers:headers(supplier1),
   payload:{quantity:'10.5',shippedOn:today,note:'直接超发尝试',requestKey:`direct-over-${randomUUID()}`}
  });
  assert.equal(directOver.statusCode,409);

  // 2. Workbench commit with over-shipment WITHOUT reason must fail 409
  const noReason=await f.app.inject({
   method:'POST',
   url:'/api/shipment-workbench/commit',
   headers:headers(supplier1),
   payload:{
    shippedOn:today,
    note:'',
    requestKey:`wb-no-reason-${randomUUID()}`,
    items:[{orderId:skuA,quantity:'11',shippedOn:today,note:''}]
   }
  });
  assert.equal(noReason.statusCode,409);

  // 3. Mixed workbench commit: SKU-B normal (3/5) + SKU-A over-shipment (12/10, over +2) with reason
  const mixedKey=`wb-mixed-${randomUUID()}`;
  const mixedRes=await f.app.inject({
   method:'POST',
   url:'/api/shipment-workbench/commit',
   headers:headers(supplier1),
   payload:{
    shippedOn:today,
    note:'同单混合提交',
    requestKey:mixedKey,
    items:[
     {orderId:skuB,quantity:'3',shippedOn:today,nextShipmentDate:today,note:'正常发货'},
     {orderId:skuA,quantity:'12',shippedOn:today,note:'含多产2件',overShipReason:'尾数多产2件，申请超发'}
    ]
   }
  });
  assert.equal(mixedRes.statusCode,200,mixedRes.body);
  const mixed=mixedRes.json();
  assert.equal(mixed.batches.length,1);
  assert.equal(mixed.totalItems,1);
  assert.equal(Number(mixed.totalQuantity),3);
  assert.equal(mixed.overShipmentRequests.length,1);
  const overReqId=mixed.overShipmentRequests[0].id as string;
  assert.equal(Number(mixed.overShipmentRequests[0].overQuantity),2);

  // Idempotent replay returns same result without duplicating
  const replayRes=await f.app.inject({
   method:'POST',
   url:'/api/shipment-workbench/commit',
   headers:headers(supplier1),
   payload:{
    shippedOn:today,
    note:'同单混合提交',
    requestKey:mixedKey,
    items:[
     {orderId:skuB,quantity:'3',shippedOn:today,nextShipmentDate:today,note:'正常发货'},
     {orderId:skuA,quantity:'12',shippedOn:today,note:'含多产2件',overShipReason:'尾数多产2件，申请超发'}
    ]
   }
  });
  assert.equal(replayRes.statusCode,200);
  assert.equal(replayRes.json().overShipmentRequests[0].id,overReqId);

  // Verify BEFORE approval: SKU-A shipped_quantity is STILL 0 (not written to shipments), SKU-B is 3
  const detailABefore=(await f.app.inject({method:'GET',url:`/api/orders/${skuA}`,headers:headers(buyer)})).json();
  assert.equal(Number(detailABefore.shippedQuantity),0);
  assert.equal(detailABefore.shipments.length,0);
  assert.equal(detailABefore.shipmentExceptions.length,1);
  assert.equal(detailABefore.shipmentExceptions[0].status,'pending');

  const detailB=(await f.app.inject({method:'GET',url:`/api/orders/${skuB}`,headers:headers(buyer)})).json();
  assert.equal(Number(detailB.shippedQuantity),3);
  assert.equal(Number(detailB.remainingQuantity),2);

  // Buyer notifications include pending exception
  const notif=(await f.app.inject({method:'GET',url:'/api/orders/notifications',headers:headers(buyer)})).json();
  const notifA=notif.items.find((i:any)=>i.orderId===skuA);
  assert.ok(notifA&&notifA.reasons.includes('超发/短缺待审批'));

  // 4. Isolation checks: supplier2 cannot see supplier1's exception; buyer2 (not responsible) cannot review (404)
  const s2List=(await f.app.inject({method:'GET',url:'/api/shipment-exceptions',headers:headers(supplier2)})).json();
  assert.equal(s2List.total,0);

  const b2Review=await f.app.inject({
   method:'POST',
   url:`/api/shipment-exceptions/${overReqId}/review`,
   headers:headers(buyer2),
   payload:{decision:'approve',reviewNote:'越权尝试'}
  });
  assert.equal(b2Review.statusCode,404);

  // Reject without reviewNote must fail 400
  const badReject=await f.app.inject({
   method:'POST',
   url:`/api/shipment-exceptions/${overReqId}/review`,
   headers:headers(buyer),
   payload:{decision:'reject',reviewNote:''}
  });
  assert.equal(badReject.statusCode,400);

  // 5. Buyer approves SKU-A over-shipment -> writes formal shipment, updates shipped_quantity=12, approved_over_quantity=2, overShippedQuantity=2
  const approveRes=await f.app.inject({
   method:'POST',
   url:`/api/shipment-exceptions/${overReqId}/review`,
   headers:headers(buyer),
   payload:{decision:'approve',reviewNote:'同意超发2件'}
  });
  assert.equal(approveRes.statusCode,200,approveRes.body);
  const approved=approveRes.json();
  assert.equal(approved.status,'approved');
  assert.ok(approved.shipmentNo);

  const detailAAfter=(await f.app.inject({method:'GET',url:`/api/orders/${skuA}`,headers:headers(buyer)})).json();
  assert.equal(Number(detailAAfter.shippedQuantity),12);
  assert.equal(Number(detailAAfter.approvedOverQuantity),2);
  assert.equal(Number(detailAAfter.overShippedQuantity),2);
  assert.equal(Number(detailAAfter.remainingQuantity),0);
  assert.equal(detailAAfter.shipments.length,1);
  assert.equal(detailAAfter.shipmentExceptions[0].status,'approved');

  // 6. Completed SKU-A can still apply for another over-shipment (+1) via includeCompleted=1, then buyer rejects it
  const openWithCompleted=(await f.app.inject({
   method:'GET',
   url:'/api/shipments/open-orders?includeCompleted=1',
   headers:headers(supplier1)
  })).json();
  const optA=openWithCompleted.orders.find((o:any)=>o.id===skuA);
  assert.ok(optA&&optA.completed===true);

  const secondOverRes=await f.app.inject({
   method:'POST',
   url:'/api/shipment-exceptions/over-shipment',
   headers:headers(supplier1),
   payload:{
    orderId:skuA,
    quantity:'1',
    shippedOn:today,
    reason:'再补发1件余货',
    requestKey:`second-over-${randomUUID()}`
   }
  });
  assert.equal(secondOverRes.statusCode,200,secondOverRes.body);
  const secondOverId=secondOverRes.json().id as string;
  assert.equal(Number(secondOverRes.json().overQuantity),1);

  const rejectRes=await f.app.inject({
   method:'POST',
   url:`/api/shipment-exceptions/${secondOverId}/review`,
   headers:headers(buyer),
   payload:{decision:'reject',reviewNote:'不再接收多余数量'}
  });
  assert.equal(rejectRes.statusCode,200,rejectRes.body);
  const detailAReject=(await f.app.inject({method:'GET',url:`/api/orders/${skuA}`,headers:headers(buyer)})).json();
  assert.equal(Number(detailAReject.shippedQuantity),12);
  assert.equal(detailAReject.shipments.length,1);
 }finally{
  await f.close();
 }
});

test('SKU 级短缺结单审批：仅限短缺 ≤ 3 件，按单 SKU 生效不影响同采购单其他 SKU，需采购批准并消除逾期',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const supplier1=await login(f.app,'supplier');
  const today=beijingDate();

  // Two overdue SKUs under the SAME purchase_no: SKU-1 has qty=10, SKU-2 has qty=10
  const sku1=`ord-short-1-${randomUUID().slice(0,8)}`;
  const sku2=`ord-short-2-${randomUUID().slice(0,8)}`;
  await insertPublishedSku(f.db,{id:sku1,purchaseNo:'PO-SHORT-SHARED',sku:'SKU-SHORT-1',supplierId:'supplier',quantity:'10',dueDate:'2025-01-01'});
  await insertPublishedSku(f.db,{id:sku2,purchaseNo:'PO-SHORT-SHARED',sku:'SKU-SHORT-2',supplierId:'supplier',quantity:'10',dueDate:'2025-01-01'});

  // Ship 6 of SKU-1 (remaining = 4 > 3 -> MUST be rejected)
  const ship6=await f.app.inject({
   method:'POST',
   url:`/api/orders/${sku1}/shipments`,
   headers:headers(supplier1),
   payload:{quantity:'6',shippedOn:today,nextShipmentDate:today,note:'发6件',requestKey:`ship6-${randomUUID()}`}
  });
  assert.equal(ship6.statusCode,200);

  const tooLargeShort=await f.app.inject({
   method:'POST',
   url:'/api/shipment-exceptions/shortage-close',
   headers:headers(supplier1),
   payload:{orderId:sku1,reason:'差4件想结单',requestKey:`short4-${randomUUID()}`}
  });
  assert.equal(tooLargeShort.statusCode,400);

  // Eligible list should NOT include sku1 (rem=4) or sku2 (rem=10)
  const elig0=(await f.app.inject({method:'GET',url:'/api/shipment-exceptions/shortage-eligible',headers:headers(supplier1)})).json();
  assert.equal(elig0.items.length,0);

  // Ship 1 more of SKU-1 (shipped=7, remaining=3 <= 3 -> eligible!)
  const ship1=await f.app.inject({
   method:'POST',
   url:`/api/orders/${sku1}/shipments`,
   headers:headers(supplier1),
   payload:{quantity:'1',shippedOn:today,nextShipmentDate:today,note:'补发1件',requestKey:`ship1-${randomUUID()}`}
  });
  assert.equal(ship1.statusCode,200);

  const elig1=(await f.app.inject({method:'GET',url:'/api/shipment-exceptions/shortage-eligible',headers:headers(supplier1)})).json();
  assert.equal(elig1.items.length,1);
  assert.equal(elig1.items[0].id,sku1);
  assert.equal(Number(elig1.items[0].shortageQuantity),3);

  // Submit shortage-close for SKU-1 (remaining = 3)
  const applyRes=await f.app.inject({
   method:'POST',
   url:'/api/shipment-exceptions/shortage-close',
   headers:headers(supplier1),
   payload:{orderId:sku1,reason:'尾数损耗3件不再补产',requestKey:`short3-${randomUUID()}`}
  });
  assert.equal(applyRes.statusCode,200,applyRes.body);
  const shortReqId=applyRes.json().id as string;

  // Duplicate pending shortage-close on same SKU rejected 409
  const dupRes=await f.app.inject({
   method:'POST',
   url:'/api/shipment-exceptions/shortage-close',
   headers:headers(supplier1),
   payload:{orderId:sku1,reason:'重复提交',requestKey:`short3-dup-${randomUUID()}`}
  });
  assert.equal(dupRes.statusCode,409);

  // Before buyer approval, SKU-1 is still NOT short-closed and still overdue
  const before=(await f.app.inject({method:'GET',url:`/api/orders/${sku1}`,headers:headers(buyer)})).json();
  assert.equal(before.shortClosedAt,null);
  assert.equal(Number(before.remainingQuantity),3);
  assert.ok(before.overdueDays>0);

  // Supplier ships 1 more while pending -> live remaining becomes 2; buyer approval must use live remaining (2)
  const shipExtra=await f.app.inject({
   method:'POST',
   url:`/api/orders/${sku1}/shipments`,
   headers:headers(supplier1),
   payload:{quantity:'1',shippedOn:today,nextShipmentDate:today,note:'又补发1件',requestKey:`ship-extra-${randomUUID()}`}
  });
  assert.equal(shipExtra.statusCode,200);

  // Buyer approves shortage close -> short_closed_quantity becomes 2 (live remaining!), SKU-1 closed, SKU-2 untouched!
  const approveRes=await f.app.inject({
   method:'POST',
   url:`/api/shipment-exceptions/${shortReqId}/review`,
   headers:headers(buyer),
   payload:{decision:'approve',reviewNote:'同意按实缺2件结单'}
  });
  assert.equal(approveRes.statusCode,200,approveRes.body);
  assert.equal(Number(approveRes.json().shortClosedQuantity),2);

  const after1=(await f.app.inject({method:'GET',url:`/api/orders/${sku1}`,headers:headers(buyer)})).json();
  assert.ok(after1.shortClosedAt);
  assert.equal(Number(after1.shortClosedQuantity),2);
  assert.equal(Number(after1.effectiveQuantity),10);
  assert.equal(Number(after1.shippedQuantity),8);
  assert.equal(Number(after1.remainingQuantity),0);
  assert.equal(after1.deliveryAlert,'completed');
  assert.equal(after1.overdueDays,0);

  // SKU-2 under SAME purchase_no is completely unaffected (still remaining=10, open, overdue)
  const after2=(await f.app.inject({method:'GET',url:`/api/orders/${sku2}`,headers:headers(buyer)})).json();
  assert.equal(after2.shortClosedAt,null);
  assert.equal(Number(after2.remainingQuantity),10);
  assert.ok(after2.overdueDays>0);

  // Short-closed SKU-1 cannot be shipped further, cannot be included in open-orders, cannot propose change
  const openAfter=(await f.app.inject({method:'GET',url:'/api/shipments/open-orders?includeCompleted=1',headers:headers(supplier1)})).json();
  assert.equal(openAfter.orders.some((o:any)=>o.id===sku1),false);
  assert.equal(openAfter.orders.some((o:any)=>o.id===sku2),true);

  const shipClosed=await f.app.inject({
   method:'POST',
   url:`/api/orders/${sku1}/shipments`,
   headers:headers(supplier1),
   payload:{quantity:'1',shippedOn:today,note:'结单后尝试发货',requestKey:`ship-closed-${randomUUID()}`}
  });
  assert.equal(shipClosed.statusCode,409);

  const changeClosed=await f.app.inject({
   method:'POST',
   url:`/api/orders/${sku1}/changes`,
   headers:headers(buyer),
   payload:{kind:'cancel',reason:'结单后尝试取消'}
  });
  assert.equal(changeClosed.statusCode,409);
 }finally{
  await f.close();
 }
});
