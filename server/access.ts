import type {FastifyRequest} from 'fastify';
import type {Queryable} from './db.js';
import {fail,type User} from './auth.js';
import {digest} from './integration.js';

/**
 * Single authoritative visibility scope predicate for orders, changes, and shipments.
 * Prevents secondary endpoints from drifting or leaking unpublished / cross-tenant data.
 */
export function orderVisibilityFilter(user:User,orderAlias='o',supplierAlias='s',includeFollower=true):{clause:string;params:unknown[]}{
 if(user.role==='admin'||user.role==='superadmin')return {clause:'true',params:[]};
 const followerClause=(index:number)=>`(${orderAlias}.order_source='aibj' AND ${orderAlias}.source_snapshot->>'跟单员飞书统一身份'=$${index})`;
 if(user.role==='buyer')return includeFollower&&user.is_follower&&user.union_id
  ?{clause:`(${supplierAlias}.buyer_id=$1 OR ${followerClause(2)})`,params:[user.id,user.union_id]}
  :{clause:`${supplierAlias}.buyer_id=$1`,params:[user.id]};
 if(user.role==='follower')return includeFollower&&user.union_id?{clause:followerClause(1),params:[user.union_id]}:{clause:'false',params:[]};
 if(user.role!=='supplier')return {clause:'false',params:[]};
 if(user.all_suppliers)return {clause:`${orderAlias}.status='published'`,params:[]};
 return {clause:`${orderAlias}.supplier_id=$1 AND ${orderAlias}.status='published'`,params:[user.supplier_id]};
}

export function supplierVisibilityFilter(user:User,supplierAlias='s'):{clause:string;params:unknown[]}{
 if(user.role==='admin'||user.role==='superadmin')return {clause:'true',params:[]};
 if(user.role==='buyer')return {clause:`${supplierAlias}.buyer_id=$1`,params:[user.id]};
 if(user.role!=='supplier')return {clause:'false',params:[]};
 if(user.all_suppliers)return {clause:'true',params:[]};
 return {clause:`${supplierAlias}.id=$1`,params:[user.supplier_id]};
}

export function readIdempotencyKey(req:FastifyRequest):string|null{
 const raw=req.headers['x-idempotency-key'];
 const key=typeof raw==='string'?raw.trim():'';
 if(!key)return null;
 if(key.length<8||key.length>120||!/^[A-Za-z0-9._:-]+$/.test(key))fail(400,'提交编号格式不正确');
 return key;
}

/**
 * Transactional transport-level idempotency guard for write endpoints.
 * Must be executed inside an open DB transaction.
 */
export async function runIdempotent<T>(
 c:Queryable,
 actorId:string,
 route:string,
 requestKey:string|null,
 payload:unknown,
 fn:()=>Promise<T>
):Promise<T>{
 if(!requestKey)return fn();
 await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`idem:${actorId}:${route}:${requestKey}`]);
 const fingerprint=digest(payload);
 const existing=(await c.query('SELECT request_digest,response_body FROM idempotency_keys WHERE actor_id=$1 AND route=$2 AND request_key=$3',[actorId,route,requestKey])).rows[0];
 if(existing){
  if(existing.request_digest!==fingerprint)fail(409,'相同提交编号对应的提交内容不一致，请刷新页面后重新核对');
  return existing.response_body as T;
 }
 const result=await fn();
 await c.query(
  'INSERT INTO idempotency_keys(actor_id,route,request_key,request_digest,status_code,response_body) VALUES($1,$2,$3,$4,200,$5)',
  [actorId,route,requestKey,fingerprint,JSON.stringify(result)]
 );
 return result;
}

export function parseListQuery(raw:any,defaultLimit:number,maxLimit=500){
 const q=typeof raw?.q==='string'?raw.q.trim().slice(0,120):'';
 const status=typeof raw?.status==='string'?raw.status.trim().slice(0,40):'';
 const supplier=typeof raw?.supplier==='string'?raw.supplier.trim().slice(0,100):'';
 const paged=raw?.paged==='1'||raw?.paged==='true';
 const page=Math.max(1,Math.min(10000,Number.parseInt(String(raw?.page??'1'),10)||1));
 const rawLimit=Number.parseInt(String(raw?.pageSize??raw?.limit??defaultLimit),10);
 const limit=Math.max(1,Math.min(maxLimit,Number.isFinite(rawLimit)&&rawLimit>0?rawLimit:defaultLimit));
 const offset=paged?(page-1)*limit:Math.max(0,Number.parseInt(String(raw?.offset??'0'),10)||0);
 return {q,status,supplier,paged,page,limit,offset};
}
