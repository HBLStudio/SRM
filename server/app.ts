import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {bindEnvironment} from './environment.js';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import {ZodError} from 'zod';
import type {Config} from './config.js';
import type {Database} from './db.js';
import {registerAuth,BusinessError} from './auth.js';
import {registerFeishu} from './feishu.js';
import {registerAdmin} from './admin.js';
import {registerIntegration} from './integration.js';
import {registerOrders} from './orders.js';
import {registerDispatchBatches} from './dispatch-batches.js';
import {registerShipments} from './shipments.js';
import {registerShipmentExceptions} from './shipment-exceptions.js';
import {registerExport} from './export.js';
import {registerChanges} from './changes.js';
import {registerContractNotices} from './contract-notices.js';
import {registerGoods} from './goods.js';
import {registerOutbox} from './outbox.js';
import {registerDeliveryProgress} from './delivery-progress.js';
import {registerBehaviorAssessment} from './behavior-assessment.js';
import {beijingDate,requestContext} from './context.js';
import type {SqlTraceEvent} from './sql-trace.js';

function loadBuildMeta():{version:string;buildHash:string;releasedAt:string|null}{
 try{
  const meta=JSON.parse(readFileSync(new URL('../build-meta.json',import.meta.url),'utf8'));
  return {version:String(meta.version??'0.1.0'),buildHash:String(meta.buildHash??'dev'),releasedAt:meta.releasedAt??null};
 }catch{
  try{
   const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
   return {version:String(pkg.version??'0.1.0'),buildHash:'workspace',releasedAt:null};
  }catch{
   return {version:'0.1.0',buildHash:'workspace',releasedAt:null};
  }
 }
}

const VALID_REQUEST_ID=/^[A-Za-z0-9._-]{8,100}$/;
export {beijingDate} from './context.js';

export type AppLifecycle={isDraining?:()=>boolean};

export async function buildApp(config:Config,db:Database,logStream?:NodeJS.WritableStream,lifecycle?:AppLifecycle) {
 await bindEnvironment(config,db);
 const buildMeta=loadBuildMeta();
 const requestLogging=config.env!=='test'||!!logStream;
 const requests=new WeakMap<object,{traceId:string;started:number;route:string}>();
 const app=Fastify({
  logger:requestLogging?{stream:logStream,serializers:{err(err){return {type:err.name,message:'业务请求处理失败',stack:'[redacted]',code:err.code};}}}:false,
  logController:new Fastify.LogController({disableRequestLogging:true}),
  bodyLimit:1048576,
  trustProxy:false,
  genReqId(req){
   const incoming=req.headers['x-request-id'];
   if(typeof incoming==='string'&&VALID_REQUEST_ID.test(incoming.trim()))return incoming.trim();
   return randomUUID();
  }
 });
 app.addHook('onRequest',(req,_reply,done)=>{
  const requestId=req.id;
  if(!requestLogging){requestContext.run({requestId},done);return;}
  const traceId=randomUUID(),route=req.routeOptions.url??'(未匹配入口)';
  const fields={traceId,requestId,method:req.method,route,buildHash:buildMeta.buildHash};
  requests.set(req,{traceId,route,started:performance.now()});
  req.log.info({event:'http.start',...fields},'请求开始');
  const sqlTrace={sequence:0,write:(event:SqlTraceEvent)=>{
   req.log.info({...fields,...event},'数据库查询追踪');
  }};
  requestContext.run({requestId,sqlTrace},done);
 });
 app.addHook('onResponse',async(req,reply)=>{
  const trace=requests.get(req);
  if(!trace)return;
  req.log.info({event:'http.finish',traceId:trace.traceId,requestId:req.id,method:req.method,route:trace.route,
   buildHash:buildMeta.buildHash,statusCode:reply.statusCode,responseTime:Math.round((performance.now()-trace.started)*100)/100},'请求结束');
 });
 app.removeContentTypeParser('application/json');
 app.addContentTypeParser('application/json',{parseAs:'string'},(req,body,done)=>{req.rawBody=String(body);try{done(null,JSON.parse(String(body)));}catch{const e=new Error('请求格式不正确') as Error & {statusCode:number};e.statusCode=400;done(e);}});
 await app.register(cookie);await app.register(rateLimit,{global:false});
 app.setErrorHandler((error,req,reply)=>{
  reply.header('X-Request-Id',req.id);
  if(error instanceof BusinessError)return reply.code(error.status).send({message:error.message,requestId:req.id});
  if(error instanceof ZodError)return reply.code(400).send({message:'填写内容不完整或格式不正确，请核对数量、日期和必填项目',requestId:req.id});
  const e=error as any;
  if(e.code==='23505')return reply.code(409).send({message:'记录已存在或操作正在处理中，请刷新查看',requestId:req.id});
  if(e.code==='23514')return reply.code(409).send({message:'数量或状态不满足业务校验规则，请刷新后核对',requestId:req.id});
  if(e.statusCode&&e.statusCode<500)return reply.code(e.statusCode).send({message:e.statusCode===429?'操作过于频繁，请稍后再试':'请求格式不正确',requestId:req.id});
  req.log.error({err:error,requestId:req.id},'业务操作失败');
  return reply.code(500).send({message:'操作未完成，请稍后重试',requestId:req.id});
 });
 app.addHook('onSend',async(req,reply)=>{
  reply
   .header('X-Request-Id',req.id)
   .header('X-Content-Type-Options','nosniff')
   .header('Referrer-Policy','same-origin')
   .header('X-Frame-Options','DENY');
 });
 app.addHook('onRequest',async(req,reply)=>{
  const path=req.url.split('?')[0];
  if(lifecycle?.isDraining?.()&&path!=='/api/health'&&path!=='/readyz'&&path!=='/api/readyz'){
   reply.header('Retry-After','1');
   return reply.code(503).send({message:'系统正在切换重启，请稍后重试',requestId:req.id});
  }
 });
 await registerAuth(app,db,config);
 await registerFeishu(app,db,config);
 await registerAdmin(app,db,config);
 await registerIntegration(app,db,config);
 await registerOrders(app,db,config);
 await registerDispatchBatches(app,db,config);
 await registerShipments(app,db,config);
 await registerShipmentExceptions(app,db);
 await registerExport(app,db);
 await registerChanges(app,db);
 await registerContractNotices(app,db,config);
 await registerGoods(app,db);
 await registerOutbox(app,db);
 await registerDeliveryProgress(app,db,config);
 await registerBehaviorAssessment(app,db);
 app.get('/api/health',async()=>{await db.query('SELECT 1');return {ok:true};});
 const readyz=async(req:{log:{warn:(obj:object,msg:string)=>void}},reply:{code:(statusCode:number)=>any})=>{
  if(lifecycle?.isDraining?.())return reply.code(503).send({ok:false,reason:'server_draining'});
  const started=performance.now();
  await db.query('SELECT 1');
  const dbLatencyMs=Math.round((performance.now()-started)*100)/100;
  const pool=db.poolMetrics();
  if(dbLatencyMs>=1000)req.log.warn({event:'readyz.slow',dbLatencyMs,pool},'数据库就绪探针耗时偏高');
  const schemaVersion=await db.currentSchemaVersion();
  return {
   ok:true,
   db:'ok',
   dbLatencyMs,
   pool,
   env:config.env,
   sourceEnv:config.sourceEnv,
   dataScope:config.dataScope,
   version:buildMeta.version,
   buildHash:buildMeta.buildHash,
   releasedAt:buildMeta.releasedAt,
   schemaVersion,
   serverTime:new Date().toISOString(),
   serverDate:beijingDate()
  };
 };
 app.get('/readyz',readyz);
 app.get('/api/readyz',readyz);
 return app;
}
