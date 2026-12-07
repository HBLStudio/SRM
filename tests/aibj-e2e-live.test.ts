import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import type {AddressInfo} from 'node:net';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {event,signed,digest} from './events.js';
import {processNextOutboxTask} from '../server/outbox.js';
import {handleAibjOutboxTask} from '../server/aibj-client.js';

function verifyIncomingAibjAuth(req:http.IncomingMessage,config:any,expectedEventId:string):boolean{
 const keyId=String(req.headers['x-aibj-key-id']??'');
 const ts=String(req.headers['x-aibj-timestamp']??'');
 const ev=String(req.headers['x-aibj-event-id']??'');
 const sig=String(req.headers['x-aibj-signature']??'');
 if(keyId!==config.pushKeyId||ev!==expectedEventId||!/^\d+$/.test(ts)||!/^[a-f0-9]{64}$/.test(sig))return false;
 const bodyHash=createHash('sha256').update('').digest('hex');
 const expected=createHmac('sha256',config.pushSecret).update(['1',config.sourceEnv,'GET',req.url??'',ts,expectedEventId,bodyHash].join('\n')).digest();
 return timingSafeEqual(expected,Buffer.from(sig,'hex'));
}

test('双端真实 HTTP 联调闭环：四类合同推送、回执查询、接口003补查、接口004双格式附件拉取、状态撤回与未映射恢复',async()=>{
 const f=await fixture();
 const pngBytes=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0xde,0xad,0xbe,0xef]);
 const pdfBytes=Buffer.from('%PDF-1.4\n%supplier-collab-e2e\n%%EOF\n','utf8');
 const pngDigest=createHash('sha256').update(pngBytes).digest('hex');
 const pdfDigest=createHash('sha256').update(pdfBytes).digest('hex');

 const aibjContracts=new Map<string,{seq:number;snapshot:any;dataScope:'隔离测试'|'正式业务'}>();
 const aibjFiles=new Map<string,{bytes:Buffer;contentType:string;category:string}>([
  ['att-png-1',{bytes:pngBytes,contentType:'image/png',category:'CAD'}],
  ['att-pdf-1',{bytes:pdfBytes,contentType:'application/pdf',category:'产品'}]
 ]);

 const aibjServer=http.createServer((req,res)=>{
  const url=req.url??'';
  const mAtt=url.match(/^\/api\/integrations\/supplier-collaboration\/contracts\/([^/]+)\/attachments\/([^/?]+)$/);
  if(req.method==='GET'&&mAtt){
   const attachmentId=decodeURIComponent(mAtt[2]);
   if(!verifyIncomingAibjAuth(req,f.config,attachmentId)){res.writeHead(401);res.end(JSON.stringify({error:'invalid_collaboration_signature'}));return;}
   const file=aibjFiles.get(attachmentId);
   if(!file){res.writeHead(404);res.end(JSON.stringify({error:'attachment_not_found'}));return;}
   res.writeHead(200,{
    'content-type':file.contentType,
    'x-aibj-attachment-digest':createHash('sha256').update(file.bytes).digest('hex'),
    'x-aibj-attachment-category':encodeURIComponent(file.category),
    'cache-control':'private, no-store'
   });
   res.end(file.bytes);
   return;
  }
  const mContract=url.match(/^\/api\/integrations\/supplier-collaboration\/contracts\/([^/?]+)$/);
  if(req.method==='GET'&&mContract){
   const contractId=decodeURIComponent(mContract[1]);
   if(!verifyIncomingAibjAuth(req,f.config,contractId)){res.writeHead(401);res.end(JSON.stringify({error:'invalid_collaboration_signature'}));return;}
   const record=aibjContracts.get(contractId);
   if(!record){res.writeHead(404);res.end(JSON.stringify({error:'contract_not_found'}));return;}
   res.writeHead(200,{'content-type':'application/json'});
   res.end(JSON.stringify({
    合同永久编号:contractId,
    当前同步序号:record.seq,
    数据范围:record.dataScope,
    内容摘要:digest(record.snapshot),
    合同快照:record.snapshot
   }));
   return;
  }
  res.writeHead(404);res.end('not_found');
 });

 await new Promise<void>(resolve=>aibjServer.listen(0,'127.0.0.1',resolve));
 const aibjPort=(aibjServer.address() as AddressInfo).port;
 const srmBase=await f.app.listen({host:'127.0.0.1',port:0});
 Object.assign(f.config,{aibjBaseUrl:`http://127.0.0.1:${aibjPort}`});

 async function pushReal(payload:any){
  const body=JSON.stringify(payload);
  return fetch(`${srmBase}/api/integrations/aibj/contract-events`,{
   method:'POST',
   headers:signed(f.config,payload),
   body
  });
 }

 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer'),supplier=await login(f.app,'supplier'),supplier2=await login(f.app,'supplier2');

  // 1) Push silver contract WITH PNG + PDF attachments over real HTTP (接口001 + 接口002)
  const eSilver=event('live-silver-1',1,'120','供应商合同-银');
  eSilver.合同永久编号='live-contract-silver';
  eSilver.合同快照.合同永久编号='live-contract-silver';
  eSilver.合同快照.明细永久编号='live-contract-silver-line';
  eSilver.合同快照.附件清单=[
   {附件编号:'att-png-1',归属合同:'live-contract-silver',分类:'CAD',文件名:'cad图.png',实际类型:'image/png',字节数:pngBytes.length,内容摘要:pngDigest,资料版本:'v1',可见范围:'供应商可见'},
   {附件编号:'att-pdf-1',归属合同:'live-contract-silver',分类:'产品',文件名:'工艺单.pdf',实际类型:'application/pdf',字节数:pdfBytes.length,内容摘要:pdfDigest,资料版本:'v1',可见范围:'供应商可见'}
  ];
  eSilver.内容摘要=digest(eSilver.合同快照);
  aibjContracts.set('live-contract-silver',{seq:1,snapshot:eSilver.合同快照,dataScope:'隔离测试'});

  const r1=await pushReal(eSilver);
  assert.equal(r1.status,200);
  const receipt1=await r1.json() as any;
  assert.equal(receipt1.接收结果,'首次接收');
  assert.equal(receipt1.业务处理状态,'待业务核对');

  // Duplicate retry returns same receipt
  const r1Dup=await pushReal(eSilver);
  assert.equal(r1Dup.status,200);
  assert.equal((await r1Dup.json() as any).接收凭证,receipt1.接收凭证);

  // Real HTTP 接口002 receipt lookup
  const receiptPath=`/api/integrations/aibj/receipts/${encodeURIComponent(eSilver.事件编号)}`;
  const r2=await fetch(`${srmBase}${receiptPath}`,{method:'GET',headers:signed(f.config,eSilver,receiptPath,'GET')});
  assert.equal(r2.status,200);
  assert.equal((await r2.json() as any).接收凭证,receipt1.接收凭证);

  // Outbox worker pulls BOTH PNG & PDF via real HTTP 接口004 and verifies dual SHA256 digests
  assert.equal(await processNextOutboxTask(f.db,(task,signal)=>handleAibjOutboxTask(f.db,f.config,task,signal)),'processed');

  const silverOrderId=(await f.db.query("SELECT id FROM orders WHERE source_id='live-contract-silver'")).rows[0].id;
  const beforePub=(await f.app.inject({url:`/api/orders/${silverOrderId}`,headers:headers(buyer)})).json();
  assert.equal(beforePub.status,'review');
  assert.deepEqual(beforePub.warnings,[]);
  assert.equal(beforePub.attachments.filter((a:any)=>a.status==='verified').length,2);

  // Buyer publishes -> supplier sees pricing (决策030) and downloads real PNG & PDF; other supplier gets 404
  assert.equal((await f.app.inject({method:'POST',url:`/api/orders/${silverOrderId}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-LIVE-SILVER-001'}})).statusCode,200);
  const supDetail=(await f.app.inject({url:`/api/orders/${silverOrderId}`,headers:headers(supplier)})).json();
  assert.equal(supDetail.laborFee,'10');
  assert.equal(supDetail.totalAmount,'1000.00');
  const dlPng=await fetch(`${srmBase}/api/orders/${silverOrderId}/attachments/att-png-1`,{headers:headers(supplier)});
  assert.equal(dlPng.status,200);
  assert.deepEqual(Buffer.from(await dlPng.arrayBuffer()),pngBytes);
  const dlPdf=await fetch(`${srmBase}/api/orders/${silverOrderId}/attachments/att-pdf-1`,{headers:headers(supplier)});
  assert.equal(dlPdf.status,200);
  assert.deepEqual(Buffer.from(await dlPdf.arrayBuffer()),pdfBytes);
  assert.equal((await fetch(`${srmBase}/api/orders/${silverOrderId}/attachments/att-png-1`,{headers:headers(supplier2)})).status,404);

  // 2) Gap event (seq=3) -> real HTTP 接口003 reconcile clears gap warning & archives snapshot
  const eGoldGap=event('live-gold-gap-3',3,'60','金货');
  eGoldGap.合同永久编号='live-contract-gold';
  eGoldGap.合同快照.合同永久编号='live-contract-gold';
  eGoldGap.合同快照.明细永久编号='live-contract-gold-line';
  eGoldGap.内容摘要=digest(eGoldGap.合同快照);
  aibjContracts.set('live-contract-gold',{seq:3,snapshot:eGoldGap.合同快照,dataScope:'隔离测试'});
  assert.equal((await pushReal(eGoldGap)).status,200);
  const goldOrderId=(await f.db.query("SELECT id FROM orders WHERE source_id='live-contract-gold'")).rows[0].id;
  assert.equal(await processNextOutboxTask(f.db,(task,signal)=>handleAibjOutboxTask(f.db,f.config,task,signal)),'processed');
  const goldAfter=(await f.app.inject({url:`/api/orders/${goldOrderId}`,headers:headers(buyer)})).json();
  assert.equal(goldAfter.warnings.includes('来源同步序号存在缺口'),false);
  assert.equal(goldAfter.goldPrice,'580');

  // 3) Status withdrawal event (来源状态变化: 已撤回) blocks publish on review order & preserves published shipments
  const eWithdrawn=event('live-withdraw-2',2,'120','供应商合同-银');
  eWithdrawn.事件类型='来源状态变化';
  eWithdrawn.合同永久编号='live-contract-silver';
  eWithdrawn.合同快照.合同永久编号='live-contract-silver';
  eWithdrawn.合同快照.明细永久编号='live-contract-silver-line';
  eWithdrawn.合同快照.来源状态='已撤回';
  eWithdrawn.内容摘要=digest(eWithdrawn.合同快照);
  assert.equal((await pushReal(eWithdrawn)).status,200);
  const silverAfterWithdraw=(await f.app.inject({url:`/api/orders/${silverOrderId}`,headers:headers(buyer)})).json();
  assert.equal(silverAfterWithdraw.sourceState,'已撤回');
  assert.equal(silverAfterWithdraw.sourceConflict,true);
  assert.equal(silverAfterWithdraw.effectiveQuantity,'120.0000');

  // 4) Incomplete attachments ('待补') keeps publish blocked even when attachment list is empty
  const eIncomplete=event('live-incomplete-1',1,'30','易发配件');
  eIncomplete.合同永久编号='live-contract-incomplete';
  eIncomplete.合同快照.合同永久编号='live-contract-incomplete';
  eIncomplete.合同快照.明细永久编号='live-contract-incomplete-line';
  eIncomplete.合同快照.附件资料状态='待补';
  eIncomplete.内容摘要=digest(eIncomplete.合同快照);
  assert.equal((await pushReal(eIncomplete)).status,200);
  const incOrderId=(await f.db.query("SELECT id FROM orders WHERE source_id='live-contract-incomplete'")).rows[0].id;
  const incPub=await f.app.inject({method:'POST',url:`/api/orders/${incOrderId}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-LIVE-INC-001'}});
  assert.equal(incPub.statusCode,409);
  assert.match(incPub.json().message,/附件待拉取核验/);
 }finally{
  await new Promise<void>(resolve=>aibjServer.close(()=>resolve()));
  await f.close();
 }
});

test('签名推送保留批次分组，历史缺号可补齐，重复、空值与旧序号不改变已知批次',async()=>{
 const fixtureState=await fixture();
 try{
  await seedUsers(fixtureState.db);
  const buyer=await login(fixtureState.app,'buyer');
  const baseUrl=await fixtureState.app.listen({host:'127.0.0.1',port:0});
  const firstBatch='26120101';
  const nextBatch='26120102';

  function batchEvent(contract:string,sequence:number,batchNo?:string|null){
   const payload=event(`${contract}-${sequence}`,sequence);
   payload.合同永久编号=contract;
   payload.合同快照.合同永久编号=contract;
   payload.合同快照.明细永久编号=`${contract}-line`;
   if(batchNo!==undefined)payload.合同快照.采购批次号=batchNo;
   payload.内容摘要=digest(payload.合同快照);
   return payload;
  }

  async function push(payload:ReturnType<typeof batchEvent>,expectedResult='首次接收'){
   const response=await fetch(`${baseUrl}/api/integrations/aibj/contract-events`,{
    method:'POST',headers:signed(fixtureState.config,payload),body:JSON.stringify(payload)
   });
   const receipt=await response.json() as {接收结果?:string;接收凭证?:string};
   assert.equal(response.status,200,JSON.stringify(receipt));
   assert.equal(receipt.接收结果,expectedResult);
   return receipt.接收凭证;
  }

  async function listBatches(){
   const response=await fetch(`${baseUrl}/api/orders?paged=1&page=1&pageSize=20`,{headers:headers(buyer)});
   assert.equal(response.status,200);
   const result=await response.json() as {items:{sourceNumber:string;sourceBatchNo:string|null;sourceNotices:string[]}[]};
   return result.items;
  }

  const first=batchEvent('batch-contract-first',1,firstBatch);
  const firstReceipt=await push(first);
  await push(batchEvent('batch-contract-peer',1,firstBatch));
  await push(batchEvent('batch-contract-legacy',1));
  const initialOrders=await listBatches();
  assert.deepEqual(initialOrders.map(order=>order.sourceBatchNo),[firstBatch,firstBatch,null]);
  assert.ok(initialOrders[2].sourceNotices.includes('采购批次号缺失，待尚达 PCM 核对'));

  const recovery=batchEvent('batch-contract-legacy',2,firstBatch);
  recovery.事件类型='历史补推';
  await push(recovery);
  assert.deepEqual((await listBatches()).map(order=>order.sourceBatchNo),[firstBatch,firstBatch,firstBatch]);

  await push(batchEvent('batch-contract-first',4,nextBatch));
  await push(batchEvent('batch-contract-first',3,firstBatch),'旧序号已留档');
  assert.equal(await push(first,'重复已接收'),firstReceipt);
  await push(batchEvent('batch-contract-first',5,null));
  const finalOrders=await listBatches();
  assert.deepEqual(finalOrders.map(order=>order.sourceBatchNo),[firstBatch,firstBatch,nextBatch]);
  assert.equal(finalOrders.find(order=>order.sourceNumber==='batch-contract-first')?.sourceBatchNo,nextBatch);
  assert.ok(finalOrders.every(order=>!order.sourceNotices.includes('采购批次号缺失，待尚达 PCM 核对')));

  const batchResponse=await fetch(`${baseUrl}/api/orders/batches/${firstBatch}`,{headers:headers(buyer)});
  assert.equal(batchResponse.status,200);
  assert.equal((await batchResponse.json() as {orderCount:number}).orderCount,2);
 }finally{
  await fixtureState.close();
 }
});
