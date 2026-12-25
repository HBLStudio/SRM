import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import ExcelJS from 'exceljs';
import {createUser} from '../server/auth.js';
import {backfillMissingFeishuAvatars} from '../server/aibj-personnel.js';
import {fixture,headers} from './helpers.js';
import {login,seedUsers} from './fixtures.js';
import {mockFeishuDirectory} from './feishu-mock.js';
import {event,signed,digest,value} from './events.js';

test('AIBJ 人员推送、跟单员订单范围、改派与撤权',async()=>{
 const {app,db,config,close}=await fixture();
 try{
  await seedUsers(db);
  await db.query("UPDATE app_users SET union_id='on_buyer' WHERE id='buyer'");
  await createUser(db,{id:'super',username:'super',name:'超级管理员',role:'superadmin',unionId:'on_super'});
  const superSession=await login(app,'super');
  const base=await app.listen({host:'127.0.0.1',port:0});
  const rosterPath='/api/integrations/aibj/personnel-snapshots';
  const buyer={飞书统一身份:'on_buyer',姓名:'采购甲',采购员:true,跟单员:false};
  const follower={飞书统一身份:'on_follower',姓名:'同名跟单',采购员:false,跟单员:true};
  const other={...follower,飞书统一身份:'on_other'};
  const dual={...follower,飞书统一身份:'on_dual',姓名:'兼任人员',采购员:true};
  async function pushRoster(sequence:number,people:typeof buyer[],scope='隔离测试',authorized=true){
   const payload={协议版本:1,事件编号:randomUUID(),来源系统:'AIBJ',运行环境:'开发',数据范围:scope,同步序号:sequence,人员名单:people};
   return fetch(base+rosterPath,{method:'POST',headers:authorized?signed(config,payload,rosterPath):{'content-type':'application/json'},body:JSON.stringify(payload)});
  }
  assert.equal((await pushRoster(1,[buyer,follower],'隔离测试',false)).status,401);
  assert.equal((await pushRoster(1,[buyer],'正式业务')).status,403);
  assert.equal((await pushRoster(1,[buyer,follower,follower])).status,400);
  assert.equal((await pushRoster(1,[buyer,follower,other,dual])).status,200);
  assert.equal((await pushRoster(1,[buyer])).status,409);
  const first=(await db.query("SELECT id,username FROM app_users WHERE union_id='on_follower'")).rows[0];
  const second=(await db.query("SELECT username FROM app_users WHERE union_id='on_other'")).rows[0];
  const dualUser=(await db.query("SELECT username FROM app_users WHERE union_id='on_dual'")).rows[0];
  const userHeaders=headers(await login(app,first.username));
  const otherHeaders=headers(await login(app,second.username));
  const dualHeaders=headers(await login(app,dualUser.username));
  const buyerHeaders=headers(await login(app,'buyer'));
  assert.equal((await app.inject({method:'DELETE',url:'/api/admin/buyers/buyer',headers:headers(superSession)})).statusCode,403);
  assert.equal((await app.inject({method:'PATCH',url:`/api/admin/users/${first.id}`,headers:headers(superSession),payload:{active:false}})).statusCode,403);
  async function pushOrder(contract:string,owner?:string|null,seq=1,expectedStatus=200){
   const payload=event(randomUUID(),seq);
   payload.合同永久编号=payload.合同快照.合同永久编号=contract;
   payload.合同快照.SKU=contract;
   payload.合同快照.采购员飞书统一身份='on_buyer';
   payload.合同快照.跟单员=value('同名跟单');
   if(seq>1)payload.事件类型='负责关系变化';
   if(owner!==undefined)payload.合同快照.跟单员飞书统一身份=owner;
   payload.内容摘要=digest(payload.合同快照);
   assert.equal((await app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(config,payload),payload})).statusCode,expectedStatus);
   return (await db.query('SELECT id FROM orders WHERE source_id=$1',[contract])).rows[0].id as string;
  }
  const ownId=await pushOrder('AIBJ-甲','on_follower');
  const otherId=await pushOrder('AIBJ-乙','on_other');
  const dualId=await pushOrder('AIBJ-兼','on_dual');
  const legacyId=await pushOrder('AIBJ-旧');
  const manual=(await app.inject({method:'POST',url:'/api/orders',headers:buyerHeaders,payload:{supplierId:'supplier',number:'自建-001',category:'银',sku:'采购自建',quantity:'10',unit:'件',follower:'同名跟单'}}));
  assert.equal(manual.statusCode,200,manual.body);
  const manualId=manual.json().id;
  const get=(url:string,requestHeaders=userHeaders)=>app.inject({url,headers:requestHeaders});
  assert.deepEqual((await get('/api/orders?paged=1&groupByBatch=1')).json().items.map((order:{id:string})=>order.id),[ownId]);
  assert.equal((await get('/api/orders/summary')).json().metrics.total,1);
  assert.deepEqual((await get('/api/orders/notifications')).json().items.map((order:{orderId:string})=>order.orderId),[ownId]);
  assert.equal((await get(`/api/orders/${ownId}`)).json().canManage,false);
  for(const unavailable of [otherId,legacyId,manualId]){
   assert.equal((await get(`/api/orders/${unavailable}`)).statusCode,404);
   assert.equal((await get(`/api/orders/${unavailable}/attachments/example`)).statusCode,404);
  }
  assert.equal((await get('/api/suppliers')).json().length,0);
  const exported=await get('/api/orders/export?fields=sku');
  assert.equal(exported.statusCode,200,exported.body);
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(exported.rawPayload).buffer);
  assert.equal(workbook.worksheets[0].rowCount,2);
  assert.equal(workbook.worksheets[0].getCell('A2').value,'AIBJ-甲');
  assert.equal((await app.inject({method:'PATCH',url:`/api/orders/${ownId}`,headers:userHeaders,payload:{number:'无权修改'}})).statusCode,403);
  assert.equal((await app.inject({method:'PATCH',url:`/api/orders/${dualId}`,headers:dualHeaders,payload:{number:'无权修改'}})).statusCode,404);
  assert.equal((await app.inject({method:'POST',url:`/api/orders/${dualId}/sync-attachments`,headers:dualHeaders})).statusCode,404);
  assert.equal((await get(`/api/orders/${dualId}`,dualHeaders)).statusCode,200);
  await pushOrder('AIBJ-旧','on_follower',2);
  assert.equal((await get(`/api/orders/${legacyId}`)).statusCode,200);
  assert.deepEqual((await db.query('SELECT source_details_accepted_seq,source_conflict FROM orders WHERE id=$1',[legacyId])).rows[0],{source_details_accepted_seq:'2',source_conflict:false});
  await pushOrder('AIBJ-甲','on_other',2);
  await pushOrder('AIBJ-甲','on_follower',1);
  assert.equal((await get(`/api/orders/${ownId}`)).statusCode,404);
  assert.equal((await get(`/api/orders/${ownId}`,otherHeaders)).statusCode,200);
  await pushOrder('AIBJ-甲',null,3);
  assert.equal((await get(`/api/orders/${ownId}`,otherHeaders)).statusCode,404);
  assert.equal((await pushRoster(3,[buyer,other,{...dual,采购员:false},{...follower,姓名:'更新姓名'}])).status,200);
  assert.equal((await get('/api/auth/me',dualHeaders)).statusCode,401);
  assert.equal((await db.query('SELECT display_name FROM app_users WHERE id=$1',[first.id])).rows[0].display_name,'更新姓名');
  assert.equal((await pushRoster(4,[other])).status,200);
  assert.equal((await pushRoster(2,[buyer,follower])).status,200);
  assert.equal((await get('/api/auth/me',userHeaders)).statusCode,401);
  assert.equal((await get('/api/auth/me',buyerHeaders)).statusCode,401);
  assert.equal((await get('/api/auth/me',headers(superSession))).json().role,'superadmin');
  assert.equal((await db.query("SELECT buyer_id FROM suppliers WHERE id='supplier'")).rows[0].buyer_id,'buyer');
 }finally{await close();}
});

test('PCM 人员同步自动补齐飞书头像，飞书异常不阻断同步',async()=>{
 const {app,db,config,close}=await fixture();
 let restoreFeishu=()=> {};
 try{
  await seedUsers(db);
  await db.query("UPDATE app_users SET union_id='on_buyer' WHERE id='buyer'");
  const avatarUrl='https://s1-imfile.feishucdn.com/static-resource/v1/su-gaopin-240.png';
  restoreFeishu=mockFeishuDirectory(config,[
   {union_id:'on_buyer',name:'采购甲',status:{is_activated:true}},
   {union_id:'on_su',name:'苏高品',status:{is_activated:true},avatar:{avatar_240:avatarUrl}},
  ]);
  const rosterPath='/api/integrations/aibj/personnel-snapshots';
  const payload={
   协议版本:1,事件编号:randomUUID(),来源系统:'AIBJ',运行环境:'开发',数据范围:'隔离测试',同步序号:1,
   人员名单:[
    {飞书统一身份:'on_buyer',姓名:'采购甲',采购员:true,跟单员:false},
    {飞书统一身份:'on_su',姓名:'苏高品',采购员:false,跟单员:true},
   ],
  };
  const syncRes=await app.inject({method:'POST',url:rosterPath,headers:signed(config,payload,rosterPath),payload});
  assert.equal(syncRes.statusCode,200,syncRes.body);
  const synced=(await db.query("SELECT display_name,avatar_url FROM app_users WHERE union_id='on_su'")).rows[0];
  assert.deepEqual(synced,{display_name:'苏高品',avatar_url:avatarUrl});

  // 清除头像后，启动补齐也能恢复飞书头像
  await db.query("UPDATE app_users SET avatar_url=NULL WHERE union_id='on_su'");
  const filled=await backfillMissingFeishuAvatars(db,config);
  assert.equal(filled,1);
  assert.equal((await db.query("SELECT avatar_url FROM app_users WHERE union_id='on_su'")).rows[0].avatar_url,avatarUrl);

  // 订单列表立即带回同步跟单员的飞书头像
  const orderPayload=event(randomUUID(),1);
  orderPayload.合同永久编号=orderPayload.合同快照.合同永久编号='AIBJ-AVATAR-1';
  orderPayload.合同快照.SKU='AIBJ-AVATAR-1';
  orderPayload.合同快照.采购员飞书统一身份='on_buyer';
  orderPayload.合同快照.跟单员=value('苏高品');
  orderPayload.合同快照.跟单员飞书统一身份='on_su';
  orderPayload.内容摘要=digest(orderPayload.合同快照);
  assert.equal((await app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(config,orderPayload),payload:orderPayload})).statusCode,200);
  const buyerHeaders=headers(await login(app,'buyer'));
  const listRes=await app.inject({url:'/api/orders?paged=1',headers:buyerHeaders});
  assert.equal(listRes.statusCode,200);
  assert.equal(listRes.json().items[0].followerAvatarUrl,avatarUrl);

  // 飞书接口异常时，人员同步仍成功不报错
  restoreFeishu();
  const prevFetch=globalThis.fetch;
  globalThis.fetch=async()=>{throw new Error('feishu down');};
  restoreFeishu=()=>{globalThis.fetch=prevFetch;};
  const payload2={
   ...payload,事件编号:randomUUID(),同步序号:2,
   人员名单:[...payload.人员名单,{飞书统一身份:'on_new',姓名:'新跟单',采购员:false,跟单员:true}],
  };
  const syncRes2=await app.inject({method:'POST',url:rosterPath,headers:signed(config,payload2,rosterPath),payload:payload2});
  assert.equal(syncRes2.statusCode,200,syncRes2.body);
  assert.equal((await db.query("SELECT display_name FROM app_users WHERE union_id='on_new'")).rows[0]?.display_name,'新跟单');
 }finally{
  restoreFeishu();
  await close();
 }
});

test('PCM 人员同步并发请求串行占用事务',async()=>{
 const {app,db,config,close}=await fixture();
 try{
  const originalTransaction=db.transaction.bind(db);
  let active=0,maxActive=0;
  db.transaction=(async callback=>{
   active++;
   maxActive=Math.max(maxActive,active);
   try{
    await new Promise(resolve=>setTimeout(resolve,20));
    return await originalTransaction(callback);
   }finally{active--;}
  }) as typeof db.transaction;
  const rosterPath='/api/integrations/aibj/personnel-snapshots';
  const responses=await Promise.all(Array.from({length:5},()=>{
   const payload={
    协议版本:1,事件编号:randomUUID(),来源系统:'AIBJ',运行环境:'开发',数据范围:'隔离测试',同步序号:1,
    人员名单:[{飞书统一身份:'on_serialized',姓名:'串行人员',采购员:true,跟单员:false}],
   };
   return app.inject({method:'POST',url:rosterPath,headers:signed(config,payload,rosterPath),payload});
  }));
  assert.deepEqual(responses.map(response=>response.statusCode),[200,200,200,200,200]);
  assert.equal(maxActive,1);
 }finally{await close();}
});
