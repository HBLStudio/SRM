import {existsSync,writeSync} from 'node:fs';import {fileURLToPath} from 'node:url';
import fastifyStatic from '@fastify/static';import {loadConfig} from './config.js';import {Database} from './db.js';import {buildApp} from './app.js';
import {startAibjOutboxWorker} from './aibj-client.js';
import {startHousekeepingTimer} from './housekeeping.js';

function reportFatal(origin:string,error:unknown):never{
 const name=error instanceof Error?error.name:typeof error;
 const code=typeof (error as {code?:unknown}|null)?.code==='string'?(error as {code:string}).code:undefined;
 try{
  writeSync(2,`${JSON.stringify({timestamp:new Date().toISOString(),scope:'runtime',event:'fatal',origin,pid:process.pid,error:{name,code}})}\n`);
 }catch{}
 process.exit(1);
}
process.on('uncaughtException',(error,origin)=>reportFatal(origin,error));
process.on('unhandledRejection',error=>reportFatal('unhandledRejection',error));

const config=loadConfig(),db=new Database(config.databaseUrl);
if(config.env==='production')await db.assertMigrated();
else await db.migrate();
let shuttingDown=false;
const app=await buildApp(config,db,undefined,{isDraining:()=>shuttingDown});
const stopAibjWorker=startAibjOutboxWorker(db,config);
const stopHousekeeping=startHousekeepingTimer(db);
const dist=fileURLToPath(new URL('../dist/',import.meta.url));
if(existsSync(dist)){
 await app.register(fastifyStatic,{
  root:dist,
  wildcard:false,
  preCompressed:true,
  setHeaders(res,filePath){
   res.header('Vary','Accept-Encoding');
   if(/[\\/]assets[\\/]/.test(filePath))res.header('Cache-Control','public, max-age=31536000, immutable');
   else res.header('Cache-Control','no-cache');
  }
 });
 app.setNotFoundHandler((req,reply)=>{if(req.url.startsWith('/api/')||!['GET','HEAD'].includes(req.method))return reply.code(404).send({message:'未找到此入口',requestId:req.id});reply.header('Cache-Control','no-cache');return reply.sendFile('index.html');});
}
const shutdown=async()=>{
 if(shuttingDown)return;shuttingDown=true;
 let code=0;
 try{await app.close();}catch{console.error('服务请求排空失败');code=1;}
 try{await stopAibjWorker();}catch{console.error('异步任务排空失败');code=1;}
 try{await stopHousekeeping();}catch{console.error('定时清理排空失败');code=1;}
 try{await db.close();}catch{console.error('数据库连接关闭失败');code=1;}
 process.exit(code);
};
process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
// Only the spawning production supervisor owns this IPC channel.
process.on('message',message=>{if(message&&typeof message==='object'&&'type' in message&&message.type==='shutdown')void shutdown();});
if(process.connected)process.on('disconnect',()=>{void shutdown();});
await app.listen({host:config.host,port:config.port});
console.log(`尚达SRM服务已启动：http://${config.host}:${config.port}（${config.env}）`);
