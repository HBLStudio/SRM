import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomBytes, randomUUID, scrypt as scryptCallback, createHash, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { Config } from './config.js';
import type { Database, Queryable } from './db.js';
import {loginPayloadSchema,passwordChangePayloadSchema} from '../shared/contracts.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';
import {beijingDate,requestContext} from './context.js';
import {getFeishuEmployee,FeishuDirectoryError} from './feishu-directory.js';
const scrypt = promisify(scryptCallback);
export type User = { id:string; username:string; display_name:string; role:'superadmin'|'admin'|'buyer'|'follower'|'unassigned'|'supplier'; union_id:string|null; supplier_id:string|null; must_change_password:boolean; password_hash:string|null; avatar_url?:string|null; is_follower?:boolean; is_buyer?:boolean; all_suppliers?:boolean };
declare module 'fastify' { interface FastifyRequest { user: User|null; rawBody: string } }
export class BusinessError extends Error { constructor(public status:number,message:string){super(message);} }
export function fail(status:number,message:string):never { throw new BusinessError(status,message); }
export const sha = (value:string) => createHash('sha256').update(value).digest('hex');
export async function hashPassword(password:string) {
 const salt=randomBytes(16).toString('hex'); const hash=await scrypt(password,salt,64) as Buffer;
 return `scrypt:${salt}:${hash.toString('hex')}`;
}
const dummyHash = await hashPassword(randomBytes(24).toString('hex'));
export async function verifyPassword(password:string,stored:string|null) {
 const parts=(stored??dummyHash).split(':'); if(parts.length!==3||parts[0]!=='scrypt')return false;
 const actual=await scrypt(password,parts[1],64) as Buffer; const expected=Buffer.from(parts[2],'hex');
 return !!stored && actual.length===expected.length && timingSafeEqual(actual,expected);
}
export function publicUser(user:User) { return {id:user.id,name:user.display_name,username:user.username,role:user.role,supplierId:user.supplier_id,isBuyer:Boolean(user.is_buyer),allSuppliers:Boolean(user.all_suppliers),mustChangePassword:user.must_change_password,avatarUrl:user.role==='supplier'?null:user.avatar_url??null}; }
export function requireUser(req:FastifyRequest) { return req.user ?? fail(401,'请先登录'); }
export function requireInternal(req:FastifyRequest) { const u=requireUser(req);if(u.role==='supplier'||u.role==='follower')fail(403,'此操作需要采购或管理员权限');return u; }
export function requireAdmin(req:FastifyRequest) { const u=requireUser(req);if(u.role!=='admin'&&u.role!=='superadmin')fail(403,'此操作需要管理员权限');return u; }
export function requireSuperAdmin(req:FastifyRequest) { const u=requireUser(req);if(u.role!=='superadmin')fail(403,'此操作需要超级管理员权限');return u; }
export function canManageOrder(user:User,order:{buyer_id?:string|null}) {
 return user.role==='admin'||user.role==='superadmin'||(user.role==='buyer'&&user.id===order.buyer_id);
}
export function canReadOrder(user:User,order:any,includeFollower=true) {
 if(user.role==='supplier')return order.status==='published'&&(Boolean(user.all_suppliers)||user.supplier_id===order.supplier_id);
 if(canManageOrder(user,order))return true;
 return Boolean(includeFollower&&user.union_id&&(user.role==='follower'||user.is_follower)&&order.order_source==='aibj'&&order.source_snapshot?.跟单员飞书统一身份===user.union_id);
}
const previewHost='127.0.0.1:4327';
export function feishuLoginRedirect(req:FastifyRequest,config:Config){
 if(config.env!=='production'||req.headers.host!==previewHost)return config.feishuRedirect;
 const direct=req.socket.remoteAddress==='127.0.0.1'&&!req.headers['x-forwarded-host']&&!req.headers['x-forwarded-proto']&&!req.headers['x-forwarded-for']&&!req.headers.forwarded;
 return config.feishuLocalPreview&&direct?`http://${previewHost}/api/auth/feishu/callback`:'';
}
export function usesSecureCookies(req:FastifyRequest,config:Config) {
 const origin=new URL(config.origin);
 if(origin.protocol!=='https:')return false;
 const forwardedHost=String(req.headers['x-forwarded-host']??'').split(',')[0].trim();
 const forwardedProto=String(req.headers['x-forwarded-proto']??'').split(',')[0].trim().toLowerCase();
 const effectiveHost=forwardedHost||String(req.headers.host??'').trim();
 if(forwardedProto)return effectiveHost===origin.host&&forwardedProto==='https';
 return effectiveHost===origin.host;
}
export async function audit(db:Queryable,actorId:string|null,action:string,orderId:string|null,supplierId:string|null,detail:unknown={}) {
 await db.query('INSERT INTO audit_logs(actor_id,action,order_id,supplier_id,detail,request_id) VALUES($1,$2,$3,$4,$5,$6)',[actorId,action,orderId,supplierId,JSON.stringify(detail),requestContext.getStore()?.requestId??null]);
}
export async function issueSession(db:Queryable,user:User,config:Config,authMethod:'feishu'|'password') {
 const token=randomBytes(32).toString('hex');
 await db.query("INSERT INTO sessions(token_hash,user_id,auth_method,expires_at) VALUES($1,$2,$3,now()+($4 * interval '1 hour'))",[sha(token),user.id,authMethod,config.sessionHours]);
 return token;
}
export async function registerAuth(app:FastifyInstance,db:Database,config:Config) {
 app.decorateRequest('user',null);
 app.addHook('onRequest',async(req,reply)=>{
  const path=req.url.split('?')[0];
  const needsSession=path.startsWith('/api/')&&path!=='/api/health'&&path!=='/api/readyz'&&path!=='/api/auth/options'&&!path.startsWith('/api/integrations/');
  if(needsSession&&req.cookies.session){
   const found=await db.query(`SELECT u.* FROM sessions s JOIN app_users u ON u.id=s.user_id LEFT JOIN suppliers p ON p.id=u.supplier_id
    WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active AND (u.role<>'supplier' OR p.active)
      AND ((u.role='supplier' AND s.auth_method='password') OR (u.role IN ('superadmin','admin','buyer','follower') AND s.auth_method='feishu'))`,[sha(req.cookies.session)]);
   req.user=found.rows[0]??null;
  }
  const protectedPath=/^\/api\/(orders|shipments|changes|suppliers|admin|integration-events|behavior-assessment)(\/|$)/.test(path);
  if(protectedPath&&!req.user)fail(401,'请先登录');
  if(req.user?.must_change_password && protectedPath) fail(403,'请先修改公司分配的初始密码');
  if(['POST','PUT','PATCH','DELETE'].includes(req.method)&&path.startsWith('/api/')&&!path.startsWith('/api/integrations/')){
   const allowedOrigins=new Set([config.origin]);
   if(config.env==='development')for(const origin of ['http://127.0.0.1:4317','http://localhost:4317','http://127.0.0.1:4327','http://localhost:4327'])allowedOrigins.add(origin);
   if(!req.headers.origin||!allowedOrigins.has(req.headers.origin))fail(403,'请求来源不匹配，请从系统页面操作');
  }
  if(path.startsWith('/api/'))reply.header('Cache-Control','no-store');
 });
 app.get('/api/auth/options',async req=>{
  const redirect=feishuLoginRedirect(req,config);
  return {feishuConfigured:!!(config.feishuAppId&&config.feishuAppSecret&&config.feishuRedirect),feishuLocalPreview:!!redirect&&redirect!==config.feishuRedirect,environment:config.env,serverDate:beijingDate(),serverTime:new Date().toISOString()};
 });
 app.get('/api/auth/me',async req=>{
  const user=requireUser(req);
  if(user.role!=='supplier'&&user.union_id&&config.feishuAppId&&config.feishuAppSecret){
   const refreshProfile=async()=>{
    try{
     const profile=await getFeishuEmployee(config,user.union_id!),employee=profile?.active===true?profile:null;
     const avatarUrl=employee?.avatarUrl??user.avatar_url??null;
     if(employee&&(user.display_name!==employee.name||(user.avatar_url??null)!==avatarUrl)){
      await db.query('UPDATE app_users SET display_name=$2,avatar_url=$3 WHERE id=$1',[user.id,employee.name,avatarUrl]);
      user.display_name=employee.name;user.avatar_url=avatarUrl;
     }
    }catch(error){if(!(error instanceof FeishuDirectoryError))throw error;}
   };
   if(user.avatar_url){
    void refreshProfile().catch(()=>{});
   }else{
    await refreshProfile();
   }
  }
  return publicUser(user);
 });
 app.post('/api/auth/login',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async(req,reply)=>{
  const body=loginPayloadSchema.parse(req.body);
  const found=await db.query('SELECT * FROM app_users WHERE username=$1',[body.username]);const u=found.rows[0];
  const passwordValid=await verifyPassword(body.password,u?.password_hash??null);
  if(!u||!u.active||!passwordValid)fail(401,'账号或密码不正确');
  if(u.role!=='supplier')fail(403,'公司内部人员请使用飞书登录');
  if(u.role==='supplier'&&!(await db.query('SELECT 1 FROM suppliers WHERE id=$1 AND active',[u.supplier_id])).rowCount)fail(401,'账号或密码不正确');
  const token=await db.transaction(async c=>{
   await c.query("SELECT pg_advisory_xact_lock_shared(hashtext('authorization-mutations'))");
   const locked=(await c.query('SELECT * FROM app_users WHERE id=$1 FOR UPDATE',[u.id])).rows[0];
   if(!locked?.active||locked.role!=='supplier'||locked.password_hash!==u.password_hash)fail(401,'账号或密码已变更，请重新登录');
   if(!(await c.query('SELECT 1 FROM suppliers WHERE id=$1 AND active',[locked.supplier_id])).rowCount)fail(401,'账号或密码不正确');
   const token=await issueSession(c,locked,config,'password');
   await audit(c,locked.id,AUDIT_ACTIONS.LOGIN,null,locked.supplier_id);
   return token;
  });
  reply.setCookie('session',token,{path:'/',httpOnly:true,sameSite:'lax',secure:usesSecureCookies(req,config),maxAge:config.sessionHours*3600});
  return publicUser(u);
 });
 app.post('/api/auth/logout',async(req,reply)=>{
  if(req.cookies.session)await db.query('DELETE FROM sessions WHERE token_hash=$1',[sha(req.cookies.session)]);
  reply.clearCookie('session',{path:'/'});return {ok:true};
 });
 app.post('/api/auth/password',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'公司内部人员请使用飞书登录');
  const body=passwordChangePayloadSchema.parse(req.body);
  const hashed=await hashPassword(body.newPassword);
  await db.transaction(async client=>{
   await client.query("SELECT pg_advisory_xact_lock_shared(hashtext('authorization-mutations'))");
   const stored=(await client.query('SELECT password_hash,active,must_change_password FROM app_users WHERE id=$1 FOR UPDATE',[u.id])).rows[0];
   const session=(await client.query('SELECT 1 FROM sessions WHERE user_id=$1 AND token_hash=$2 AND expires_at>now()',[u.id,sha(req.cookies.session??'')])).rowCount;
   if(!stored?.active||stored.password_hash!==u.password_hash||!session)fail(401,'登录已失效，请重新登录后操作');
   if(!stored.must_change_password)fail(409,'该账号无需首次修改初始密码');
   if(await verifyPassword(body.newPassword,stored.password_hash))fail(400,'新密码不能与公司分配的初始密码相同');
   await client.query('UPDATE app_users SET password_hash=$2,must_change_password=false WHERE id=$1',[u.id,hashed]);
   await client.query('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2',[u.id,sha(req.cookies.session??'')]);
   await audit(client,u.id,AUDIT_ACTIONS.CHANGE_PASSWORD,null,u.supplier_id);
  });return {ok:true};
 });
}
export async function createUser(db:Queryable,input:{id?:string;username:string;name:string;role:User['role'];password?:string;unionId?:string;supplierId?:string;mustChange?:boolean;allSuppliers?:boolean}) {
 const id=input.id??randomUUID();
 await db.query(`INSERT INTO app_users(id,username,display_name,role,password_hash,union_id,supplier_id,must_change_password,is_follower,all_suppliers) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[id,input.username,input.name,input.role,input.password?await hashPassword(input.password):null,input.unionId??null,input.supplierId??null,input.mustChange??false,input.role==='follower',input.role==='supplier'&&Boolean(input.allSuppliers)]);
 return id;
}
