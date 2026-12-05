import {test} from 'node:test';import assert from 'node:assert/strict';import {fixture,headers} from './helpers.js';import {seedUsers,login} from './fixtures.js';import {event,signed,digest} from './events.js';
import {mockFeishuDirectory} from './feishu-mock.js';
test('供应商必须确认所看到的方案版本，采购更新方案后旧页面不能直接同意',async()=>{
 const f=await fixture();try{await seedUsers(f.db);const buyer=await login(f.app,'buyer'),supplier=await login(f.app,'supplier');const e=event();await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,e),payload:e});const id=(await f.db.query('SELECT id FROM orders')).rows[0].id;await f.app.inject({method:'POST',url:`/api/orders/${id}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-REVIEW-SAFETY-001'}});
 const change=(await f.app.inject({method:'POST',url:`/api/orders/${id}/changes`,headers:headers(buyer),payload:{kind:'cancel',reason:'协商'}})).json();
 const settle=async(cancelQuantity:string,continueQuantity:string)=>f.app.inject({method:'POST',url:`/api/changes/${change.id}/settlement`,headers:headers(buyer),payload:{cancelQuantity,continueQuantity}});
 await settle('20','80');await settle('30','70');
 const accept=(payload:any)=>f.app.inject({method:'POST',url:`/api/changes/${change.id}/accept`,headers:headers(supplier),payload});
 assert.equal((await accept({})).statusCode,400);assert.equal((await accept({revision:2})).statusCode,409);assert.equal((await accept({revision:3})).statusCode,200);
 }finally{await f.close();}
});
test('先接收后建立供应商档案，管理员可重新核对关联并发布；真实无效日期挂起',async()=>{
 const f=await fixture();const restore=mockFeishuDirectory(f.config);try{await seedUsers(f.db);const admin=await login(f.app,'admin');const e=event();e.合同快照.供应商永久编号='new-source';e.合同快照.来源最晚交期={状态:'有值',值:'2026-02-30'};e.内容摘要=digest(e.合同快照);await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,e),payload:e});const id=(await f.db.query('SELECT id FROM orders')).rows[0].id;
 await f.app.inject({method:'POST',url:'/api/suppliers',headers:headers(admin),payload:{sourceId:'new-source',name:'后来建立档案',buyerId:'buyer'}});
 assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${id}/resolve-supplier`,headers:headers(admin),payload:{}})).statusCode,200);
 assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${id}/publish`,headers:headers(admin),payload:{purchaseNo:'PO-ADMIN-WRONG-001'}})).statusCode,409);
 }finally{restore();await f.close();}
});
