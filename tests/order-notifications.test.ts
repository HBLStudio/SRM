import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {OrderNotifications} from '../shared/order-notifications.js';
import {fixture,headers} from './helpers.js';
import {login,seedUsers} from './fixtures.js';

test('通知与对应订单列表同口径，按角色隔离，并随协商和发货进度更新',async()=>{
 const {app,db,close}=await fixture();
 try{
  await seedUsers(db);
  const orders=[
   ['review','supplier','review','normal',true,'',0],
   ['amend','supplier','published','normal',true,'2000-01-01',1],
   ['hidden-resume','supplier','published','resume_requested',false,'',0],
   ['notified-resume','supplier','published','resume_requested',false,'',0],
   ['complete','supplier','published','normal',false,'2000-01-01',10],
   ['no-date','supplier','published','normal',false,'',0],
   ['other','supplier2','published','pause_requested',false,'',0]
  ];
  for(const order of orders)await db.query(`INSERT INTO orders
   (id,source_id,display_no,supplier_id,status,production_state,source_conflict,execution,shipped_quantity,
    source_supplier_id,source_buyer_union_id,source_seq,source_snapshot,effective_quantity)
   VALUES($1,$1,$1,$2,$3,$4,$5,jsonb_build_object('sku',$1::text,'dueDate',$6::text,'customerName','隐藏客户','internalCost','隐藏成本'),$7,'','',1,'{"来源核对警告":[]}',10)`,order);
  await db.query(`INSERT INTO order_changes(id,order_id,kind,status,before_value,proposed,reason,actor_id,resume_notified_at)
   VALUES('amend','amend','amend','pending','{}','{}','内部备注','buyer',NULL),
    ('review','review','amend','pending','{}','{}','内部备注','buyer',NULL),
    ('hidden-resume','hidden-resume','cancel','resuming','{}','{}','内部备注','buyer',NULL),
    ('notified-resume','notified-resume','cancel','resuming','{}','{}','内部备注','buyer',now()),
    ('other','other','cancel','pending','{}','{}','内部备注','buyer2',NULL)`);

  const buyer=await login(app,'buyer'),supplier=await login(app,'supplier');
  const otherSupplier=await login(app,'supplier2'),admin=await login(app,'admin');
  const get=(url:string,cookie?:string)=>app.inject({url,headers:headers(cookie)});
  async function notices(cookie:string){
   const response=await get('/api/orders/notifications',cookie);
   assert.equal(response.statusCode,200,response.body);
   assert.equal(response.headers['cache-control'],'private, no-store');
   return response.json<OrderNotifications>();
  }
  assert.equal((await get('/api/orders/notifications')).statusCode,401);
  const buyerNotices=await notices(buyer);
  const filtered=await get('/api/orders?paged=1&status='+encodeURIComponent('需关注'),buyer);
  const summary=await get('/api/orders/summary',buyer);
  assert.equal(filtered.statusCode,200,filtered.body);
  assert.equal(summary.statusCode,200,summary.body);
  assert.equal(buyerNotices.total,4);
  assert.equal(buyerNotices.total,filtered.json().total);
  assert.equal(buyerNotices.total,summary.json().attentionTotal);
  assert.deepEqual(summary.json().metrics,{total:6,review:1,pendingShip:4,replies:4,overdue:1,complete:1});
  assert.deepEqual(buyerNotices.items.map(item=>item.orderId).sort(),['amend','hidden-resume','notified-resume','review']);
  assert.deepEqual(buyerNotices.items.find(item=>item.orderId==='amend')?.reasons,['待协商回复','来源差异待核对','逾期未发齐']);
  assert.deepEqual(buyerNotices.items.find(item=>item.orderId==='review')?.reasons,['待下发','待协商回复','来源差异待核对']);
  const supplierNotices=await notices(supplier);
  assert.deepEqual(supplierNotices,{
   total:2,items:[
    {orderId:'notified-resume',purchaseNo:null,sku:'notified-resume',reasons:['恢复生产确认']},
    {orderId:'amend',purchaseNo:null,sku:'amend',reasons:['订单变更']}
   ]
  });
  const replies=await get('/api/orders?paged=1&replies=1',supplier);
  assert.equal(replies.statusCode,200,replies.body);
  assert.equal(replies.json().total,supplierNotices.total);
  const supplierSummary=await get('/api/orders/summary',supplier);
  assert.equal(supplierSummary.statusCode,200);
  assert.equal(supplierSummary.json().metrics.replies,supplierNotices.total);
  assert.deepEqual((await notices(otherSupplier)).items.map(item=>item.orderId),['other']);
  assert.equal((await notices(admin)).total,5);

  await db.query("UPDATE order_changes SET status='accepted' WHERE id IN ('amend','notified-resume')");
  await db.query("UPDATE orders SET shipped_quantity=10,source_conflict=false WHERE id='amend'");
  assert.deepEqual(await notices(supplier),{total:0,items:[]});
  assert.equal((await get('/api/orders/summary',supplier)).json().metrics.replies,0);
  assert.equal((await notices(buyer)).total,3);
  await db.query(`INSERT INTO orders (id,source_id,display_no,supplier_id,source_supplier_id,source_buyer_union_id,source_seq,source_snapshot,execution,updated_at)
   SELECT 'extra-'||series,'extra-'||series,'extra-'||series,'supplier','','',1,'{}','{}',now()+series*interval '1 second' FROM generate_series(1,25) AS series`);
  const capped=await notices(buyer);
  assert.equal(capped.total,28);
  assert.equal(capped.items.length,20);
  assert.equal(capped.items[0]?.orderId,'extra-25');
 }finally{await close();}
});
