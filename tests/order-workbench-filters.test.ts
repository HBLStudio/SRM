import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,headers} from './helpers.js';
import {login,seedUsers} from './fixtures.js';

test('采购订单支持搜索范围、多条件高级筛选、全字段排序、跟单员头像与供应商隔离',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=headers(await login(f.app,'buyer'));
  const supplier=headers(await login(f.app,'supplier'));
  const buyerRow=(await f.db.query("SELECT id,display_name FROM app_users WHERE username='buyer'")).rows[0];
  const supplierRow=(await f.db.query("SELECT id FROM suppliers WHERE buyer_id=$1 AND active ORDER BY id LIMIT 1",[buyerRow.id])).rows[0];
  await f.db.query("UPDATE app_users SET avatar_url='https://example.com/buyer-avatar.png' WHERE id=$1",[buyerRow.id]);
  const followerName=buyerRow.display_name;

  const create=async(payload:Record<string,unknown>)=>{
   const res=await f.app.inject({method:'POST',url:'/api/orders',headers:buyer,payload:{supplierId:supplierRow.id,publishNow:true,...payload}});
   assert.equal(res.statusCode,200,res.body);
   return res.json();
  };

  const partial=await create({number:'PO-WB-001',category:'银',orderType:'大货',sku:'S925-RING-101',quantity:'100',unit:'件',material:'S925银',style:'戒指',laborFee:'12',versionFee:'80',follower:followerName,dueDate:'2026-12-10',requirements:'激光刻字'});
  const complete=await create({number:'PO-WB-002',category:'金货',orderType:'样品',sku:'K18-NECK-202',quantity:'20',unit:'条',material:'18K金',style:'项链',laborFee:'45',versionFee:'200',follower:'外部跟单乙',dueDate:'2026-12-20',requirements:'抛光处理'});

  const summaryInternal=await f.app.inject({url:'/api/orders/summary',headers:buyer});
  assert.equal(summaryInternal.statusCode,200);
  const summaryJson=summaryInternal.json();
  assert.ok(summaryJson.filterOptions.materials.includes('S925银'));
  assert.ok(summaryJson.filterOptions.styles.includes('戒指'));
  const followerOpt=summaryJson.filterOptions.followers.find((item:any)=>item.name===followerName);
  assert.equal(followerOpt?.avatarUrl,'https://example.com/buyer-avatar.png');

  const skuScopeRes=await f.app.inject({url:'/api/orders?paged=1&q=K18-NECK&searchScope=sku',headers:buyer});
  assert.equal(skuScopeRes.statusCode,200);
  assert.deepEqual(skuScopeRes.json().items.map((o:any)=>o.purchaseNo),['PO-WB-002']);

  const missScopeRes=await f.app.inject({url:'/api/orders?paged=1&q=K18-NECK&searchScope=person',headers:buyer});
  assert.equal(missScopeRes.statusCode,200);
  assert.equal(missScopeRes.json().items.length,0);

  const filtersEquals=encodeURIComponent(JSON.stringify([{field:'material',operator:'equals',values:['S925银']}]));
  const filterRes=await f.app.inject({url:`/api/orders?paged=1&filters=${filtersEquals}`,headers:buyer});
  assert.equal(filterRes.statusCode,200);
  const filterItems=filterRes.json().items;
  assert.deepEqual(filterItems.map((o:any)=>o.purchaseNo),['PO-WB-001']);
  assert.equal(filterItems[0].followerAvatarUrl,'https://example.com/buyer-avatar.png');

  for(const {operator,value,expected} of [
   {operator:'notEquals',value:'大货',expected:'PO-WB-002'},
   {operator:'contains',value:'货',expected:'PO-WB-001'},
   {operator:'notContains',value:'货',expected:'PO-WB-002'},
  ]){
   const orderTypeFilter=encodeURIComponent(JSON.stringify([{field:'orderType',operator,values:[value]}]));
   const filtered=await f.app.inject({url:`/api/orders?paged=1&filters=${orderTypeFilter}`,headers:buyer});
   assert.equal(filtered.statusCode,200);
   assert.deepEqual(filtered.json().items.map((order:{purchaseNo:string})=>order.purchaseNo),[expected]);
  }

  const filtersOr=encodeURIComponent(JSON.stringify([
   {field:'material',operator:'equals',values:['S925银']},
   {field:'effectiveQuantity',operator:'lessOrEqual',values:['25']},
  ]));
  const orRes=await f.app.inject({url:`/api/orders?paged=1&filters=${filtersOr}&filterLogic=or&sort=effectiveQuantity:asc`,headers:buyer});
  assert.equal(orRes.statusCode,200);
  assert.deepEqual(orRes.json().items.map((o:any)=>o.purchaseNo),['PO-WB-002','PO-WB-001']);

  await f.db.query(`UPDATE orders SET first_download_at='2026-12-01T00:00:00Z',execution=jsonb_set(execution,'{dueDate}',to_jsonb(CASE WHEN id=$1 THEN '2026-12-20'::text ELSE '2026-12-10'::text END)) WHERE id IN ($1,$2)`,[complete.id,partial.id]);
  const dateFilter=encodeURIComponent(JSON.stringify([{field:'dueDate',operator:'after',values:['2026-12-15']}]));
  const dateRes=await f.app.inject({url:`/api/orders?paged=1&filters=${dateFilter}`,headers:buyer});
  assert.equal(dateRes.statusCode,200);
  assert.deepEqual(dateRes.json().items.map((o:any)=>o.purchaseNo),['PO-WB-002']);

  const supBlockedFilter=encodeURIComponent(JSON.stringify([{field:'supplier',operator:'equals',values:['任意']}]));
  const blockedRes=await f.app.inject({url:`/api/orders?paged=1&filters=${supBlockedFilter}`,headers:supplier});
  assert.equal(blockedRes.statusCode,400);

  const blockedSort=await f.app.inject({url:'/api/orders?paged=1&sort=sourceBatchNo:desc',headers:supplier});
  assert.equal(blockedSort.statusCode,400);

  const supList=await f.app.inject({url:'/api/orders?paged=1&sort=material:asc',headers:supplier});
  assert.equal(supList.statusCode,200);
  assert.equal(supList.json().items[0].followerAvatarUrl,undefined);

  const missing=await create({number:'PO-WB-003',category:'银',sku:'S925-MISSING',quantity:'50',publishNow:false});
  const reviewTab=await f.app.inject({url:`/api/orders?paged=1&status=${encodeURIComponent('待下发')}`,headers:buyer});
  assert.equal(reviewTab.statusCode,200);
  assert.deepEqual(reviewTab.json().items.map((o:any)=>o.purchaseNo),['PO-WB-003']);
  const legacyReviewTab=await f.app.inject({url:`/api/orders?paged=1&status=${encodeURIComponent('待核对')}`,headers:buyer});
  assert.equal(legacyReviewTab.statusCode,200);
  assert.deepEqual(legacyReviewTab.json().items.map((o:any)=>o.purchaseNo),['PO-WB-003']);
  for(const statusValue of ['待下发','待采购核对']){
   const statusFilter=encodeURIComponent(JSON.stringify([{field:'status',operator:'equals',values:[statusValue]}]));
   const statusRes=await f.app.inject({url:`/api/orders?paged=1&filters=${statusFilter}`,headers:buyer});
   assert.equal(statusRes.statusCode,200);
   assert.deepEqual(statusRes.json().items.map((o:any)=>o.purchaseNo),['PO-WB-003']);
  }
  await f.db.query('UPDATE orders SET effective_quantity=NULL WHERE id=$1',[missing.id]);
  for(const [orderId,quantity,requestKey] of [[partial.id,'25.5','workbench-partial-first'],[partial.id,'5','workbench-partial-second'],[complete.id,'20','workbench-complete']]){
   const shipment=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/shipments`,headers:supplier,payload:{quantity,shippedOn:'2026-11-20',nextShipmentDate:'2026-11-21',note:'',requestKey}});
   assert.equal(shipment.statusCode,200,shipment.body);
  }
  type QuantityRow={purchaseNo:string;effectiveQuantity:string|null;shippedQuantity:string;remainingQuantity:string|null};
  const listQuantities=async(params:Record<string,string>,requestHeaders=buyer):Promise<QuantityRow[]>=>{
   const query=new URLSearchParams({paged:'1',...params});
   const result=await f.app.inject({url:`/api/orders?${query}`,headers:requestHeaders});
   assert.equal(result.statusCode,200,result.body);
   return result.json().items;
  };
  const quantities=await listQuantities({sort:'shippedQuantity:desc'});
  assert.deepEqual(quantities.map(({purchaseNo,effectiveQuantity,shippedQuantity,remainingQuantity})=>[purchaseNo,effectiveQuantity,shippedQuantity,remainingQuantity]),[
   ['PO-WB-001','100.0000','30.5000','69.5000'],
   ['PO-WB-002','20.0000','20.0000','0.0000'],
   ['PO-WB-003',null,'0.0000',null],
  ]);
  assert.deepEqual((await listQuantities({sort:'remaining_asc'})).map(order=>order.purchaseNo),['PO-WB-002','PO-WB-001','PO-WB-003']);
  for(const [field,number,expected] of [['effectiveQuantity','100','PO-WB-001'],['shippedQuantity','0','PO-WB-003'],['remainingQuantity','0','PO-WB-002']]){
   const filters=JSON.stringify([{field,operator:'equals',values:[number]}]);
   assert.deepEqual((await listQuantities({filters})).map(order=>order.purchaseNo),[expected]);
  }
  const remainingFilter=JSON.stringify([{field:'remainingQuantity',operator:'greaterThan',values:['5']}]);
  assert.deepEqual((await listQuantities({filters:remainingFilter},supplier)).map(order=>order.purchaseNo),['PO-WB-001']);
 }finally{
  await f.close();
 }
});
