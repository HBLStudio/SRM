import {createHash,createHmac} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {digest,event,signed,value} from './events.js';
import type {Snapshot} from '../server/integration.js';

const png=(suffix:number)=>Buffer.from([137,80,78,71,13,10,26,10,suffix]);
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const image=(id:string,version:string,category:Snapshot['附件清单'][number]['分类'],bytes:Buffer)=>({附件编号:id,归属合同:'contract-1',分类:category,文件名:`${id}.png`,实际类型:'image/png' as const,字节数:bytes.length,内容摘要:sha(bytes),资料版本:version,可见范围:'供应商可见' as const});

test('新版真实 HTTP 按版本取图，供应商只读已采纳附件，支持明确清空且保留独立数量差异',async()=>{
 const f=await fixture();
 const seen:string[]=[];
 const oldPng=png(1),newPng=png(2),productPng=png(3);
 const files=new Map<string,{bytes:Buffer;type:string}>([['confirmed',{bytes:oldPng,type:'image/png'}],['confirmed?version=v%202',{bytes:newPng,type:'image/png'}],['product?version=v1',{bytes:productPng,type:'image/jpeg'}]]);
 const source=createServer((req,res)=>{
  const url=req.url??'';
  const fileKey=url.split('/').at(-1)??'';
  const file=files.get(fileKey);
  const ts=String(req.headers['x-aibj-timestamp']);
  const signature=createHmac('sha256',f.config.pushSecret).update(['1',f.config.sourceEnv,'GET',url,ts,fileKey.split('?')[0],sha(Buffer.alloc(0))].join('\n')).digest('hex');
  if(!file||signature!==req.headers['x-aibj-signature']){res.writeHead(404).end();return;}
  seen.push(fileKey);
  res.writeHead(200,{'content-type':file.type,'x-aibj-attachment-digest':sha(file.bytes)}).end(file.bytes);
 });
 try{
  await new Promise<void>(resolve=>source.listen(0,'127.0.0.1',resolve));
  f.config.aibjBaseUrl=`http://127.0.0.1:${(source.address() as AddressInfo).port}`;
  await seedUsers(f.db);
  const admin=await login(f.app,'admin'),buyer=await login(f.app,'buyer'),otherBuyer=await login(f.app,'buyer2'),supplier=await login(f.app,'supplier'),otherSupplier=await login(f.app,'supplier2');
  const push=async(payload:ReturnType<typeof event>)=>{
   payload.内容摘要=digest(payload.合同快照);
   return f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,payload),payload});
  };
  const first=event('legacy',1,'100','金货');
  first.合同快照.附件清单=[image('confirmed','v1','CAD',oldPng)];
  assert.equal((await push(first)).statusCode,200);
  const id=(await f.db.query('SELECT id FROM orders')).rows[0].id;
  const route=`/api/orders/${id}`;
  const get=(url:string,cookie:string)=>f.app.inject({url,headers:headers(cookie)});
  const post=(action:string,cookie:string,payload:Record<string,unknown>={})=>f.app.inject({method:'POST',url:`${route}/${action}`,headers:headers(cookie),payload});
  const read=async(cookie:string)=>(await get(route,cookie)).json();
  const exportedImages=async(cookie:string)=>{
   const response=await get('/api/orders/export?fields=productImage',cookie);
   assert.equal(response.statusCode,200);
   const workbook=new ExcelJS.Workbook();
   await workbook.xlsx.load(response.rawPayload as never);
   const sheet=workbook.getWorksheet('采购订单')!;
   assert.equal(sheet.getCell('A1').text,'产品图片');
   return sheet.getColumn(1).values.slice(2);
  };
  assert.equal((await post('sync-attachments',buyer)).json().verified,1);
  assert.equal((await post('publish',buyer,{purchaseNo:'PO-LEGACY-001'})).statusCode,200);
  const initial=await read(supplier);
  assert.deepEqual((await get(initial.finalConfirmImageUrl,supplier)).rawPayload,oldPng);

  const next=event('corrected',2,'90','金货');
  next.合同快照.订单类型=value('样品');
  next.合同快照.图片栏状态={产品图:'有值',最终确认图片:'有值'};
  next.合同快照.附件清单=[image('product','v1','产品',productPng),image('confirmed','v 2','最终确认',newPng)];
  assert.equal((await push(next)).statusCode,200);
  assert.equal((await post('sync-attachments',buyer)).json().failed,1);
  assert.equal((await post('adopt-source-details',buyer,{sequence:2})).statusCode,409);
  const short=png(3).subarray(0,8);
  files.set('product?version=v1',{bytes:short,type:'image/png'});
  assert.equal((await post('sync-attachments',buyer)).json().failed,1);
  files.set('product?version=v1',{bytes:productPng,type:'image/png'});
  assert.equal((await post('sync-attachments',buyer)).json().verified,2);
  assert.ok(seen.includes('confirmed?version=v%202'));
  const candidate=await read(buyer);
  const proposed=candidate.sourceReview.groups[1].files[0].downloadUrl;
  assert.deepEqual((await get(proposed,buyer)).rawPayload,newPng);
  assert.equal((await get(proposed,supplier)).statusCode,404);
  assert.equal((await get(proposed,otherBuyer)).statusCode,404);
  assert.equal((await get(`${route}/attachments/product`,supplier)).statusCode,404);
  assert.equal((await get('/api/orders',supplier)).json()[0].productImageUrl,null);
  assert.equal((await get('/api/shipments/open-orders',supplier)).json().orders[0].productImageUrl,null);
  assert.deepEqual(await exportedImages(supplier),['无']);
  assert.deepEqual(await read(supplier),{...initial,updatedAt:(await read(supplier)).updatedAt});
  assert.equal((await post('adopt-source-details',supplier,{sequence:2})).statusCode,403);
  assert.equal((await post('adopt-source-details',otherBuyer,{sequence:2})).statusCode,404);
  assert.equal((await post('adopt-source-details',admin,{sequence:1})).statusCode,409);
  assert.equal((await post('adopt-source-details',buyer,{sequence:2})).statusCode,200);
  assert.equal((await post('adopt-source-details',admin,{sequence:2})).statusCode,200);
  const applied=await read(supplier);
  assert.equal(applied.orderType,'样品');
  assert.equal(applied.effectiveQuantity,'100.0000');
  assert.equal((await read(buyer)).sourceConflict,true);
  assert.equal((await get(applied.finalConfirmImageUrl,otherSupplier)).statusCode,404);
  assert.equal((await get(initial.finalConfirmImageUrl,supplier)).statusCode,404);
  assert.deepEqual((await get(applied.finalConfirmImageUrl,supplier)).rawPayload,newPng);
  assert.deepEqual((await get(applied.productImageUrl,supplier)).rawPayload,productPng);
  assert.equal((await get('/api/shipments/open-orders',supplier)).json().orders[0].productImageUrl,applied.productImageUrl);
  assert.deepEqual(await exportedImages(supplier),['有（product.png）']);
  assert.deepEqual(await exportedImages(otherSupplier),[]);
  const history=(await f.db.query(`SELECT count(*)::int AS count FROM audit_logs WHERE action='采纳来源订单类型与图片'`)).rows[0];
  assert.equal(history.count,1);

  const clear=event('clear',3,'90','金货');
  clear.合同快照.订单类型={状态:'已清空'};
  clear.合同快照.图片栏状态={产品图:'未填写',最终确认图片:'已清空'};
  assert.equal((await push(clear)).statusCode,200);
  assert.equal((await post('adopt-source-details',buyer,{sequence:3})).statusCode,200);
  const cleared=await read(supplier);
  assert.equal(cleared.orderType,'');
  assert.equal(cleared.finalConfirmImageUrl,null);
  assert.equal(cleared.productImageUrl,applied.productImageUrl);
  assert.equal((await get(applied.finalConfirmImageUrl,supplier)).statusCode,404);
 }finally{
  await new Promise<void>(resolve=>source.close(()=>resolve()));
  await f.close();
 }
});

test('旧版缺供应商和采购员的订单接收新版后仍须先关联、再采纳、最后发布',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const admin=await login(f.app,'admin'),supplier=await login(f.app,'supplier');
  const push=async(payload:ReturnType<typeof event>)=>{
   payload.内容摘要=digest(payload.合同快照);
   return f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,payload),payload});
  };
  const first=event('unmapped-first',1,'100','金货');
  first.合同快照.供应商永久编号='UNMAPPED:测试供应商';
  first.合同快照.采购员飞书统一身份='';
  first.合同快照.采购员姓名='';
  assert.equal((await push(first)).statusCode,200);
  const id=(await f.db.query('SELECT id FROM orders')).rows[0].id;
  const route=`/api/orders/${id}`;
  const post=(action:string,payload:Record<string,unknown>={})=>f.app.inject({method:'POST',url:`${route}/${action}`,headers:headers(admin),payload});
  const read=async(cookie=admin)=>(await f.app.inject({url:route,headers:headers(cookie)})).json();
  const next=event('unmapped-fixed',2,'100','金货');
  next.合同快照.订单类型=value('大货');
  next.合同快照.图片栏状态={产品图:'不提供',最终确认图片:'未填写'};
  assert.equal((await push(next)).statusCode,200);
  assert.equal((await post('adopt-source-details',{sequence:2})).statusCode,409);
  assert.equal((await post('resolve-supplier')).statusCode,200);
  assert.equal((await read()).orderType,'');
  assert.equal((await post('publish',{purchaseNo:'PO-UNMAPPED-001'})).statusCode,409);
  assert.equal((await f.app.inject({url:route,headers:headers(supplier)})).statusCode,404);
  assert.equal((await post('adopt-source-details',{sequence:2})).statusCode,200);
  const applied=await read();
  assert.equal(applied.orderType,'大货');
  assert.equal(applied.sourceConflict,false);
  assert.equal(applied.status,'review');
  assert.equal((await post('publish',{purchaseNo:'PO-UNMAPPED-001'})).statusCode,200);
  assert.equal((await read(supplier)).orderType,'大货');
  assert.equal((await f.db.query('SELECT count(*)::int AS count FROM orders')).rows[0].count,1);
  assert.equal((await f.db.query('SELECT count(*)::int AS count FROM integration_receipts')).rows[0].count,2);
 }finally{await f.close();}
});

test('新版首推不直接生效，拒绝非图片或与栏目状态矛盾的附件',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const payload=event('new-first',1,'100','易发配件');
  const snapshot=payload.合同快照;
  snapshot.订单类型=value('样品');
  snapshot.图片栏状态={产品图:'已清空',最终确认图片:'未填写'};
  snapshot.附件清单=[image('product','v1','产品',png(1))];
  const push=async()=>{
   payload.内容摘要=digest(snapshot);
   return f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,payload),payload});
  };
  assert.equal((await push()).statusCode,400);
  snapshot.图片栏状态.产品图='有值';
  snapshot.附件清单[0].实际类型='application/pdf';
  assert.equal((await push()).statusCode,400);
  snapshot.附件清单=[];
  assert.equal((await push()).statusCode,400);
  snapshot.图片栏状态.产品图='待补';
  assert.equal((await push()).statusCode,200);
  const order=(await f.db.query('SELECT id FROM orders')).rows[0];
  const route=`/api/orders/${order.id}`;
  const detail=(await f.app.inject({url:route,headers:headers(buyer)})).json();
  assert.equal(detail.orderType,'');
  assert.equal(detail.pendingOrderType,'样品');
  assert.equal(detail.sourceReview.orderType,'样品');
  assert.equal(detail.sourceReview.canAdopt,false);
  assert.equal((await f.app.inject({method:'POST',url:`${route}/adopt-source-details`,headers:headers(buyer),payload:{sequence:1}})).statusCode,409);
  for(const [index,state] of (['未填写','已清空','不提供'] as const).entries()){
   const next=event(`missing-type-${index}`,index+2,'100','易发配件');
   next.合同快照.订单类型={状态:state};
   next.合同快照.图片栏状态=snapshot.图片栏状态;
   next.内容摘要=digest(next.合同快照);
   const received=await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,next),payload:next});
   assert.equal(received.statusCode,200,received.body);
   const current=(await f.app.inject({url:route,headers:headers(buyer)})).json();
   assert.equal(current.sourceReview.orderTypeState,state);
   assert.equal(current.pendingOrderType,undefined);
  }
 }finally{await f.close();}
});

test('迁移与资料采纳以实际建单版本为基准，不采用后来留档的较低序号',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const push=async(payload:ReturnType<typeof event>)=>{
   payload.内容摘要=digest(payload.合同快照);
   const reply=await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,payload),payload});
   assert.equal(reply.statusCode,200,reply.body);
   return reply.json();
  };
  const initial=event('actual-first',3,'100','金货');
  initial.事件类型='历史补推';
  initial.合同快照.附件清单=[image('first-confirm','v1','CAD',png(1))];
  await push(initial);
  const stale=event('archived-only',1,'90','金货');
  stale.合同快照.附件清单=[image('stale-confirm','v1','CAD',png(2))];
  assert.equal((await push(stale)).接收结果,'旧序号已留档');
  const initialMigration=await readFile(new URL('../server/migrations/009_source_order_details.sql',import.meta.url),'utf8');
  const correctionMigration=await readFile(new URL('../server/migrations/010_source_initial_version.sql',import.meta.url),'utf8');
  await f.db.transaction(async client=>{
   await client.query(`ALTER TABLE orders DROP COLUMN source_details_accepted_seq;
    ALTER TABLE order_attachments DROP COLUMN adopted,DROP COLUMN display_order,DROP COLUMN source_import;
    ALTER TABLE order_attachments DROP CONSTRAINT order_attachments_order_id_attachment_id_version_category_key;
    ALTER TABLE order_attachments ADD UNIQUE (order_id,attachment_id,version)`);
   await client.query(initialMigration);
   assert.equal(Number((await client.query('SELECT source_details_accepted_seq FROM orders')).rows[0].source_details_accepted_seq),1);
   await client.query(correctionMigration);
  });
  const order=(await f.db.query('SELECT id,source_details_accepted_seq FROM orders')).rows[0];
  assert.equal(Number(order.source_details_accepted_seq),3);
  assert.deepEqual((await f.db.query('SELECT attachment_id,adopted FROM order_attachments')).rows,[{attachment_id:'first-confirm',adopted:true}]);
  const next=event('type-only',4,'100','金货');
  next.合同快照.订单类型=value('样品');
  next.合同快照.图片栏状态={产品图:'未填写',最终确认图片:'不提供'};
  await push(next);
  const route=`/api/orders/${order.id}`;
  const accepted=await f.app.inject({method:'POST',url:`${route}/adopt-source-details`,headers:headers(buyer),payload:{sequence:4}});
  assert.equal(accepted.statusCode,200,accepted.body);
  const detail=(await f.app.inject({url:route,headers:headers(buyer)})).json();
  assert.equal(detail.orderType,'样品');
  assert.equal(detail.sourceConflict,false);
 }finally{await f.close();}
});

test('待核对订单可单独采纳来源类型，保留图片待补、原数量与发布限制',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer'),otherBuyer=await login(f.app,'buyer2'),supplier=await login(f.app,'supplier');
  const push=async(payload:ReturnType<typeof event>)=>{
   payload.内容摘要=digest(payload.合同快照);
   const response=await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,payload),payload});
   assert.equal(response.statusCode,200,response.body);
  };
  await push(event('type-first',1,'100','金货'));
  const order=(await f.db.query('SELECT id FROM orders')).rows[0];
  const next=event('type-pending',2,'90','金货');
  next.合同快照.订单类型=value('样品');
  next.合同快照.图片栏状态={产品图:'待补',最终确认图片:'待补'};
  next.合同快照.附件资料状态='待补';
  await push(next);
  const route=`/api/orders/${order.id}`;
  const read=async()=> (await f.app.inject({url:route,headers:headers(buyer)})).json();
  const adopt=(session:string,sequence=2,scope='type-only')=>f.app.inject({method:'POST',url:`${route}/adopt-source-details`,headers:headers(session),payload:{sequence,scope}});
  const before=await read();
  assert.equal(before.orderType,'');
  assert.equal(before.pendingOrderType,'样品');
  const list=async(cookie:string,path='/api/orders')=>(await f.app.inject({url:path,headers:headers(cookie)})).json();
  assert.equal((await list(buyer))[0].pendingOrderType,'样品');
  assert.equal((await list(otherBuyer)).length,0);
  assert.equal((await list(supplier)).length,0);
  assert.equal((await list(buyer,'/api/orders?orderType=样品')).length,0);
  const output=await f.app.inject({url:'/api/orders/export?fields=orderType',headers:headers(buyer)});
  assert.equal(output.statusCode,200);
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(output.rawPayload as never);
  assert.equal(workbook.getWorksheet('采购订单')!.getCell('A2').text,'');
  assert.equal(before.sourceReview.canAdoptTypeOnly,true);
  assert.equal(before.sourceReview.canAdopt,false);
  assert.equal((await adopt(buyer,2,'all')).statusCode,409);
  assert.equal((await adopt(otherBuyer)).statusCode,404);
  assert.equal((await adopt(supplier)).statusCode,403);
  assert.equal((await adopt(buyer,1)).statusCode,409);
  assert.equal((await adopt(buyer)).statusCode,200);
  assert.equal((await adopt(buyer)).statusCode,200);
  const after=await read();
  assert.equal(after.orderType,'样品');
  assert.equal(after.pendingOrderType,undefined);
  assert.equal((await list(buyer,'/api/orders?orderType=样品'))[0].orderType,'样品');
  assert.equal(after.status,'review');
  assert.equal(after.effectiveQuantity,before.effectiveQuantity);
  assert.equal(after.sourceConflict,before.sourceConflict);
  assert.deepEqual(after.warnings,before.warnings);
  assert.deepEqual(after.attachments,before.attachments);
  assert.deepEqual(after.sourceReview,{...before.sourceReview,canAdoptTypeOnly:false});
  assert.equal((await f.db.query('SELECT source_details_accepted_seq FROM orders WHERE id=$1',[order.id])).rows[0].source_details_accepted_seq,'1');
  const history=(await f.db.query(`SELECT count(*)::int AS count FROM audit_logs WHERE action='仅采纳来源订单类型'`)).rows[0];
  assert.equal(history.count,1);
  assert.equal((await f.app.inject({method:'POST',url:`${route}/publish`,headers:headers(buyer),payload:{}})).statusCode,400);
  assert.equal((await f.app.inject({url:route,headers:headers(supplier)})).statusCode,404);
 }finally{await f.close();}
});

test('跟单员飞书身份补全不再算来源差异，采纳后可直接发布',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const push=async(payload:ReturnType<typeof event>)=>{
   payload.内容摘要=digest(payload.合同快照);
   const response=await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,payload),payload});
   assert.equal(response.statusCode,200,response.body);
  };
  await push(event('identity-first',1,'100','金货'));
  const order=(await f.db.query('SELECT id FROM orders')).rows[0];
  const next=event('identity-added',2,'100','金货');
  next.合同快照.跟单员飞书统一身份='on_test_follower';
  await push(next);
  const route=`/api/orders/${order.id}`;
  const adopted=await f.app.inject({method:'POST',url:`${route}/adopt-source-details`,headers:headers(buyer),payload:{sequence:2}});
  assert.equal(adopted.statusCode,200,adopted.body);
  const detail=(await f.app.inject({url:route,headers:headers(buyer)})).json();
  assert.equal(detail.sourceConflict,false);
  assert.equal(detail.sourceConflictDifferences,undefined);
  const published=await f.app.inject({method:'POST',url:`${route}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-IDENTITY-001'}});
  assert.equal(published.statusCode,200,published.body);
 }finally{await f.close();}
});

test('来源批次变化会列出实际差异，确认后保留当前执行安排并留痕',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const supplier=await login(f.app,'supplier');
  const push=async(payload:ReturnType<typeof event>)=>{
   payload.内容摘要=digest(payload.合同快照);
   const response=await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,payload),payload});
   assert.equal(response.statusCode,200,response.body);
  };
  await push(event('batch-first',1,'100','金货'));
  const order=(await f.db.query('SELECT id FROM orders')).rows[0];
  const next=event('batch-added',2,'100','金货');
  next.合同快照.采购批次号='26120504';
  await push(next);
  const route=`/api/orders/${order.id}`;
  const adopt=()=>f.app.inject({method:'POST',url:`${route}/adopt-source-details`,headers:headers(buyer),payload:{sequence:2}});
  const confirm=(session=buyer)=>f.app.inject({method:'POST',url:`${route}/confirm-source-differences`,headers:headers(session),payload:{sequence:2}});
  assert.equal((await confirm()).statusCode,409);
  assert.equal((await adopt()).statusCode,200);
  const before=(await f.app.inject({url:route,headers:headers(buyer)})).json();
  assert.equal(before.sourceConflict,true);
  assert.deepEqual(before.sourceConflictDifferences,[{label:'采购批次号',previous:'未提供',latest:'26120504'}]);
  assert.equal((await confirm(supplier)).statusCode,403);
  assert.equal((await confirm()).statusCode,200);
  const after=(await f.app.inject({url:route,headers:headers(buyer)})).json();
  assert.equal(after.sourceConflict,false);
  assert.equal(after.sourceConflictDifferences,undefined);
  const audit=(await f.db.query(`SELECT detail FROM audit_logs WHERE order_id=$1 AND action='确认来源差异并保留当前执行安排' ORDER BY created_at DESC LIMIT 1`,[order.id])).rows[0];
  assert.deepEqual(audit.detail,{sequence:2,differences:['采购批次号']});
  const published=await f.app.inject({method:'POST',url:`${route}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-BATCH-001'}});
  assert.equal(published.statusCode,200,published.body);
 }finally{await f.close();}
});
