import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {event,digest} from './events.js';
import {receiveEvent} from '../server/integration.js';
import {enqueueOutbox,processNextOutboxTask} from '../server/outbox.js';
import {clearFeishuDirectoryCache,getFeishuEmployee} from '../server/feishu-directory.js';
import {formatQty,isQtyPositive,isQtyZero} from '../shared/contracts.js';
import {KNOWN_AUDIT_ACTIONS,formatAuditSummary} from '../shared/dictionary.js';

test('共享数量精度与空零边界绝不把 null 当作 0',()=>{
 assert.equal(formatQty(null),'待核对');
 assert.equal(formatQty(undefined),'待核对');
 assert.equal(formatQty(''),'待核对');
 assert.equal(formatQty('0.0000'),'0');
 assert.equal(formatQty('120.5000'),'120.5');
 assert.equal(formatQty('999999999999.1234'),'999999999999.1234');
 assert.equal(isQtyZero(null),false);
 assert.equal(isQtyZero(undefined),false);
 assert.equal(isQtyZero(''),false);
 assert.equal(isQtyZero('0.0000'),true);
 assert.equal(isQtyPositive(null),false);
 assert.equal(isQtyPositive('0'),false);
 assert.equal(isQtyPositive('0.0001'),true);
});

test('中文业务动作字典门禁：所有服务端审计动作均登记在共享字典',async()=>{
 const serverDir=path.resolve('server');
 const files=(await readdir(serverDir)).filter(f=>f.endsWith('.ts'));
 const directStrings:string[]=[];
 for(const file of files){
  const content=await readFile(path.join(serverDir,file),'utf8');
  for(const match of content.matchAll(/\baudit\s*\([^,]+,[^,]+,\s*'([^']+)'/g)){
   if(!KNOWN_AUDIT_ACTIONS.has(match[1]))directStrings.push(`${file}: ${match[1]}`);
  }
 }
 assert.deepEqual(directStrings,[],`发现未登记到共享中文业务字典的审计动作：${directStrings.join(', ')}`);
 assert.equal(formatAuditSummary({quantity:'20.5000',reason:'调期'}),'本批数量：20.5 · 说明原因：调期');
 assert.equal(formatAuditSummary({previousShippedQuantity:'0.0000',shippedQuantity:'20.5000',shippedOn:'2026-12-03',shipmentId:'masked'}),'累计已发：0 → 20.5 · 发货日期：2026-12-03');
});

test('全链路 Request ID 透传与 /readyz 元信息校验',async()=>{
 const f=await fixture();
 try{
  const customId='req-trace-20261126-abc';
  const ready=await f.app.inject({url:'/readyz',headers:{'x-request-id':customId}});
  assert.equal(ready.statusCode,200);
  assert.equal(ready.headers['x-request-id'],customId);
  const body=ready.json();
  assert.equal(body.ok,true);
  assert.equal(body.db,'ok');
  const migrationFiles=await readdir(new URL('../server/migrations/',import.meta.url));
  const latestMigration=migrationFiles.filter(file=>/^\d{3}_.+\.sql$/.test(file)).sort().at(-1);
  assert.ok(latestMigration);
  assert.equal(body.schemaVersion,path.basename(latestMigration,'.sql'));
  assert.match(body.serverDate,/^\d{4}-\d{2}-\d{2}$/);

  const errRes=await f.app.inject({url:'/api/orders',headers:{'x-request-id':customId}});
  assert.equal(errRes.statusCode,401);
  assert.equal(errRes.headers['x-request-id'],customId);
  assert.equal(errRes.json().requestId,customId);
 }finally{await f.close();}
});

test('写接口传输层幂等防重：同编号重试复用回执，异内容返回 409',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const e=event('evt-idem-1',1,'100');
  await receiveEvent(f.db,e,f.config);
  const orderId=(await f.db.query("SELECT id FROM orders WHERE source_id='contract-1'")).rows[0].id;
  assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${orderId}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-IDEMPOTENCY-001'}})).statusCode,200);

  const payload={kind:'amend',quantity:'90',dueDate:'2026-12-20',requirements:'测试幂等',reason:'客户改量'};
  const idemHeaders={...headers(buyer),'x-idempotency-key':'idem-change-key-001'};
  const first=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/changes`,headers:idemHeaders,payload});
  assert.equal(first.statusCode,200);
  const replay=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/changes`,headers:idemHeaders,payload});
  assert.equal(replay.statusCode,200);
  assert.equal(replay.json().id,first.json().id);
  const count=(await f.db.query('SELECT count(*)::int AS n FROM order_changes WHERE order_id=$1',[orderId])).rows[0].n;
  assert.equal(count,1);

  const conflict=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/changes`,headers:idemHeaders,payload:{...payload,quantity:'85'}});
  assert.equal(conflict.statusCode,409);
 }finally{await f.close();}
});

test('数据库 CHECK 约束在绕过应用层时仍阻止超发写入',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  await receiveEvent(f.db,event('evt-check-1',1,'50'),f.config);
  await assert.rejects(
   ()=>f.db.query("UPDATE orders SET shipped_quantity=60 WHERE source_id='contract-1'"),
   /orders_shipped_lte_effective/
  );
  await assert.rejects(
   ()=>f.db.query("UPDATE orders SET shipped_quantity=-1 WHERE source_id='contract-1'"),
   /orders_shipped_nonnegative/
  );
 }finally{await f.close();}
});

test('Outbox 异步任务队列支持去重、重试、死信流转与管理员手动重试',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const admin=await login(f.app,'admin');
  const id1=await f.db.transaction(c=>enqueueOutbox(c,{topic:'notify.change',dedupeKey:'chg-1',payload:{orderId:'o1'},maxAttempts:2}));
  const id2=await f.db.transaction(c=>enqueueOutbox(c,{topic:'notify.change',dedupeKey:'chg-1',payload:{orderId:'o1'},maxAttempts:2}));
  assert.equal(id1,id2);

  // First attempt fails -> back to pending with backoff
  await processNextOutboxTask(f.db,async()=>{throw new Error('网络抖动');});
  let row=(await f.db.query('SELECT status,attempts,last_error FROM outbox_tasks WHERE id=$1',[id1])).rows[0];
  assert.equal(row.status,'pending');assert.equal(row.attempts,1);assert.equal(row.last_error,'网络抖动');

  // Force due immediately and fail second attempt -> dead_letter
  await f.db.query("UPDATE outbox_tasks SET next_attempt_at=now()-interval '1 second' WHERE id=$1",[id1]);
  await processNextOutboxTask(f.db,async()=>{throw new Error('远端不可用');});
  row=(await f.db.query('SELECT status,attempts FROM outbox_tasks WHERE id=$1',[id1])).rows[0];
  assert.equal(row.status,'dead_letter');assert.equal(row.attempts,2);

  // Admin retries dead-letter task
  const retryRes=await f.app.inject({method:'POST',url:`/api/admin/outbox/${id1}/retry`,headers:headers(admin),payload:{}});
  assert.equal(retryRes.statusCode,200);
  await processNextOutboxTask(f.db,async()=>{});
  row=(await f.db.query('SELECT status FROM outbox_tasks WHERE id=$1',[id1])).rows[0];
  assert.equal(row.status,'succeeded');
 }finally{await f.close();}
});

test('飞书接口遇到 429 限流遵循 Retry-After 冷却并自动重试成功',async()=>{
 const f=await fixture();const originalFetch=globalThis.fetch;
 try{
  Object.assign(f.config,{feishuAppId:'rate-limit-app',feishuAppSecret:'secret'});
  clearFeishuDirectoryCache();
  let calls=0;
  globalThis.fetch=async(input:any)=>{
   const url=new URL(String(input));
   if(url.pathname.endsWith('/tenant_access_token/internal'))return Response.json({code:0,tenant_access_token:'tok',expire:7200});
   if(url.pathname.startsWith('/open-apis/contact/v3/users/')){
    calls++;
    if(calls===1)return new Response(JSON.stringify({code:99991400,msg:'rate limited'}),{status:429,headers:{'retry-after':'0.05'}});
    return Response.json({code:0,data:{user:{union_id:'u-retry',name:'重试成功员工',status:{is_activated:true}}}});
   }
   throw new Error('Unexpected '+url.pathname);
  };
  const emp=await getFeishuEmployee(f.config,'u-retry',true);
  assert.equal(calls,2);
  assert.equal(emp?.name,'重试成功员工');
 }finally{globalThis.fetch=originalFetch;clearFeishuDirectoryCache();await f.close();}
});

test('服务端列表接口支持 q 搜索、X-Total-Count 与 paged=1 分页契约',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const admin=await login(f.app,'admin');
  for(const [i,sku] of [[1,'ALPHA-01'],[2,'BETA-02'],[3,'ALPHA-03']] as const){
   const e=event(`evt-pg-${i}`,1,'10');
   e.合同永久编号=`c-pg-${i}`;
   e.合同快照.合同永久编号=`c-pg-${i}`;
   e.合同快照.明细永久编号=`c-pg-${i}-line`;
   e.合同快照.合同显示编号=`PO-PG-${i}`;
   e.合同快照.SKU=sku;
   e.内容摘要=digest(e.合同快照);
   await receiveEvent(f.db,e,f.config);
  }
  const paged=await f.app.inject({url:'/api/orders?q=ALPHA&paged=1&page=1&pageSize=1',headers:headers(admin)});
  assert.equal(paged.statusCode,200);
  assert.equal(paged.headers['x-total-count'],'2');
  const body=paged.json();
  assert.equal(body.total,2);
  assert.equal(body.items.length,1);
  assert.match(body.items[0].sku,/ALPHA/);
 }finally{await f.close();}
});
