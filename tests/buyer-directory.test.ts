import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {mockFeishuDirectory} from './feishu-mock.js';
import {feishuAvatarUrl,clearFeishuDirectoryCache} from '../server/feishu-directory.js';

test('负责人候选仅包含飞书通讯录中在职且已授权的内部人员，使用飞书姓名',async()=>{
 const f=await fixture();const restore=mockFeishuDirectory(f.config,[
  {union_id:'union-buyer',name:'飞书中的真实姓名',status:{is_activated:true}},
  {union_id:'union-buyer2',name:'已离职采购',status:{is_activated:true,is_resigned:true}},
  {union_id:'union-new',name:'未授权同事',status:{is_activated:true}}
 ]);
 try{
  await seedUsers(f.db);const admin=await login(f.app,'admin');
  const response=await f.app.inject({url:'/api/admin/buyers',headers:headers(admin)});
  assert.equal(response.statusCode,200);
  assert.deepEqual(response.json(),[{id:'buyer',name:'飞书中的真实姓名',avatarUrl:null}]);
  const supplier=await login(f.app,'supplier');
  assert.equal((await f.app.inject({url:'/api/admin/buyers',headers:headers(supplier)})).statusCode,403);
 }finally{restore();await f.close();}
});

test('建立和交接供应商在服务端拒绝演示身份、离职人员和供应商账号',async()=>{
 const f=await fixture();const restore=mockFeishuDirectory(f.config,[
  {union_id:'union-buyer',name:'采购甲',status:{is_activated:true}},
  {union_id:'union-buyer2',name:'离职采购',status:{is_activated:true,is_resigned:true}}
 ]);
 try{
  await seedUsers(f.db);const admin=await login(f.app,'admin');
  for(const buyerId of ['admin','buyer2','supplier-user']){
   const created=await f.app.inject({method:'POST',url:'/api/suppliers',headers:headers(admin),payload:{sourceId:'new-'+buyerId,name:'测试供应商',buyerId}});
   assert.equal(created.statusCode,400);
   const handover=await f.app.inject({method:'POST',url:'/api/suppliers/supplier/handover',headers:headers(admin),payload:{buyerId,reason:'测试交接'}});
   assert.equal(handover.statusCode,400);
  }
  assert.equal((await f.db.query("SELECT buyer_id FROM suppliers WHERE id='supplier'")).rows[0].buyer_id,'buyer');
  const created=await f.app.inject({method:'POST',url:'/api/suppliers',headers:headers(admin),payload:{sourceId:'valid-source',name:'有效供应商',buyerId:'buyer'}});
  assert.equal(created.statusCode,200);
 }finally{restore();await f.close();}
});

test('通讯录未配置或读取失败时不回退到本地演示名单',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);const admin=await login(f.app,'admin');
  assert.equal((await f.app.inject({url:'/api/admin/buyers',headers:headers(admin)})).statusCode,503);
  const created=await f.app.inject({method:'POST',url:'/api/suppliers',headers:headers(admin),payload:{sourceId:'source',name:'不可建立',buyerId:'buyer'}});
  assert.equal(created.statusCode,503);
 }finally{await f.close();}
});

test('已有飞书登录会话刷新资料可补齐头像，供应商不读取内部资料',async()=>{
 const f=await fixture();const restore=mockFeishuDirectory(f.config,[
  {union_id:'union-buyer',name:'飞书姓名',avatar:{avatar_240:'https://example.com/feishu-avatar.png'},status:{is_activated:true}}
 ]);
 try{
  await seedUsers(f.db);const buyer=await login(f.app,'buyer');
  const me=await f.app.inject({url:'/api/auth/me',headers:headers(buyer)});
  assert.equal(me.statusCode,200);assert.equal(me.json().name,'飞书姓名');
  assert.equal(me.json().avatarUrl,'https://example.com/feishu-avatar.png');
  assert.equal((await f.db.query("SELECT avatar_url FROM app_users WHERE id='buyer'")).rows[0].avatar_url,'https://example.com/feishu-avatar.png');
  const supplier=await login(f.app,'supplier');
  const supplierMe=await f.app.inject({url:'/api/auth/me',headers:headers(supplier)});
  assert.equal(supplierMe.json().avatarUrl,null);
 }finally{restore();await f.close();}
});

test('飞书头像只接受安全图片地址，并能使用备用尺寸',()=>{
 assert.equal(feishuAvatarUrl('javascript:alert(1)','http://example.com/a','https://example.com/72.png'),'https://example.com/72.png');
 assert.equal(feishuAvatarUrl('data:image/svg+xml,a','https://user:secret@example.com/a',''),null);
});

test('通讯录临时不可读时保留上次头像，首次没有头像时返回空值',async()=>{
 const f=await fixture();const restore=mockFeishuDirectory(f.config,[{union_id:'union-buyer',name:'采购甲',status:{is_activated:true}}]);
 try{
  await seedUsers(f.db);const buyer=await login(f.app,'buyer');
  const missing=await f.app.inject({url:'/api/auth/me',headers:headers(buyer)});assert.equal(missing.json().avatarUrl,null);
  await f.db.query("UPDATE app_users SET avatar_url='https://example.com/saved-avatar.png' WHERE id='buyer'");
  clearFeishuDirectoryCache();globalThis.fetch=async()=>{throw new Error('controlled-offline');};
  const cached=await f.app.inject({url:'/api/auth/me',headers:headers(buyer)});
  assert.equal(cached.statusCode,200);assert.equal(cached.json().avatarUrl,'https://example.com/saved-avatar.png');
 }finally{restore();await f.close();}
});

test('刷新本人资料直接读取本人，不等待整份通讯录',async()=>{
 const f=await fixture();const originalFetch=globalThis.fetch;
 try{
  await seedUsers(f.db);Object.assign(f.config,{feishuAppId:'profile-only',feishuAppSecret:'controlled-secret'});clearFeishuDirectoryCache();
  globalThis.fetch=async(input:any)=>{
   const url=new URL(String(input));
   if(url.pathname.endsWith('/tenant_access_token/internal'))return Response.json({code:0,tenant_access_token:'controlled-token',expire:7200});
   if(url.pathname==='/open-apis/contact/v3/users/union-buyer'&&url.searchParams.get('user_id_type')==='union_id')return Response.json({code:0,data:{user:{union_id:'union-buyer',name:'本人飞书姓名',status:{is_activated:true},avatar:{avatar_240:'https://example.com/self.png'}}}});
   throw new Error('完整通讯录不可用');
  };
  const buyer=await login(f.app,'buyer'),me=await f.app.inject({url:'/api/auth/me',headers:headers(buyer)});
  assert.equal(me.statusCode,200);assert.equal(me.json().name,'本人飞书姓名');assert.equal(me.json().avatarUrl,'https://example.com/self.png');
 }finally{globalThis.fetch=originalFetch;clearFeishuDirectoryCache();await f.close();}
});
