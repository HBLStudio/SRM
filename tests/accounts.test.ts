import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {mockFeishuDirectory} from './feishu-mock.js';
test('管理员分配供应商账号，非管理员不能开通，停用后既有会话失效',async()=>{
 const f=await fixture(),restore=mockFeishuDirectory(f.config);try{
  await seedUsers(f.db);const admin=await login(f.app,'admin'); const buyer=await login(f.app,'buyer');
  const payload={username:'new-supplier',name:'新文员',supplierId:'supplier',buyerId:'buyer',password:'Initial-pass-123'};
  assert.equal((await f.app.inject({method:'POST',url:'/api/admin/supplier-accounts',headers:headers(buyer),payload})).statusCode,403);
  const created=await f.app.inject({method:'POST',url:'/api/admin/supplier-accounts',headers:headers(admin),payload});assert.equal(created.statusCode,200,created.body);
  const r=await f.app.inject({method:'POST',url:'/api/auth/login',headers:headers(),payload:{username:'new-supplier',password:'Initial-pass-123'}});
  assert.equal(r.statusCode,200);assert.equal(r.json().mustChangePassword,true);
  const supplier=await login(f.app,'supplier');
  assert.equal((await f.app.inject({method:'PATCH',url:'/api/admin/users/supplier-user',headers:headers(admin),payload:{active:false}})).statusCode,200);
  assert.equal((await f.app.inject({url:'/api/auth/me',headers:headers(supplier)})).statusCode,401);
 }finally{restore();await f.close();}
});
test('首次密码未修改不得访问业务，修改后保留当前会话',async()=>{
 const f=await fixture();try{
  await seedUsers(f.db);await f.db.query("UPDATE app_users SET must_change_password=true WHERE id='supplier-user'");
  const cookie=await login(f.app,'supplier');
  assert.equal((await f.app.inject({url:'/api/orders',headers:headers(cookie)})).statusCode,403);
  const changed=await f.app.inject({method:'POST',url:'/api/auth/password',headers:headers(cookie),payload:{newPassword:'New-password-123'}});assert.equal(changed.statusCode,200);
  assert.equal((await f.app.inject({url:'/api/auth/me',headers:headers(cookie)})).json().mustChangePassword,false);
 }finally{await f.close();}
});
test('供应商密码最少 6 位，5 位被拒绝',async()=>{
 const f=await fixture(),restore=mockFeishuDirectory(f.config);try{
  await seedUsers(f.db);const admin=await login(f.app,'admin');
  const base={username:'six-char-supplier',name:'六位密码文员',supplierId:'supplier',buyerId:'buyer'};
  const short=await f.app.inject({method:'POST',url:'/api/admin/supplier-accounts',headers:headers(admin),payload:{...base,password:'Abc12'}});
  assert.equal(short.statusCode,400);
  const created=await f.app.inject({method:'POST',url:'/api/admin/supplier-accounts',headers:headers(admin),payload:{...base,password:'Abc123'}});
  assert.equal(created.statusCode,200,created.body);
  const signedIn=await f.app.inject({method:'POST',url:'/api/auth/login',headers:headers(),payload:{username:base.username,password:'Abc123'}});
  assert.equal(signedIn.statusCode,200);
  assert.equal(signedIn.json().mustChangePassword,true);
 }finally{restore();await f.close();}
});
test('新建供应商账号未填写密码时使用默认密码 123456',async()=>{
 const f=await fixture(),restore=mockFeishuDirectory(f.config);try{
  await seedUsers(f.db);const admin=await login(f.app,'admin');
  const created=await f.app.inject({method:'POST',url:'/api/admin/supplier-accounts',headers:headers(admin),payload:{username:'default-password-supplier',name:'默认密码文员',supplierId:'supplier',buyerId:'buyer'}});
  assert.equal(created.statusCode,200,created.body);
  const signedIn=await f.app.inject({method:'POST',url:'/api/auth/login',headers:headers(),payload:{username:'default-password-supplier',password:'123456'}});
  assert.equal(signedIn.statusCode,200);
  assert.equal(signedIn.json().mustChangePassword,true);
 }finally{restore();await f.close();}
});
test('飞书未配置时明确提示；回调不接受无浏览器状态的凭证',async()=>{
 const f=await fixture();try{
  assert.equal((await f.app.inject({url:'/api/auth/feishu/start'})).statusCode,503);
  assert.equal((await f.app.inject({url:'/api/auth/feishu/callback?code=bad&state=bad'})).statusCode,400);
 }finally{await f.close();}
});
