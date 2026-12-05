import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {event} from './events.js';
import {receiveEvent} from '../server/integration.js';
import {mockFeishuDirectory} from './feishu-mock.js';
import {hashPassword} from '../server/auth.js';

function gate(){let release!:()=>void;const wait=new Promise<void>(r=>release=r);return {wait,release};}

test('交接后旧采购不能通过原提交编号重放访问变更回执',async()=>{
 const f=await fixture(),restore=mockFeishuDirectory(f.config);
 try{
  await seedUsers(f.db);const buyer=await login(f.app,'buyer'),admin=await login(f.app,'admin');
  await receiveEvent(f.db,event(),f.config);
  const id=(await f.db.query('SELECT id FROM orders')).rows[0].id;
  await f.app.inject({method:'POST',url:`/api/orders/${id}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-AUTH-RACE-001'}});
  const payload={kind:'amend',quantity:'90',dueDate:'2026-12-20',requirements:'',reason:'调整'};
  const h={...headers(buyer),'x-idempotency-key':'test-original-change-key'};
  assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${id}/changes`,headers:h,payload})).statusCode,200);
  assert.equal((await f.app.inject({method:'POST',url:'/api/suppliers/supplier/handover',headers:headers(admin),payload:{buyerId:'buyer2',reason:'移交'}})).statusCode,200);
  assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${id}/changes`,headers:h,payload})).statusCode,404);
  assert.equal((await f.db.query('SELECT count(*)::int n FROM order_changes')).rows[0].n,1);
 }finally{restore();await f.close();}
});

test('已通过请求入口后被撤销角色的管理员不能继续建立供应商',async()=>{
 const f=await fixture(),restore=mockFeishuDirectory(f.config);
 try{
  await seedUsers(f.db);
  const reached=gate(),resume=gate();
  f.app.addHook('preHandler',async req=>{if(req.url==='/api/suppliers'&&req.method==='POST'){reached.release();await resume.wait;}});
  const admin=await login(f.app,'admin');
  const pending=f.app.inject({method:'POST',url:'/api/suppliers',headers:headers(admin),payload:{sourceId:'revoked-source',name:'不应创建',buyerId:'buyer'}});
  const launched=Promise.resolve(pending);
  await reached.wait;
  await f.db.query("UPDATE app_users SET role='unassigned',active=false WHERE id='admin'");
  await f.db.query("DELETE FROM sessions WHERE user_id='admin'");
  resume.release();
  assert.equal((await launched).statusCode,401);
  assert.equal((await f.db.query("SELECT 1 FROM suppliers WHERE source_id='revoked-source'")).rowCount,0);
 }finally{restore();await f.close();}
});

test('供应商登录验证旧密码后遇到密码重置不能新建有效会话',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const original=f.db.query;
  const reached=gate(),resume=gate();let once=true;
  f.db.query=(async(text:string,values?:unknown[])=>{
   const result=await original(text,values);
   if(once&&text==='SELECT * FROM app_users WHERE username=$1'&&values?.[0]==='supplier'){
    once=false;reached.release();await resume.wait;
   }
   return result;
  }) as typeof f.db.query;
  const launched=Promise.resolve(f.app.inject({method:'POST',url:'/api/auth/login',headers:headers(),payload:{username:'supplier',password:'Test-password-123'}}));
  await reached.wait;
  await original("UPDATE app_users SET password_hash=$1 WHERE id='supplier-user'",[await hashPassword('Replaced-password-123')]);
  await original("DELETE FROM sessions WHERE user_id='supplier-user'");resume.release();
  assert.equal((await launched).statusCode,401);
  assert.equal((await original("SELECT count(*)::int n FROM sessions WHERE user_id='supplier-user'")).rows[0].n,0);
 }finally{await f.close();}
});

test('重复执行迁移不会重跑基线或清除后来记录，测试范围不会误写正式',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const before=(await f.db.query('SELECT version,applied_at FROM schema_migrations ORDER BY version')).rows;
  await f.db.migrate();
  assert.deepEqual((await f.db.query('SELECT version,applied_at FROM schema_migrations ORDER BY version')).rows,before);
  assert.equal((await f.db.query("SELECT data_scope FROM suppliers WHERE id='supplier'")).rows[0].data_scope,'隔离测试');
  await assert.rejects(()=>f.db.query("UPDATE suppliers SET data_scope='正式业务' WHERE id='supplier'"),/scope/);
 }finally{await f.close();}
});
