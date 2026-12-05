import {test} from 'node:test';import assert from 'node:assert/strict';
import {fixture,headers} from './helpers.js';import {seedUsers,login} from './fixtures.js';import {event,signed} from './events.js';
import {mockFeishuDirectory} from './feishu-mock.js';
test('交接立即撤销原负责人的订单操作权，历史操作人保留',async()=>{
 const f=await fixture();const restore=mockFeishuDirectory(f.config);try{await seedUsers(f.db);const e=event();await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,e),payload:e});const id=(await f.db.query('SELECT id FROM orders')).rows[0].id;
 const admin=await login(f.app,'admin'),buyer=await login(f.app,'buyer'),buyer2=await login(f.app,'buyer2');
 await f.app.inject({method:'POST',url:`/api/orders/${id}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-BOUNDARY-001'}});
 assert.equal((await f.app.inject({method:'POST',url:'/api/suppliers/supplier/handover',headers:headers(admin),payload:{buyerId:'buyer2',reason:'离职交接'}})).statusCode,200);
 assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${id}/changes`,headers:headers(buyer),payload:{kind:'cancel',reason:'越权'}})).statusCode,404);
 assert.equal((await f.app.inject({url:`/api/orders/${id}`,headers:headers(buyer2)})).statusCode,200);
 assert.equal((await f.db.query("SELECT actor_id FROM audit_logs WHERE action='核对并发布订单'")).rows[0].actor_id,'buyer');
 }finally{restore();await f.close();}
});
test('已生效的80件协作安排不被新的90件来源覆盖，异常来源不能发布',async()=>{
 const f=await fixture();try{await seedUsers(f.db);const buyer=await login(f.app,'buyer'),supplier=await login(f.app,'supplier');const e=event();await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,e),payload:e});const id=(await f.db.query('SELECT id FROM orders')).rows[0].id;
 await f.app.inject({method:'POST',url:`/api/orders/${id}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-BOUNDARY-002'}});
 const change=await f.app.inject({method:'POST',url:`/api/orders/${id}/changes`,headers:headers(buyer),payload:{kind:'amend',reason:'协商',quantity:'80',dueDate:'2026-12-12',requirements:''}});
 await f.app.inject({method:'POST',url:`/api/changes/${change.json().id}/accept`,headers:headers(supplier),payload:{revision:1}});
 const newer=event('event-new-90',2,'90');const r=await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,newer),payload:newer});assert.equal(r.statusCode,200);
 const detail=(await f.app.inject({url:`/api/orders/${id}`,headers:headers(buyer)})).json();assert.equal(detail.effectiveQuantity,'80.0000');assert.equal(detail.sourceQuantity,'90.0000');assert.equal(detail.sourceConflict,true);
 const send=(key:string,quantity:string,date='2026-11-20')=>f.app.inject({method:'POST',url:`/api/orders/${id}/shipments`,headers:headers(supplier),payload:{quantity,shippedOn:date,note:'',requestKey:key}});
 assert.equal((await send('boundary-date-test','1','2026-02-30')).statusCode,400);
 assert.equal((await send('boundary-retry-test','10')).statusCode,200);assert.equal((await send('boundary-retry-test','11')).statusCode,409);
 assert.equal((await f.app.inject({method:'POST',url:'/api/auth/login',headers:{...headers(),'content-type':'application/json'},payload:'{bad'})).statusCode,400);
 }finally{await f.close();}
});
