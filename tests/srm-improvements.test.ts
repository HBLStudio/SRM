import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import ExcelJS from 'exceljs';
import {fixture,headers} from './helpers.js';
import {seedUsers,login,seedLegacyCancellation} from './fixtures.js';
import {receiveEvent} from '../server/integration.js';
import {signAibjRequest} from '../server/aibj-client.js';
import {runEscalationAndDigestScan} from '../server/feishu-notify.js';
import {beijingDate,formatBeijingDate} from '../server/context.js';
import {digest,event as makeEvent} from './events.js';

function offsetBeijingDate(days:number):string{
 const base=Date.parse(`${beijingDate()}T00:00:00.000Z`);
 return formatBeijingDate(new Date(base+days*86_400_000));
}

async function buildBackfillWorkbook(rows:Array<[string,string,string]>):Promise<string>{
 const wb=new ExcelJS.Workbook();
 const ws=wb.addWorksheet('银货');
 ws.getRow(1).values=['SKU','采购单号','匹配码'];
 rows.forEach((vals,idx)=>{ws.getRow(idx+2).values=vals;});
 return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}

test('SRM-1/5/4/PCM-1: 批量合并发货与送货单导出、供应商预计交期回复、交期预警看板及 PCM 只读进度查询',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const supplier=await login(f.app,'supplier');

  // Push two PCM contracts for the same supplier
  const push=async(contractId:string,displayNo:string,sku:string,qtyVal:string,dueDate:string)=>{
   const ev=makeEvent(`evt-${contractId}`,1,qtyVal);
   ev.合同永久编号=contractId;
   ev.合同快照={
    ...ev.合同快照,
    合同永久编号:contractId,
    合同显示编号:displayNo,
    明细永久编号:`${contractId}-line`,
    SKU:sku,
    来源最晚交期:{状态:'有值',值:dueDate}
   };
   ev.内容摘要=digest(ev.合同快照);
   await receiveEvent(f.db,ev,f.config);
   const row=(await f.db.query('SELECT id FROM orders WHERE source_id=$1',[contractId])).rows[0];
   return row.id as string;
  };

  const overdueDate=offsetBeijingDate(-10); // 严重逾期 >=7天
  const soonDate=offsetBeijingDate(2);      // 3天内临期
  const o1=await push('ct-srm-1','HT20261208001','SKU-A1','100',overdueDate);
  const o2=await push('ct-srm-2','HT20261208002','SKU-A2','50',soonDate);

  // Publish both orders
  const p1=await f.app.inject({method:'POST',url:`/api/orders/${o1}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-8001'}});
  assert.equal(p1.statusCode,200);
  const p2=await f.app.inject({method:'POST',url:`/api/orders/${o2}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-8002'}});
  assert.equal(p2.statusCode,200);
  await f.db.query(`UPDATE orders SET first_download_at=now()-interval '30 days',execution=jsonb_set(execution,'{dueDate}',to_jsonb(CASE WHEN id=$1 THEN $3::text ELSE $4::text END)) WHERE id IN ($1,$2)`,[o1,o2,overdueDate,soonDate]);

  // SRM-5: Supplier promises ship date later than dueDate without delayReason -> rejected
  const badProgress=await f.app.inject({
   method:'POST',
   url:'/api/orders/batch-progress',
   headers:headers(supplier),
   payload:{orderIds:[o2],promisedShipDate:offsetBeijingDate(5),progressNote:'正在处理'}
  });
  assert.equal(badProgress.statusCode,400);

  // SRM-5: With delayReason -> succeeds and preserves firstPromisedShipDate
  const firstPromised=offsetBeijingDate(5);
  const okProgress=await f.app.inject({
   method:'POST',
   url:'/api/orders/batch-progress',
   headers:headers(supplier),
   payload:{orderIds:[o1,o2],promisedShipDate:firstPromised,progressNote:'首批先出',delayReason:'宝石补料晚两天'}
  });
  assert.equal(okProgress.statusCode,200);
  assert.equal(okProgress.json().updatedCount,2);

  // Push promised date back again -> must preserve firstPromisedShipDate
  const secondPromised=offsetBeijingDate(6);
  const pushBack=await f.app.inject({
   method:'POST',
   url:'/api/orders/batch-progress',
   headers:headers(supplier),
   payload:{orderIds:[o2],promisedShipDate:secondPromised,delayReason:'电镀排队延后一天'}
  });
  assert.equal(pushBack.statusCode,200);
  const o2Detail=await f.app.inject({method:'GET',url:`/api/orders/${o2}`,headers:headers(buyer)});
  assert.equal(o2Detail.json().firstPromisedShipDate,firstPromised);
  assert.equal(o2Detail.json().promisedShipDate,secondPromised);

  // SRM-4: Delivery summary & alert filters
  const summaryRes=await f.app.inject({method:'GET',url:'/api/orders/delivery-summary?range=30d',headers:headers(buyer)});
  assert.equal(summaryRes.statusCode,200);
  const summary=summaryRes.json();
  assert.equal(summary.alerts.severeOverdue,1);
  assert.equal(summary.alerts.dueSoon,1);
  assert.equal(summary.suppliers.length,1);
  assert.equal(summary.suppliers[0].overdueOrders,1);

  const severeList=await f.app.inject({method:'GET',url:'/api/orders?deliveryAlert=severe_overdue&paged=1',headers:headers(buyer)});
  assert.equal(severeList.statusCode,200);
  assert.equal(severeList.json().total,1);
  assert.equal(severeList.json().items[0].id,o1);

  // SRM-1: Batch merged shipment rejects over-quantity atomically
  const today=beijingDate();
  const overShip=await f.app.inject({
   method:'POST',
   url:'/api/shipments/batch',
   headers:headers(supplier),
   payload:{
    shippedOn:today,
    note:'超发校验测试',
    requestKey:randomUUID(),
    items:[
     {orderId:o1,quantity:'40',nextShipmentDate:today},
     {orderId:o2,quantity:'999'}
    ]
   }
  });
  assert.equal(overShip.statusCode,409);

  // SRM-1: Valid batch merged shipment succeeds and creates unified delivery note
  const reqKey=randomUUID();
  const batchShip=await f.app.inject({
   method:'POST',
   url:'/api/shipments/batch',
   headers:headers(supplier),
   payload:{
    shippedOn:today,
    note:'顺丰 SF123456',
    requestKey:reqKey,
    items:[
     {orderId:o1,quantity:'40',nextShipmentDate:today,singleSilverWeight:'2.5',totalSilverWeight:'100',stoneWeight:'1.2',note:'A1首批'},
     {orderId:o2,quantity:'50',singleSilverWeight:'3',totalSilverWeight:'150',stoneWeight:'0.8',note:'A2发齐'}
    ]
   }
  });
  assert.equal(batchShip.statusCode,200);
  const batchData=batchShip.json();
  assert.equal(batchData.itemCount,2);
  assert.match(batchData.shipmentNo,/^SH-\d{8}-\d{4}$/);

  // Idempotent replay returns same batch without double shipping
  const replay=await f.app.inject({
   method:'POST',
   url:'/api/shipments/batch',
   headers:headers(supplier),
   payload:{
    shippedOn:today,
    note:'顺丰 SF123456',
    requestKey:reqKey,
    items:[
     {orderId:o1,quantity:'40',nextShipmentDate:today,singleSilverWeight:'2.5',totalSilverWeight:'100',stoneWeight:'1.2',note:'A1首批'},
     {orderId:o2,quantity:'50',singleSilverWeight:'3',totalSilverWeight:'150',stoneWeight:'0.8',note:'A2发齐'}
    ]
   }
  });
  assert.equal(replay.statusCode,200);
  assert.equal(replay.json().batchId,batchData.batchId);

  // Delivery note detail & Excel export
  const noteDetail=await f.app.inject({method:'GET',url:`/api/shipments/batches/${batchData.batchId}`,headers:headers(supplier)});
  assert.equal(noteDetail.statusCode,200);
  assert.equal(noteDetail.json().items.length,2);
  assert.equal(Number(noteDetail.json().totalQuantity),90);

  const noteExcel=await f.app.inject({method:'GET',url:`/api/shipments/batches/${batchData.batchId}/export`,headers:headers(buyer)});
  assert.equal(noteExcel.statusCode,200);
  assert.match(String(noteExcel.headers['content-type']),/spreadsheetml/);
  const wb=new ExcelJS.Workbook();
  await wb.xlsx.load(noteExcel.rawPayload as any);
  assert.equal(wb.worksheets[0]?.name,'送货单');

  // PCM-1: Signed read-only delivery progress query
  const queryPath='/api/integrations/v1/delivery-progress/query';
  const queryPayload=JSON.stringify({
   运行环境:f.config.sourceEnv,
   数据范围:f.config.dataScope,
   合同永久编号列表:['ct-srm-1','ct-srm-2']
  });
  const queryHeaders={
   'content-type':'application/json',
   ...signAibjRequest(f.config,'POST',queryPath,randomUUID(),queryPayload)
  };
  const progressRes=await f.app.inject({method:'POST',url:queryPath,headers:queryHeaders,payload:queryPayload});
  assert.equal(progressRes.statusCode,200);
  const progressItems=progressRes.json().items as any[];
  assert.equal(progressItems.length,2);
  const item1=progressItems.find(i=>i.contractId==='ct-srm-1');
  const item2=progressItems.find(i=>i.contractId==='ct-srm-2');
  assert.equal(Number(item1.shippedQuantity),40);
  assert.equal(Number(item1.remainingQuantity),60);
  assert.equal(item1.deliveryAlert,'severe_overdue');
  assert.equal(item1.shipmentCount,1);
  assert.equal(Number(item2.shippedQuantity),50);
  assert.equal(Number(item2.remainingQuantity),0);
  assert.equal(item2.deliveryAlert,'completed');

  // Invalid signature rejected
  const badSig=await f.app.inject({method:'POST',url:queryPath,headers:{'content-type':'application/json','x-aibj-event-id':'bad'},payload:queryPayload});
  assert.equal(badSig.statusCode,401);
 }finally{
  await f.close();
 }
});

test('Excel回填一步下发、尚达 PCM 正式重发立即生效、取消申请批量通知与超期升级',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const supplier=await login(f.app,'supplier');

  const ev1=makeEvent('evt-backfill-1',1,'80');
  ev1.合同永久编号='ct-backfill-1';
  ev1.合同快照={
   ...ev1.合同快照,
   合同永久编号:'ct-backfill-1',
   合同显示编号:'HT20261208901',
   明细永久编号:'ct-backfill-1-line',
   SKU:'SKU-BF-1'
  };
  ev1.内容摘要=digest(ev1.合同快照);
  await receiveEvent(f.db,ev1,f.config);

  // SRM-7: Preview evaluates publishEligible, commit with publishAfterSave=true publishes immediately
  const file=await buildBackfillWorkbook([['SKU-BF-1','PO-AUTO-01','HT20261208901']]);
  const prevRes=await f.app.inject({method:'POST',url:'/api/orders/purchase-number/import/preview',headers:headers(buyer),payload:{file}});
  assert.equal(prevRes.statusCode,200);
  const preview=prevRes.json();
  assert.equal(preview.updateCount,1);
  assert.equal(preview.publishEligibleCount,1);
  assert.equal(preview.rows[0].publishEligible,true);

  const commitRes=await f.app.inject({
   method:'POST',
   url:'/api/orders/purchase-number/import',
   headers:{...headers(buyer),'x-idempotency-key':randomUUID()},
   payload:{
    publishAfterSave:true,
    items:[{orderId:preview.rows[0].orderId,matchCode:'HT20261208901',purchaseNo:'PO-AUTO-01',previousNumber:null}]
   }
  });
  assert.equal(commitRes.statusCode,200);
  assert.equal(commitRes.json().updatedCount,1);
  assert.equal(commitRes.json().publishedCount,1);
  const orderId=preview.rows[0].orderId as string;

  // Release a new contract version with an updated quantity and production requirements.
  const ev2=makeEvent('evt-backfill-2',2,'120');
  ev2.事件类型='内容变化';
  ev2.合同永久编号='ct-backfill-1';
  ev2.合同快照={
   ...ev1.合同快照,
   下单数量:{状态:'有值',值:'120'},
   生产要求:{状态:'有值',值:'新版加厚电镀 18K 金'},
   最近相关导出批次:'batch-backfill-reissue'
  };
  ev2.内容摘要=digest(ev2.合同快照);
  await receiveEvent(f.db,ev2,f.config);

  const refreshed=await f.app.inject({url:`/api/orders/${orderId}`,headers:headers(supplier)});
  assert.equal(Number(refreshed.json().effectiveQuantity),120);
  const internal=await f.app.inject({url:`/api/orders/${orderId}`,headers:headers(buyer)});
  assert.equal(internal.json().sourceConflict,false);
  assert.equal(refreshed.json().requirements,'新版加厚电镀 18K 金');
  const notices=await f.app.inject({url:'/api/contract-notices',headers:headers(supplier)});
  assert.equal(notices.json().pending,1);

  const {id:changeId}=await seedLegacyCancellation(f.db,orderId,'buyer','历史暂停生产申请');

  // SRM-6: Batch mark notified
  const batchNotified=await f.app.inject({
   method:'POST',
   url:'/api/changes/batch-notified',
   headers:headers(buyer),
   payload:{changeIds:[changeId]}
  });
  assert.equal(batchNotified.statusCode,200);
  assert.equal(batchNotified.json().updatedCount,1);

  // SRM-10: Simulate 50h elapsed -> escalation scan marks 24h & 48h and queues Feishu outbox tasks when enabled
  await f.db.query("UPDATE order_changes SET notified_at=now()-interval '50 hours' WHERE id=$1",[changeId]);
  const scanRes=await runEscalationAndDigestScan(f.db,{...f.config,feishuNotifyEnabled:true},{forceDigestSlot:'morning'});
  assert.equal(scanRes.escalated24h,1);
  assert.equal(scanRes.escalated48h,1);
  assert.ok(scanRes.digestsQueued>=1);

  const outboxRows=(await f.db.query("SELECT topic,dedupe_key FROM outbox_tasks WHERE topic LIKE 'feishu.%'")).rows;
  assert.ok(outboxRows.some(r=>r.topic==='feishu.change_escalation'));
  assert.ok(outboxRows.some(r=>r.topic==='feishu.digest_notify'));
 }finally{
  await f.close();
 }
});
