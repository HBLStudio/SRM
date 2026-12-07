import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {event,signed,digest} from './events.js';
import {receiveEvent} from '../server/integration.js';
import {processNextOutboxTask} from '../server/outbox.js';
import {handleAibjOutboxTask} from '../server/aibj-client.js';

const PRICING_KEYS=['laborFee','versionFee','silverPrice','goldPrice','chainLossToGold','supplementFee','singleTotalPrice','totalAmount'] as const;

function verifyClientSignature(config:any,reqHeaders:Headers,method:string,urlPath:string,expectedEventId:string){
 assert.equal(reqHeaders.get('x-aibj-key-id'),config.pushKeyId);
 assert.equal(reqHeaders.get('x-aibj-event-id'),expectedEventId);
 const ts=reqHeaders.get('x-aibj-timestamp')??'';
 assert.match(ts,/^\d+$/);
 const bodyHash=createHash('sha256').update('').digest('hex');
 const expected=createHmac('sha256',config.pushSecret).update(['1',config.sourceEnv,method,urlPath,ts,expectedEventId,bodyHash].join('\n')).digest('hex');
 assert.equal(reqHeaders.get('x-aibj-signature'),expected);
}

test('决策030：四类合同自身计价与结算字段对对应供应商与内部均可见，同时继续隔离内部核对资料与其他供应商',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer'),supplier=await login(f.app,'supplier'),supplier2=await login(f.app,'supplier2');
  const types=['供应商合同-银','供应商合同-非银','易发配件','金货'] as const;
  const orderIds:string[]=[];
  for(let i=0;i<types.length;i++){
   const t=types[i];
   const e=event(`price-vis-${i+1}`,1,'100',t);
   e.合同永久编号=`contract-vis-${i+1}`;
   e.合同快照.合同永久编号=e.合同永久编号;
   e.合同快照.明细永久编号=`${e.合同永久编号}-line`;
   e.内容摘要=digest(e.合同快照);
   await receiveEvent(f.db,e,f.config);
   const orderId=(await f.db.query('SELECT id FROM orders WHERE source_id=$1',[e.合同永久编号])).rows[0].id;
   orderIds.push(orderId);
   const pub=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/publish`,headers:headers(buyer),payload:{purchaseNo:`PO-SYNC-${i+1}`}});
   assert.equal(pub.statusCode,200,pub.body);
  }

  // Internal user sees pricing fields & contractType filter works
  const internalGold=(await f.app.inject({url:'/api/orders?contractType='+encodeURIComponent('金货'),headers:headers(buyer)})).json();
  assert.equal(internalGold.length,1);
  assert.equal(internalGold[0].contractType,'金货');
  assert.equal(internalGold[0].goldPrice,'580');
  assert.equal(internalGold[0].singleTotalPrice,'1800');
  assert.equal(internalGold[0].goldWeight,'3.10');

  // Assigned supplier sees its own contract pricing/settlement fields across all 4 types
  const supList=(await f.app.inject({url:'/api/orders',headers:headers(supplier)})).json();
  assert.equal(supList.length,4);
  const byType=new Map<string,any>(supList.map((item:any)=>[item.contractType,item]));
  assert.equal(byType.get('供应商合同-银').laborFee,'10');
  assert.equal(byType.get('供应商合同-银').versionFee,'0');
  assert.equal(byType.get('供应商合同-银').totalAmount,'1000.00');
  assert.equal(byType.get('易发配件').silverPrice,'7.2');
  assert.equal(byType.get('金货').goldPrice,'580');
  assert.equal(byType.get('金货').chainLossToGold,'0.81');
  assert.equal(byType.get('金货').supplementFee,'10');
  assert.equal(byType.get('金货').singleTotalPrice,'1800');

  for(const orderId of orderIds){
   const supDetail=(await f.app.inject({url:`/api/orders/${orderId}`,headers:headers(supplier)})).json();
   for(const k of PRICING_KEYS)assert.equal(k in supDetail,true,`供应商详情应包含合同计价字段 ${k}`);
   // Internal-only diagnostics remain hidden from supplier
   assert.equal('warnings' in supDetail,false);
   assert.equal('sourceNotices' in supDetail,false);
   assert.equal('sourceDifferences' in supDetail,false);
   // Other suppliers cannot view
   const denied=await f.app.inject({url:`/api/orders/${orderId}`,headers:headers(supplier2)});
   assert.equal(denied.statusCode,404);
  }
 }finally{await f.close();}
});

test('接口004附件拉取与双重摘要校验：未校验阻断发布、摘要不符失败、校验通过后解除警告并支持受控下载',async()=>{
 const f=await fixture();
 const originalFetch=globalThis.fetch;
 try{
  await seedUsers(f.db);
  Object.assign(f.config,{aibjBaseUrl:'http://aibj.local'});
  const buyer=await login(f.app,'buyer'),supplier=await login(f.app,'supplier'),supplier2=await login(f.app,'supplier2');
  const pngBytes=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0x01,0x02,0x03,0x04]);
  const pngDigest=createHash('sha256').update(pngBytes).digest('hex');

  const e=event('att-event-1',1,'50','供应商合同-银');
  e.合同快照.附件清单=[{
   附件编号:'att-001',
   归属合同:e.合同永久编号,
   分类:'CAD',
   文件名:'ring-cad.png',
   实际类型:'image/png',
   字节数:pngBytes.length,
   内容摘要:pngDigest,
   资料版本:'v1',
   可见范围:'供应商可见'
  }];
  e.内容摘要=digest(e.合同快照);

  const rec=await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,e),payload:e});
  assert.equal(rec.statusCode,200);
  assert.equal(rec.json().业务处理状态,'待业务核对');
  const orderId=(await f.db.query("SELECT id FROM orders WHERE source_id='contract-1'")).rows[0].id;

  // Before attachment sync, publish is blocked
  const pubBlocked=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-ATTACH-001'}});
  assert.equal(pubBlocked.statusCode,409);
  assert.match(pubBlocked.json().message,/附件待拉取核验/);

  // 1) Mock digest mismatch from AIBJ -> remains failed and blocked
  globalThis.fetch=async(input:any,init?:RequestInit)=>{
   const url=new URL(String(input));
   verifyClientSignature(f.config,new Headers(init?.headers),'GET',url.pathname,'att-001');
   const tampered=Buffer.from('wrong-bytes');
   return new Response(tampered,{
    status:200,
    headers:{
     'content-type':'image/png',
     'x-aibj-attachment-digest':createHash('sha256').update(tampered).digest('hex')
    }
   });
  };
  const badSync=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/sync-attachments`,headers:headers(buyer),payload:{}});
  assert.equal(badSync.statusCode,200);
  assert.equal(badSync.json().failed,1);
  const pubStillBlocked=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-ATTACH-001'}});
  assert.equal(pubStillBlocked.statusCode,409);

  // 2) Mock valid attachment stream -> verified, warning cleared, STILL not auto-published!
  globalThis.fetch=async(input:any,init?:RequestInit)=>{
   const url=new URL(String(input));
   verifyClientSignature(f.config,new Headers(init?.headers),'GET',url.pathname,'att-001');
   return new Response(pngBytes,{
    status:200,
    headers:{
     'content-type':'image/png',
     'x-aibj-attachment-digest':pngDigest,
     'x-aibj-attachment-category':encodeURIComponent('CAD')
    }
   });
  };
  // Process via outbox task (same code path as background worker)
  const processed=await processNextOutboxTask(f.db,(task,signal)=>handleAibjOutboxTask(f.db,f.config,task,signal));
  assert.equal(processed,'processed');

  const detailBeforePub=(await f.app.inject({url:`/api/orders/${orderId}`,headers:headers(buyer)})).json();
  assert.equal(detailBeforePub.status,'review','附件核验完成不应自动发布，仍须采购人工发布');
  assert.deepEqual(detailBeforePub.warnings,[]);
  assert.equal(detailBeforePub.attachments.length,1);
  assert.equal(detailBeforePub.attachments[0].status,'verified');

  // Supplier cannot download before publish
  const supBefore=await f.app.inject({url:`/api/orders/${orderId}/attachments/att-001`,headers:headers(supplier)});
  assert.equal(supBefore.statusCode,404);

  // Buyer publishes -> supplier can download, other supplier gets 404
  const pubOk=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-ATTACH-001'}});
  assert.equal(pubOk.statusCode,200,pubOk.body);

  const supDl=await f.app.inject({url:`/api/orders/${orderId}/attachments/att-001`,headers:headers(supplier)});
  assert.equal(supDl.statusCode,200);
  assert.equal(supDl.headers['content-type'],'image/png');
  assert.deepEqual(supDl.rawPayload,pngBytes);

  const otherSupDl=await f.app.inject({url:`/api/orders/${orderId}/attachments/att-001`,headers:headers(supplier2)});
  assert.equal(otherSupDl.statusCode,404);
 }finally{globalThis.fetch=originalFetch;await f.close();}
});

test('接口003序号缺口补查：核验 contractId 签名与快照摘要，解除缺口警告且不覆盖既有协作安排',async()=>{
 const f=await fixture();
 const originalFetch=globalThis.fetch;
 try{
  await seedUsers(f.db);
  Object.assign(f.config,{aibjBaseUrl:'http://aibj.local'});
  const buyer=await login(f.app,'buyer');

  // Receive seq=2 first (gap from 1)
  const gapEvent=event('gap-evt-2',2,'100');
  const rec=await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,gapEvent),payload:gapEvent});
  assert.equal(rec.statusCode,200);
  const orderId=(await f.db.query("SELECT id FROM orders WHERE source_id='contract-1'")).rows[0].id;

  const before=(await f.app.inject({url:`/api/orders/${orderId}`,headers:headers(buyer)})).json();
  assert.ok(before.warnings.includes('来源同步序号存在缺口'));

  // Mock 接口003 returning authoritative seq=2 snapshot
  globalThis.fetch=async(input:any,init?:RequestInit)=>{
   const url=new URL(String(input));
   assert.equal(url.pathname,'/api/integrations/supplier-collaboration/contracts/contract-1');
   verifyClientSignature(f.config,new Headers(init?.headers),'GET',url.pathname,'contract-1');
   return Response.json({
    合同永久编号:'contract-1',
    当前同步序号:2,
    数据范围:'隔离测试',
    内容摘要:gapEvent.内容摘要,
    合同快照:gapEvent.合同快照
   });
  };

  const reconciled=await f.app.inject({method:'POST',url:`/api/orders/${orderId}/reconcile-source`,headers:headers(buyer),payload:{}});
  assert.equal(reconciled.statusCode,200,reconciled.body);
  assert.equal(reconciled.json().fetchedSequence,2);

  const after=(await f.app.inject({url:`/api/orders/${orderId}`,headers:headers(buyer)})).json();
  assert.equal(after.warnings.includes('来源同步序号存在缺口'),false);
  assert.equal(after.effectiveQuantity,'100.0000');
 }finally{globalThis.fetch=originalFetch;await f.close();}
});

test('未映射历史供应商 UNMAPPED:<名称> 兜底：保持待核对、禁止建伪档案、映射更新后可恢复关联',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const admin=await login(f.app,'admin'),buyer=await login(f.app,'buyer');

  // Admin cannot create a supplier archive with UNMAPPED: sourceId
  const badSup=await f.app.inject({
   method:'POST',
   url:'/api/suppliers',
   headers:headers(admin),
   payload:{sourceId:'UNMAPPED:历史老厂',name:'历史老厂',buyerId:'buyer',contactName:'',phone:''}
  });
  assert.equal(badSup.statusCode,400);
  assert.match(badSup.json().message,/UNMAPPED/);

  // Receive contract with UNMAPPED supplier code
  const unmapped=event('unmapped-1',1,'80');
  unmapped.合同快照.供应商永久编号='UNMAPPED:历史老厂';
  unmapped.合同快照.供应商名称='历史老厂';
  unmapped.合同快照.来源核对警告=['供应商永久编号未关联，待花名册显式确认'];
  unmapped.内容摘要=digest(unmapped.合同快照);
  const rec=await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,unmapped),payload:unmapped});
  assert.equal(rec.statusCode,200);
  assert.equal(rec.json().业务处理状态,'待业务核对');

  const row=(await f.db.query("SELECT id,status,supplier_id,warnings FROM orders WHERE source_id='contract-1'")).rows[0];
  assert.equal(row.status,'review');
  assert.equal(row.supplier_id,null);
  assert.ok(row.warnings.includes('供应商永久编号未关联，待花名册显式确认'));

  // Cannot publish or resolve-supplier while UNMAPPED
  const pubBlocked=await f.app.inject({method:'POST',url:`/api/orders/${row.id}/publish`,headers:headers(admin),payload:{purchaseNo:'PO-ADOPT-001'}});
  assert.equal(pubBlocked.statusCode,409);
  const resolveBlocked=await f.app.inject({method:'POST',url:`/api/orders/${row.id}/resolve-supplier`,headers:headers(admin),payload:{}});
  assert.equal(resolveBlocked.statusCode,409);

  // Later AIBJ maps to official supplier code ('source-supplier' in test fixture) and pushes seq=2
  const mapped=event('unmapped-2',2,'80');
  const rec2=await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,mapped),payload:mapped});
  assert.equal(rec2.statusCode,200);
  const updated=(await f.db.query("SELECT source_supplier_id,status,source_conflict FROM orders WHERE id=$1",[row.id])).rows[0];
  assert.equal(updated.source_supplier_id,'source-supplier');
  assert.equal(updated.status,'review');
  assert.equal(updated.source_conflict,true);

  // Admin can now resolve-supplier cleanly
  const resolveOk=await f.app.inject({method:'POST',url:`/api/orders/${row.id}/resolve-supplier`,headers:headers(admin),payload:{}});
  assert.equal(resolveOk.statusCode,200,resolveOk.body);
  const afterResolve=(await f.app.inject({url:`/api/orders/${row.id}`,headers:headers(buyer)})).json();
  assert.equal(afterResolve.supplierName,'测试供应商');
 }finally{await f.close();}
});

test('来源合同更换供应商编号后，超级管理员可按最新来源重新关联，且不会绕过其他来源差异',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const admin=await login(f.app,'admin'),buyer2=await login(f.app,'buyer2');
  const first=event('supplier-change-1',1,'80');
  assert.equal((await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,first),payload:first})).statusCode,200);
  const id=(await f.db.query("SELECT id FROM orders WHERE source_id='contract-1'")).rows[0].id;

  const changed=event('supplier-change-2',2,'80');
  changed.合同快照.供应商永久编号='source-supplier2';
  changed.合同快照.供应商名称='其他供应商';
  changed.合同快照.采购员飞书统一身份='union-buyer2';
  changed.合同快照.采购员姓名='采购乙';
  changed.内容摘要=digest(changed.合同快照);
  assert.equal((await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,changed),payload:changed})).statusCode,200);

  const before=(await f.db.query('SELECT supplier_id,source_supplier_id,source_buyer_union_id,source_conflict FROM orders WHERE id=$1',[id])).rows[0];
  assert.equal(before.supplier_id,'supplier');
  assert.equal(before.source_supplier_id,'source-supplier');
  assert.equal(before.source_buyer_union_id,'union-buyer');
  assert.equal(before.source_conflict,true);

  const relinked=await f.app.inject({method:'POST',url:`/api/orders/${id}/resolve-supplier`,headers:headers(admin),payload:{}});
  assert.equal(relinked.statusCode,200,relinked.body);
  assert.equal(relinked.json().sourceSupplierId,'source-supplier2');

  const after=(await f.db.query('SELECT supplier_id,source_supplier_id,source_buyer_union_id FROM orders WHERE id=$1',[id])).rows[0];
  assert.equal(after.supplier_id,'supplier2');
  assert.equal(after.source_supplier_id,'source-supplier2');
  assert.equal(after.source_buyer_union_id,'union-buyer2');
  const detail=(await f.app.inject({url:`/api/orders/${id}`,headers:headers(buyer2)})).json();
  assert.equal(detail.supplierName,'其他供应商');
  assert.equal(detail.buyerName,'采购乙');

  const quantityChange=event('supplier-change-3',3,'90');
  quantityChange.合同快照.供应商永久编号='source-supplier2';
  quantityChange.合同快照.供应商名称='其他供应商';
  quantityChange.合同快照.采购员飞书统一身份='union-buyer2';
  quantityChange.合同快照.采购员姓名='采购乙';
  quantityChange.内容摘要=digest(quantityChange.合同快照);
  assert.equal((await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,quantityChange),payload:quantityChange})).statusCode,200);
  const blocked=await f.app.inject({method:'POST',url:`/api/orders/${id}/resolve-supplier`,headers:headers(admin),payload:{}});
  assert.equal(blocked.statusCode,409);
  assert.match(blocked.json().message,/来源差异/);
 }finally{await f.close();}
});
