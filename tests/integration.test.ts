import {test} from 'node:test';import assert from 'node:assert/strict';
import {fixture,headers} from './helpers.js';import {seedUsers,login} from './fixtures.js';import {event,signed,digest} from './events.js';
test('推送持久接收后返回回执，重复不建单，回执可查',async()=>{
 const f=await fixture();try{await seedUsers(f.db);const e=event();
 const send=()=>f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,e),payload:e});
 const first=await send();assert.equal(first.statusCode,200);const second=await send();assert.equal(second.json().接收凭证,first.json().接收凭证);assert.equal((await f.db.query('SELECT * FROM orders')).rowCount,1);
 const path='/api/integrations/aibj/receipts/event-1';const receipt=await f.app.inject({url:path,headers:signed(f.config,e,path,'GET')});assert.equal(receipt.statusCode,200);assert.equal(receipt.json().接收凭证,first.json().接收凭证);
 }finally{await f.close();}
});
test('拒绝签名篡改、过期、环境错配及敏感未知字段',async()=>{
 const f=await fixture();try{const e=event();const path='/api/integrations/aibj/contract-events';
 const headers=signed(f.config,e);assert.equal((await f.app.inject({method:'POST',url:path,headers,payload:{...e,同步序号:2}})).statusCode,401);
 assert.equal((await f.app.inject({method:'POST',url:path,headers:signed(f.config,e,path,'POST','1'),payload:e})).statusCode,401);
 const wrong={...e,运行环境:'正式'};assert.equal((await f.app.inject({method:'POST',url:path,headers:signed(f.config,wrong),payload:wrong})).statusCode,403);
 const extra={...e,合同快照:{...e.合同快照,客户名称:'不应接收'}};assert.equal((await f.app.inject({method:'POST',url:path,headers:signed(f.config,extra),payload:extra})).statusCode,400);
 }finally{await f.close();}
});
test('同序号内容冲突被拒，乱序不回退，缺单位可靠接收但不发布',async()=>{
 const f=await fixture();try{await seedUsers(f.db);const path='/api/integrations/aibj/contract-events';
 const send=(e:any)=>f.app.inject({method:'POST',url:path,headers:signed(f.config,e),payload:e});
 assert.equal((await send(event())).statusCode,200);
 const conflict=event('different',1,'90');assert.equal((await send(conflict)).statusCode,409);
 assert.equal((await send(event('third',3,'90'))).statusCode,200);assert.equal((await send(event('second',2,'95'))).statusCode,200);
 const row=(await f.db.query('SELECT * FROM orders')).rows[0];assert.equal(row.source_seq,'3');assert.equal(row.effective_quantity,'100.0000');assert.equal(row.source_conflict,true);
 const missing=event('missing',4);missing.合同快照.数量单位={状态:'未填写'} as any;missing.内容摘要=digest(missing.合同快照);const r=await send(missing);assert.equal(r.statusCode,200);assert.equal(r.json().业务处理状态,'待业务核对');
 }finally{await f.close();}
});
test('飞书遗留合同导出时间警告不阻断发布且对内部持续可见、对供应商隐藏；未识别来源警告仍阻断发布',async()=>{
 const f=await fixture();try{await seedUsers(f.db);
 const buyer=await login(f.app,'buyer'),supplier=await login(f.app,'supplier');
 const path='/api/integrations/aibj/contract-events';
 const send=(e:any)=>f.app.inject({method:'POST',url:path,headers:signed(f.config,e),payload:e});
 const legacyWarn='来源为飞书遗留合同导出时间，不能保证是首次成功下发时间，可能被重导覆盖。';
 const e1=event('legacy-warn-1',1,'100');
 (e1.合同快照 as any).来源核对警告=[legacyWarn];
 e1.合同快照.来源最晚交期={状态:'未填写'} as any;
 e1.合同快照.货期天数={状态:'未填写'} as any;
 e1.内容摘要=digest(e1.合同快照);
 assert.equal((await send(e1)).statusCode,200);
 const o1=(await f.db.query("SELECT id FROM orders WHERE source_id='contract-1'")).rows[0].id;
 const before=await f.app.inject({url:`/api/orders/${o1}`,headers:headers(buyer)});
 assert.deepEqual(before.json().warnings,[]);
 assert.deepEqual(before.json().sourceNotices,[legacyWarn,'采购批次号缺失，待尚达 PCM 核对']);
 const pub1=await f.app.inject({method:'POST',url:`/api/orders/${o1}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-INTEGRATION-001'}});
 assert.equal(pub1.statusCode,200,pub1.body);
 const afterInternal=await f.app.inject({url:`/api/orders/${o1}`,headers:headers(buyer)});
 assert.deepEqual(afterInternal.json().sourceNotices,[legacyWarn,'采购批次号缺失，待尚达 PCM 核对']);
 const afterSupplier=await f.app.inject({url:`/api/orders/${o1}`,headers:headers(supplier)});
 assert.equal(afterSupplier.statusCode,200);
 assert.equal('sourceNotices' in afterSupplier.json(),false);
 assert.equal('warnings' in afterSupplier.json(),false);
 const e2=event('blocking-warn-1',1,'100');
 e2.合同永久编号='contract-2';e2.合同快照.合同永久编号='contract-2';e2.合同快照.明细永久编号='line-2';
 (e2.合同快照 as any).来源核对警告=[legacyWarn,'历史供应商名称存在歧义，待人工核对'];
 e2.内容摘要=digest(e2.合同快照);
 assert.equal((await send(e2)).statusCode,200);
 const o2=(await f.db.query("SELECT id FROM orders WHERE source_id='contract-2'")).rows[0].id;
 const pub2=await f.app.inject({method:'POST',url:`/api/orders/${o2}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-INTEGRATION-002'}});
 assert.equal(pub2.statusCode,409);
 assert.match(pub2.json().message,/历史供应商名称存在歧义/);
 assert.doesNotMatch(pub2.json().message,/飞书遗留合同导出时间/);
 }finally{await f.close();}
});
test('支持四类合同枚举并拒绝旧两类合同类型',async()=>{
 const f=await fixture();try{await seedUsers(f.db);
  const path='/api/integrations/aibj/contract-events';
  const send=(e:any)=>f.app.inject({method:'POST',url:path,headers:signed(f.config,e),payload:e});
  const types=['供应商合同-银','供应商合同-非银','易发配件','金货'] as const;
  for(let i=0;i<types.length;i++){
   const t=types[i];
   const e=event(`type-${i+1}`,1,'100',t);
   e.合同永久编号=`contract-type-${i+1}`;e.合同快照.合同永久编号=e.合同永久编号;e.合同快照.明细永久编号=`${e.合同永久编号}-line`;
   e.内容摘要=digest(e.合同快照);
   const res=await send(e);
   assert.equal(res.statusCode,200,res.body);
   const order=(await f.db.query('SELECT execution FROM orders WHERE source_id=$1',[e.合同永久编号])).rows[0];
   assert.equal(order.execution.contractType,t);
  }
  const legacy=event('type-legacy',1,'100');
  (legacy.合同快照 as any).合同类型='普通合同';
  legacy.合同永久编号='contract-legacy';legacy.合同快照.合同永久编号='contract-legacy';legacy.内容摘要=digest(legacy.合同快照);
  assert.equal((await send(legacy)).statusCode,400);
 }finally{await f.close();}
});
