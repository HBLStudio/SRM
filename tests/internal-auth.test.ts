import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {hashPassword} from '../server/auth.js';

test('开发环境也只允许公司内部人员使用飞书登录',async()=>{
 const f=await fixture();try{
  await seedUsers(f.db);
  await f.db.query('UPDATE app_users SET password_hash=$2 WHERE id=$1',['buyer',await hashPassword('Test-password-123')]);
  Object.assign(f.config,{env:'development'});
  const response=await f.app.inject({method:'POST',url:'/api/auth/login',headers:headers(),payload:{username:'buyer',password:'Test-password-123'}});
  assert.ok([401,403].includes(response.statusCode));
   assert.equal((await f.db.query("SELECT password_hash FROM app_users WHERE id='buyer'")).rows[0].password_hash,null);
 }finally{await f.close();}
});

test('普通管理员不能读取飞书通讯录或配置员工角色',async()=>{
 const f=await fixture();try{
  await seedUsers(f.db);const admin=await login(f.app,'admin');
  assert.equal((await f.app.inject({url:'/api/admin/feishu-users',headers:headers(admin)})).statusCode,403);
  assert.equal((await f.app.inject({method:'POST',url:'/api/admin/internal-accounts',headers:headers(admin),payload:{unionId:'union-new',role:'buyer'}})).statusCode,403);
 }finally{await f.close();}
});

test('普通管理员账号列表不返回飞书统一身份编号',async()=>{
 const f=await fixture();try{
  await seedUsers(f.db);const admin=await login(f.app,'admin');
  const response=await f.app.inject({url:'/api/admin/users',headers:headers(admin)});
  assert.equal(response.statusCode,200);
  assert.equal(response.json().some((user:any)=>'union_id' in user),false);
 }finally{await f.close();}
});

test('数据库升级清除旧内部账号密码散列',async()=>{
 const f=await fixture();try{
  await seedUsers(f.db);
  await f.db.query('UPDATE app_users SET password_hash=$2 WHERE id=$1',['buyer',await hashPassword('Old-internal-password-123')]);
  await f.db.migrate();
  const account=(await f.db.query('SELECT password_hash FROM app_users WHERE id=$1',['buyer'])).rows[0];
  assert.equal(account.password_hash,null);
 }finally{await f.close();}
});

test('供应商仍使用公司分配的账号密码登录',async()=>{
 const f=await fixture();try{
  await seedUsers(f.db);
  const response=await f.app.inject({method:'POST',url:'/api/auth/login',headers:headers(),payload:{username:'supplier',password:'Test-password-123'}});
  assert.equal(response.statusCode,200);
  assert.equal(response.json().role,'supplier');
 }finally{await f.close();}
});
