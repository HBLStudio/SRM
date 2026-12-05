import {randomUUID} from 'node:crypto';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {loadLocalConfig} from './local-config.js';
import {Database} from '../server/db.js';
import {buildApp} from '../server/app.js';
import {startAibjOutboxWorker} from '../server/aibj-client.js';

const base=loadLocalConfig();
const source=new URL(base.aibjBaseUrl);
const port=Number(process.env.SRM_ISOLATED_PORT??4338);
if(source.protocol!=='http:'||!['127.0.0.1','localhost'].includes(source.hostname)||!source.port||source.port==='8791'||source.username||source.password||source.pathname!=='/'||source.search||source.hash){
 throw new Error('AIBJ 必须使用独立的本机隔离服务地址');
}
if(!Number.isInteger(port)||port<1024||port>65535||port===Number(source.port)||[4317,4318,4327,4328].includes(port))throw new Error('供应商系统需要独立联调端口');
if(!base.pushKeyId.startsWith('isolated-'))throw new Error('请设置独立联调密钥编号（以 isolated- 开头）及密钥');

const scope=`test_aibj_${randomUUID().replaceAll('-','')}`;
const root=new Database(base.databaseUrl);
const db=new Database(base.databaseUrl,scope);
const tempRoot=realpathSync(tmpdir());
const attachmentDir=mkdtempSync(path.join(tempRoot,'srm-aibj-'));
let app:Awaited<ReturnType<typeof buildApp>>|undefined;
let stopWorker:(()=>void)|undefined;
try{
 await root.query(`CREATE SCHEMA ${scope}`);
 await db.migrate();
 const config={...base,env:'test' as const,origin:`http://127.0.0.1:${port}`,attachmentDir,feishuAppId:'',feishuAppSecret:'',feishuRedirect:''};
 app=await buildApp(config,db);
 await app.listen({host:'127.0.0.1',port});
 stopWorker=startAibjOutboxWorker(db,config,1000);
 console.log(`隔离联调已启动：http://127.0.0.1:${port}；测试区 ${scope}`);
 await new Promise<void>(resolve=>{
  process.once('SIGINT',resolve);
  process.once('SIGTERM',resolve);
  process.on('message',message=>{if(message==='shutdown')resolve();});
 });
}finally{
 stopWorker?.();
 await app?.close();
 await db.close();
 await root.query(`DROP SCHEMA IF EXISTS ${scope} CASCADE`);
 await root.close();
 const resolved=realpathSync(attachmentDir);
 if(path.dirname(resolved)===tempRoot&&path.basename(resolved).startsWith('srm-aibj-'))rmSync(resolved,{recursive:true,force:true});
 if(process.connected)process.disconnect?.();
}
