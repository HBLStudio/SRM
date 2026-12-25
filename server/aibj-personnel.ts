import {randomUUID} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import {audit,fail} from './auth.js';
import type {Config} from './config.js';
import type {Database,Queryable} from './db.js';
import {getFeishuEmployeesByUnionIds} from './feishu-directory.js';
import {digest,verifySignature} from './integration.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';

const SNAPSHOT_KEY='aibj_personnel_snapshot';
let personnelSyncTail=Promise.resolve();

function enqueuePersonnelSync<T>(task:()=>Promise<T>):Promise<T>{
 const run=personnelSyncTail.then(task);
 personnelSyncTail=run.then(()=>undefined,()=>undefined);
 return run;
}

const personnelEvent=z.object({
 协议版本:z.literal(1), 事件编号:z.string().uuid(), 来源系统:z.literal('AIBJ'),
 运行环境:z.enum(['开发','测试','正式']), 数据范围:z.enum(['隔离测试','正式业务']),
 同步序号:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
 人员名单:z.array(z.object({
  飞书统一身份:z.string().regex(/^on_[A-Za-z0-9_-]+$/).max(200),
  姓名:z.string().trim().min(1).max(100), 采购员:z.boolean(), 跟单员:z.boolean(),
 }).strict().refine(person=>person.采购员||person.跟单员)).max(5000),
}).strict();

export async function personnelSyncStarted(db:Queryable){
 return Boolean((await db.query('SELECT 1 FROM app_metadata WHERE key=$1',[SNAPSHOT_KEY])).rowCount);
}

export async function backfillMissingFeishuAvatars(db:Queryable,config:Config,unionIds?:string[]){
 if(!config.feishuAppId||!config.feishuAppSecret)return 0;
 const missing=unionIds?.length
  ?(await db.query<{union_id:string}>("SELECT union_id FROM app_users WHERE role<>'supplier' AND union_id=ANY($1::text[]) AND union_id NOT LIKE 'demo-feishu-%' AND avatar_url IS NULL",[unionIds])).rows
  :(await db.query<{union_id:string}>("SELECT union_id FROM app_users WHERE role<>'supplier' AND union_id IS NOT NULL AND union_id NOT LIKE 'demo-feishu-%' AND avatar_url IS NULL")).rows;
 const ids=missing.map(row=>row.union_id);
 if(!ids.length)return 0;
 try{
  const employees=await getFeishuEmployeesByUnionIds(config,ids,false);
  let updated=0;
  for(const [unionId,employee] of employees){
   if(!employee?.avatarUrl)continue;
   const result=await db.query("UPDATE app_users SET avatar_url=$2 WHERE role<>'supplier' AND union_id=$1 AND avatar_url IS DISTINCT FROM $2",[unionId,employee.avatarUrl]);
   updated+=result.rowCount??0;
  }
  return updated;
 }catch{
  return 0;
 }
}

export function registerPersonnelSync(app:FastifyInstance,db:Database,config:Config){
 app.post('/api/integrations/aibj/personnel-snapshots',async req=>{
  const eventId=(req.body as {事件编号?:unknown}|null)?.事件编号;
  verifySignature(req,config,typeof eventId==='string'?eventId:'');
  const event=personnelEvent.parse(req.body);
  if(event.运行环境!==config.sourceEnv||event.数据范围!==config.dataScope)fail(403,'推送环境或资料范围不匹配');
  const ids=event.人员名单.map(person=>person.飞书统一身份);
  if(new Set(ids).size!==ids.length)fail(400,'人员名单包含重复的飞书身份');
  const rosterDigest=digest(event.人员名单);
  const result=await enqueuePersonnelSync(()=>db.transaction(async client=>{
   await client.query("SELECT pg_advisory_xact_lock(hashtext('authorization-mutations'))");
   const current=(await client.query<{version:number;digest:string}>(
    `SELECT (value::jsonb->>'version')::bigint::float8 AS version,value::jsonb->>'digest' AS digest FROM app_metadata WHERE key=$1`,[SNAPSHOT_KEY])).rows[0];
   if(current&&event.同步序号<current.version)return {同步序号:event.同步序号,接收结果:'旧版本已忽略'};
   if(current&&event.同步序号===current.version&&rosterDigest!==current.digest)fail(409,'同一人员名单版本包含不同内容');
   if(!current||rosterDigest!==current.digest){
    if((await client.query("SELECT 1 FROM app_users WHERE role='supplier' AND union_id=ANY($1::text[]) LIMIT 1",[ids])).rowCount)fail(409,'人员名单包含已占用的供应商身份');
    const roster=event.人员名单.map(person=>({id:randomUUID(),identity:person.飞书统一身份,name:person.姓名,buyer:person.采购员,follower:person.跟单员}));
    const changed=await client.query<{id:string}>(`INSERT INTO app_users(id,username,display_name,role,union_id,active,is_buyer,is_follower)
     SELECT id,'feishu-'||id,name,CASE WHEN buyer THEN 'buyer' ELSE 'follower' END,identity,true,buyer,follower
     FROM jsonb_to_recordset($1::jsonb) AS person(id text,identity text,name text,buyer boolean,follower boolean)
     ON CONFLICT (union_id) DO UPDATE SET display_name=excluded.display_name,
      role=CASE WHEN app_users.role IN ('admin','superadmin') THEN app_users.role ELSE excluded.role END,
      active=CASE WHEN app_users.role IN ('admin','superadmin') THEN app_users.active ELSE true END,
      is_buyer=excluded.is_buyer,is_follower=excluded.is_follower
     WHERE (app_users.is_buyer,app_users.is_follower,app_users.display_name) IS DISTINCT FROM (excluded.is_buyer,excluded.is_follower,excluded.display_name)
      OR (app_users.role NOT IN ('admin','superadmin') AND NOT app_users.active)
     RETURNING id`,[JSON.stringify(roster)]);
    const revoked=await client.query<{id:string}>(`UPDATE app_users SET is_buyer=false,is_follower=false,
     active=CASE WHEN role IN ('buyer','follower') THEN false ELSE active END,
     role=CASE WHEN role IN ('buyer','follower') THEN 'unassigned' ELSE role END
     WHERE role<>'supplier' AND (is_buyer OR is_follower) AND (union_id IS NULL OR NOT (union_id=ANY($1::text[]))) RETURNING id`,[ids]);
    const affected=[...changed.rows,...revoked.rows].map(person=>person.id);
    if(affected.length)await client.query('DELETE FROM sessions WHERE user_id=ANY($1::text[]) AND user_id IN (SELECT id FROM app_users WHERE role NOT IN (\'admin\',\'superadmin\'))',[affected]);
    await audit(client,null,AUDIT_ACTIONS.SYNC_AIBJ_PERSONNEL,null,null,{count:ids.length,changedCount:changed.rowCount,revokedCount:revoked.rowCount});
   }
   if(!current||event.同步序号>current.version)await client.query('INSERT INTO app_metadata(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
    [SNAPSHOT_KEY,JSON.stringify({version:event.同步序号,digest:rosterDigest})]);
   return {同步序号:event.同步序号,接收结果:'已接收'};
  }));
  if(result.接收结果==='已接收')await backfillMissingFeishuAvatars(db,config,ids);
  return result;
 });
}
