import {test} from 'node:test';import assert from 'node:assert/strict';
import {fixture,headers} from './helpers.js';import {seedUsers,login} from './fixtures.js';import {event,signed,digest} from './events.js';
import {adoptCurrentSnapshotImages} from '../server/source-order-details.js';
test('推送持久接收后返回回执，重复不建单，回执可查',async()=>{
 const f=await fixture();try{await seedUsers(f.db);const e=event();
 const send=()=>f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,e),payload:e});
 const first=await send();assert.equal(first.statusCode,200);const second=await send();assert.equal(second.json().接收凭证,first.json().接收凭证);assert.equal((await f.db.query('SELECT * FROM orders')).rowCount,1);
 const path='/api/integrations/aibj/receipts/event-1';const receipt=await f.app.inject({url:path,headers:signed(f.config,e,path,'GET')});assert.equal(receipt.statusCode,200);assert.equal(receipt.json().接收凭证,first.json().接收凭证);
 }finally{await f.close();}
});
test('试用期有无供应商账号都接收合同，重复推送不开户、不代替采购下发',async()=>{
 const context=await fixture();
 try{
  await seedUsers(context.db);
  await context.db.query("INSERT INTO suppliers(id,source_id,name,buyer_id) VALUES('offline','offline-source','线下供应商','buyer')");
  const buyer=await login(context.app,'buyer');
  const supplier=await login(context.app,'supplier');
  const other=await login(context.app,'supplier2');
  const online=event('online-contract');
  const offline=event('offline-contract');
  offline.合同永久编号='offline-contract';
  Object.assign(offline.合同快照,{合同永久编号:offline.合同永久编号,明细永久编号:'offline-item',合同显示编号:'CG-OFFLINE',供应商永久编号:'offline-source',供应商名称:'线下供应商'});
  offline.内容摘要=digest(offline.合同快照);
  for(const contract of [online,offline]){
   const send=()=>context.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(context.config,contract),payload:contract});
   const receipt=await send();
   assert.equal(receipt.statusCode,200,receipt.body);
   assert.equal(receipt.json().业务处理状态,'待业务核对');
   assert.equal((await send()).json().接收凭证,receipt.json().接收凭证);
  }
  const orders=await context.db.query('SELECT id,supplier_id,status,purchase_no,published_at FROM orders ORDER BY supplier_id');
  assert.deepEqual(orders.rows.map(row=>row.supplier_id),['offline','supplier']);
  assert.equal((await context.db.query("SELECT 1 FROM app_users WHERE supplier_id='offline'")).rowCount,0);
  for(const order of orders.rows){
   assert.equal(order.status,'review');
   assert.equal(order.purchase_no,null);
   assert.equal(order.published_at,null);
   const detail=(cookie:string)=>context.app.inject({url:`/api/orders/${order.id}`,headers:headers(cookie)});
   assert.equal((await detail(buyer)).statusCode,200);
   assert.equal((await detail(supplier)).statusCode,404);
   assert.equal((await detail(other)).statusCode,404);
   if(order.supplier_id==='supplier'){
    const issued=await context.app.inject({method:'POST',url:`/api/orders/${order.id}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-PARALLEL-1'}});
    assert.equal(issued.statusCode,200,issued.body);
    assert.equal((await detail(supplier)).statusCode,200);
    assert.equal((await detail(other)).statusCode,404);
   }
  }
 }finally{await context.close();}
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
test('已下发订单收到尚达 PCM 图片新版本后自动记录附件变更，重复事件不重复建记录',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const path='/api/integrations/aibj/contract-events';
  const send=(e:any)=>f.app.inject({method:'POST',url:path,headers:signed(f.config,e),payload:e});
  const first=event('image-auto-first',1,'100');
  first.合同快照.图片栏状态={产品图:'有值',最终确认图片:'未填写'};
  first.合同快照.附件清单=[{
   附件编号:'product-v1',归属合同:'contract-1',分类:'产品',文件名:'product-v1.png',
   实际类型:'image/png',字节数:10,内容摘要:'a'.repeat(64),资料版本:'version-1',可见范围:'供应商可见',
  }];
  first.内容摘要=digest(first.合同快照);
  assert.equal((await send(first)).statusCode,200);
  const orderId=(await f.db.query("SELECT id FROM orders WHERE source_id='contract-1'")).rows[0].id;
  await f.db.query(`UPDATE order_attachments SET status='verified',actual_digest=expected_digest,storage_path='old-image.png',adopted=true
   WHERE order_id=$1 AND attachment_id='product-v1'`,[orderId]);
  const published=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-IMAGE-AUTO'}});
  assert.equal(published.statusCode,200,published.body);

  const second=event('image-auto-second',2,'100');
  second.合同快照.图片栏状态={产品图:'有值',最终确认图片:'未填写'};
  second.合同快照.附件清单=[{
   附件编号:'product-v2',归属合同:'contract-1',分类:'产品',文件名:'product-v2.png',
   实际类型:'image/png',字节数:10,内容摘要:'b'.repeat(64),资料版本:'version-2',可见范围:'供应商可见',
  }];
  second.合同快照.最近相关导出批次='batch-image-v2';
  second.内容摘要=digest(second.合同快照);
  const received=await send(second);
  assert.equal(received.statusCode,200,received.body);

  const notice=(await f.db.query('SELECT changes,seq FROM contract_notices WHERE order_id=$1',[orderId])).rows;
  assert.equal(notice.length,1);
  assert.equal(notice[0].seq,'2');
  assert.deepEqual(notice[0].changes,[{label:'附件',before:'原版',after:'新版'}]);
  const current=(await f.db.query('SELECT source_snapshot,latest_change_seq,pending_ack_count FROM orders WHERE id=$1',[orderId])).rows[0];
  assert.equal(current.latest_change_seq,'2');
  assert.equal(current.pending_ack_count,1);
  assert.equal(current.source_snapshot.附件清单[0].附件编号,'product-v2');
  const visibleBeforeValidation=(await f.db.query('SELECT attachment_id FROM order_attachments WHERE order_id=$1 AND adopted ORDER BY attachment_id',[orderId])).rows;
  assert.deepEqual(visibleBeforeValidation,[{attachment_id:'product-v1'}]);

  await f.db.query(`UPDATE order_attachments SET status='verified',actual_digest=expected_digest,storage_path='new-image.png'
   WHERE order_id=$1 AND attachment_id='product-v2'`,[orderId]);
  await adoptCurrentSnapshotImages(f.db,orderId,second.合同快照);
  const visibleAfterValidation=(await f.db.query('SELECT attachment_id FROM order_attachments WHERE order_id=$1 AND adopted ORDER BY attachment_id',[orderId])).rows;
  assert.deepEqual(visibleAfterValidation,[{attachment_id:'product-v2'}]);

  const repeated=await send(second);
  assert.equal(repeated.statusCode,200,repeated.body);
  assert.equal((await f.db.query('SELECT count(*)::int AS count FROM contract_notices WHERE order_id=$1',[orderId])).rows[0].count,1);
 }finally{await f.close();}
});
