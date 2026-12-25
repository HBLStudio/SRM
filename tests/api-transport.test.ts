import {test} from 'node:test';
import assert from 'node:assert/strict';
import {api,ApiError,thawBusinessRequests} from '../web/api.js';
import {serializeRequest,requestSchema} from '../shared/serialize.js';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';

test('客户端共享序列化可创建采购订单并保留数量精度',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);const buyer=await login(f.app,'buyer');
  const raw=serializeRequest('/orders','POST',{number:'PO-TRANSPORT-001',supplierId:'supplier',category:'银',orderType:'大货',sku:'SKU-TRANSPORT',quantity:'80.1250',unit:'件',publishNow:true});
  const result=await f.app.inject({method:'POST',url:'/api/orders',headers:{...headers(buyer),'content-type':'application/json'},payload:raw});
  assert.equal(result.statusCode,200,result.body);
  const detail=await f.app.inject({url:`/api/orders/${result.json().id}`,headers:headers(buyer)});
  assert.equal(detail.json().effectiveQuantity,'80.1250');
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
