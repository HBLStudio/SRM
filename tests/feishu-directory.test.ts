import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {clearFeishuDirectoryCache,FeishuDirectoryError,getFeishuEmployee} from '../server/feishu-directory.js';

function mockDirectory(){
 return async(input:any)=>{
  const url=new URL(String(input));
  if(url.pathname.endsWith('/tenant_access_token/internal'))return Response.json({code:0,tenant_access_token:'test-tenant-token',expire:7200});
  if(url.pathname.endsWith('/departments/0/children'))return Response.json({code:0,data:{items:[{open_department_id:'od-team'}],has_more:false}});
  if(url.pathname.endsWith('/users/find_by_department')){
   const people=url.searchParams.get('department_id')==='0'?
    [{union_id:'union-admin',name:'超级管理员',status:{is_activated:true,is_resigned:false,is_frozen:false}}]:[
     {union_id:'union-buyer',name:'采购甲',status:{is_activated:true,is_resigned:false,is_frozen:false}},
     {union_id:'union-new',name:'新同事',status:{is_activated:true,is_resigned:false,is_frozen:false}}
    ];
   return Response.json({code:0,data:{items:people,has_more:false}});
  }
  if(url.pathname.startsWith('/open-apis/contact/v3/users/')){
   const id=decodeURIComponent(url.pathname.split('/').at(-1)!);
   const all=[
    {union_id:'union-admin',name:'超级管理员',status:{is_activated:true,is_resigned:false,is_frozen:false}},
    {union_id:'union-buyer',name:'采购甲',status:{is_activated:true,is_resigned:false,is_frozen:false}},
    {union_id:'union-new',name:'新同事',status:{is_activated:true,is_resigned:false,is_frozen:false}}
   ];
   const user=all.find(x=>x.union_id===id);
   return user?Response.json({code:0,data:{user}}):Response.json({code:99992364,msg:'id not exist'},{status:400});
  }
  throw new Error('Unexpected Feishu request');
 };
}

test('超级管理员从飞书通讯录分配和取消员工角色',async()=>{
 const f=await fixture();const originalFetch=globalThis.fetch;
 try{
  await seedUsers(f.db);await f.db.query("UPDATE app_users SET role='superadmin' WHERE id='admin'");
  Object.assign(f.config,{feishuAppId:'directory-test-app',feishuAppSecret:'test-secret'});
  clearFeishuDirectoryCache();globalThis.fetch=mockDirectory();
  const superadmin=await login(f.app,'admin');
  const list=await f.app.inject({url:'/api/admin/feishu-users',headers:headers(superadmin)});
  assert.equal(list.statusCode,200);
  assert.deepEqual(list.json().find((x:any)=>x.unionId==='union-buyer'),{unionId:'union-buyer',name:'采购甲',active:true,avatarUrl:null,role:'buyer',isBuyer:true,accountActive:true});
  assert.equal(list.json().find((x:any)=>x.unionId==='union-new').role,null);
  assert.equal('phone' in list.json()[0],false);

  const granted=await f.app.inject({method:'POST',url:'/api/admin/internal-accounts',headers:headers(superadmin),payload:{unionId:'union-new',role:'buyer'}});
  assert.equal(granted.statusCode,200);
  const account=(await f.db.query("SELECT role,active,password_hash,display_name FROM app_users WHERE union_id='union-new'")).rows[0];
  assert.deepEqual(account,{role:'buyer',active:true,password_hash:null,display_name:'新同事'});
  const revoked=await f.app.inject({method:'POST',url:'/api/admin/internal-accounts',headers:headers(superadmin),payload:{unionId:'union-new',role:'unassigned'}});
  assert.equal(revoked.statusCode,200);
  const inactive=(await f.db.query("SELECT role,active FROM app_users WHERE union_id='union-new'")).rows[0];
  assert.deepEqual(inactive,{role:'unassigned',active:false});
 }finally{globalThis.fetch=originalFetch;clearFeishuDirectoryCache();await f.close();}
});

test('不能将离职人员或超级管理员改成普通角色',async()=>{
 const f=await fixture();const originalFetch=globalThis.fetch;
 try{
  await seedUsers(f.db);await f.db.query("UPDATE app_users SET role='superadmin' WHERE id='admin'");
  Object.assign(f.config,{feishuAppId:'directory-test-app-2',feishuAppSecret:'test-secret'});
  clearFeishuDirectoryCache();globalThis.fetch=async(input:any)=>{
   const url=new URL(String(input));
   if(url.pathname.endsWith('/tenant_access_token/internal'))return Response.json({code:0,tenant_access_token:'test-token',expire:7200});
   if(url.pathname.endsWith('/departments/0/children'))return Response.json({code:0,data:{items:[],has_more:false}});
   if(url.pathname.endsWith('/users/find_by_department')){
    const items=url.searchParams.get('department_id')==='0'?
     [{union_id:'union-admin',name:'超级管理员',status:{is_activated:true,is_resigned:false,is_frozen:false}},{union_id:'union-resigned',name:'离职人员',status:{is_activated:false,is_resigned:true,is_frozen:false}}]:
     [{union_id:'union-resigned',name:'离职人员',status:{is_activated:false,is_resigned:true,is_frozen:false}}];
    return Response.json({code:0,data:{items,has_more:false}});
   }
   if(url.pathname.startsWith('/open-apis/contact/v3/users/')){
    const id=decodeURIComponent(url.pathname.split('/').at(-1)!);
    const items=[
     {union_id:'union-admin',name:'超级管理员',status:{is_activated:true,is_resigned:false,is_frozen:false}},
     {union_id:'union-resigned',name:'离职人员',status:{is_activated:false,is_resigned:true,is_frozen:false}}
    ];
    const user=items.find(x=>x.union_id===id);
    return user?Response.json({code:0,data:{user}}):Response.json({code:99992364,msg:'id not exist'},{status:400});
   }
   throw new Error('Unexpected Feishu request');
  };
  const superadmin=await login(f.app,'admin');
  const resigned=await f.app.inject({method:'POST',url:'/api/admin/internal-accounts',headers:headers(superadmin),payload:{unionId:'union-resigned',role:'buyer'}});
  assert.equal(resigned.statusCode,409);
  const protectedRole=await f.app.inject({method:'POST',url:'/api/admin/internal-accounts',headers:headers(superadmin),payload:{unionId:'union-admin',role:'admin'}});
  assert.equal(protectedRole.statusCode,409);
  const protectedRevoke=await f.app.inject({method:'POST',url:'/api/admin/internal-accounts',headers:headers(superadmin),payload:{unionId:'union-admin',role:'unassigned'}});
  assert.equal(protectedRevoke.statusCode,409);
  assert.equal((await f.db.query("SELECT role FROM app_users WHERE id='admin'")).rows[0].role,'superadmin');
 }finally{globalThis.fetch=originalFetch;clearFeishuDirectoryCache();await f.close();}
});


test('飞书429完整遵循Retry-After并在超请求预算时快速失败',async()=>{
 const originalFetch=globalThis.fetch;
 const config={feishuAppId:'retry-after-test',feishuAppSecret:'test-secret'} as any;
 try{
  clearFeishuDirectoryCache();let employeeCalls=0;
  globalThis.fetch=async(input:any)=>{const url=new URL(String(input));if(url.pathname.startsWith('/open-apis/contact/v3/users/'))employeeCalls++;return new Response(JSON.stringify({code:99991400}),{status:429,headers:{'Retry-After':'12'}});};
  const started=Date.now();
  await assert.rejects(()=>getFeishuEmployee(config,'union-ratelimited',true),(error:any)=>{
   assert.ok(error instanceof FeishuDirectoryError);assert.equal(error.retryAfterSeconds,12);return true;
  });
  assert.equal(employeeCalls,0);assert.ok(Date.now()-started<2000);
 }finally{globalThis.fetch=originalFetch;clearFeishuDirectoryCache();}
});
