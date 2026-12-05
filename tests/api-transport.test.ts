import {test} from 'node:test';
import assert from 'node:assert/strict';
import {api,ApiError,thawBusinessRequests} from '../web/api.js';
import {serializeRequest,requestSchema} from '../shared/serialize.js';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {event} from './events.js';
import {receiveEvent} from '../server/integration.js';

test('客户端共享序列化结果写入真实订单变更路由后可重读',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);const buyer=await login(f.app,'buyer');
  await receiveEvent(f.db,event(),f.config);
  const id=(await f.db.query('SELECT id FROM orders')).rows[0].id;
  await f.app.inject({method:'POST',url:`/api/orders/${id}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-TRANSPORT-001'}});
  const raw=serializeRequest(`/orders/${id}/changes`,'POST',{kind:'amend',quantity:'80.1250',dueDate:'2026-12-22',requirements:'保留精度',reason:'真实协议回归'});
  const result=await f.app.inject({method:'POST',url:`/api/orders/${id}/changes`,headers:{...headers(buyer),'content-type':'application/json'},payload:raw});
  assert.equal(result.statusCode,200);
  const detail=await f.app.inject({url:`/api/orders/${id}`,headers:headers(buyer)});
  assert.equal(detail.json().changes[0].proposed.quantity,'80.1250');
  assert.ok(requestSchema('/suppliers','POST'));
  assert.ok(requestSchema('/suppliers/id/handover','POST'));
  assert.ok(requestSchema('/admin/users/id/reset-password','POST'));
  assert.ok(requestSchema('/admin/supplier-accounts','POST'));
 }finally{await f.close();}
});

test('客户端慢响应正文超时保留请求编号，成功状态的坏JSON不得伪成功',async()=>{
 const saved=globalThis.fetch;thawBusinessRequests();
 try{
  globalThis.fetch=async(_url,init)=>({ok:true,status:200,headers:new Headers(),json:()=>new Promise((_resolve,reject)=>{
   init?.signal?.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError')),{once:true});
  })}) as Response;
  await assert.rejects(()=>api('/readyz','GET',undefined,{timeoutMs:15}),e=>e instanceof ApiError&&e.kind==='timeout'&&!!e.requestId);
  globalThis.fetch=async()=>new Response('not json',{status:200});
  await assert.rejects(()=>api('/readyz'),e=>e instanceof ApiError&&e.status===502&&e.kind==='server');
 }finally{globalThis.fetch=saved;}
});
