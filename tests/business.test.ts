import {test} from 'node:test';import assert from 'node:assert/strict';
import {fixture,headers} from './helpers.js';import {seedUsers,login,seedLegacyCancellation} from './fixtures.js';import {event,signed} from './events.js';
async function setup(){const f=await fixture();await seedUsers(f.db);const e=event();const r=await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,e),payload:e});assert.equal(r.statusCode,200);const order=(await f.db.query('SELECT id FROM orders')).rows[0].id;const buyer=await login(f.app,'buyer');const supplier=await login(f.app,'supplier');return {...f,order,buyer,supplier};}
test('采购核对发布后供应商可查看，其他供应商与采购员不可访问',async()=>{
 const f=await setup();try{const other=await login(f.app,'supplier2');const buyer2=await login(f.app,'buyer2');
 assert.equal((await f.app.inject({url:`/api/orders/${f.order}`,headers:headers(f.supplier)})).statusCode,404);
 assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${f.order}/publish`,headers:headers(f.buyer),payload:{purchaseNo:'PO-BUSINESS-001'}})).statusCode,200);
 const detail=await f.app.inject({url:`/api/orders/${f.order}`,headers:headers(f.supplier)});assert.equal(detail.statusCode,200);assert.equal(detail.json().effectiveQuantity,'100.0000');
 assert.equal((await f.app.inject({url:`/api/orders/${f.order}`,headers:headers(other)})).statusCode,404);assert.equal((await f.app.inject({url:`/api/orders/${f.order}`,headers:headers(buyer2)})).statusCode,404);
 }finally{await f.close();}
});
test('全供应商测试账号跨供应商读取并办理，普通供应商仍隔离',async()=>{
 const f=await setup();try{
  assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${f.order}/publish`,headers:headers(f.buyer),payload:{purchaseNo:'PO-ALL-001'}})).statusCode,200);
  const second='all-scope-order-2';
  await f.db.query(`INSERT INTO orders(id,source_id,display_no,supplier_id,source_supplier_id,source_buyer_union_id,source_seq,source_snapshot,execution,source_quantity,effective_quantity,shipped_quantity,status,production_state,source_conflict,warnings,purchase_no,published_at)
   SELECT $1,'source-all-2','CG-ALL-002','supplier2',source_supplier_id,'union-buyer2',source_seq,source_snapshot,execution,source_quantity,effective_quantity,shipped_quantity,'published',production_state,source_conflict,warnings,'PO-ALL-002',now() FROM orders WHERE id=$2`,[second,f.order]);
  const all=await login(f.app,'supplier-all'),own=await login(f.app,'supplier'),other=await login(f.app,'supplier2');
  const list=async(cookie:string)=>(await f.app.inject({url:'/api/orders?paged=1&pageSize=10',headers:headers(cookie)})).json();
  assert.equal((await list(all)).total,2);
  assert.equal((await list(own)).total,1);
  assert.equal((await list(other)).total,1);
  assert.equal((await f.app.inject({url:`/api/orders/${second}`,headers:headers(all)})).statusCode,200);
  assert.equal((await f.app.inject({url:`/api/orders/${second}`,headers:headers(own)})).statusCode,404);
  const open=(await f.app.inject({url:'/api/shipments/open-orders',headers:headers(all)})).json();
  assert.equal(open.orders.length,2);
  assert.deepEqual(new Set(open.orders.map((o:any)=>o.supplierName)),new Set(['测试供应商','其他供应商']));
  const shipped=await f.app.inject({method:'POST',url:`/api/orders/${second}/shipments`,headers:headers(all),payload:{quantity:'5',shippedOn:'2026-11-20',nextShipmentDate:'2026-11-21',note:'全供应商测试',singleSilverWeight:'',totalSilverWeight:'',stoneWeight:'',requestKey:'all-supplier-shipment-1'}});
  assert.equal(shipped.statusCode,200,shipped.body);
  assert.equal((await f.db.query('SELECT shipped_quantity FROM orders WHERE id=$1',[second])).rows[0].shipped_quantity,'5.0000');
 }finally{await f.close();}
});
test('发货草稿不计已发，确认幂等，并发不能超发，正式发货不能删除',async()=>{
 const f=await setup();try{await f.app.inject({method:'POST',url:`/api/orders/${f.order}/publish`,headers:headers(f.buyer),payload:{purchaseNo:'PO-BUSINESS-002'}});
 const payload={quantity:'30',shippedOn:'2026-11-20',nextShipmentDate:'2026-11-22',note:''};
 assert.equal((await f.app.inject({method:'PUT',url:`/api/orders/${f.order}/draft`,headers:headers(f.supplier),payload})).statusCode,200);
 assert.equal((await f.app.inject({url:`/api/orders/${f.order}`,headers:headers(f.supplier)})).json().draft.nextShipmentDate,payload.nextShipmentDate);
 assert.equal((await f.db.query('SELECT shipped_quantity FROM orders')).rows[0].shipped_quantity,'0.0000');
 const send=(key:string,quantity='30')=>f.app.inject({method:'POST',url:`/api/orders/${f.order}/shipments`,headers:headers(f.supplier),payload:{...payload,quantity,requestKey:key}});
 const [a,b]=await Promise.all([send('key-same-1234'),send('key-same-1234')]);assert.equal(a.statusCode,200);assert.equal(b.json().id,a.json().id);
 const changedDate=await f.app.inject({method:'POST',url:`/api/orders/${f.order}/shipments`,headers:headers(f.supplier),payload:{...payload,nextShipmentDate:'2026-11-23',requestKey:'key-same-1234'}});
 assert.equal(changedDate.statusCode,409);
 const concurrent=await Promise.all([send('key-batch-222','50'),send('key-batch-333','50')]);assert.deepEqual(concurrent.map(r=>r.statusCode).sort(),[200,409]);
 assert.equal((await f.db.query('SELECT shipped_quantity FROM orders')).rows[0].shipped_quantity,'80.0000');
 assert.equal((await f.app.inject({method:'DELETE',url:`/api/shipments/${a.json().id}`,headers:headers(f.supplier)})).statusCode,404);
 }finally{await f.close();}
});
test('尚达 SRM 拒绝新建订单变更和转换来源差异，两种来源的订单执行值保持原状',async()=>{
 const f=await setup();
 try{
  const published=await f.app.inject({method:'POST',url:`/api/orders/${f.order}/publish`,headers:headers(f.buyer),payload:{purchaseNo:'PO-PCM-CHANGE'}});
  assert.equal(published.statusCode,200,published.body);
  const manual=await f.app.inject({method:'POST',url:'/api/orders',headers:headers(f.buyer),payload:{number:'PO-MANUAL-CHANGE',category:'银',orderType:'大货',supplierId:'supplier',sku:'MANUAL-1',quantity:'100',unit:'件',publishNow:true}});
  assert.equal(manual.statusCode,200,manual.body);
  for(const orderId of [f.order,manual.json().id]){
   const rejected=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/changes`,headers:headers(f.buyer),payload:{kind:'amend',reason:'旧页面提交',quantity:'80',dueDate:'2026-12-12',requirements:'调整生产要求'}});
   assert.equal(rejected.statusCode,409,rejected.body);
   assert.match(rejected.json().message,/尚达 PCM 办理/);
   const cancellation=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/changes`,headers:headers(f.buyer),payload:{kind:'cancel',reason:'旧页面尝试取消原单'}});
   assert.equal(cancellation.statusCode,409,cancellation.body);
   assert.match(cancellation.json().message,/尚达 PCM 办理/);
  }
  for(const [method,route] of [['GET','source-change-preview'],['POST','changes/from-source']] as const){
   const removed=await f.app.inject({method,url:`/api/orders/${f.order}/${route}`,headers:headers(f.buyer),...(method==='POST'?{payload:{sequence:1,reason:'由来源差异转单'}}:{})});
   assert.equal(removed.statusCode,404,removed.body);
  }
  const linked=await f.app.inject({method:'POST',url:`/api/orders/${manual.json().id}/link`,headers:headers(f.buyer),payload:{previousOrderId:f.order,reason:'旧页面尝试关联换供应商原单'}});
  assert.equal(linked.statusCode,404,linked.body);
  assert.equal((await f.db.query("SELECT id FROM orders WHERE linked_order_id IS NOT NULL OR production_state<>'normal'")).rowCount,0);
  assert.equal((await f.db.query('SELECT id FROM order_changes')).rowCount,0);
  assert.equal((await f.db.query('SELECT id FROM contract_notices')).rowCount,0);
  const quantities=(await f.db.query('SELECT effective_quantity FROM orders')).rows.map(row=>Number(row.effective_quantity));
  assert.deepEqual(quantities,[100,100]);
 }finally{await f.close();}
});

test('历史取消记录确认时重核最新发货，原有恢复流程仍可完成',async()=>{
 const f=await setup();try{await f.app.inject({method:'POST',url:`/api/orders/${f.order}/publish`,headers:headers(f.buyer),payload:{purchaseNo:'PO-BUSINESS-004'}});
 const {id}=await seedLegacyCancellation(f.db,f.order,'buyer','历史取消申请');
 const action=(suffix:string,cookie=f.supplier,payload:any={})=>f.app.inject({method:'POST',url:`/api/changes/${id}/${suffix}`,headers:headers(cookie),payload});
 assert.equal((await action('received')).statusCode,200);assert.equal((await f.db.query('SELECT effective_quantity,production_state FROM orders')).rows[0].effective_quantity,'100.0000');
 assert.equal((await action('settlement',f.buyer,{cancelQuantity:'20',continueQuantity:'80'})).statusCode,200);
 await f.app.inject({method:'POST',url:`/api/orders/${f.order}/shipments`,headers:headers(f.supplier),payload:{quantity:'10',shippedOn:'2026-11-20',nextShipmentDate:'2026-11-22',note:'申请前已发补录',requestKey:'cancel-shipment-1'}});
 assert.equal((await action('accept',f.supplier,{revision:2})).statusCode,409);
 assert.equal((await action('settlement',f.buyer,{cancelQuantity:'20',continueQuantity:'70'})).statusCode,200);assert.equal((await action('accept',f.supplier,{revision:3})).statusCode,200);
 const order=(await f.db.query('SELECT * FROM orders')).rows[0];assert.equal(order.effective_quantity,'80.0000');assert.equal(order.shipped_quantity,'10.0000');assert.equal(order.production_state,'normal');
 const second=await seedLegacyCancellation(f.db,f.order,'buyer','另一笔历史取消申请');
 const rejected=await f.app.inject({method:'POST',url:`/api/changes/${second.id}/reject`,headers:headers(f.supplier),payload:{revision:1}});assert.equal(rejected.statusCode,200);
 assert.equal((await f.db.query('SELECT production_state FROM orders')).rows[0].production_state,'resume_requested');
 const replies=()=>f.app.inject({url:'/api/orders?replies=1&paged=1',headers:headers(f.supplier)});
 const replyCount=async()=>{const response=await f.app.inject({url:'/api/orders/summary',headers:headers(f.supplier)});assert.equal(response.statusCode,200);return response.json().metrics.replies;};
 assert.equal((await replies()).json().total,0);
 assert.equal(await replyCount(),0);
 assert.equal((await f.app.inject({method:'POST',url:`/api/changes/${second.id}/resume-received`,headers:headers(f.supplier),payload:{}})).statusCode,409);
 assert.equal((await f.app.inject({method:'POST',url:`/api/changes/${second.id}/resume-notified`,headers:headers(f.buyer),payload:{}})).statusCode,200);
 assert.equal((await replies()).json().items[0]?.replyKind,'恢复生产确认');
 assert.equal(await replyCount(),1);
 assert.equal((await f.app.inject({method:'POST',url:`/api/changes/${second.id}/resume-received`,headers:headers(f.supplier),payload:{}})).statusCode,200);
 assert.equal((await f.db.query('SELECT production_state FROM orders')).rows[0].production_state,'normal');
 assert.equal((await replies()).json().total,0);
 assert.equal(await replyCount(),0);
 }finally{await f.close();}
});
