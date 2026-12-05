import {requireCurrentActor} from './actor.js';
import {randomUUID} from 'node:crypto';
import {Decimal} from 'decimal.js';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {Database} from './db.js';
import {audit,fail,requireInternal,requireUser} from './auth.js';
import {orderVisibilityFilter,parseListQuery,readIdempotencyKey,runIdempotent} from './access.js';
import {loadOrder,changeDto} from './orders.js';
import {proposeChangePayloadSchema,revisionPayloadSchema,settlementPayloadSchema} from '../shared/contracts.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';

export async function registerChanges(app:FastifyInstance,db:Database){
 app.get<{Querystring:{sort?:string}}>('/api/changes',async(req,reply)=>{
  const u=requireUser(req);
  const vis=orderVisibilityFilter(u,'o','s');
  const query=parseListQuery(req.query,200,500);
  const params:unknown[]=[...vis.params];
  const conditions=[vis.clause];
  if(query.q){
   params.push(`%${query.q}%`);
   const idx=params.length;
   conditions.push(`(o.display_no ILIKE $${idx} OR COALESCE(o.execution->>'sku','') ILIKE $${idx} OR COALESCE(s.name,'') ILIKE $${idx} OR c.reason ILIKE $${idx} OR COALESCE(au.display_name,'') ILIKE $${idx})`);
  }
  const states:Record<string,string>={'待处理':"c.status IN ('pending','resuming')",'暂停生产中':"c.kind='cancel' AND c.status='pending'",'待恢复生产':"c.status='resuming'",'已生效':"c.status IN ('accepted','resumed')",'未达成一致':"c.status='rejected'"};
  if(query.status&&query.status!=='全部'){
   if(!states[query.status])fail(400,'变更筛选状态无效');
   conditions.push(`(${states[query.status]})`);
  }
  const sort=req.query.sort;
  const orderBy=sort==='created_asc'?'c.created_at ASC':sort==='created_desc'?'c.created_at DESC':"CASE WHEN c.status IN ('pending','resuming') THEN 0 ELSE 1 END, c.created_at DESC";
  const where=conditions.join(' AND ');
  const limitIdx=params.length+1,offsetIdx=params.length+2;
  const [totalRes,rowsRes]=await Promise.all([
   db.query<{n:number}>(`SELECT count(*)::int AS n FROM order_changes c JOIN orders o ON o.id=c.order_id LEFT JOIN suppliers s ON s.id=o.supplier_id LEFT JOIN app_users au ON au.id=c.actor_id WHERE ${where}`,params),
   db.query(`SELECT c.*,o.display_no AS order_number,o.execution->>'sku' AS sku,o.execution->>'unit' AS unit,
    o.production_state,o.status AS order_status,o.effective_quantity,o.shipped_quantity,
    s.name AS supplier_name,bu.display_name AS buyer_name,au.display_name AS actor_name
    FROM order_changes c
    JOIN orders o ON o.id=c.order_id
    LEFT JOIN suppliers s ON s.id=o.supplier_id
    LEFT JOIN app_users bu ON bu.id=s.buyer_id
    LEFT JOIN app_users au ON au.id=c.actor_id
    WHERE ${where}
    ORDER BY ${orderBy}, c.id
    LIMIT $${limitIdx} OFFSET $${offsetIdx}`,[...params,query.limit,query.offset])
  ]);
  const total=totalRes.rows[0]?.n??0;
  reply.header('X-Total-Count',String(total));
  const rows=rowsRes.rows;
  const items=rows.map(r=>({
   ...changeDto(r),
   orderId:r.order_id,orderNumber:r.order_number,sku:r.sku??'',unit:r.unit??'',
   supplierName:r.supplier_name??'待关联供应商',buyerName:r.buyer_name??'待分配',actorName:r.actor_name??'采购负责人',
   productionState:r.production_state,orderStatus:r.order_status,effectiveQuantity:r.effective_quantity,shippedQuantity:r.shipped_quantity
  }));
  return query.paged?{items,total,page:query.page,pageSize:query.limit}:items;
 });

 app.post<{Params:{id:string}}>('/api/orders/:id/changes',async req=>{
  const u=requireInternal(req);
  const b=proposeChangePayloadSchema.parse(req.body);
  const idemKey=readIdempotencyKey(req);
  return db.transaction(async c=>{ await requireCurrentActor(c,req,undefined); const o=await loadOrder(c,req.params.id,u,true); return runIdempotent(c,u.id,`POST:/api/orders/${req.params.id}/changes`,idemKey,b,async()=>{
   if(o.status!=='published')fail(409,'请先核对并发布订单');
   if((await c.query("SELECT 1 FROM order_changes WHERE order_id=$1 AND status IN ('pending','resuming')",[o.id])).rowCount)fail(409,'请先处理当前待回复事项');
   if(b.kind==='amend'&&new Decimal(b.quantity).lt(o.shipped_quantity))fail(409,'应交总量不能小于已经正式登记的发货量');
   const id=randomUUID();const proposed={...b,revision:1};
   await c.query('INSERT INTO order_changes(id,order_id,kind,before_value,proposed,reason,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,o.id,b.kind,JSON.stringify({quantity:o.effective_quantity,...o.execution}),JSON.stringify(proposed),b.reason,u.id]);
   if(b.kind==='cancel')await c.query("UPDATE orders SET production_state='pause_requested',updated_at=now() WHERE id=$1",[o.id]);
   await audit(c,u.id,b.kind==='cancel'?AUDIT_ACTIONS.PROPOSE_CANCEL:AUDIT_ACTIONS.PROPOSE_AMEND,o.id,o.supplier_id,{changeId:id,reason:b.reason});
   return {id};
  }); });
 });

 for(const action of ['notified','received','settlement','accept','reject','resume-notified','resume-received'] as const){
  app.post<{Params:{id:string}}>(`/api/changes/:id/${action}`,async req=>{
   const u=requireUser(req);const internal=['notified','settlement','resume-notified'].includes(action);
   if(internal)requireInternal(req);else if(u.role!=='supplier')fail(403,'此操作需要供应商本人回复');
   const b=action==='settlement'?settlementPayloadSchema.parse(req.body):['accept','reject'].includes(action)?revisionPayloadSchema.parse(req.body):z.object({}).strict().parse(req.body);
   return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);
    const pointer=(await c.query('SELECT order_id FROM order_changes WHERE id=$1',[req.params.id])).rows[0];if(!pointer)fail(404,'待回复事项不存在');
    const o=await loadOrder(c,pointer.order_id,u,true);const change=(await c.query('SELECT * FROM order_changes WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
    let confirmed:Record<string,unknown>={};
    if(['resume-notified','resume-received'].includes(action)){
     if(change.status!=='resuming')fail(409,'此事项不在恢复生产确认阶段');
     if(action==='resume-notified')await c.query('UPDATE order_changes SET resume_notified_at=coalesce(resume_notified_at,now()),resume_notified_by=coalesce(resume_notified_by,$2) WHERE id=$1',[change.id,u.id]);
     else{
      if(!change.resume_notified_at)fail(409,'请先由采购确认恢复生产并登记已通知');
      await c.query("UPDATE order_changes SET status='resumed',resume_received_at=now(),resume_received_by=$2 WHERE id=$1",[change.id,u.id]);
      await c.query("UPDATE orders SET production_state='normal',updated_at=now() WHERE id=$1",[o.id]);
     }
    }else{
     if(change.status!=='pending')fail(409,'此事项已经处理，请刷新查看');
     if(['accept','reject'].includes(action)&&(b as {revision:number}).revision!==change.proposed.revision)fail(409,'采购已调整方案，请刷新后重新核对');
     if(action==='notified')await c.query('UPDATE order_changes SET notified_at=coalesce(notified_at,now()),notified_by=coalesce(notified_by,$2) WHERE id=$1',[change.id,u.id]);
     if(action==='received')await c.query('UPDATE order_changes SET received_at=coalesce(received_at,now()),received_by=coalesce(received_by,$2) WHERE id=$1',[change.id,u.id]);
     if(action==='settlement'){
      if(change.kind!=='cancel')fail(400,'只有取消事项需要填写最终数量');
      const settlement=b as {cancelQuantity:string;continueQuantity:string};
      if(!new Decimal(settlement.cancelQuantity).plus(settlement.continueQuantity).plus(o.shipped_quantity).eq(o.effective_quantity))fail(409,'最终取消量、继续待交量与最新已发量之和，应等于当前应交总量');
      await c.query('UPDATE order_changes SET proposed=$2 WHERE id=$1',[change.id,JSON.stringify({...change.proposed,...settlement,revision:(change.proposed.revision??1)+1})]);
     }
     if(action==='accept'){
      const revision=(b as {revision?:number}).revision;
      if(revision&&revision!==change.proposed.revision)fail(409,'采购已调整方案，请刷新后重新核对');
      let effective:string;let execution=o.execution;
      if(change.kind==='cancel'){
       const {cancelQuantity,continueQuantity}=change.proposed;
       if(cancelQuantity===undefined||continueQuantity===undefined)fail(409,'请等待采购填写协商后的最终数量');
       if(!new Decimal(cancelQuantity).plus(continueQuantity).plus(o.shipped_quantity).eq(o.effective_quantity))fail(409,'协商期间已发数量发生变化，请采购重新核对最终数量');
       effective=new Decimal(o.shipped_quantity).plus(continueQuantity).toString();
      }else{
       effective=change.proposed.quantity;if(new Decimal(effective).lt(o.shipped_quantity))fail(409,'应交总量不能小于最新已发量，请重新协商');
       execution={...o.execution,dueDate:change.proposed.dueDate,requirements:change.proposed.requirements,...(change.proposed.specification!==undefined?{specification:change.proposed.specification}:{})};
      }
      await c.query("UPDATE orders SET effective_quantity=$2,execution=$3,production_state='normal',updated_at=now() WHERE id=$1",[o.id,effective,JSON.stringify(execution)]);
      await c.query("UPDATE order_changes SET status='accepted',resolved_at=now(),resolved_by=$2 WHERE id=$1",[change.id,u.id]);
      confirmed={previousEffectiveQuantity:o.effective_quantity,effectiveQuantity:effective,previousDueDate:o.execution?.dueDate??null,dueDate:execution?.dueDate??null};
     }
     if(action==='reject'){
      await c.query('UPDATE order_changes SET status=$2,resolved_at=now(),resolved_by=$3 WHERE id=$1',[change.id,change.kind==='cancel'?'resuming':'rejected',u.id]);
      if(change.kind==='cancel')await c.query("UPDATE orders SET production_state='resume_requested',updated_at=now() WHERE id=$1",[o.id]);
     }
    }
    const names={
     'notified':AUDIT_ACTIONS.MARK_NOTIFIED,
     'received':AUDIT_ACTIONS.MARK_RECEIVED,
     'settlement':AUDIT_ACTIONS.SET_CANCEL_SETTLEMENT,
     'accept':AUDIT_ACTIONS.ACCEPT_CHANGE,
     'reject':AUDIT_ACTIONS.REJECT_CHANGE,
     'resume-notified':AUDIT_ACTIONS.RESUME_NOTIFIED,
     'resume-received':AUDIT_ACTIONS.RESUME_RECEIVED
    };
    await audit(c,u.id,names[action],o.id,o.supplier_id,{changeId:change.id,...confirmed});return {ok:true};
   });
  });
 }
}
