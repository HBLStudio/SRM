import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {mockFeishuDirectory} from './feishu-mock.js';
import {createUser} from '../server/auth.js';

test('公司人员名单不把本地演示身份展示为已添加采购员，历史身份仍保留',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  await createUser(f.db,{id:'demo-buyer',username:'demo-buyer',name:'林采购',role:'buyer',unionId:'demo-feishu-buyer'});
  const admin=await login(f.app,'admin');
  const list=await f.app.inject({url:'/api/admin/users',headers:headers(admin)});
  assert.equal(list.statusCode,200);
  assert.equal(list.json().some((u:any)=>u.id==='demo-buyer'),false);
  assert.equal(list.json().some((u:any)=>u.id==='buyer'),true);
  assert.equal((await f.db.query("SELECT id FROM app_users WHERE id='demo-buyer'")).rowCount,1);
 }finally{await f.close();}
});

test('每次添加选人都取得最新通讯录，保存采购员后重新读取账号仍存在',async()=>{
 const f=await fixture(),people=[{union_id:'union-new',name:'新采购',status:{is_activated:true}}];
 const restore=mockFeishuDirectory(f.config,people);
 try{
  await seedUsers(f.db);await f.db.query("UPDATE app_users SET role='superadmin' WHERE id='admin'");
  const admin=await login(f.app,'admin');
  assert.equal((await f.app.inject({url:'/api/admin/feishu-users',headers:headers(admin)})).json()[0].name,'新采购');
  people[0].name='最新姓名';
  assert.equal((await f.app.inject({url:'/api/admin/feishu-users',headers:headers(admin)})).json()[0].name,'最新姓名');
  people[0].status.is_activated=false;
  const unavailable=await f.app.inject({method:'POST',url:'/api/admin/internal-accounts',headers:headers(admin),payload:{unionId:'union-new',role:'buyer'}});
  assert.equal(unavailable.statusCode,409);
  people[0].status.is_activated=true;
  const added=await f.app.inject({method:'POST',url:'/api/admin/internal-accounts',headers:headers(admin),payload:{unionId:'union-new',role:'buyer'}});
  assert.equal(added.statusCode,200);
  const again=await f.app.inject({url:'/api/admin/users',headers:headers(admin)});
  assert.equal(again.json().find((u:any)=>u.id===added.json().id)?.display_name,'最新姓名');
  assert.equal((await f.app.inject({url:'/api/admin/buyers',headers:headers(admin)})).json().some((u:any)=>u.id===added.json().id),true);
  globalThis.fetch=async()=>{throw new Error('controlled-directory-offline');};
  const offline=await f.app.inject({url:'/api/admin/users',headers:headers(admin)});
  assert.equal(offline.statusCode,200);
  assert.equal(offline.json().find((u:any)=>u.id===added.json().id)?.display_name,'最新姓名');
 }finally{restore();await f.close();}
});

test('采购员候选排除只有系统管理员角色和未添加人员',async()=>{
 const f=await fixture(),restore=mockFeishuDirectory(f.config,[
  {union_id:'union-admin',name:'系统管理员',status:{is_activated:true}},
  {union_id:'union-buyer',name:'已添加采购员',status:{is_activated:true}},
  {union_id:'union-new',name:'未添加人员',status:{is_activated:true}}
 ]);
 try{
  await seedUsers(f.db);const admin=await login(f.app,'admin');
  const list=await f.app.inject({url:'/api/admin/buyers',headers:headers(admin)});
  assert.deepEqual(list.json().map((u:any)=>u.id),['buyer']);
  const invalid=await f.app.inject({method:'POST',url:'/api/suppliers',headers:headers(admin),payload:{sourceId:'invalid-admin-owner',name:'供应商',buyerId:'admin'}});
  assert.equal(invalid.statusCode,400);
 }finally{restore();await f.close();}
});

test('只有超管可移除采购员，有负责供应商须先交接，移除保留历史身份并结束会话',async()=>{
 const f=await fixture(),restore=mockFeishuDirectory(f.config);
 try{
  await seedUsers(f.db);const regular=await login(f.app,'admin'),buyer=await login(f.app,'buyer');
  assert.equal((await f.app.inject({method:'DELETE',url:'/api/admin/buyers/buyer',headers:headers(regular)})).statusCode,403);
  await f.db.query("UPDATE app_users SET role='superadmin' WHERE id='admin'");const admin=await login(f.app,'admin');
  assert.equal((await f.app.inject({method:'DELETE',url:'/api/admin/buyers/buyer',headers:headers(admin)})).statusCode,409);
  assert.equal((await f.app.inject({method:'PATCH',url:'/api/admin/users/buyer',headers:headers(admin),payload:{active:false}})).statusCode,409);
  assert.equal((await f.app.inject({method:'POST',url:'/api/admin/internal-accounts',headers:headers(admin),payload:{unionId:'union-buyer',role:'unassigned'}})).statusCode,409);
  assert.equal((await f.app.inject({method:'POST',url:'/api/admin/internal-accounts',headers:headers(admin),payload:{unionId:'union-buyer',role:'admin'}})).statusCode,409);
  const handover=await f.app.inject({method:'POST',url:'/api/suppliers/supplier/handover',headers:headers(admin),payload:{buyerId:'buyer2',reason:'人员交接'}});
  assert.equal(handover.statusCode,200);
  assert.equal((await f.app.inject({method:'DELETE',url:'/api/admin/buyers/buyer',headers:headers(admin)})).statusCode,200);
  assert.deepEqual((await f.db.query("SELECT role,active FROM app_users WHERE id='buyer'")).rows[0],{role:'unassigned',active:false});
  assert.equal((await f.app.inject({url:'/api/auth/me',headers:headers(buyer)})).statusCode,401);
  const assigned=(await f.db.query("SELECT buyer_id FROM suppliers ORDER BY id")).rows;
  assert.deepEqual(assigned.map(s=>s.buyer_id),['buyer2','buyer2']);
 }finally{restore();await f.close();}
});

test('分配供应商账号必选有效采购员，同一家供应商共用负责人且失败不遗留账号',async()=>{
 const f=await fixture(),restore=mockFeishuDirectory(f.config);
 try{
  await seedUsers(f.db);const admin=await login(f.app,'admin');
  const base={username:'allocation-user',name:'供应商文员',supplierId:'supplier',password:'Initial-pass-123'};
  assert.equal((await f.app.inject({method:'POST',url:'/api/admin/supplier-accounts',headers:headers(admin),payload:base})).statusCode,400);
  for(const buyerId of ['admin','supplier-user','unknown','buyer2']){
   const invalid=await f.app.inject({method:'POST',url:'/api/admin/supplier-accounts',headers:headers(admin),payload:{...base,buyerId}});
   assert.ok([400,409].includes(invalid.statusCode),invalid.body);
  }
  assert.equal((await f.db.query("SELECT 1 FROM app_users WHERE username='allocation-user'")).rowCount,0);
  for(const username of ['allocation-user','allocation-user-two']){
   const valid=await f.app.inject({method:'POST',url:'/api/admin/supplier-accounts',headers:headers(admin),payload:{...base,username,buyerId:'buyer'}});
   assert.equal(valid.statusCode,200,valid.body);
  }
  assert.equal((await f.db.query("SELECT buyer_id FROM suppliers WHERE id='supplier'")).rows[0].buyer_id,'buyer');
  const unowned=await f.db.query("UPDATE suppliers SET buyer_id=NULL WHERE id='supplier2'");assert.equal(unowned.rowCount,1);
  const allocated=await f.app.inject({method:'POST',url:'/api/admin/supplier-accounts',headers:headers(admin),payload:{...base,username:'second-supplier-user',supplierId:'supplier2',buyerId:'buyer'}});
  assert.equal(allocated.statusCode,200);
  assert.equal((await f.db.query("SELECT buyer_id FROM suppliers WHERE id='supplier2'")).rows[0].buyer_id,'buyer');
  await f.db.query("UPDATE suppliers SET buyer_id=NULL WHERE id='supplier2'");
  const duplicate=await f.app.inject({method:'POST',url:'/api/admin/supplier-accounts',headers:headers(admin),payload:{...base,supplierId:'supplier2',buyerId:'buyer'}});
  assert.equal(duplicate.statusCode,409);
  assert.equal((await f.db.query("SELECT buyer_id FROM suppliers WHERE id='supplier2'")).rows[0].buyer_id,null);
 }finally{restore();await f.close();}
});

test('分配账号时原负责人为演示或失效人员，可明确指定有效采购员并原子保存责任关系',async()=>{
 const f=await fixture(),people=[
  {union_id:'union-buyer',name:'有效采购',status:{is_activated:true}},
  {union_id:'union-buyer2',name:'原采购',status:{is_activated:true}}
 ],restore=mockFeishuDirectory(f.config,people);
 try{
  await seedUsers(f.db);const admin=await login(f.app,'admin');
  await createUser(f.db,{id:'legacy-demo',username:'legacy-demo',name:'林采购',role:'buyer',unionId:'demo-feishu-buyer'});
  const base={username:'repair-allocation',name:'供应商文员',supplierId:'supplier',buyerId:'buyer',password:'Initial-pass-123'};
  for(const state of ['演示人员','停用人员','已移除采购角色','离职人员']){
   await f.db.query("UPDATE app_users SET active=true,role='buyer' WHERE id='buyer2'");people[1].status.is_activated=true;
   const previous=state==='演示人员'?'legacy-demo':'buyer2';
   if(state==='停用人员')await f.db.query("UPDATE app_users SET active=false WHERE id='buyer2'");
   if(state==='已移除采购角色')await f.db.query("UPDATE app_users SET role='unassigned' WHERE id='buyer2'");
   if(state==='离职人员')people[1].status.is_activated=false;
   await f.db.query("UPDATE suppliers SET buyer_id=$1 WHERE id='supplier'",[previous]);
   const response=await f.app.inject({method:'POST',url:'/api/admin/supplier-accounts',headers:headers(admin),payload:{...base,username:`repair-${state}`}});
   assert.equal(response.statusCode,200,response.body);
   assert.equal((await f.db.query("SELECT buyer_id FROM suppliers WHERE id='supplier'")).rows[0].buyer_id,'buyer');
   const audit=(await f.db.query("SELECT detail FROM audit_logs WHERE action='指定供应商采购员' ORDER BY id DESC LIMIT 1")).rows[0];
   assert.equal(audit.detail.from,previous);assert.equal(audit.detail.to,'buyer');
  }
  await f.db.query("UPDATE suppliers SET buyer_id='legacy-demo' WHERE id='supplier'");
  const duplicate=await f.app.inject({method:'POST',url:'/api/admin/supplier-accounts',headers:headers(admin),payload:{...base,username:'repair-演示人员'}});
  assert.equal(duplicate.statusCode,409);
  assert.equal((await f.db.query("SELECT buyer_id FROM suppliers WHERE id='supplier'")).rows[0].buyer_id,'legacy-demo');
  const auditCount=(await f.db.query("SELECT count(*)::int AS n FROM audit_logs WHERE action='指定供应商采购员'")).rows[0].n;
  assert.equal(auditCount,4);
  globalThis.fetch=async()=>{throw new Error('controlled-directory-offline');};
  const offline=await f.app.inject({method:'POST',url:'/api/admin/supplier-accounts',headers:headers(admin),payload:base});
  assert.equal(offline.statusCode,503);
  assert.equal((await f.db.query("SELECT buyer_id FROM suppliers WHERE id='supplier'")).rows[0].buyer_id,'legacy-demo');
  assert.equal((await f.db.query("SELECT 1 FROM app_users WHERE username='repair-allocation'")).rowCount,0);
 }finally{restore();await f.close();}
});

test('超级管理员默认不是采购员，显式添加后可兼任采购员且移除时保留超级管理员身份',async()=>{
 const f=await fixture(),restore=mockFeishuDirectory(f.config,[
  {union_id:'union-admin',name:'测试管理员',status:{is_activated:true}},
  {union_id:'union-buyer',name:'已添加采购员',status:{is_activated:true}}
 ]);
 try{
  await seedUsers(f.db);
  await f.db.query("UPDATE app_users SET role='superadmin' WHERE id='admin'");
  const superAdmin=await login(f.app,'admin');
  // By default superadmin is NOT a buyer
  assert.deepEqual((await f.app.inject({url:'/api/admin/buyers',headers:headers(superAdmin)})).json().map((u:any)=>u.id),['buyer']);
  assert.equal((await f.app.inject({method:'POST',url:'/api/suppliers',headers:headers(superAdmin),payload:{sourceId:'s-before',name:'未加采购前',buyerId:'admin'}})).statusCode,400);
  // Cannot downgrade superadmin to admin/unassigned
  assert.equal((await f.app.inject({method:'POST',url:'/api/admin/internal-accounts',headers:headers(superAdmin),payload:{unionId:'union-admin',role:'admin'}})).statusCode,409);
  // Explicitly adding superadmin as buyer preserves superadmin role & session
  const added=await f.app.inject({method:'POST',url:'/api/admin/internal-accounts',headers:headers(superAdmin),payload:{unionId:'union-admin',role:'buyer'}});
  assert.equal(added.statusCode,200,added.body);
  assert.equal(added.json().role,'superadmin');
  assert.equal(added.json().isBuyer,true);
  assert.equal((await f.app.inject({url:'/api/auth/me',headers:headers(superAdmin)})).statusCode,200);
  const buyers=(await f.app.inject({url:'/api/admin/buyers',headers:headers(superAdmin)})).json();
  assert.equal(buyers.some((u:any)=>u.id==='admin'),true);
  // Can own supplier
  const created=await f.app.inject({method:'POST',url:'/api/suppliers',headers:headers(superAdmin),payload:{sourceId:'s-super',name:'超管负责厂',buyerId:'admin'}});
  assert.equal(created.statusCode,200,created.body);
  // Cannot remove buyer flag while still owning supplier
  assert.equal((await f.app.inject({method:'DELETE',url:'/api/admin/buyers/admin',headers:headers(superAdmin)})).statusCode,409);
  // Handover first, then remove buyer flag -> superadmin role & active status remain intact
  assert.equal((await f.app.inject({method:'POST',url:`/api/suppliers/${created.json().id}/handover`,headers:headers(superAdmin),payload:{buyerId:'buyer',reason:'交接测试'}})).statusCode,200);
  assert.equal((await f.app.inject({method:'DELETE',url:'/api/admin/buyers/admin',headers:headers(superAdmin)})).statusCode,200);
  assert.deepEqual((await f.db.query("SELECT role,is_buyer,active FROM app_users WHERE id='admin'")).rows[0],{role:'superadmin',is_buyer:false,active:true});
  assert.equal((await f.app.inject({url:'/api/auth/me',headers:headers(superAdmin)})).statusCode,200);
 }finally{restore();await f.close();}
});
