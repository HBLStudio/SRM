import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './helpers.js';
import {clearFeishuDirectoryCache} from '../server/feishu-directory.js';
import {bootstrapSuperAdmin} from '../server/superadmin-bootstrap.js';

function mockDirectory(people:any[]){
 return async(input:any)=>{
  const url=new URL(String(input));
  if(url.pathname.endsWith('/tenant_access_token/internal'))return Response.json({code:0,tenant_access_token:'test-token',expire:7200});
  if(url.pathname.endsWith('/departments/0/children'))return Response.json({code:0,data:{items:[],has_more:false}});
  if(url.pathname.endsWith('/users/find_by_department'))return Response.json({code:0,data:{items:url.searchParams.get('department_id')==='0'?people:[],has_more:false}});
  throw new Error('Unexpected Feishu request');
 };
}

const testAdministrator='测试管理员';

test('只为通讯录中唯一且在职的指定人员初始化超级管理员',async()=>{
 const f=await fixture();const originalFetch=globalThis.fetch;
 try{
  Object.assign(f.config,{feishuAppId:'bootstrap-test-app',feishuAppSecret:'test-secret'});
  clearFeishuDirectoryCache();globalThis.fetch=mockDirectory([{union_id:'union-huang',name:testAdministrator,status:{is_activated:true,is_resigned:false,is_frozen:false}}]);
  const result=await bootstrapSuperAdmin(f.db,f.config,testAdministrator);
  assert.equal(result.alreadyInitialized,false);
  assert.equal((await f.db.query("SELECT role,display_name,active,password_hash FROM app_users WHERE union_id='union-huang'" )).rows[0].role,'superadmin');
  const repeated=await bootstrapSuperAdmin(f.db,f.config,testAdministrator);assert.equal(repeated.alreadyInitialized,true);
  assert.equal((await f.db.query("SELECT count(*)::int AS total FROM app_users WHERE role='superadmin'" )).rows[0].total,1);
 }finally{globalThis.fetch=originalFetch;clearFeishuDirectoryCache();await f.close();}
});

test('通讯录中的同名人员不唯一时拒绝初始化',async()=>{
 const f=await fixture();const originalFetch=globalThis.fetch;
 try{
  Object.assign(f.config,{feishuAppId:'bootstrap-duplicate-app',feishuAppSecret:'test-secret'});
  clearFeishuDirectoryCache();globalThis.fetch=mockDirectory([
   {union_id:'union-one',name:testAdministrator,status:{is_activated:true,is_resigned:false,is_frozen:false}},
   {union_id:'union-two',name:testAdministrator,status:{is_activated:true,is_resigned:false,is_frozen:false}}
  ]);
  await assert.rejects(()=>bootstrapSuperAdmin(f.db,f.config,testAdministrator),/不是唯一匹配项/);
  assert.equal((await f.db.query("SELECT count(*)::int AS total FROM app_users WHERE role='superadmin'" )).rows[0].total,0);
 }finally{globalThis.fetch=originalFetch;clearFeishuDirectoryCache();await f.close();}
});
