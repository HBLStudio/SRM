import {requireCurrentActor} from './actor.js';
import {randomUUID} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import type {Database,Queryable} from './db.js';
import type {Config} from './config.js';
import {requireAdmin,requireSuperAdmin,requireUser,createUser,audit,fail,hashPassword} from './auth.js';
import {parseListQuery,readIdempotencyKey,runIdempotent,supplierVisibilityFilter} from './access.js';
import {getFeishuDirectoryUsers,getFeishuEmployee,getFeishuEmployeesByUnionIds,FeishuDirectoryError,type FeishuEmployee} from './feishu-directory.js';
import {createSupplierPayloadSchema,handoverSupplierPayloadSchema,internalAccountPayloadSchema,resetPasswordPayloadSchema,supplierAccountPayloadSchema,updateSupplierPayloadSchema,userActivePayloadSchema} from '../shared/contracts.js';
import {isUnmappedSupplierCode} from './integration.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';
import {personnelSyncStarted} from './aibj-personnel.js';

export async function registerAdmin(app:FastifyInstance,db:Database,config:Config) {
 async function lookupEmployee(unionId:string,force=true){
  try{return await getFeishuEmployee(config,unionId,force);}catch(error){if(error instanceof FeishuDirectoryError)fail(503,error.message);throw error;}
 }
 async function lookupEmployees(unionIds:string[],force=true){
  try{return await getFeishuEmployeesByUnionIds(config,unionIds,force);}catch(error){if(error instanceof FeishuDirectoryError)fail(503,error.message);throw error;}
 }
 async function requireBuyer(c:Queryable,id:string,employees:Map<string,FeishuEmployee|null>){
  const account=(await c.query("SELECT union_id FROM app_users WHERE id=$1 AND active AND (role='buyer' OR is_buyer) FOR UPDATE",[id])).rows[0];
  const employee=account?.union_id?employees.get(account.union_id):null;
  if(!employee||employee.active!==true)fail(400,'请选择已经添加、已启用且仍在职的采购员');
  return employee;
 }
 async function requireHandover(c:Queryable,id:string){
  if((await c.query('SELECT 1 FROM suppliers WHERE buyer_id=$1 LIMIT 1',[id])).rowCount)fail(409,'该采购员仍负责供应商，请先在供应商页面交接负责人，再移除或停用');
 }
 function buyerEmployee(account:{role:string;is_buyer?:boolean;active:boolean;union_id:string|null}|undefined,employees:Map<string,FeishuEmployee|null>){
  if(!account?.active||(account.role!=='buyer'&&!account.is_buyer)||!account.union_id)return undefined;
  const person=employees.get(account.union_id);
  return person?.active===true?person:undefined;
 }
 app.get('/api/admin/users',async req=>{requireAdmin(req);return (await db.query("SELECT id,username,display_name,role,is_buyer,is_follower,supplier_id,active,must_change_password,avatar_url FROM app_users WHERE role='supplier' OR (union_id IS NOT NULL AND union_id NOT LIKE 'demo-feishu-%') ORDER BY created_at")).rows;});
 app.get('/api/admin/buyers',async req=>{
  requireAdmin(req);
  const accounts=(await db.query("SELECT id,union_id FROM app_users WHERE active AND (role='buyer' OR is_buyer) AND union_id IS NOT NULL AND union_id NOT LIKE 'demo-feishu-%'")).rows;
  const employees=await lookupEmployees(accounts.map(a=>a.union_id),true);
  return accounts.flatMap(account=>{const employee=employees.get(account.union_id);return employee?.active===true?[{id:account.id,name:employee.name,avatarUrl:employee.avatarUrl}]:[];}).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
 });
 app.post('/api/admin/internal-accounts',async req=>{
  const actor=requireSuperAdmin(req);const b=internalAccountPayloadSchema.parse(req.body);
  const employee=await lookupEmployee(b.unionId,true);
  if(!employee)fail(404,'该人员不在当前可用的飞书通讯录范围内');
  if(b.role!=='unassigned'&&employee.active!==true)fail(409,'只能给通讯录中状态正常的公司人员分配角色');
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,actor.role==='superadmin'?['superadmin']:['admin','superadmin']);
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`internal-role:${b.unionId}`]);
   const existing=(await c.query('SELECT id,role,is_buyer,is_follower,active FROM app_users WHERE union_id=$1 FOR UPDATE',[b.unionId])).rows[0];
   if(await personnelSyncStarted(c)){
    if(b.role==='buyer')fail(403,'采购员和跟单员请在 AIBJ 维护');
    if(b.role==='unassigned'&&existing&&(existing.is_buyer||existing.is_follower))fail(403,'采购员和跟单员请在 AIBJ 维护');
   }
   if(existing?.role==='superadmin'&&b.role!=='buyer')fail(409,'超级管理员角色不能在此页面调整');
   if(existing?.role==='supplier')fail(409,'此身份已用于供应商账号，不能改为公司内部账号');
   if(existing&&b.role!=='buyer'&&b.role!==existing.role)await requireHandover(c,existing.id);
   if(b.role==='unassigned'){
    if(!existing)fail(404,'该人员尚未获得本系统权限');
    await c.query("UPDATE app_users SET role='unassigned',is_buyer=false,active=false,password_hash=NULL,must_change_password=false WHERE id=$1",[existing.id]);
    await c.query('DELETE FROM sessions WHERE user_id=$1',[existing.id]);
    await audit(c,actor.id,AUDIT_ACTIONS.REVOKE_INTERNAL,null,null,{id:existing.id,name:employee.name});
    return {id:existing.id,role:'unassigned'};
   }
   let id:string;
   let finalRole:string=b.role;
   if(existing){
    id=existing.id;
    if(b.role==='buyer'&&(existing.role==='superadmin'||existing.role==='admin')){
     finalRole=existing.role;
     await c.query('UPDATE app_users SET display_name=$2,is_buyer=true,avatar_url=$3 WHERE id=$1',[id,employee.name,employee.avatarUrl]);
    }else{
     await c.query("UPDATE app_users SET display_name=$2,role=$3,is_buyer=($3='buyer' OR is_buyer),password_hash=NULL,must_change_password=false,active=CASE WHEN role='unassigned' THEN true ELSE active END,avatar_url=$4 WHERE id=$1",[id,employee.name,b.role,employee.avatarUrl]);
     await c.query('DELETE FROM sessions WHERE user_id=$1',[id]);
    }
   }else{
    id=randomUUID();
    await c.query('INSERT INTO app_users(id,username,display_name,role,is_buyer,union_id,active,avatar_url) VALUES($1,$2,$3,$4,$5,$6,true,$7)',[id,'feishu-'+randomUUID(),employee.name,b.role,b.role==='buyer',b.unionId,employee.avatarUrl]);
   }
   await audit(c,actor.id,existing?AUDIT_ACTIONS.UPDATE_INTERNAL_ROLE:AUDIT_ACTIONS.GRANT_INTERNAL,null,null,{id,name:employee.name,role:b.role});
   return {id,role:finalRole,isBuyer:b.role==='buyer'};
  });
 });
 app.delete<{Params:{id:string}}>('/api/admin/buyers/:id',async req=>{
  const actor=requireSuperAdmin(req);
  await db.transaction(async c=>{
   await requireCurrentActor(c,req,actor.role==='superadmin'?['superadmin']:['admin','superadmin']);
   if(await personnelSyncStarted(c))fail(403,'采购员和跟单员请在 AIBJ 维护');
   const target=(await c.query('SELECT id,role,is_buyer,display_name FROM app_users WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
   if(!target||(target.role!=='buyer'&&!target.is_buyer))fail(404,'采购员不存在或已移除');
   await requireHandover(c,target.id);
   if(target.role==='buyer'){
    await c.query("UPDATE app_users SET role='unassigned',is_buyer=false,active=false,password_hash=NULL,must_change_password=false WHERE id=$1",[target.id]);
    await c.query('DELETE FROM sessions WHERE user_id=$1',[target.id]);
   }else{
    await c.query('UPDATE app_users SET is_buyer=false WHERE id=$1',[target.id]);
   }
   await audit(c,actor.id,AUDIT_ACTIONS.REMOVE_BUYER,null,null,{id:target.id,name:target.display_name});
  });return {ok:true};
 });
 app.get('/api/admin/feishu-users',async req=>{
  requireSuperAdmin(req);
  let employees;
  try{employees=await getFeishuDirectoryUsers(config,true);}catch(error){if(error instanceof FeishuDirectoryError)fail(503,error.message);throw error;}
  const assigned=(await db.query("SELECT union_id,role,is_buyer,active FROM app_users WHERE union_id IS NOT NULL AND role<>'supplier'")).rows;
  const byUnion=new Map(assigned.map(row=>[row.union_id,row]));
  return employees.map(employee=>{
   const account=byUnion.get(employee.unionId);
   return {...employee,role:account?.role??null,isBuyer:Boolean(account?.is_buyer||account?.role==='buyer'),accountActive:account?.active??null};
  });
 });
 app.post('/api/admin/supplier-accounts',async req=>{
  const actor=requireAdmin(req);const b=supplierAccountPayloadSchema.parse(req.body);
  const idemKey=readIdempotencyKey(req);
  const preSupplier=(await db.query('SELECT buyer_id FROM suppliers WHERE id=$1',[b.supplierId])).rows[0];
  const candidateIds=[...new Set([b.buyerId,preSupplier?.buyer_id].filter((x):x is string=>typeof x==='string'&&!!x))];
  const preAccounts=candidateIds.length?(await db.query('SELECT union_id FROM app_users WHERE id=ANY($1::text[]) AND union_id IS NOT NULL',[candidateIds])).rows:[];
  const employees=await lookupEmployees(preAccounts.map(a=>a.union_id),true);
  const digestBody=b;
  return db.transaction(async c=>{ await requireCurrentActor(c,req,['superadmin','admin']); return runIdempotent(c,actor.id,'POST:/api/admin/supplier-accounts',idemKey,digestBody,async()=>{
   const supplier=(await c.query('SELECT id,buyer_id FROM suppliers WHERE id=$1 AND active FOR UPDATE',[b.supplierId])).rows[0];
   if(!supplier)fail(400,'请先建立有效供应商档案');
   const accounts=(await c.query('SELECT id,union_id,role,is_buyer,active FROM app_users WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE',[[b.buyerId,supplier.buyer_id].filter(Boolean)])).rows;
   const missingUnions=accounts.map(a=>a.union_id).filter((u):u is string=>typeof u==='string'&&!!u&&!u.startsWith('demo-feishu-')&&!employees.has(u));
   if(missingUnions.length)fail(409,'负责关系刚发生变化，请重新打开页面核实采购员后再保存');
   const employee=buyerEmployee(accounts.find(account=>account.id===b.buyerId),employees);
   if(!employee)fail(400,'请选择已经添加、已启用且仍在职的采购员');
   if(supplier.buyer_id&&supplier.buyer_id!==b.buyerId&&buyerEmployee(accounts.find(account=>account.id===supplier.buyer_id),employees))fail(409,'该供应商已有采购员，请先在供应商页面办理负责人交接');
   await c.query('UPDATE app_users SET display_name=$2,avatar_url=$3 WHERE id=$1',[b.buyerId,employee.name,employee.avatarUrl]);
   if(supplier.buyer_id!==b.buyerId){
    await c.query('UPDATE suppliers SET buyer_id=$2 WHERE id=$1',[supplier.id,b.buyerId]);
    await audit(c,actor.id,AUDIT_ACTIONS.ASSIGN_SUPPLIER_BUYER,null,supplier.id,{from:supplier.buyer_id,to:b.buyerId,toName:employee.name,reason:supplier.buyer_id?'原采购负责人已不在有效采购员名单中':'首次指定采购负责人'});
   }
   const id=await createUser(c,{...b,role:'supplier',mustChange:true});
   await audit(c,actor.id,AUDIT_ACTIONS.CREATE_SUPPLIER_ACCOUNT,null,b.supplierId,{id,name:b.name,buyerId:b.buyerId});return {id};
  }); });
 });
 app.patch<{Params:{id:string}}>('/api/admin/users/:id',async req=>{
  const actor=requireAdmin(req);const b=userActivePayloadSchema.parse(req.body);
  if(actor.id===req.params.id&&!b.active)fail(400,'不能停用当前登录账号');
  await db.transaction(async c=>{
   await requireCurrentActor(c,req,actor.role==='superadmin'?['superadmin']:['admin','superadmin']);
   const target=(await c.query('SELECT id,role,supplier_id,display_name FROM app_users WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!target)fail(404,'账号不存在');
   if((target.role==='buyer'||target.role==='follower')&&await personnelSyncStarted(c))fail(403,'采购员和跟单员请在 AIBJ 维护');
   if(target.role==='superadmin')fail(403,'超级管理员账号不能在此页面停用');
   if(actor.role==='admin'&&target.role!=='supplier')fail(403,'只有超级管理员可以停用公司内部人员');
   if(target.role!=='supplier'&&!b.active)await requireHandover(c,target.id);
   const changed=await c.query('UPDATE app_users SET active=$2 WHERE id=$1 RETURNING id,supplier_id',[req.params.id,b.active]);
   await c.query('DELETE FROM sessions WHERE user_id=$1',[req.params.id]);await audit(c,actor.id,b.active?AUDIT_ACTIONS.ENABLE_ACCOUNT:AUDIT_ACTIONS.DISABLE_ACCOUNT,null,changed.rows[0].supplier_id,{userId:req.params.id,name:target.display_name});
  });return {ok:true};
 });
 app.post<{Params:{id:string}}>('/api/admin/users/:id/reset-password',async req=>{
  const actor=requireAdmin(req);const b=resetPasswordPayloadSchema.parse(req.body);
  const hash=await hashPassword(b.password);await db.transaction(async c=>{
   await requireCurrentActor(c,req,actor.role==='superadmin'?['superadmin']:['admin','superadmin']);
   const changed=await c.query("UPDATE app_users SET password_hash=$2,must_change_password=true WHERE id=$1 AND role='supplier' RETURNING supplier_id,display_name",[req.params.id,hash]);if(!changed.rowCount)fail(404,'供应商账号不存在');
   await c.query('DELETE FROM sessions WHERE user_id=$1',[req.params.id]);await audit(c,actor.id,AUDIT_ACTIONS.RESET_SUPPLIER_PASSWORD,null,changed.rows[0].supplier_id,{userId:req.params.id,name:changed.rows[0].display_name});
  });return {ok:true};
 });
 app.get('/api/suppliers',async req=>{
  const u=requireUser(req);const vis=supplierVisibilityFilter(u,'s');
  return (await db.query(`SELECT s.*,u.display_name AS buyer_name,u.avatar_url AS buyer_avatar_url,
   (u.id IS NOT NULL AND u.active AND (u.role='buyer' OR u.is_buyer) AND u.union_id IS NOT NULL AND u.union_id NOT LIKE 'demo-feishu-%') AS buyer_valid
   FROM suppliers s LEFT JOIN app_users u ON u.id=s.buyer_id WHERE ${vis.clause} ORDER BY s.name`,vis.params)).rows;
 });
 app.post('/api/suppliers',async req=>{
  const actor=requireAdmin(req);const b=createSupplierPayloadSchema.parse(req.body);
  if(isUnmappedSupplierCode(b.sourceId))fail(400,'不能使用未映射临时编号（UNMAPPED:）建立供应商档案，请先在 AIBJ 核定正式编号');
  const idemKey=readIdempotencyKey(req);
  const pre=(await db.query('SELECT union_id FROM app_users WHERE id=$1',[b.buyerId])).rows[0];
  const employees=await lookupEmployees(pre?.union_id?[pre.union_id]:[],true);
  return db.transaction(async c=>{ await requireCurrentActor(c,req,['superadmin','admin']); return runIdempotent(c,actor.id,'POST:/api/suppliers',idemKey,b,async()=>{
   const id=randomUUID();
   const employee=await requireBuyer(c,b.buyerId,employees);
   await c.query('UPDATE app_users SET display_name=$2,avatar_url=$3 WHERE id=$1',[b.buyerId,employee.name,employee.avatarUrl]);
   await c.query('INSERT INTO suppliers(id,source_id,name,buyer_id,contact_name,phone,lead_days) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,b.sourceId,b.name,b.buyerId,b.contactName,b.phone,b.leadDays??null]);
   await audit(c,actor.id,AUDIT_ACTIONS.CREATE_SUPPLIER,null,id,{name:b.name,leadDays:b.leadDays??null});
   return {id};
  }); });
 });
 app.patch<{Params:{id:string}}>('/api/suppliers/:id',async req=>{
  const actor=requireAdmin(req);const b=updateSupplierPayloadSchema.parse(req.body);
  const idemKey=readIdempotencyKey(req);
  return db.transaction(async c=>{ await requireCurrentActor(c,req,['superadmin','admin']); return runIdempotent(c,actor.id,`PATCH:/api/suppliers/${req.params.id}`,idemKey,b,async()=>{
   const s=(await c.query('SELECT * FROM suppliers WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!s)fail(404,'供应商不存在');
   const contactName=b.contactName!==undefined?b.contactName:s.contact_name;
   const phone=b.phone!==undefined?b.phone:s.phone;
   const leadDays=b.leadDays!==undefined?b.leadDays:s.lead_days;
   await c.query('UPDATE suppliers SET contact_name=$2,phone=$3,lead_days=$4 WHERE id=$1',[s.id,contactName,phone,leadDays]);
   await audit(c,actor.id,AUDIT_ACTIONS.UPDATE_SUPPLIER,null,s.id,{name:s.name,leadDays});
   return {ok:true,leadDays};
  }); });
 });
 app.post<{Params:{id:string}}>('/api/suppliers/:id/handover',async req=>{
  const actor=requireAdmin(req);const b=handoverSupplierPayloadSchema.parse(req.body);
  const idemKey=readIdempotencyKey(req);
  const pre=(await db.query('SELECT union_id FROM app_users WHERE id=$1',[b.buyerId])).rows[0];
  const employees=await lookupEmployees(pre?.union_id?[pre.union_id]:[],true);
  return db.transaction(async c=>{ await requireCurrentActor(c,req,['superadmin','admin']); return runIdempotent(c,actor.id,`POST:/api/suppliers/${req.params.id}/handover`,idemKey,b,async()=>{
   const s=(await c.query('SELECT * FROM suppliers WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!s)fail(404,'供应商不存在');
   const employee=await requireBuyer(c,b.buyerId,employees);
   await c.query('UPDATE app_users SET display_name=$2,avatar_url=$3 WHERE id=$1',[b.buyerId,employee.name,employee.avatarUrl]);
   if(s.buyer_id===b.buyerId)return {ok:true};
   const previousBuyer=s.buyer_id?(await c.query<{display_name:string}>('SELECT display_name FROM app_users WHERE id=$1',[s.buyer_id])).rows[0]:null;
   await c.query('UPDATE suppliers SET buyer_id=$2 WHERE id=$1',[s.id,b.buyerId]);
   await audit(c,actor.id,AUDIT_ACTIONS.HANDOVER_BUYER,null,s.id,{from:s.buyer_id,to:b.buyerId,fromName:previousBuyer?.display_name,toName:employee.name,reason:b.reason});
   return {ok:true};
  }); });
 });
 app.get<{Querystring:{action?:string;sort?:string}}>('/api/admin/audit',async(req,reply)=>{
  requireAdmin(req);
  const query=parseListQuery(req.query,200,500);
  const params:unknown[]=[];
  const conditions:string[]=['true'];
  if(query.q){
   params.push(`%${query.q}%`);
   const idx=params.length;
   conditions.push(`(a.action ILIKE $${idx} OR COALESCE(u.display_name,'') ILIKE $${idx} OR COALESCE(o.display_no,'') ILIKE $${idx} OR COALESCE(s.name,'') ILIKE $${idx} OR a.detail::text ILIKE $${idx})`);
  }
  const action=typeof req.query.action==='string'?req.query.action.trim().slice(0,120):'';
  if(action){params.push(action);conditions.push(`strpos(lower(a.action),lower($${params.length}))>0`);}
  const sort=req.query.sort;
  const orderBy=sort==='created_asc'?'a.created_at ASC,a.id ASC':sort==='created_desc'?'a.created_at DESC,a.id DESC':'a.id DESC';
  const where=conditions.join(' AND ');
  const limitIdx=params.length+1,offsetIdx=params.length+2;
  const [totalRes,rowsRes]=await Promise.all([
   db.query<{n:number}>(
    `SELECT count(*)::int AS n FROM audit_logs a LEFT JOIN app_users u ON u.id=a.actor_id LEFT JOIN orders o ON o.id=a.order_id LEFT JOIN suppliers s ON s.id=a.supplier_id WHERE ${where}`,
    params
   ),
   db.query(`SELECT a.id,a.actor_id,a.action,a.order_id,a.supplier_id,a.detail,a.created_at,
    u.display_name AS actor_name,o.display_no AS order_number,s.name AS supplier_name
    FROM audit_logs a
    LEFT JOIN app_users u ON u.id=a.actor_id
    LEFT JOIN orders o ON o.id=a.order_id
    LEFT JOIN suppliers s ON s.id=a.supplier_id
    WHERE ${where}
    ORDER BY ${orderBy} LIMIT $${limitIdx} OFFSET $${offsetIdx}`,[...params,query.limit,query.offset])
  ]);
  const total=totalRes.rows[0]?.n??0;
  reply.header('X-Total-Count',String(total));
  const rows=rowsRes.rows;
  return query.paged?{items:rows,total,page:query.page,pageSize:query.limit}:rows;
 });
}
