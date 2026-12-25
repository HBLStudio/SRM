import {test} from 'node:test';import assert from 'node:assert/strict';import {fixture,headers} from './helpers.js';import {seedUsers,login,seedLegacyCancellation} from './fixtures.js';import {event,signed,digest} from './events.js';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
test('强制改密不允许沿用原密码，已被管理员重置的旧请求不能覆盖新密码',async()=>{
 const f=await fixture();try{await seedUsers(f.db);await f.db.query("UPDATE app_users SET must_change_password=true WHERE id='supplier-user'");const supplier=await login(f.app,'supplier'),admin=await login(f.app,'admin');
 assert.equal((await f.app.inject({method:'POST',url:'/api/auth/password',headers:headers(supplier),payload:{newPassword:'Test-password-123'}})).statusCode,400);
 }finally{await f.close();}
});
test('管理员在旧改密请求写入前完成重置，旧请求必须失效',async()=>{
 const f=await fixture();let release!:()=>void;const resume=new Promise<void>(r=>release=r);let signal!:()=>void;const reached=new Promise<void>(r=>signal=r);
 try{await seedUsers(f.db);await f.db.query("UPDATE app_users SET must_change_password=true WHERE id='supplier-user'");const supplier=await login(f.app,'supplier'),admin=await login(f.app,'admin');const transaction=f.db.transaction.bind(f.db);let first=true;
 f.db.transaction=async(fn:any)=>{if(first){first=false;signal();await resume;}return transaction(fn);};
 const changing=f.app.inject({method:'POST',url:'/api/auth/password',headers:headers(supplier),payload:{newPassword:'User-choice-password-456'}}).then(r=>r);
 await reached;const reset=await f.app.inject({method:'POST',url:'/api/admin/users/supplier-user/reset-password',headers:headers(admin),payload:{password:'Admin-reset-password-789'}});assert.equal(reset.statusCode,200);release();assert.equal((await changing).statusCode,401);
 const loginReset=await f.app.inject({method:'POST',url:'/api/auth/login',headers:headers(),payload:{username:'supplier',password:'Admin-reset-password-789'}});assert.equal(loginReset.statusCode,200);assert.equal(loginReset.json().mustChangePassword,true);
 }finally{release?.();await f.close();}
});
test('旧页面不能拒绝采购刚更新的取消方案，来源差异使用来源自己的单位',async()=>{
 const f=await fixture();try{await seedUsers(f.db);const buyer=await login(f.app,'buyer'),supplier=await login(f.app,'supplier');const e=event();await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,e),payload:e});const id=(await f.db.query('SELECT id FROM orders')).rows[0].id;await f.app.inject({method:'POST',url:`/api/orders/${id}/publish`,headers:headers(buyer),payload:{purchaseNo:'PO-REVIEW-FIX-001'}});
 const change=await seedLegacyCancellation(f.db,id,'buyer','历史取消协商');await f.app.inject({method:'POST',url:`/api/changes/${change.id}/settlement`,headers:headers(buyer),payload:{cancelQuantity:'20',continueQuantity:'80'}});
 assert.equal((await f.app.inject({method:'POST',url:`/api/changes/${change.id}/reject`,headers:headers(supplier),payload:{revision:1}})).statusCode,409);
 const newer=event('units-event',2,'10');newer.合同快照.数量单位={状态:'有值',值:'盒'};newer.合同快照.生产要求={状态:'有值',值:'每盒10件'};newer.内容摘要=digest(newer.合同快照);await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,newer),payload:newer});
 const d=(await f.app.inject({url:`/api/orders/${id}`,headers:headers(buyer)})).json();assert.equal(d.sourceUnit,'盒');assert.ok(d.sourceDifferences.some((x:any)=>x.label==='生产要求'&&x.source==='每盒10件'));const s=(await f.app.inject({url:`/api/orders/${id}`,headers:headers(supplier)})).json();assert.equal(s.sourceDifferences,undefined);
 }finally{await f.close();}
});
test('本地初始化忽略终端继承的其他数据库地址，并拒绝迁移校验不一致的本项目库',async()=>{
 if(process.platform!=='win32')return;
 let result:any;
 try{result=await promisify(execFile)('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/setup-local.ps1'],{env:{...process.env,DATABASE_URL:'postgresql://invalid:invalid@127.0.0.1:9/never-touch'},timeout:20000});}
 catch(error:any){result={stdout:error.stdout??'',stderr:error.stderr??'',error};}
 const output=`${result.stdout}\n${result.stderr}`;
 assert.match(output,/db:migrate/);assert.doesNotMatch(output,/never-touch|127\.0\.0\.1:9|ECONNREFUSED/);
 if(result.error)assert.match(output,/已执行的迁移文件内容发生变化：026_contract_notice_proxy_confirmation/);
 else assert.match(result.stdout,/独立业务数据库已就绪/);
});
