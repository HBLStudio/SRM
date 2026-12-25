import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,headers} from './helpers.js';
import {buildApp} from '../server/app.js';
import {seedUsers} from './fixtures.js';
import {issueSession} from '../server/auth.js';
import {clearFeishuDirectoryCache} from '../server/feishu-directory.js';

test('同一业务数据库不能切换成其他运行环境或正式资料范围',async()=>{
 const f=await fixture();try{await assert.rejects(()=>buildApp({...f.config,env:'production',sourceEnv:'正式',dataScope:'正式业务'},f.db),/数据库.*环境/);}finally{await f.close();}
});

test('开发环境接受指定公网和本机来源并拒绝其他来源',async()=>{
 const f=await fixture();try{
  Object.assign(f.config,{env:'development',origin:'https://beta.u622068.nyat.app:53017'});
  const local=await f.app.inject({method:'POST',url:'/api/auth/logout',headers:{origin:'http://127.0.0.1:4317'}});
  const external=await f.app.inject({method:'POST',url:'/api/auth/logout',headers:{origin:f.config.origin}});
  const untrusted=await f.app.inject({method:'POST',url:'/api/auth/logout',headers:{origin:'https://untrusted.example'}});
  assert.equal(local.statusCode,200);assert.equal(external.statusCode,200);assert.equal(untrusted.statusCode,403);
 }finally{await f.close();}
});

test('飞书授权使用公网回调并只为HTTPS公网设置安全状态Cookie',async()=>{
 const f=await fixture();try{
  Object.assign(f.config,{origin:'https://beta.u622068.nyat.app:53017',feishuAppId:'test-app',feishuAppSecret:'test-secret',feishuRedirect:'https://beta.u622068.nyat.app:53017/api/auth/feishu/callback'});
  const external=await f.app.inject({url:'/api/auth/feishu/start',headers:{host:'127.0.0.1:4318','x-forwarded-host':'beta.u622068.nyat.app:53017','x-forwarded-proto':'https'}});
  const authorization=new URL(external.headers.location!);
  assert.equal(external.statusCode,302);assert.equal(authorization.searchParams.get('redirect_uri'),f.config.feishuRedirect);
  assert.ok(external.headers['set-cookie']?.includes('Secure'));
  Object.assign(f.config,{env:'development'});
  const local=await f.app.inject({url:'/api/auth/feishu/start',headers:{host:'127.0.0.1:4318','x-forwarded-host':'127.0.0.1:4317','x-forwarded-proto':'http'}});
  assert.equal(local.headers.location,'https://beta.u622068.nyat.app:53017/api/auth/feishu/start');assert.equal(local.headers['set-cookie'],undefined);
 }finally{await f.close();}
});

test('正式服务须单独启用本机预览，公网飞书登录地址不变',async()=>{
 const fixtureData=await fixture();
 const {config,app}=fixtureData;
 const publicOrigin='https://beta.u622068.nyat.app:53017';
 const local={headers:{host:'127.0.0.1:4327'},remoteAddress:'127.0.0.1'};
 try{
  Object.assign(config,{env:'production',origin:publicOrigin,feishuAppId:'test-app',feishuAppSecret:'test-secret',feishuRedirect:`${publicOrigin}/api/auth/feishu/callback`,feishuLocalPreview:false});
  assert.equal((await app.inject({...local,url:'/api/auth/options'})).json().feishuLocalPreview,false);
  assert.equal((await app.inject({...local,url:'/api/auth/feishu/start'})).statusCode,503);
  config.feishuLocalPreview=true;
  assert.equal((await app.inject({...local,url:'/api/auth/options'})).json().feishuLocalPreview,true);
  const external=await app.inject({url:'/api/auth/feishu/start',headers:{host:new URL(publicOrigin).host}});
  assert.equal(new URL(external.headers.location!).searchParams.get('redirect_uri'),config.feishuRedirect);
  assert.equal(external.cookies[0].secure,true);
 }finally{await fixtureData.close();}
});

for(const mode of ['development','production'] as const)test(`本机预览使用本机飞书回调，仅登录预先授权内部人员且状态一次性使用（${mode}）`,async()=>{
 const f=await fixture();const originalFetch=globalThis.fetch;
 const origin='http://127.0.0.1:4327';const callback=`${origin}/api/auth/feishu/callback`;
 const production=mode==='production';
 const site=production?'https://beta.u622068.nyat.app:53017':origin;
 try{await seedUsers(f.db);Object.assign(f.config,{env:mode,origin:site,feishuAppId:'test-app',feishuAppSecret:'test-secret',feishuRedirect:`${site}/api/auth/feishu/callback`,feishuLocalPreview:production});
 if(!production)for(const host of ['localhost:4318','localhost:4327','127.0.0.1:4318']){
  const preview=await f.app.inject({url:'/api/auth/feishu/start',headers:{host}});
  assert.equal(preview.statusCode,302);
  assert.equal(preview.headers.location,`${origin}/api/auth/feishu/start`);
  assert.equal(preview.headers['set-cookie'],undefined);
 }
 const local={host:'127.0.0.1:4327'};
 const start=await f.app.inject({url:'/api/auth/feishu/start',headers:local,remoteAddress:'127.0.0.1'});
 assert.equal(start.statusCode,302);const authorization=new URL(start.headers.location!);assert.equal(authorization.searchParams.get('redirect_uri'),callback);
 const state=authorization.searchParams.get('state')!;const cookie=start.cookies.find(c=>c.name==='oauth_state')!;assert.equal(Boolean(cookie.secure),production);
 clearFeishuDirectoryCache();const requests:string[]=[];globalThis.fetch=async(input:any,init)=>{const url=new URL(String(input));requests.push(url.href);if(url.pathname.endsWith('/oauth/token')){assert.equal(JSON.parse(String(init?.body)).redirect_uri,callback);return Response.json({access_token:'controlled-test-token'});}if(url.pathname.endsWith('/user_info'))return Response.json({code:0,data:{union_id:'union-buyer'}});if(url.pathname.endsWith('/tenant_access_token/internal'))return Response.json({code:0,tenant_access_token:'test-tenant-token',expire:7200});if(url.pathname.startsWith('/open-apis/contact/v3/users/'))return Response.json({code:0,data:{user:{union_id:'union-buyer',name:'采购甲',status:{is_activated:true,is_resigned:false,is_frozen:false}}}});throw new Error('Unexpected Feishu request');};
 const url='/api/auth/feishu/callback?state='+state+'&code=test-code';
 const missingState=await f.app.inject({url,headers:local,remoteAddress:'127.0.0.1'});assert.equal(missingState.statusCode,400);assert.equal(requests.length,0);
 const completion={url,remoteAddress:'127.0.0.1',headers:{...local,cookie:'oauth_state='+cookie.value}};
 const result=await f.app.inject(completion);
 assert.equal(result.statusCode,302);assert.equal(result.headers.location,production?'/orders':'/');
 assert.ok(result.cookies.some(entry=>entry.name==='session'&&entry.httpOnly&&Boolean(entry.secure)===production));
 const completedRequests=requests.length;assert.ok(completedRequests>2);
 const replay=await f.app.inject(completion);assert.equal(replay.statusCode,400);assert.equal(requests.length,completedRequests);
 }finally{globalThis.fetch=originalFetch;await f.close();}
});

test('飞书通讯录停用人员不能建立内部会话',async()=>{
 const f=await fixture();const originalFetch=globalThis.fetch;
 try{
  await seedUsers(f.db);Object.assign(f.config,{feishuAppId:'inactive-test-app',feishuAppSecret:'test-secret',feishuRedirect:'http://127.0.0.1:4317/api/auth/feishu/callback'});
  const start=await f.app.inject({url:'/api/auth/feishu/start'});const state=new URL(start.headers.location!).searchParams.get('state')!;const cookie=start.cookies.find(c=>c.name==='oauth_state')!;
  clearFeishuDirectoryCache();globalThis.fetch=async(input:any)=>{const url=new URL(String(input));if(url.pathname.endsWith('/oauth/token'))return Response.json({access_token:'controlled-test-token'});if(url.pathname.endsWith('/user_info'))return Response.json({code:0,data:{union_id:'union-buyer'}});if(url.pathname.endsWith('/tenant_access_token/internal'))return Response.json({code:0,tenant_access_token:'test-tenant-token',expire:7200});if(url.pathname.startsWith('/open-apis/contact/v3/users/'))return Response.json({code:0,data:{user:{union_id:'union-buyer',name:'采购甲',status:{is_activated:false,is_resigned:true,is_frozen:false}}}});throw new Error('Unexpected Feishu request');};
  const response=await f.app.inject({url:`/api/auth/feishu/callback?state=${state}&code=test-code`,headers:{cookie:'oauth_state='+cookie.value}});
  assert.equal(response.statusCode,403);assert.equal(response.cookies.some(c=>c.name==='session'),false);
 }finally{globalThis.fetch=originalFetch;clearFeishuDirectoryCache();await f.close();}
});

test('内部密码会话不能访问系统，飞书会话可以访问',async()=>{
 const f=await fixture();try{
  await seedUsers(f.db);const buyer=(await f.db.query("SELECT * FROM app_users WHERE id='buyer'")).rows[0];
  const oldPasswordSession=await issueSession(f.db,buyer,f.config,'password');
  const denied=await f.app.inject({url:'/api/auth/me',headers:headers(`session=${oldPasswordSession}`)});assert.equal(denied.statusCode,401);
  const feishuSession=await issueSession(f.db,buyer,f.config,'feishu');
  const allowed=await f.app.inject({url:'/api/auth/me',headers:headers(`session=${feishuSession}`)});assert.equal(allowed.statusCode,200);
 }finally{await f.close();}
});
