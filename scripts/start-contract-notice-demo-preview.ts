import {buildApp} from '../server/app.js';
import {issueSession} from '../server/auth.js';
import {Database} from '../server/db.js';
import {loadLocalConfig} from './local-config.js';

const schema='srm_contract_notice_demo_20261221';
const config={...loadLocalConfig(),port:4329,host:'127.0.0.1',origin:'http://127.0.0.1:4330',feishuRedirect:''};
const db=new Database(config.databaseUrl,schema,1);
const app=await buildApp(config,db);
app.get<{Params:{username:string}}>('/__demo/login/:username',async(request,reply)=>{
 const accounts=new Map([['demo-buyer',{id:'buyer',auth:'feishu' as const}],['demo-supplier',{id:'supplier-user',auth:'password' as const}]]);
 const account=accounts.get(request.params.username);
 if(!account)return reply.code(404).send('演示账号不存在');
 const actor=(await db.query('SELECT * FROM app_users WHERE id=$1 AND active',[account.id])).rows[0];
 if(!actor)return reply.code(404).send('演示账号不可用');
 const token=await db.transaction(client=>issueSession(client,actor,config,account.auth));
 reply.setCookie('session',token,{path:'/',httpOnly:true,sameSite:'lax',secure:false,maxAge:config.sessionHours*3600});
 return reply.redirect(`${config.origin}/changes`);
});
await app.listen({host:config.host,port:config.port});
console.log('隔离合同变更演示接口已启动：http://127.0.0.1:4329');
async function close(){await app.close();await db.close();process.exit(0);}
process.on('SIGINT',close);
process.on('SIGTERM',close);
