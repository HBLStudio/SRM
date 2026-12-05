import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, headers } from './helpers.js';
test('匿名访问订单被拒绝且没有公开注册入口', async()=>{
 const f=await fixture(); try {
  const response=await f.app.inject({url:'/api/orders'}); assert.equal(response.statusCode,401);
  assert.equal((await f.app.inject({method:'POST',url:'/api/auth/register',headers:headers(),payload:{}})).statusCode,404);
 }finally{await f.close();}
});
test('登录失败不泄露用户存在性', async()=>{
 const f=await fixture();try{
  const response=await f.app.inject({method:'POST',url:'/api/auth/login',headers:headers(),payload:{username:'unknown',password:'wrong-password'}});
  assert.equal(response.statusCode,401); assert.equal(response.json().message,'账号或密码不正确');
 }finally{await f.close();}
});
