import {randomBytes} from 'node:crypto';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {Database} from './db.js';
import type {Config} from './config.js';
import {sha,fail,issueSession,audit,usesSecureCookies,feishuLoginRedirect} from './auth.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';
import {getFeishuEmployee,FeishuDirectoryError,feishuAvatarUrl} from './feishu-directory.js';

function loginStateHash(config:Config,redirect:string,state:string){
 return sha(redirect===config.feishuRedirect?state:`${redirect}:${state}`);
}

export async function registerFeishu(app:FastifyInstance,db:Database,config:Config) {
 app.get('/api/auth/feishu/start',async(req,reply)=>{
  if(!config.feishuAppId||!config.feishuAppSecret||!config.feishuRedirect)fail(503,'飞书登录尚未配置，请联系管理员');
  const redirect=feishuLoginRedirect(req,config);
  if(!redirect)fail(503,'本机飞书登录尚未启用');
  if(config.env==='development'){
   const callbackOrigin=new URL(config.feishuRedirect).origin;
   const forwardedHost=String(req.headers['x-forwarded-host']??'').split(',')[0].trim().toLowerCase();
   const forwardedProtocol=String(req.headers['x-forwarded-proto']??'').split(',')[0].trim().toLowerCase();
   const requestHost=forwardedHost||String(req.headers.host??'').toLowerCase();
   const requestProtocol=forwardedHost&&forwardedProtocol?forwardedProtocol:req.protocol;
   if(`${requestProtocol}://${requestHost}`!==callbackOrigin){
    return reply.redirect(new URL('/api/auth/feishu/start',callbackOrigin).href);
   }
  }
  const state=randomBytes(32).toString('hex');
  await db.query("INSERT INTO oauth_states(state_hash,expires_at) VALUES($1,now()+interval '10 minutes')",[loginStateHash(config,redirect,state)]);
  reply.setCookie('oauth_state',state,{path:'/api/auth/feishu',httpOnly:true,sameSite:'lax',secure:config.env==='production'||usesSecureCookies(req,config),maxAge:600});
  const url=new URL('https://accounts.feishu.cn/open-apis/authen/v1/authorize');url.searchParams.set('client_id',config.feishuAppId);url.searchParams.set('redirect_uri',redirect);url.searchParams.set('response_type','code');url.searchParams.set('state',state);url.searchParams.set('scope','auth:user.id:read');
  return reply.redirect(url.toString());
 });
 app.get('/api/auth/feishu/callback',async(req,reply)=>{
  const q=z.object({state:z.string().min(32).max(100),code:z.string().min(1).max(2000)}).safeParse(req.query);
  if(!q.success||!req.cookies.oauth_state||req.cookies.oauth_state!==q.data.state)fail(400,'登录验证已失效，请重新从登录页进入');
  const redirect=feishuLoginRedirect(req,config);
  if(!redirect)fail(503,'本机飞书登录尚未启用');
  const consumed=await db.query('DELETE FROM oauth_states WHERE state_hash=$1 AND expires_at>now() RETURNING state_hash',[loginStateHash(config,redirect,q.data.state)]);
  reply.clearCookie('oauth_state',{path:'/api/auth/feishu'});if(!consumed.rowCount)fail(400,'登录验证已失效，请重新进入');
  if(!config.feishuAppId||!config.feishuAppSecret)fail(503,'飞书登录尚未配置');
  let tokenResponse:Response,token:any;
  try{
   tokenResponse=await fetch('https://open.feishu.cn/open-apis/authen/v2/oauth/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({grant_type:'authorization_code',client_id:config.feishuAppId,client_secret:config.feishuAppSecret,code:q.data.code,redirect_uri:redirect}),signal:AbortSignal.timeout(10000)});
   token=await tokenResponse.json().catch(()=>null);
  }catch{fail(502,'暂时无法连接飞书登录服务，请稍后重试');}
  if(!tokenResponse.ok||!token?.access_token)fail(502,'飞书登录验证未完成，请重试');
  let identityResponse:Response,identity:any;
  try{
   identityResponse=await fetch('https://open.feishu.cn/open-apis/authen/v1/user_info',{headers:{Authorization:`Bearer ${token.access_token}`},signal:AbortSignal.timeout(10000)});
   identity=await identityResponse.json().catch(()=>null);
  }catch{fail(502,'暂时无法读取飞书身份信息，请稍后重试');}
  const union=identity?.data?.union_id;
  if(!identityResponse.ok||identity?.code!==0||typeof union!=='string'||!union)fail(502,'无法取得飞书统一身份，请检查应用权限');
  let employee;
  try{employee=await getFeishuEmployee(config,union,true);}catch(error){if(error instanceof FeishuDirectoryError)fail(503,error.message);throw error;}
  if(!employee||employee.active!==true)fail(403,'飞书通讯录中的账号未启用或不可见，请联系超级管理员');
  const session=await db.transaction(async c=>{
   await c.query("SELECT pg_advisory_xact_lock_shared(hashtext('authorization-mutations'))");
   const u=(await c.query("SELECT * FROM app_users WHERE union_id=$1 AND active AND role IN ('superadmin','admin','buyer','follower') FOR UPDATE",[union])).rows[0];
   if(!u)fail(403,'此飞书账号尚未获准访问，请联系系统超级管理员');
   await c.query('UPDATE app_users SET display_name=$2,avatar_url=$3 WHERE id=$1',[u.id,employee.name,feishuAvatarUrl(employee.avatarUrl,identity.data?.avatar_url)]);
   const token=await issueSession(c,u,config,'feishu');
   await audit(c,u.id,AUDIT_ACTIONS.FEISHU_LOGIN,null,null);
   return token;
  });
  reply.setCookie('session',session,{path:'/',httpOnly:true,sameSite:'lax',secure:config.env==='production'||usesSecureCookies(req,config),maxAge:config.sessionHours*3600});
  return reply.redirect(redirect!==config.feishuRedirect?'/orders':'/');
 });
}
