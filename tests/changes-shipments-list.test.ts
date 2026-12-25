import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,headers} from './helpers.js';
import {seedUsers,login,seedLegacyCancellation} from './fixtures.js';
import {event,digest} from './events.js';
import {receiveEvent} from '../server/integration.js';
import {clearFeishuDirectoryCache,getFeishuDirectoryUsers} from '../server/feishu-directory.js';

function makeEvent(overrides:Record<string,any>){
 const base=event(overrides.事件编号??'evt-list-1',1,'100');
 base.合同永久编号=overrides.合同永久编号??base.合同永久编号;
 Object.assign(base.合同快照,{
  合同永久编号:base.合同永久编号,
  合同显示编号:overrides.合同显示编号??'PO-LIST-1',
  明细永久编号:base.合同永久编号+'-line',
  供应商永久编号:overrides.供应商永久编号??'source-supplier',
  供应商名称:overrides.供应商名称??'测试供应商',
  采购员飞书统一身份:overrides.采购员飞书统一身份??'union-buyer',
  SKU:overrides.SKU??'SKU-L1'
 });
 base.内容摘要=digest(base.合同快照);
 return base;
}

test('订单变更台账与发货批次台账严格按角色和供应商隔离且不含敏感字段',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer'),buyer2=await login(f.app,'buyer2'),supplier=await login(f.app,'supplier'),supplier2=await login(f.app,'supplier2'),admin=await login(f.app,'admin');
  const e1=makeEvent({事件编号:'evt-list-1',合同永久编号:'c-list-1',合同显示编号:'PO-LIST-1',供应商永久编号:'source-supplier',供应商名称:'测试供应商',采购员飞书统一身份:'union-buyer',SKU:'SKU-L1'});
  const e2=makeEvent({事件编号:'evt-list-2',合同永久编号:'c-list-2',合同显示编号:'PO-LIST-2',供应商永久编号:'source-supplier2',供应商名称:'其他供应商',采购员飞书统一身份:'union-buyer2',SKU:'SKU-L2'});
  await receiveEvent(f.db,e1,f.config);
  await receiveEvent(f.db,e2,f.config);
  const o1=(await f.db.query("SELECT id FROM orders WHERE source_id='c-list-1'")).rows[0].id;
  const o2=(await f.db.query("SELECT id FROM orders WHERE source_id='c-list-2'")).rows[0].id;
  assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${o1}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-LIST-1'}})).statusCode,200);
  assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${o2}/publish`,headers:headers(buyer2),payload:{purchaseNo:'PO-LIST-2'}})).statusCode,200);

  const orderOneList=await f.app.inject({url:`/api/orders?paged=1&groupByBatch=1&order=${encodeURIComponent(o1)}`,headers:headers(admin)});
  assert.equal(orderOneList.statusCode,200);
  assert.deepEqual(orderOneList.json().items.map((item:any)=>item.id),[o1]);

  // Create shipment batches on o1 (2 batches) and o2 (1 batch)
  assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${o1}/shipments`,headers:headers(supplier),payload:{quantity:'15',shippedOn:'2026-11-20',nextShipmentDate:'2026-11-21',note:'第一批',requestKey:'ship-list-req-1'}})).statusCode,200);
  assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${o1}/shipments`,headers:headers(supplier),payload:{quantity:'25',shippedOn:'2026-11-21',nextShipmentDate:'2026-11-24',note:'第二批',requestKey:'ship-list-req-2'}})).statusCode,200);
  assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${o2}/shipments`,headers:headers(supplier2),payload:{quantity:'10',shippedOn:'2026-11-22',nextShipmentDate:'2026-11-25',note:'二厂发货',requestKey:'ship-list-req-3'}})).statusCode,200);

  // Create changes on o1 and o2
  await seedLegacyCancellation(f.db,o1,'buyer','历史暂停试产');
  await seedLegacyCancellation(f.db,o2,'buyer2','历史取消试产');

  // Shipments isolation & batch numbers
  const adminShips=await f.app.inject({url:'/api/shipments',headers:headers(admin)});
  assert.equal(adminShips.statusCode,200);
  assert.equal(adminShips.json().length,3);
  const sup1Ships=await f.app.inject({url:'/api/shipments',headers:headers(supplier)});
  assert.equal(sup1Ships.statusCode,200);
  assert.equal(sup1Ships.json().length,2);
  assert.deepEqual(sup1Ships.json().map((s:any)=>s.batchNo).sort(),[1,2]);
  assert.equal(sup1Ships.json().every((s:any)=>s.orderNumber==='PO-LIST-1'),true);
  const buyer2Ships=await f.app.inject({url:'/api/shipments',headers:headers(buyer2)});
  assert.equal(buyer2Ships.json().length,1);
  assert.equal(buyer2Ships.json()[0].orderNumber,'PO-LIST-2');
  const orderOneShipments=await f.app.inject({url:`/api/shipments?paged=1&order=${encodeURIComponent(o1)}`,headers:headers(admin)});
  assert.equal(orderOneShipments.statusCode,200);
  assert.deepEqual(orderOneShipments.json().items.map((shipment:any)=>shipment.orderId),[o1,o1]);

  const shipmentWindow=await f.app.inject({url:'/api/shipments?paged=1&page=1&pageSize=20&supplier=%E6%B5%8B%E8%AF%95%E4%BE%9B%E5%BA%94%E5%95%86&shippedFrom=2026-11-21&shippedTo=2026-11-21&sort=shipped_asc',headers:headers(admin)});
  assert.equal(shipmentWindow.statusCode,200);
  assert.equal(shipmentWindow.json().total,1);
  assert.equal(shipmentWindow.json().items[0].shippedOn,'2026-11-21');
  assert.equal(shipmentWindow.json().items[0].supplierName,'测试供应商');
  const ascendingShipments=await f.app.inject({url:'/api/shipments?sort=shipped_asc',headers:headers(admin)});
  assert.deepEqual(ascendingShipments.json().map((item:any)=>item.shippedOn),['2026-11-20','2026-11-21','2026-11-22']);
  const crossSupplierFilter=await f.app.inject({url:'/api/shipments?supplier=%E5%85%B6%E4%BB%96%E4%BE%9B%E5%BA%94%E5%95%86',headers:headers(supplier)});
  assert.equal(crossSupplierFilter.statusCode,200);
  assert.equal(crossSupplierFilter.json().length,0);
  assert.equal((await f.app.inject({url:'/api/shipments?shippedFrom=2026-02-30',headers:headers(admin)})).statusCode,400);
  assert.equal((await f.app.inject({url:'/api/shipments?shippedFrom=2026-11-22&shippedTo=2026-11-21',headers:headers(admin)})).statusCode,400);
  assert.equal((await f.app.inject({url:'/api/shipments?sort=untrusted',headers:headers(admin)})).statusCode,400);

  // Changes isolation
  const adminChanges=await f.app.inject({url:'/api/changes',headers:headers(admin)});
  assert.equal(adminChanges.statusCode,200);
  assert.equal(adminChanges.json().length,2);
  const sup1Changes=await f.app.inject({url:'/api/changes',headers:headers(supplier)});
  assert.equal(sup1Changes.json().length,1);
  assert.equal(sup1Changes.json()[0].orderNumber,'PO-LIST-1');
  assert.equal(sup1Changes.json()[0].kind,'cancel');
  const buyer2Changes=await f.app.inject({url:'/api/changes',headers:headers(buyer2)});
  assert.equal(buyer2Changes.json().length,1);
  assert.equal(buyer2Changes.json()[0].kind,'cancel');
  await f.db.query("UPDATE order_changes SET created_at=CASE WHEN order_id=$1 THEN '2026-11-20'::timestamptz ELSE '2026-11-21'::timestamptz END",[o1]);
  const changesPaged=async(sort:string)=>f.app.inject({url:`/api/changes?paged=1&pageSize=1&sort=${sort}`,headers:headers(admin)});
  const firstChange=(await changesPaged('created_asc')).json();
  assert.equal(firstChange.total,2);
  assert.equal(firstChange.items[0].orderNumber,'PO-LIST-1');
  assert.equal((await changesPaged('created_desc')).json().items[0].orderNumber,'PO-LIST-2');

  // Audit log enrichment
  const audits=await f.app.inject({url:'/api/admin/audit',headers:headers(admin)});
  assert.equal(audits.statusCode,200);
  const shipAudit=audits.json().find((a:any)=>a.action==='确认本批发货'&&a.order_id===o1);
  assert.equal(shipAudit?.order_number,'PO-LIST-1');
  assert.equal(shipAudit?.supplier_name,'测试供应商');

  const actionQuery=new URLSearchParams({paged:'1',pageSize:'1',action:'本批发货',sort:'created_asc'});
  const auditFiltered=await f.app.inject({url:`/api/admin/audit?${actionQuery}`,headers:headers(admin)});
  assert.equal(auditFiltered.statusCode,200);
  assert.equal(auditFiltered.json().total,3);
  assert.equal(auditFiltered.json().items[0].action,'确认本批发货');

  await f.db.query("UPDATE integration_receipts SET received_at=CASE WHEN event_id='evt-list-1' THEN '2026-11-20'::timestamptz ELSE '2026-11-21'::timestamptz END");
  const receiptQuery=new URLSearchParams({paged:'1',pageSize:'1',status:'待业务核对',sort:'received_asc'});
  const receiptFiltered=await f.app.inject({url:`/api/integration-events?${receiptQuery}`,headers:headers(admin)});
  assert.equal(receiptFiltered.statusCode,200);
  assert.equal(receiptFiltered.json().total,2);
  assert.equal(receiptFiltered.json().items[0].event_id,'evt-list-1');
  receiptQuery.set('status','已接收');
  assert.equal((await f.app.inject({url:`/api/integration-events?${receiptQuery}`,headers:headers(admin)})).json().total,0);
 }finally{await f.close();}
});

test('采购员核验与单人角色保存走单人查询不扫描全部部门，全量通讯录并发拉取',async()=>{
 const f=await fixture();const originalFetch=globalThis.fetch;
 try{
  await seedUsers(f.db);await f.db.query("UPDATE app_users SET role='superadmin' WHERE id='admin'");
  Object.assign(f.config,{feishuAppId:'perf-test-app',feishuAppSecret:'perf-secret'});
  clearFeishuDirectoryCache();
  let deptCalls=0,activeDept=0,maxActiveDept=0,singleCalls=0;
  globalThis.fetch=async(input:any)=>{
   const url=new URL(String(input));
   if(url.pathname.endsWith('/tenant_access_token/internal'))return Response.json({code:0,tenant_access_token:'perf-token',expire:7200});
   if(url.pathname.endsWith('/departments/0/children')){
    return Response.json({code:0,data:{items:Array.from({length:12},(_,i)=>({open_department_id:`od-${i+1}`})),has_more:false}});
   }
   if(url.pathname.endsWith('/users/find_by_department')){
    deptCalls++;activeDept++;maxActiveDept=Math.max(maxActiveDept,activeDept);
    await new Promise(r=>setTimeout(r,20));
    activeDept--;
    const id=url.searchParams.get('department_id');
    return Response.json({code:0,data:{items:[{union_id:`u-${id}`,name:`员工-${id}`,status:{is_activated:true}}],has_more:false}});
   }
   if(url.pathname.startsWith('/open-apis/contact/v3/users/')){
    singleCalls++;
    const id=decodeURIComponent(url.pathname.split('/').at(-1)!);
    return Response.json({code:0,data:{user:{union_id:id,name:'单查员工',status:{is_activated:true}}}});
   }
   throw new Error('Unexpected '+url.pathname);
  };

  // Single-user verification endpoints must NOT trigger department scan
  const admin=await login(f.app,'admin');
  const buyers=await f.app.inject({url:'/api/admin/buyers',headers:headers(admin)});
  assert.equal(buyers.statusCode,200);
  assert.equal(deptCalls,0);
  assert.ok(singleCalls>=1);

  const granted=await f.app.inject({method:'POST',url:'/api/admin/internal-accounts',headers:headers(admin),payload:{unionId:'union-fast-1',role:'buyer'}});
  assert.equal(granted.statusCode,200);
  assert.equal(deptCalls,0);

  // Full directory fetch must run departments concurrently (>1 in flight)
  const directory=await getFeishuDirectoryUsers(f.config,true);
  assert.equal(directory.length,13);
  assert.ok(maxActiveDept>=4,`Expected concurrent department fetches, got maxActiveDept=${maxActiveDept}`);
 }finally{globalThis.fetch=originalFetch;clearFeishuDirectoryCache();await f.close();}
});
