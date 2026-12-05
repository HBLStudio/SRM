import {mkdir,readFile,writeFile} from 'node:fs/promises';import {randomBytes} from 'node:crypto';import {loadLocalConfig} from './local-config.js';import {bindEnvironment} from '../server/environment.js';import {Database} from '../server/db.js';import {createUser,audit} from '../server/auth.js';import {receiveEvent} from '../server/integration.js';import {demoEvent} from './demo-event.js';
const config=loadLocalConfig();if(config.env==='production'||config.dataScope!=='隔离测试'||config.sourceEnv!=='开发')throw new Error('演示资料仅能用于本地开发隔离库');
const db=new Database(config.databaseUrl);await db.migrate();await bindEnvironment(config,db);
try{
 if((await db.query("SELECT 1 FROM app_users WHERE id='demo-admin'")).rowCount){
  const priorText=await readFile('.local/demo-accounts.json','utf8').catch((error:any)=>error.code==='ENOENT'?'[]':Promise.reject(error));
  const prior=JSON.parse(priorText) as any[];
  const sanitized=prior.map(account=>{
   const {password,unionId,...safe}=account;
   const role=safe.username==='demo-supplier'?'supplier':safe.username==='demo-admin'?'admin':'buyer';
   return {...safe,role,...(role==='supplier'?{password}: {})};
  });
  await writeFile('.local/demo-accounts.json',JSON.stringify(sanitized,null,2));
  const lines=sanitized.map(a=>`| ${a.name} | ${a.username} | ${a.role==='supplier'?a.password:'飞书登录（仅自动化测试）'} |`).join('\n');
  await writeFile('.local/demo-accounts.md',`# 本地演示账号\n\n公司内部演示身份仅供自动化浏览器测试使用，不能通过账号密码登录。供应商演示账号仅用于隔离开发环境。\n\n| 人员 | 账号 | 登录方式 |\n| --- | --- | --- |\n${lines}\n`);
  console.log('演示资料已存在，未重置订单、密码或记录；内部演示账号密码已清理。');
 }
 else{
  const password=()=>randomBytes(12).toString('base64url')+'7a!';
  const accounts=[{username:'demo-admin',name:'周管理员',role:'admin' as const,unionId:'demo-feishu-admin'},{username:'demo-buyer',name:'林采购',role:'buyer' as const,unionId:'demo-feishu-buyer'},{username:'demo-supplier',name:'军盛文员',role:'supplier' as const,password:password(),supplierId:'demo-supplier'}];
  await mkdir('.local',{recursive:true});
  // Save local credentials before the transaction, so a filesystem failure does
  // not leave an inaccessible partial seed. This file is ignored by Git.
  const visibleAccounts=accounts.map(({unionId,...account})=>account);
  await writeFile('.local/demo-accounts.json',JSON.stringify(visibleAccounts,null,2));
  await db.transaction(async c=>{
   for(const a of accounts)await createUser(c,{id:a.username,...a});
   await c.query("INSERT INTO suppliers(id,source_id,name,buyer_id,contact_name,phone) VALUES('demo-supplier','demo-junsheng','军盛饰品（演示）','demo-buyer','陈文员','仅用于演示')");
  });
  for(let i=1;i<=6;i++){
   const e=demoEvent(i);await receiveEvent(db,e,config);
   const o=(await db.query('SELECT id FROM orders WHERE source_id=$1',[e.合同永久编号])).rows[0];
   if(i!==4){await db.query("UPDATE orders SET status='published' WHERE id=$1",[o.id]);await audit(db,'demo-buyer','演示：核对并发布订单',o.id,'demo-supplier');}
  }
  const lines=accounts.map(a=>`| ${a.name} | ${a.username} | ${a.role==='supplier'?a.password:'飞书登录（仅自动化测试）'} |`).join('\n');
  await writeFile('.local/demo-accounts.md',`# 本地演示账号\n\n公司内部演示身份仅供自动化浏览器测试使用，不能通过账号密码登录。供应商演示账号仅用于隔离开发环境。\n\n| 人员 | 账号 | 登录方式 |\n| --- | --- | --- |\n${lines}\n`);
  console.log('6笔隔离演示订单已建立。账号见 .local/demo-accounts.md，请勿外发或提交。');
 }
}finally{await db.close();}
