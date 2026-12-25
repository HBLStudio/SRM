import {createHash} from 'node:crypto';
import {rm} from 'node:fs/promises';
import {requireCurrentActor} from './actor.js';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {Config} from './config.js';
import type {Database,Queryable} from './db.js';
import {audit,canManageOrder,canReadOrder,fail,requireAdmin,requireInternal,requireUser,type User} from './auth.js';
import {orderVisibilityFilter,readIdempotencyKey,runIdempotent} from './access.js';
import {attachmentKey,sourceWarnings,fieldText,isUnmappedSupplierCode,loadVerifiedAttachmentKeys,sameSourceBusinessContent,type Snapshot} from './integration.js';
import {readVerifiedAttachmentFile,reconcileOrderFromAibj,syncOrderAttachments} from './aibj-client.js';
import {adoptSourceDetails,attachmentUrl,sourceConflictDifferences,sourcePictureGroups} from './source-order-details.js';
import {createOrderPayloadSchema,publishBatchPayloadSchema,publishOrderPayloadSchema,updateOrderPayloadSchema,uploadOrderImagePayloadSchema} from '../shared/contracts.js';
import {createSupplierDispatchBatches} from './dispatch-batches.js';
import {loadOrderShipmentExceptions} from './shipment-exceptions.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';
import type {OrderNotification,OrderNotifications,ReplyKind} from '../shared/order-notifications.js';
import {ORDER_IMPORT_BYTES} from '../shared/order-import.js';
import {PURCHASE_NO_BACKFILL_BYTES,PURCHASE_NO_BACKFILL_LIMIT} from '../shared/purchase-no-backfill.js';
import {orderImportTemplate,readOrderImportWorkbook} from './order-import-template.js';
import {commitPurchaseNoBackfill,readPurchaseNoBackfillWorkbook,reviewPurchaseNoBackfill} from './purchase-no-backfill.js';
import {beijingDate,requestContext} from './context.js';
import {contractTypeFromCategory,computeOrderTotalAmount,computeTotalSilverWeight} from '../shared/order-fields.js';
import {
 ATTENTION_SQL,buildOrderListFilter,changeDto,FOLLOWER_AVATAR_SQL,FOLLOWER_NAME_SQL,IMAGE_SELECT_SQL,
 orderDto,OVERDUE_SQL,PENDING_CHANGE_SQL,PENDING_EXCEPTION_SQL,NOTIFIED_CONTRACT_NOTICE_SQL,SUPPLIER_REPLY_CONDITION,SUPPLIER_REPLY_KIND_SQL
} from './order-query.js';
import {
 assertPurchaseNoUnique,hasValidImageMagic,insertManualOrder,manualOrderSupplier,manualOrderSupplierByName,MAX_MANUAL_IMAGE_BYTES,
 orderImportPayload,persistManualOrderImage,reviewOrderImport,samePurchaseNo
} from './order-manual.js';

export {assertPurchaseNoUnique,buildOrderListFilter,changeDto,FOLLOWER_NAME_SQL,orderDto};

function sourceAdoptionBlockers(order:any,verified:ReadonlySet<string>){
 const snapshot:Snapshot=order.source_snapshot;
 const identity:string[]=[];
 if(!order.supplier_active||order.supplier_code!==snapshot.供应商永久编号)identity.push('请先关联来源对应的有效供应商档案');
 if(!order.buyer_enabled||!order.buyer_union_id||order.buyer_union_id!==snapshot.采购员飞书统一身份)identity.push('采购负责人与尚达 PCM 来源身份待核对');
 if(snapshot.来源状态!=='已下发'||order.production_state!=='normal')identity.push('当前订单状态不允许采用来源资料');
 return {all:[...identity],typeOnly:[...identity,
  ...(order.status!=='review'?['仅待下发订单可单独采用订单类型']:[]),
  ...(!fieldText(snapshot.订单类型).trim()?['来源未提供可单独采用的订单类型']:order.execution.orderType===fieldText(snapshot.订单类型)?['该订单类型已生效']:[])]};
}

function orderPublishBlockers(order:any,verified:ReadonlySet<string>){
 if(!order.supplier_active)return ['供应商档案不可用，请核对档案关联'];
 if(order.order_source==='manual')return [
  ...(!order.effective_quantity||Number(order.effective_quantity)<=0?['请先填写大于零的采购数量']:[]),
  ...(!String(order.execution?.sku??'').trim()?['请先填写SKU']:[]),
 ];
 const snapshot:Snapshot=order.source_snapshot;
 const warnings=sourceWarnings(snapshot,verified);
 if(order.source_conflict)warnings.push('来源与当前协作资料有差异，请核对来源');
 if(Number(order.source_details_accepted_seq)<Number(order.source_seq))warnings.push('来源版本待采用，请先确认本版订单信息');
 if(order.warnings.includes('来源同步序号存在缺口'))warnings.push('来源同步序号存在缺口，请向尚达 PCM 补查来源');
 if(!order.buyer_active||order.buyer_union_id!==order.source_buyer_union_id)warnings.push('采购负责人身份待核对');
 return [...new Set(warnings)];
}

function orderWorkflow(order:any,user:User,verified:ReadonlySet<string>){
 if(!canManageOrder(user,order))return {};
 const snapshot=order.source_snapshot as Snapshot|undefined;
 const sourceUsable=!!snapshot&&typeof snapshot.SKU==='string'&&!!snapshot.订单类型&&Array.isArray(snapshot.附件清单)&&Array.isArray(snapshot.来源核对警告);
 const canAdoptSource=order.order_source==='aibj'&&sourceUsable&&Number(order.source_details_accepted_seq)<Number(order.source_seq);
 const sourceAdoption=canAdoptSource?{
  sequence:Number(order.source_seq),orderType:fieldText(order.source_snapshot.订单类型),...sourceAdoptionBlockers(order,verified),
 }:undefined;
 const publishBlockers=order.status==='review'?(order.order_source==='manual'||sourceUsable?orderPublishBlockers(order,verified):['来源资料不完整，请向尚达 PCM 补查来源']):undefined;
 return {...(publishBlockers?{publishBlockers}:{}),...(sourceAdoption?{sourceAdoption}:{})};
}

// All business writers lock the supplier before the order, so a handover cannot
// race an authorization decision. Source imports never acquire a supplier lock.
export async function loadOrder(db:Queryable,id:string,user:User,lock=false) {
 if(lock){
  const pointer=(await db.query('SELECT supplier_id FROM orders WHERE id=$1',[id])).rows[0];
  if(!pointer)fail(404,'订单不存在或无权查看');
  if(pointer.supplier_id)await db.query('SELECT id FROM suppliers WHERE id=$1 FOR SHARE',[pointer.supplier_id]);
 }
 const o=(await db.query(`SELECT o.*,s.name AS supplier_name,s.buyer_id,s.active AS supplier_active,s.lead_days AS supplier_lead_days,u.display_name AS buyer_name,u.avatar_url AS buyer_avatar_url,
  s.source_id AS supplier_code,u.union_id AS buyer_union_id,u.active AS buyer_active,(u.active AND (u.role='buyer' OR u.is_buyer)) AS buyer_enabled,
  ${IMAGE_SELECT_SQL}, ${FOLLOWER_AVATAR_SQL}
  FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id LEFT JOIN app_users u ON u.id=s.buyer_id
  WHERE o.id=$1 ${lock?'FOR UPDATE OF o':''}`,[id])).rows[0];
 if(!o||!canReadOrder(user,o,!lock))fail(404,'订单不存在或无权查看');
 if(lock){
  const active=(await db.query('SELECT active FROM app_users WHERE id=$1 FOR SHARE',[user.id])).rows[0];
  if(!active?.active)fail(401,'账号已停用，请重新登录');
  if(!o.supplier_active)fail(409,'供应商档案不可用，请联系管理员');
 }
 return o;
}

async function loadOrdersForUpdate(db:Queryable,ids:string[],user:User){
 const sortedIds=[...new Set(ids)].sort();
 if(!sortedIds.length)return new Map<string,any>();
 const pointers=(await db.query<{id:string;supplier_id:string|null}>('SELECT id,supplier_id FROM orders WHERE id=ANY($1::text[])',[sortedIds])).rows;
 if(pointers.length!==sortedIds.length)fail(404,'订单不存在或无权查看');
 const supplierIds=[...new Set(pointers.map(p=>p.supplier_id).filter((sid):sid is string=>Boolean(sid)))].sort();
 if(supplierIds.length)await db.query('SELECT id FROM suppliers WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE',[supplierIds]);
 const rows=(await db.query(`SELECT o.*,s.name AS supplier_name,s.buyer_id,s.active AS supplier_active,s.lead_days AS supplier_lead_days,u.display_name AS buyer_name,u.avatar_url AS buyer_avatar_url,
  s.source_id AS supplier_code,u.union_id AS buyer_union_id,(u.active AND (u.role='buyer' OR u.is_buyer)) AS buyer_enabled
  FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id LEFT JOIN app_users u ON u.id=s.buyer_id
  WHERE o.id=ANY($1::text[]) ORDER BY o.id FOR UPDATE OF o`,[sortedIds])).rows;
 if(rows.length!==sortedIds.length)fail(404,'订单不存在或无权查看');
 const active=(await db.query('SELECT active FROM app_users WHERE id=$1 FOR SHARE',[user.id])).rows[0];
 if(!active?.active)fail(401,'账号已停用，请重新登录');
 const byId=new Map<string,any>();
 for(const o of rows){
  if(!canReadOrder(user,o,false))fail(404,'订单不存在或无权查看');
  if(!o.supplier_active)fail(409,'供应商档案不可用，请联系管理员');
  byId.set(o.id,o);
 }
 return byId;
}

export async function registerOrders(app:FastifyInstance,db:Database,config:Config) {
 app.get('/api/orders/check-number',async req=>{
  requireInternal(req);
  const raw=typeof (req.query as any)?.number==='string'?(req.query as any).number.trim():'';
  if(!raw)return {number:'',available:false};
  return {number:raw,available:true,batchAllowed:true};
 });

 app.get<{Params:{batchNo:string}}>('/api/orders/batches/:batchNo',async req=>{
  const u=requireInternal(req),batchNo=req.params.batchNo.trim();
  if(!/^\d{8,}$/.test(batchNo))fail(400,'采购批次号格式无效');
  const vis=orderVisibilityFilter(u,'o','s',false),batchIndex=vis.params.length+1;
  const rows=(await db.query<{id:string;sku:string|null;purchase_no:string|null;total:string}>(`SELECT o.id,o.execution->>'sku' AS sku,o.purchase_no,count(*) OVER()::text AS total
   FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
   WHERE o.order_source='aibj' AND o.source_batch_no=$${batchIndex} AND o.status='review' AND ${vis.clause}
   ORDER BY o.id LIMIT 20`,[...vis.params,batchNo])).rows;
  return {batchNo,orderCount:Number(rows[0]?.total??0),orders:rows.map(({id,sku,purchase_no})=>({id,sku,purchase_no}))};
 });

 app.post<{Params:{batchNo:string}}>('/api/orders/batches/:batchNo/purchase-number',async req=>{
  const u=requireInternal(req);
  const batchNo=req.params.batchNo.trim();
  if(!/^\d{8,}$/.test(batchNo))fail(400,'采购批次号格式无效');
  const cell=z.object({id:z.string().min(1).max(100),previousNumber:z.string().nullable()}).strict();
  const body=z.object({
   number:z.string().trim().min(1,'请填写采购单号').max(100),
   fill:z.object({source:cell,targets:z.array(cell).min(1).max(500)}).strict().optional()
  }).strict().parse(req.body);
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,['superadmin','admin','buyer']);
   const fill=body.fill;
   const expected=fill?new Map([fill.source,...fill.targets].map(item=>[item.id,item.previousNumber])):null;
   if(fill&&expected?.size!==fill.targets.length+1)fail(400,'填充范围包含重复订单');
   const vis=orderVisibilityFilter(u,'o','s',false);
   const batchIndex=vis.params.length+1;
   const ids=expected?[...expected.keys()].sort():(await c.query<{id:string}>(`SELECT o.id FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
    WHERE o.order_source='aibj' AND o.source_batch_no=$${batchIndex} AND o.status='review' AND ${vis.clause}`,[...vis.params,batchNo])).rows.map(row=>row.id).sort();
   if(!ids.length)fail(404,'没有可修改的待下发订单，请检查批次或当前账号权限');
   const byId=await loadOrdersForUpdate(c,ids,u);
   const orders=ids.map(id=>byId.get(id)!);
   for(const order of orders){
    if(order.order_source!=='aibj'||order.source_batch_no!==batchNo||order.status!=='review')fail(409,'批次订单状态已变化，请刷新后重试');
    if(expected&&order.purchase_no!==expected.get(order.id))fail(409,'采购单号已变化，请刷新后重新填充');
   }
   await assertPurchaseNoUnique(c,body.number,{batchNo});
   const toUpdate=orders.filter(order=>!(fill&&order.purchase_no===body.number));
   if(toUpdate.length){
    await c.query('UPDATE orders SET display_no=$2,purchase_no=$2,purchase_no_fill_group_id=NULL,updated_at=now() WHERE id=ANY($1::text[])',[toUpdate.map(o=>o.id),body.number]);
    const requestId=requestContext.getStore()?.requestId??null;
    const auditRows=toUpdate.map(order=>({
     actor_id:u.id,action:AUDIT_ACTIONS.UPDATE_ORDER,order_id:order.id,supplier_id:order.supplier_id,
     detail:{name:body.number,batchNo,previousNumber:order.purchase_no},request_id:requestId
    }));
    await c.query(
     `INSERT INTO audit_logs(actor_id,action,order_id,supplier_id,detail,request_id)
      SELECT actor_id,action,order_id,supplier_id,detail,request_id
      FROM jsonb_to_recordset($1::jsonb) AS item(actor_id text,action text,order_id text,supplier_id text,detail jsonb,request_id text)`,
     [JSON.stringify(auditRows)]
    );
   }
   const updatedCount=toUpdate.filter(order=>order.id!==fill?.source.id).length;
   return {ok:true,batchNo,updatedCount,number:body.number};
  });
 });

 app.post('/api/orders/purchase-number/fill',async req=>{
  const u=requireInternal(req);
  const cell=z.object({id:z.string().min(1).max(100),previousNumber:z.string().nullable()}).strict();
  const body=z.object({
   number:z.string().trim().min(1,'请填写采购单号').max(100),
   fill:z.object({source:cell,targets:z.array(cell).min(1).max(500)}).strict()
  }).strict().parse(req.body);
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,['superadmin','admin','buyer']);
   const ids=[body.fill.source.id,...body.fill.targets.map(item=>item.id)];
   if(new Set(ids).size!==ids.length)fail(400,'填充范围包含重复订单');
   const byId=await loadOrdersForUpdate(c,ids,u);
   const selected=[body.fill.source,...body.fill.targets].map(item=>byId.get(item.id)!);
   const source=selected[0]!;
   if(selected.some(order=>order.status!=='review'))fail(409,'只可向下填充待下发订单，已下发订单不会修改');
   const expected=new Map([body.fill.source,...body.fill.targets].map(item=>[item.id,item.previousNumber]));
   if(selected.some(order=>order.purchase_no!==expected.get(order.id)))fail(409,'采购单号已变化，请刷新后重新填充');
   const toUpdate=selected.filter(order=>order.purchase_no!==body.number);
   if(toUpdate.length){
    await c.query('UPDATE orders SET display_no=$2,purchase_no=$2,purchase_no_fill_group_id=NULL,updated_at=now() WHERE id=ANY($1::text[])',[toUpdate.map(o=>o.id),body.number]);
    const requestId=requestContext.getStore()?.requestId??null;
    const auditRows=toUpdate.map(order=>({
     actor_id:u.id,action:AUDIT_ACTIONS.UPDATE_ORDER,order_id:order.id,supplier_id:order.supplier_id,
     detail:{name:body.number,previousNumber:order.purchase_no},request_id:requestId
    }));
    await c.query(
     `INSERT INTO audit_logs(actor_id,action,order_id,supplier_id,detail,request_id)
      SELECT actor_id,action,order_id,supplier_id,detail,request_id
      FROM jsonb_to_recordset($1::jsonb) AS item(actor_id text,action text,order_id text,supplier_id text,detail jsonb,request_id text)`,
     [JSON.stringify(auditRows)]
    );
   }
   const updatedCount=toUpdate.filter(order=>order.id!==source.id).length;
   return {ok:true,updatedCount,number:body.number};
  });
 });

 app.post('/api/orders/purchase-number/import/preview',{bodyLimit:28*1024*1024},async req=>{
  requireInternal(req);
  const {file}=z.object({file:z.string().min(4).max(Math.ceil(PURCHASE_NO_BACKFILL_BYTES/3)*4+8)}).strict().parse(req.body);
  // Parse workbook outside the DB transaction to avoid holding a pooled connection during CPU-heavy XLSX decode.
  await db.transaction(c=>requireCurrentActor(c,req,['superadmin','admin','buyer']));
  const {sheetNames,rows}=await readPurchaseNoBackfillWorkbook(file);
  return db.transaction(async c=>{
   const user=await requireCurrentActor(c,req,['superadmin','admin','buyer']);
   return (await reviewPurchaseNoBackfill(c,user,sheetNames,rows)).preview;
  });
 });

 app.post('/api/orders/purchase-number/import',{bodyLimit:2*1024*1024},async req=>{
  requireInternal(req);
  const body=z.object({
   publishAfterSave:z.boolean().optional(),
   items:z.array(z.object({
    orderId:z.string().trim().min(1).max(100),
    matchCode:z.string().trim().min(1).max(200),
    purchaseNo:z.string().trim().min(1,'请填写采购单号').max(100),
    previousNumber:z.string().nullable(),
   }).strict()).min(1).max(PURCHASE_NO_BACKFILL_LIMIT),
  }).strict().parse(req.body);
  const idemKey=readIdempotencyKey(req)??fail(400,'请从采购单号回填弹窗重新提交');
  return db.transaction(async c=>{
   const user=await requireCurrentActor(c,req,['superadmin','admin','buyer']);
   return runIdempotent(c,user.id,'POST:/api/orders/purchase-number/import',idemKey,body,async()=>{
    return commitPurchaseNoBackfill(c,user,body.items,{publishAfterSave:Boolean(body.publishAfterSave),config});
   });
  });
 });

 app.post('/api/orders',async req=>{
  const u=requireInternal(req);
  const b=createOrderPayloadSchema.parse(req.body);
  const idemKey=readIdempotencyKey(req);
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,['superadmin','admin','buyer']);
   return runIdempotent(c,u.id,'POST:/api/orders',idemKey,b,async()=>{
    const supplier=await manualOrderSupplier(c,u,b.supplierId);
    const purchaseNo=await assertPurchaseNoUnique(c,b.number);
    const created=await insertManualOrder(c,u,b,supplier,purchaseNo,config);
    if(b.publishNow){
     await createSupplierDispatchBatches(c,config,u.id,[created.id],new Date());
    }
    return created;
   });
  });
 });

 app.get('/api/orders/import/template',async(req,reply)=>{
  const user=requireInternal(req);
  if(!['superadmin','admin','buyer'].includes(user.role))fail(403,'当前角色无权新增采购订单');
  return reply.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
   .header('Content-Disposition',`attachment; filename="purchase-orders-template.xlsx"; filename*=UTF-8''${encodeURIComponent('采购订单新增模板.xlsx')}`)
   .send(await orderImportTemplate());
 });

 app.post('/api/orders/import/preview',{bodyLimit:45*1024*1024},async req=>{
  requireInternal(req);
  const {file}=z.object({file:z.string().min(4).max(Math.ceil(ORDER_IMPORT_BYTES/3)*4+4)}).strict().parse(req.body);
  const imported=await readOrderImportWorkbook(file);
  const supplier=await db.transaction(async c=>{
   const user=await requireCurrentActor(c,req,['superadmin','admin','buyer']);
   return manualOrderSupplierByName(c,user,imported.supplierName);
  });
  return reviewOrderImport(supplier.id,imported.supplierName,imported.rows).preview;
 });

 app.post('/api/orders/import',{bodyLimit:60*1024*1024},async req=>{
  requireInternal(req);
  const body=orderImportPayload.parse(req.body);
  const idemKey=readIdempotencyKey(req)??fail(400,'请从批量新增页面重新提交');
  const writtenFiles:string[]=[];
  try{
   return await db.transaction(async c=>{
    const user=await requireCurrentActor(c,req,['superadmin','admin','buyer']);
    const supplier=await manualOrderSupplierByName(c,user,body.supplierName);
    if(supplier.id!==body.supplierId)fail(409,'供应商档案已变化，请重新上传并核对匹配结果');
    return runIdempotent(c,user.id,'POST:/api/orders/import',idemKey,body,async()=>{
     const {preview,valid}=reviewOrderImport(supplier.id,body.supplierName,body.rows);
     const invalid=preview.rows.find(entry=>entry.errors.length);
     if(invalid)fail(409,`Excel 第 ${invalid.row} 行：${invalid.errors.join('、')}。请重新校验。`);
     const numbers=valid.map(entry=>entry.order.number).sort((left,right)=>left.toLowerCase().localeCompare(right.toLowerCase()));
     for(const number of numbers)await assertPurchaseNoUnique(c,number);
     for(const entry of valid){
      const created=await insertManualOrder(c,user,entry.order,supplier,entry.order.number,config);
      for(const image of entry.images){
       await persistManualOrderImage(c,user,{id:created.id,source_id:`manual:${created.id}`,supplier_id:supplier.id},config,image,writtenFiles);
      }
     }
     return {createdCount:valid.length};
    });
   });
  }catch(error){
   await Promise.all(writtenFiles.map(filePath=>rm(filePath,{force:true}).catch(()=>{})));
   throw error;
  }
 });

 app.patch<{Params:{id:string}}>('/api/orders/:id',async req=>{
  const u=requireInternal(req);
  const b=updateOrderPayloadSchema.parse(req.body);
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,['superadmin','admin','buyer']);
   const o=await loadOrder(c,req.params.id,u,true);
   if(o.status!=='review')fail(409,'仅待下发状态的订单允许直接修改采购单号或订单资料');
   const isManual=o.order_source==='manual';
   if(!isManual){
    const forbiddenKeys=Object.keys(b).filter(k=>k!=='number');
    if(forbiddenKeys.length)fail(409,'尚达 PCM 推送订单仅允许在此填写或修改采购单号');
   }
   let nextPurchaseNo:string|null=o.purchase_no;
   let nextDisplayNo:string=o.display_no;
   let nextSupplierId=o.supplier_id;
   if(isManual&&b.supplierId!==undefined&&b.supplierId!==o.supplier_id){
    const supplier=(await c.query('SELECT id,buyer_id,active FROM suppliers WHERE id=$1 AND active FOR SHARE',[b.supplierId])).rows[0];
    if(!supplier)fail(400,'请选择有效的合作供应商');
    if(u.role==='buyer'&&supplier.buyer_id!==u.id)fail(403,'只能切换到本人负责的供应商');
    nextSupplierId=supplier.id;
   }
   const supplierChanged=nextSupplierId!==o.supplier_id;
   const keepFillGroup=!supplierChanged&&(b.number===undefined||samePurchaseNo(b.number,o.purchase_no));
   if(b.number!==undefined||(supplierChanged&&o.purchase_no_fill_group_id&&o.purchase_no)){
    const validated=await assertPurchaseNoUnique(c,b.number??o.purchase_no,{orderIds:[o.id],batchNo:o.source_batch_no,fillGroupId:keepFillGroup?o.purchase_no_fill_group_id:null});
    nextPurchaseNo=validated;
    nextDisplayNo=validated;
   }
   const nextQty=isManual&&b.quantity!==undefined?b.quantity:o.effective_quantity;
   const exec={...o.execution};
   if(isManual){
    if(b.category!==undefined)exec.contractType=contractTypeFromCategory(b.category);
    if(b.orderType!==undefined)exec.orderType=b.orderType;
    if(b.sku!==undefined)exec.sku=b.sku;
    if(b.unit!==undefined)exec.unit=b.unit;
    if(b.material!==undefined)exec.material=b.material;
    if(b.style!==undefined)exec.style=b.style;
    if(b.requirements!==undefined)exec.requirements=b.requirements;
    if(b.silverPrice!==undefined)exec.silverPrice=b.silverPrice;
    if(b.stoneWeight!==undefined)exec.stoneWeight=b.stoneWeight;
    if(b.singleSilverWeight!==undefined)exec.singleSilverWeight=b.singleSilverWeight;
    if(b.laborFee!==undefined)exec.laborFee=b.laborFee;
    if(b.versionFee!==undefined)exec.versionFee=b.versionFee;
    if(b.sampleFee!==undefined)exec.sampleFee=b.sampleFee;
    if(b.follower!==undefined)exec.follower=b.follower;
    if(b.notes!==undefined)exec.notes=b.notes;
    if(b.dueDate!==undefined)exec.dueDate=b.dueDate;
    exec.totalSilverWeight=computeTotalSilverWeight(nextQty,exec.singleSilverWeight);
    exec.totalAmount=computeOrderTotalAmount(nextQty,exec.laborFee,exec.versionFee,exec.sampleFee);
   }
   await c.query(
    `UPDATE orders SET display_no=$2,purchase_no=$3,purchase_no_fill_group_id=CASE WHEN $7::boolean THEN NULL ELSE purchase_no_fill_group_id END,supplier_id=$4,execution=$5,effective_quantity=$6,source_quantity=CASE WHEN order_source='manual' THEN $6 ELSE source_quantity END,updated_at=now() WHERE id=$1`,
    [o.id,nextDisplayNo,nextPurchaseNo,nextSupplierId,JSON.stringify(exec),nextQty,!keepFillGroup]
   );
   await audit(c,u.id,AUDIT_ACTIONS.UPDATE_ORDER,o.id,nextSupplierId,{name:nextDisplayNo});
   return {ok:true,number:nextDisplayNo};
  });
 });

 app.post<{Params:{id:string}}>('/api/orders/:id/images',{bodyLimit:8*1024*1024},async req=>{
  const u=requireInternal(req);
  const b=uploadOrderImagePayloadSchema.parse(req.body);
  const buf=Buffer.from(b.dataBase64,'base64');
  if(!buf.length||buf.length>MAX_MANUAL_IMAGE_BYTES)fail(400,'图片大小须在 5MB 以内');
  if(!hasValidImageMagic(buf,b.contentType))fail(400,'图片文件内容与格式不匹配，仅支持 JPG、PNG、WEBP');
  const idemKey=readIdempotencyKey(req);
  const writtenFiles:string[]=[];
  try{
   return await db.transaction(async c=>{
    await requireCurrentActor(c,req,['superadmin','admin','buyer']);
    const o=await loadOrder(c,req.params.id,u,true);
    return runIdempotent(c,u.id,`POST:/api/orders/${o.id}/images`,idemKey,b,async()=>{
     if(o.status!=='review'&&o.order_source!=='manual')fail(409,'仅待下发订单或自建订单支持上传图片');
     return persistManualOrderImage(c,u,o,config,{
      category:b.category,
      fileName:b.fileName,
      contentType:b.contentType,
      bytes:buf,
     },writtenFiles);
    });
   });
  }catch(error){
   await Promise.all(writtenFiles.map(filePath=>rm(filePath,{force:true}).catch(()=>{})));
   throw error;
  }
 });

 app.post<{Params:{id:string}}>('/api/orders/:id/resolve-supplier',async req=>{
  const u=requireAdmin(req);return db.transaction(async c=>{
   await requireCurrentActor(c,req,['superadmin','admin','buyer']);
   const o=(await c.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
   if(!o)fail(404,'订单不存在');
   const source=o.source_snapshot as Snapshot;
   const latestSourceCode=typeof source?.供应商永久编号==='string'?source.供应商永久编号.trim():'';
   const targetCode=o.status==='review'&&latestSourceCode?latestSourceCode:o.source_supplier_id;
   if(isUnmappedSupplierCode(targetCode))fail(409,'该订单在尚达 PCM 尚未完成正式供应商编号映射，请先在尚达 PCM 关联后推送更新');
   const s=(await c.query("SELECT s.*,u.union_id,(u.active AND (u.role='buyer' OR u.is_buyer)) AS buyer_active FROM suppliers s LEFT JOIN app_users u ON u.id=s.buyer_id WHERE s.source_id=$1 FOR SHARE OF s",[targetCode])).rows[0];
   if(!s?.active||!s.buyer_active)fail(409,'请先建立对应的有效供应商档案及采购负责人');
   const identityChanged=targetCode!==o.source_supplier_id;
   if(o.status!=='review')fail(409,'已发布或有来源差异的订单不能通过此操作变更关联');
   if(!identityChanged&&o.source_conflict&&o.supplier_id)fail(409,'已发布或有来源差异的订单不能通过此操作变更关联');
   if(!identityChanged&&o.supplier_id&&o.supplier_id!==s.id)fail(409,'订单已有其他供应商关联，请人工核对');
   const sourceBuyer=typeof source?.采购员飞书统一身份==='string'?source.采购员飞书统一身份:o.source_buyer_union_id;
   const verifiedKeys=await loadVerifiedAttachmentKeys(c,o.id);
    const warnings=sourceWarnings(source,verifiedKeys);if(s.union_id!==sourceBuyer)warnings.push('采购负责人身份待核对');
   if(o.warnings.includes('来源同步序号存在缺口'))warnings.push('来源同步序号存在缺口');
    const baseline=(await c.query<{snapshot:Snapshot}>(`SELECT v.snapshot FROM orders o JOIN source_versions v ON v.contract_id=o.source_id
      WHERE o.id=$1 ORDER BY (v.received_at=o.created_at) DESC,v.received_at,v.seq LIMIT 1`,[o.id])).rows[0];
    const sourceConflict=!baseline||!sameSourceBusinessContent(source,baseline.snapshot);
    await c.query('UPDATE orders SET supplier_id=$2,source_supplier_id=$3,source_buyer_union_id=$4,warnings=$5,source_conflict=$6,updated_at=now() WHERE id=$1',[o.id,s.id,targetCode,sourceBuyer,JSON.stringify([...new Set(warnings)]),sourceConflict]);
   await audit(c,u.id,AUDIT_ACTIONS.RESOLVE_SUPPLIER_LINK,o.id,s.id,{fromSupplierId:o.supplier_id,fromSourceCode:o.source_supplier_id,toSourceCode:targetCode});
   return {ok:true,supplierId:s.id,supplierName:s.name,sourceSupplierId:targetCode};
  });
 });

 app.get('/api/orders/notifications',async(req,reply):Promise<OrderNotifications>=>{
  const user=requireUser(req),visibility=orderVisibilityFilter(user),supplier=user.role==='supplier';
  const flags=supplier?`${SUPPLIER_REPLY_KIND_SQL} AS reply_kind`:
   `s.name AS supplier_name,o.status='review' AS needs_review,${PENDING_CHANGE_SQL} AS pending_change,${PENDING_EXCEPTION_SQL} AS pending_exception,
    EXISTS (SELECT 1 FROM order_changes oc WHERE oc.order_id=o.id AND oc.status IN ('pending','resuming') AND oc.escalated_48h_at IS NOT NULL) AS escalated_48h,
    EXISTS (SELECT 1 FROM order_changes oc WHERE oc.order_id=o.id AND oc.status IN ('pending','resuming') AND oc.escalated_24h_at IS NOT NULL) AS escalated_24h,
    (o.status='published' AND o.short_closed_at IS NULL AND o.effective_quantity>o.shipped_quantity AND o.promised_ship_date IS NOT NULL AND NULLIF(btrim(o.execution->>'dueDate'),'') IS NOT NULL AND o.promised_ship_date::text > NULLIF(btrim(o.execution->>'dueDate'),'')) AS promised_late,
    o.production_state<>'normal' AS production_change,o.source_conflict,${OVERDUE_SQL} AS overdue`;
  const match=supplier?'reply_kind IS NOT NULL':'needs_review OR pending_change OR pending_exception OR production_change OR source_conflict OR overdue OR promised_late';
  const {rows}=await db.query<{
   order_id:string;purchase_no:string|null;sku:string|null;total:number;
   supplier_name?:string|null;needs_review?:boolean;pending_change?:boolean;pending_exception?:boolean;escalated_48h?:boolean;escalated_24h?:boolean;promised_late?:boolean;production_change?:boolean;source_conflict?:boolean;overdue?:boolean;reply_kind?:ReplyKind;
  }>(`WITH reminders AS (
   SELECT o.id AS order_id,o.purchase_no,o.execution->>'sku' AS sku,o.updated_at,${flags}
   FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id WHERE ${visibility.clause}
  ) SELECT reminders.*,count(*) OVER()::int AS total FROM reminders WHERE ${match}
   ORDER BY ${supplier?'updated_at DESC':'pending_exception DESC,escalated_48h DESC,escalated_24h DESC,overdue DESC,updated_at DESC'},order_id LIMIT 20`,visibility.params);
  const items:OrderNotification[]=rows.map(row=>({
   orderId:row.order_id,purchaseNo:row.purchase_no,sku:row.sku??'',
   ...(!supplier?{supplierName:row.supplier_name??'待关联供应商'}:{}),
   reasons:row.reply_kind?[row.reply_kind]:[
    row.pending_exception?'超发/短缺待审批':'',
    row.escalated_48h?'变更超48h已升级':row.escalated_24h?'变更超24h未确认':'',
    row.needs_review?'待下发':'',row.pending_change&&!row.escalated_24h&&!row.escalated_48h?'待协商回复':'',row.production_change?'生产协商':'',
    row.source_conflict?'来源差异待核对':'',row.overdue?'逾期未发齐':'',row.promised_late?'预计交期晚于交期':''
   ].filter(Boolean)
  }));
  reply.header('Cache-Control','private, no-store');
  return {total:rows[0]?.total??0,items};
 });

 app.get('/api/orders/summary',async req=>{
  const u=requireUser(req),vis=orderVisibilityFilter(u);
  const supplier=u.role==='supplier';
  const attentionCondition="(status='review' OR has_pending OR has_exception OR production_state<>'normal' OR source_conflict OR overdue)";
  const statsBase=`WITH active_changes AS (
   SELECT oc.order_id${supplier?`,bool_or(${SUPPLIER_REPLY_CONDITION}) AS needs_reply`:''}
   FROM order_changes oc WHERE oc.status IN ('pending','resuming') GROUP BY oc.order_id
  ), active_exceptions AS (
   SELECT DISTINCT ser.order_id FROM shipment_exception_requests ser WHERE ser.status='pending'
  ), visible AS MATERIALIZED (
   SELECT o.status,o.effective_quantity,o.shipped_quantity,o.short_closed_quantity,o.short_closed_at,o.production_state,o.source_conflict,
    (ac.order_id IS NOT NULL) AS has_pending,(ae.order_id IS NOT NULL) AS has_exception,${supplier?`(${NOTIFIED_CONTRACT_NOTICE_SQL} OR COALESCE(ac.needs_reply,false))`:'(ac.order_id IS NOT NULL)'} AS needs_reply,
    s.name AS supplier_name,${OVERDUE_SQL} AS overdue,${FOLLOWER_NAME_SQL} AS follower_name,
    NULLIF(btrim(o.execution->>'material'),'') AS material,NULLIF(btrim(o.execution->>'style'),'') AS style,
    COALESCE(NULLIF(btrim(o.execution->>'unit'),''),'件') AS unit
   FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id LEFT JOIN active_changes ac ON ac.order_id=o.id LEFT JOIN active_exceptions ae ON ae.order_id=o.id WHERE ${vis.clause}
  )`;
  const attentionSql=`WITH top_attention AS (
    SELECT o.id, ROW_NUMBER() OVER (ORDER BY o.updated_at DESC, o.id) AS _ord
    FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
    WHERE ${vis.clause} AND ${ATTENTION_SQL}
    ORDER BY o.updated_at DESC, o.id LIMIT 20
   )
   SELECT o.*,${PENDING_CHANGE_SQL}::int AS pending_count,
    (SELECT count(*) FROM shipment_exception_requests ser WHERE ser.order_id=o.id AND ser.status='pending') AS pending_exception_count,
    s.name AS supplier_name,s.buyer_id,s.lead_days AS supplier_lead_days,u.display_name AS buyer_name,u.avatar_url AS buyer_avatar_url,
    ${IMAGE_SELECT_SQL}, ${FOLLOWER_AVATAR_SQL},${OVERDUE_SQL} AS overdue
   FROM top_attention ta
   JOIN orders o ON o.id=ta.id
   LEFT JOIN suppliers s ON s.id=o.supplier_id LEFT JOIN app_users u ON u.id=s.buyer_id
   ORDER BY ta._ord`;
  const stats=(await db.query(`${statsBase} SELECT count(*)::int AS total,
   count(*) FILTER(WHERE status='review')::int AS review,
   count(*) FILTER(WHERE status='published' AND short_closed_at IS NULL AND effective_quantity>shipped_quantity)::int AS "pendingShip",
   count(*) FILTER(WHERE needs_reply)::int AS replies,count(*) FILTER(WHERE overdue)::int AS overdue,
   count(*) FILTER(WHERE status='published' AND effective_quantity IS NOT NULL AND (shipped_quantity+short_closed_quantity>=effective_quantity OR short_closed_at IS NOT NULL))::int AS complete,
   count(*) FILTER(WHERE ${attentionCondition})::int AS "attentionTotal",
   coalesce(array_agg(DISTINCT supplier_name) FILTER(WHERE supplier_name IS NOT NULL),ARRAY[]::text[]) AS "supplierNames",
   coalesce(array_agg(DISTINCT material) FILTER(WHERE material IS NOT NULL),ARRAY[]::text[]) AS "materials",
   coalesce(array_agg(DISTINCT style) FILTER(WHERE style IS NOT NULL),ARRAY[]::text[]) AS "styles",
   coalesce(array_agg(DISTINCT unit),ARRAY[]::text[]) AS "units",
   coalesce(array_agg(DISTINCT follower_name) FILTER(WHERE follower_name IS NOT NULL),ARRAY[]::text[]) AS "followerNames" FROM visible`,vis.params)).rows[0];
  const rows=(await db.query(attentionSql,vis.params)).rows;
  const followerNames:string[]=stats.followerNames??[];
  const followerAvatars=u.role!=='supplier'&&followerNames.length
   ?(await db.query<{display_name:string;avatar_url:string|null}>("SELECT DISTINCT ON (display_name) display_name,avatar_url FROM app_users WHERE role<>'supplier' AND display_name=ANY($1::text[]) AND avatar_url IS NOT NULL ORDER BY display_name,active DESC,created_at DESC",[followerNames])).rows
   :[];
  const avatarMap=new Map(followerAvatars.map(row=>[row.display_name,row.avatar_url]));
  const {attentionTotal,supplierNames,materials,styles,units,followerNames:_fn,...metrics}=stats;
  return {
   metrics,
   attention:rows.map(o=>orderDto(o,u)),
   attentionTotal,
   supplierNames,
   filterOptions:{
    materials:(materials??[]).sort((a:string,b:string)=>a.localeCompare(b,'zh-CN')),
    styles:(styles??[]).sort((a:string,b:string)=>a.localeCompare(b,'zh-CN')),
    units:(units??[]).sort((a:string,b:string)=>a.localeCompare(b,'zh-CN')),
    followers:followerNames.sort((a,b)=>a.localeCompare(b,'zh-CN')).map(name=>({name,avatarUrl:avatarMap.get(name)??null})),
   }
  };
 });

 app.get('/api/orders',async(req,reply)=>{
  const u=requireUser(req);
  const {query,params,where,orderBy}=buildOrderListFilter(u,req.query);
  const limitIdx=params.length+1,offsetIdx=params.length+2;
  const options=req.query as {groupByBatch?:string;replies?:string};
  const replyField=options.replies==='1'&&u.role==='supplier'?`,${SUPPLIER_REPLY_KIND_SQL} AS reply_kind`:'';
  const showWorkflow=u.role!=='supplier'&&u.role!=='follower';
  const workflowFields=showWorkflow?`,s.active AS supplier_active,s.source_id AS supplier_code,u.active AS buyer_active,u.union_id AS buyer_union_id,
   (u.active AND (u.role='buyer' OR u.is_buyer)) AS buyer_enabled,
   CASE WHEN o.order_source='aibj' AND (o.status='review' OR o.source_details_accepted_seq<o.source_seq) AND jsonb_array_length(o.source_snapshot->'附件清单')>0 THEN
    (SELECT json_agg(json_build_array(attachment_id,version,category,actual_digest)) FROM order_attachments
     WHERE order_id=o.id AND status='verified' AND actual_digest IS NOT NULL AND storage_path IS NOT NULL) END AS verified_keys`:'';
  const listDto=(order:any)=>({...orderDto(order,u),...(showWorkflow?orderWorkflow(order,u,new Set((order.verified_keys??[]).map((key:[string,string,string,string])=>attachmentKey(...key)))):{})});
  const listFields=`o.*,(SELECT count(*) FROM order_changes c WHERE c.order_id=o.id AND c.status IN ('pending','resuming')) AS pending_count,
    (SELECT count(*) FROM shipment_exception_requests ser WHERE ser.order_id=o.id AND ser.status='pending') AS pending_exception_count,
    s.name AS supplier_name,s.buyer_id,s.lead_days AS supplier_lead_days,u.display_name AS buyer_name,u.avatar_url AS buyer_avatar_url,${IMAGE_SELECT_SQL},${FOLLOWER_AVATAR_SQL}${replyField}${workflowFields}`;
  const listJoins='LEFT JOIN suppliers s ON s.id=o.supplier_id LEFT JOIN app_users u ON u.id=s.buyer_id';
  if(query.paged&&u.role!=='supplier'&&options.groupByBatch==='1'&&options.replies!=='1'){
   const {rows}=await db.query(
    `WITH matching AS (
      SELECT o.id,NULLIF(o.source_batch_no,'') AS batch_no,ROW_NUMBER() OVER (ORDER BY ${orderBy}) AS position
      FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id WHERE ${where}
     ), ranked AS (
      SELECT id,position,DENSE_RANK() OVER (ORDER BY batch_no NULLS LAST,CASE WHEN batch_no IS NULL THEN position END) AS group_position
      FROM matching
     ), totals AS (
      SELECT count(*)::int AS total_orders,COALESCE(max(group_position),0)::int AS total_groups FROM ranked
     )
     SELECT ${listFields},totals.total_orders,totals.total_groups
     FROM totals LEFT JOIN ranked ON ranked.group_position>$${offsetIdx}::bigint AND ranked.group_position<=$${offsetIdx}::bigint+$${limitIdx}::bigint
     LEFT JOIN orders o ON o.id=ranked.id ${listJoins}
     ORDER BY ranked.position`,[...params,query.limit,query.offset]);
   const total=rows[0]?.total_orders??0,totalGroups=rows[0]?.total_groups??0;
   reply.header('X-Total-Count',String(total));
   return {items:rows.filter(order=>order.id!==null).map(listDto),total,totalGroups,page:query.page,pageSize:query.limit};
  }
  const {rows}=await db.query(
   `WITH matched AS (
     SELECT o.id, ROW_NUMBER() OVER (ORDER BY ${orderBy}) AS _ord
     FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
     WHERE ${where}
    ), totals AS (
     SELECT count(*)::int AS total_orders FROM matched
    ), page AS (
     SELECT id, _ord FROM matched ORDER BY _ord LIMIT $${limitIdx} OFFSET $${offsetIdx}
    )
    SELECT ${listFields}, totals.total_orders
    FROM totals
    LEFT JOIN page p ON true
    LEFT JOIN orders o ON o.id=p.id ${listJoins}
    ORDER BY p._ord`,
   [...params,query.limit,query.offset]
  );
  const total=rows[0]?.total_orders??0;
  reply.header('X-Total-Count',String(total));
  const items=rows.filter(o=>o.id!==null).map(listDto);
  return query.paged?{items,total,page:query.page,pageSize:query.limit}:items;
 });

 app.get<{Params:{id:string}}>('/api/orders/:id',async req=>{
  const u=requireUser(req);const o=await loadOrder(db,req.params.id,u);
  const [shipmentsRes,changesRes,draftRes,attRes,shipmentExceptions]=await Promise.all([
   db.query(`SELECT s.id,s.shipment_no AS "shipmentNo",s.quantity,s.shipped_on::text AS "shippedOn",s.next_shipment_date::text AS "nextShipmentDate",s.note,s.single_silver_weight AS "singleSilverWeight",s.total_silver_weight AS "totalSilverWeight",s.stone_weight AS "stoneWeight",s.created_at AS "createdAt",u.display_name AS "actorName",CASE WHEN s.actor_id=$2 THEN s.request_key ELSE NULL END AS "submissionKey" FROM shipments s JOIN app_users u ON u.id=s.actor_id WHERE order_id=$1 ORDER BY s.created_at DESC`,[o.id,u.id]),
   db.query('SELECT * FROM order_changes WHERE order_id=$1 ORDER BY created_at DESC',[o.id]),
   db.query('SELECT quantity,shipped_on::text AS "shippedOn",next_shipment_date::text AS "nextShipmentDate",note,single_silver_weight AS "singleSilverWeight",total_silver_weight AS "totalSilverWeight",stone_weight AS "stoneWeight" FROM shipment_drafts WHERE order_id=$1 AND user_id=$2',[o.id,u.id]),
   db.query(`SELECT id,attachment_id,category,file_name,version,status,last_error,fetched_at,content_type,byte_size,adopted,expected_digest,
    (status='verified' AND actual_digest=expected_digest AND storage_path IS NOT NULL) AS verified
    FROM order_attachments WHERE order_id=$1${u.role==='supplier'?" AND adopted AND status='verified' AND actual_digest=expected_digest AND storage_path IS NOT NULL":''}
    ORDER BY source_import,display_order,created_at DESC,id`,[o.id]),
   loadOrderShipmentExceptions(db,o.id,u)
  ]);
  const shipments=shipmentsRes.rows;
  const changes=changesRes.rows.map(changeDto);
  const draft=draftRes.rows[0]??null;
  const attRows=attRes.rows;
  type AttachmentRow=(typeof attRows)[number];
  const toAttachment=(row:AttachmentRow,candidate=false)=>({
   attachmentId:row.attachment_id,category:row.category,fileName:row.file_name,contentType:row.content_type,byteSize:Number(row.byte_size),
   version:row.version,status:row.verified?'verified':row.status==='failed'?'failed':'pending',
   ...(row.verified?{downloadUrl:attachmentUrl(o.id,row,candidate)}:{}),
   ...(u.role!=='supplier'?{lastError:row.last_error??null,fetchedAt:row.fetched_at??null}:{})
  });
  const attachments=attRows.filter(row=>row.adopted).map(row=>toAttachment(row));
  const snapshot:Snapshot=o.source_snapshot;
  const verified=new Set(attRows.filter(row=>row.verified).map(row=>attachmentKey(row.attachment_id,row.version,row.category,row.expected_digest)));
  const workflow=orderWorkflow(o,u,verified);
  const sourceReview=u.role!=='supplier'&&o.order_source==='aibj'&&Number(o.source_details_accepted_seq)<Number(o.source_seq)?(()=>{
   const rowFor=(a:Snapshot['附件清单'][number])=>attRows.find(row=>row.attachment_id===a.附件编号&&row.version===a.资料版本&&row.category===a.分类&&row.expected_digest===a.内容摘要);
   const groups=sourcePictureGroups(snapshot).map(group=>({label:group.label,state:group.state,files:group.files.map(a=>{
    const row=rowFor(a);
    return row?toAttachment(row,true):{attachmentId:a.附件编号,category:a.分类,fileName:a.文件名,contentType:a.实际类型,byteSize:a.字节数,version:a.资料版本,status:'pending'};
   })}));
   const pendingAttachments=snapshot.附件清单.some(a=>!rowFor(a)?.verified);
   const orderType=fieldText(snapshot.订单类型);
   return {sequence:Number(o.source_seq),orderType,orderTypeState:snapshot.订单类型.状态,groups,pendingAttachments,
    canAdoptTypeOnly:workflow.sourceAdoption?.typeOnly.length===0,canAdopt:workflow.sourceAdoption?.all.length===0};
  })():undefined;
  const sourceBaseline=o.source_conflict&&o.order_source==='aibj'&&u.role!=='supplier'
   ?(await db.query<{snapshot:Snapshot}>(`SELECT v.snapshot FROM orders o JOIN source_versions v ON v.contract_id=o.source_id
     WHERE o.id=$1 ORDER BY (v.received_at=o.created_at) DESC,v.received_at,v.seq LIMIT 1`,[o.id])).rows[0]
   :undefined;
  return {
   ...orderDto(o,u),...workflow,shipments,changes,draft,attachments,shipmentExceptions,
   ...(sourceReview?{sourceReview}:{}),
   ...(sourceBaseline?{sourceConflictDifferences:sourceConflictDifferences(o.source_snapshot,sourceBaseline.snapshot)}:{})
  };
 });

 app.get<{Params:{id:string;attachmentId:string};Querystring:{ref?:string;candidate?:string}}>('/api/orders/:id/attachments/:attachmentId',async(req,reply)=>{
  const u=requireUser(req);const o=await loadOrder(db,req.params.id,u);
  const candidate=req.query.candidate==='1';
  if(candidate&&(u.role==='supplier'||!req.query.ref))fail(404,'附件不存在或尚未完成核验');
  const row=(await db.query(`SELECT a.content_type,a.file_name,a.storage_path,a.expected_digest,a.byte_size
   FROM order_attachments a JOIN orders current_order ON current_order.id=a.order_id
   WHERE a.order_id=$1 AND a.attachment_id=$2 AND ($3::text IS NULL OR a.id=$3)
   AND a.status='verified' AND a.actual_digest=a.expected_digest AND a.storage_path IS NOT NULL
   AND ${candidate?`current_order.source_details_accepted_seq<current_order.source_seq AND a.source_import AND EXISTS (
     SELECT 1 FROM jsonb_array_elements(current_order.source_snapshot->'附件清单') item
     WHERE a.attachment_id=item->>'附件编号' AND a.version=item->>'资料版本' AND a.category=item->>'分类' AND a.expected_digest=item->>'内容摘要')`:'a.adopted'}
   ORDER BY a.created_at DESC,a.id LIMIT 1`,[o.id,req.params.attachmentId,req.query.ref??null])).rows[0];
  if(!row)fail(404,'附件不存在或尚未完成核验');
  const content=await readVerifiedAttachmentFile(config,row.storage_path);
  if(content.length!==row.byte_size||createHash('sha256').update(content).digest('hex')!==row.expected_digest)fail(404,'附件文件核验失败，请联系管理员');
  const encodedName=encodeURIComponent(row.file_name||'image');
  reply
   .header('Content-Type',row.content_type)
   .header('Content-Disposition',`inline; filename*=UTF-8''${encodedName}`)
   .header('Cache-Control','private, no-store')
   .header('X-Content-Type-Options','nosniff');
  return reply.send(content);
 });

 app.post<{Params:{id:string}}>('/api/orders/:id/adopt-source-details',async req=>{
  requireInternal(req);
  const {sequence,scope}=z.object({sequence:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),scope:z.enum(['type-only','all']).default('all')}).strict().parse(req.body);
  return db.transaction(async c=>{
   const actor=await requireCurrentActor(c,req,['superadmin','admin','buyer']);
   const order=await loadOrder(c,req.params.id,actor,true);
   if(order.order_source!=='aibj'||Number(order.source_seq)!==sequence)fail(409,'来源版本已变化，请刷新后重新核对');
   const snapshot:Snapshot=order.source_snapshot;
   if(snapshot.来源状态!=='已下发'||order.production_state!=='normal')fail(409,'当前订单状态不允许采用来源资料');
   if(!order.buyer_enabled||!order.buyer_union_id||order.supplier_code!==snapshot.供应商永久编号||order.buyer_union_id!==snapshot.采购员飞书统一身份){
    fail(409,'请先核对供应商档案及采购负责人身份');
   }
   if(scope==='type-only'){
    if(order.status!=='review')fail(409,'仅待下发订单可以单独采用订单类型');
    const type=fieldText(snapshot.订单类型);
    if(!type.trim())fail(409,'来源未提供可单独采用的订单类型');
    const previousType=order.execution.orderType??'';
    if(previousType===type)return {ok:true};
    if(Number(order.source_details_accepted_seq)===sequence)fail(409,'该版本的订单资料已经核对');
    await c.query('UPDATE orders SET execution=$2,updated_at=now() WHERE id=$1',[order.id,JSON.stringify({...order.execution,orderType:type})]);
    await audit(c,actor.id,AUDIT_ACTIONS.ADOPT_SOURCE_ORDER_TYPE,order.id,order.supplier_id,{sequence,previousOrderType:previousType,orderType:type});
    return {ok:true};
   }
   if(Number(order.source_details_accepted_seq)===sequence)return {ok:true};
   const adopted=await adoptSourceDetails(c,order);
   await audit(c,actor.id,AUDIT_ACTIONS.ADOPT_SOURCE_DETAILS,order.id,order.supplier_id,{sequence,previousOrderType:adopted.previousType,orderType:adopted.type});
   return {ok:true};
  });
 });

 app.post<{Params:{id:string}}>('/api/orders/:id/confirm-source-differences',async req=>{
  requireInternal(req);
  const {sequence}=z.object({sequence:z.number().int().positive().max(Number.MAX_SAFE_INTEGER)}).strict().parse(req.body);
  return db.transaction(async c=>{
   const actor=await requireCurrentActor(c,req,['superadmin','admin','buyer']);
   const order=await loadOrder(c,req.params.id,actor,true);
   if(order.order_source!=='aibj')fail(409,'采购自建订单没有来源差异');
   if(order.status!=='review')fail(409,'仅待下发订单可以确认来源差异');
   if(Number(order.source_seq)!==sequence)fail(409,'来源版本已变化，请刷新后重新核对');
   if(Number(order.source_details_accepted_seq)!==Number(order.source_seq))fail(409,'请先采用本版来源订单类型与图片');
   if(!order.source_conflict)return {ok:true};
   if(order.warnings.includes('来源同步序号存在缺口'))fail(409,'来源同步序号存在缺口，请先向尚达 PCM 补查来源');
   const baseline=(await c.query<{snapshot:Snapshot}>(`SELECT v.snapshot FROM orders o JOIN source_versions v ON v.contract_id=o.source_id
    WHERE o.id=$1 ORDER BY (v.received_at=o.created_at) DESC,v.received_at,v.seq LIMIT 1`,[order.id])).rows[0];
   const differences=baseline?sourceConflictDifferences(order.source_snapshot,baseline.snapshot):[];
   await c.query('UPDATE orders SET source_conflict=false,updated_at=now() WHERE id=$1',[order.id]);
   await audit(c,actor.id,AUDIT_ACTIONS.CONFIRM_SOURCE_DIFFERENCES,order.id,order.supplier_id,{sequence,differences:differences.map(item=>item.label)});
   return {ok:true};
  });
 });

 app.post<{Params:{id:string}}>('/api/orders/:id/reconcile-source',async req=>{
  const u=requireInternal(req);
  const o=await loadOrder(db,req.params.id,u);
  if(!canManageOrder(u,o))fail(404,'订单不存在或无权查看');
  if(o.order_source==='manual')fail(409,'自建采购订单无尚达 PCM 来源合同可补查');
  return reconcileOrderFromAibj(db,config,req.params.id,u.id);
 });

 app.post<{Params:{id:string}}>('/api/orders/:id/sync-attachments',async req=>{
  const u=requireInternal(req);
  const o=await loadOrder(db,req.params.id,u);
  if(!canManageOrder(u,o))fail(404,'订单不存在或无权查看');
  if(o.order_source==='manual')fail(409,'自建采购订单无需向尚达 PCM 拉取附件');
  return syncOrderAttachments(db,config,req.params.id,u.id);
 });

  app.post('/api/orders/publish-batch',async req=>{
  requireInternal(req);
  const body=publishBatchPayloadSchema.parse(req.body??{});
  const uniqueItems=new Map<string,typeof body.items[number]>();
  for(const item of body.items){
   if(!uniqueItems.has(item.id))uniqueItems.set(item.id,item);
  }
  const orderedIds=[...uniqueItems.keys()];
  return db.transaction(async c=>{
   const actor=await requireCurrentActor(c,req,['superadmin','admin','buyer']);
   const sortedIds=[...orderedIds].sort();
   const pointers=(await c.query<{id:string;supplier_id:string|null}>('SELECT id,supplier_id FROM orders WHERE id=ANY($1::text[])',[sortedIds])).rows;
   const supplierIds=[...new Set(pointers.map(p=>p.supplier_id).filter((sid):sid is string=>Boolean(sid)))].sort();
   if(supplierIds.length)await c.query('SELECT id FROM suppliers WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE',[supplierIds]);
   const rows=(await c.query(`SELECT o.*,s.name AS supplier_name,s.buyer_id,s.active AS supplier_active,s.lead_days AS supplier_lead_days,u.display_name AS buyer_name,u.avatar_url AS buyer_avatar_url,
    s.source_id AS supplier_code,u.union_id AS buyer_union_id,u.active AS buyer_active,(u.active AND (u.role='buyer' OR u.is_buyer)) AS buyer_enabled
    FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id LEFT JOIN app_users u ON u.id=s.buyer_id
    WHERE o.id=ANY($1::text[]) ORDER BY o.id FOR UPDATE OF o`,[sortedIds])).rows;
   const byId=new Map<string,any>(rows.map(r=>[r.id,r]));

   const purchaseDate=beijingDate();
   const dispatchedAt=new Date();
   const outcomes:Array<{id:string;state:'success'|'failed';reason?:string}>=[];
   const publishedIds:string[]=[];

   for(const id of orderedIds){
    const item=uniqueItems.get(id)!;
    const o=byId.get(id);
    if(!o||!canReadOrder(actor,o,false)){
     outcomes.push({id,state:'failed',reason:'订单不存在或无权查看'});
     continue;
    }
    if(!canManageOrder(actor,o)){
     outcomes.push({id,state:'failed',reason:'当前账号没有办理权限'});
     continue;
    }
    if(!o.supplier_active){
     outcomes.push({id,state:'failed',reason:'供应商档案不可用，请联系管理员'});
     continue;
    }
    if(o.status==='published'){
     outcomes.push({id,state:'failed',reason:'订单已下发，请刷新查看'});
     continue;
    }
    if(item.expectedSourceSequence!==undefined&&Number(o.source_seq)!==item.expectedSourceSequence){
     outcomes.push({id,state:'failed',reason:'来源版本已变化，请刷新后重新核对'});
     continue;
    }
    if(item.expectedPurchaseNo!==undefined&&o.purchase_no!==item.expectedPurchaseNo){
     outcomes.push({id,state:'failed',reason:'采购单号已变化，请刷新后重新核对'});
     continue;
    }
    const isManual=o.order_source==='manual';
    const purchaseNo=o.purchase_no;
    if(!purchaseNo){
     outcomes.push({id,state:'failed',reason:'请填写采购单号后再下发'});
     continue;
    }
    try{
     const validated=await assertPurchaseNoUnique(c,purchaseNo,{orderIds:[o.id],batchNo:o.source_batch_no,fillGroupId:o.purchase_no_fill_group_id});
     const warnings=orderPublishBlockers(o,isManual?new Set():await loadVerifiedAttachmentKeys(c,o.id));
     if(warnings.length){
      outcomes.push({id,state:'failed',reason:'暂不能发布：'+warnings.join('；')});
      continue;
     }
     const exec={...o.execution,dueDate:'',urgent:!!item.urgent};
     if(isManual){
      exec.totalSilverWeight=computeTotalSilverWeight(o.effective_quantity,exec.singleSilverWeight);
      exec.totalAmount=computeOrderTotalAmount(o.effective_quantity,exec.laborFee,exec.versionFee,exec.sampleFee);
     }
     await c.query(
      `UPDATE orders SET status='published',display_no=$2,purchase_no=$3,purchase_date=$4,published_at=$5,execution=$6,warnings='[]',updated_at=now() WHERE id=$1`,
      [o.id,validated,validated,purchaseDate,dispatchedAt.toISOString(),JSON.stringify(exec)]
     );
     await audit(c,actor.id,AUDIT_ACTIONS.PUBLISH_ORDER,o.id,o.supplier_id,{name:validated,purchaseDate,previousDueDate:o.execution?.dueDate??null,dueDate:exec.dueDate??null});
     publishedIds.push(o.id);
     outcomes.push({id,state:'success'});
    }catch(err:any){
     outcomes.push({id,state:'failed',reason:err?.message||'下发失败，请核对订单资料'});
    }
   }

   const dispatchBatches=publishedIds.length
    ?await createSupplierDispatchBatches(c,config,actor.id,publishedIds,dispatchedAt)
    :[];

   return {
    ok:true,
    publishedCount:publishedIds.length,
    outcomes,
    dispatchBatches
   };
  });
 });

 app.post<{Params:{id:string}}>('/api/orders/:id/publish',async req=>{
  requireInternal(req);
  const body=publishOrderPayloadSchema.parse(req.body??{});
  return db.transaction(async c=>{
   const actor=await requireCurrentActor(c,req,['superadmin','admin','buyer']);
   const o=await loadOrder(c,req.params.id,actor,true);
   if(o.status==='published'){
    if(body.expectedPurchaseNo!==undefined)fail(409,'订单已下发，请刷新查看');
    return {ok:true};
   }
   if(body.expectedSourceSequence!==undefined&&Number(o.source_seq)!==body.expectedSourceSequence)fail(409,'来源版本已变化，请刷新后重新核对');
   if(body.expectedPurchaseNo!==undefined&&o.purchase_no!==body.expectedPurchaseNo)fail(409,'采购单号已变化，请刷新后重新核对');
   const isManual=o.order_source==='manual';
   let nextDisplayNo:string=o.display_no;
   let nextPurchaseNo:string|null=o.purchase_no;
   const purchaseNo=body.purchaseNo??o.purchase_no;
   if(!purchaseNo)fail(400,'请填写采购单号后再下发');
   const keepFillGroup=samePurchaseNo(purchaseNo,o.purchase_no);
   const validated=await assertPurchaseNoUnique(c,purchaseNo,{orderIds:[o.id],batchNo:o.source_batch_no,fillGroupId:keepFillGroup?o.purchase_no_fill_group_id:null});
   nextDisplayNo=validated;
   nextPurchaseNo=validated;
   const warnings=orderPublishBlockers(o,isManual?new Set():await loadVerifiedAttachmentKeys(c,o.id));
   if(warnings.length)fail(409,'暂不能发布：'+warnings.join('；'));
   const purchaseDate=beijingDate();
   const dispatchedAt=new Date();
   const exec={...o.execution,dueDate:'',urgent:!!body.urgent};
   if(isManual){
    exec.totalSilverWeight=computeTotalSilverWeight(o.effective_quantity,exec.singleSilverWeight);
    exec.totalAmount=computeOrderTotalAmount(o.effective_quantity,exec.laborFee,exec.versionFee,exec.sampleFee);
   }
   await c.query(
    `UPDATE orders SET status='published',display_no=$2,purchase_no=$3,purchase_date=$4,published_at=$5,execution=$6,warnings='[]',purchase_no_fill_group_id=CASE WHEN $7::boolean THEN purchase_no_fill_group_id ELSE NULL END,updated_at=now() WHERE id=$1`,
    [o.id,nextDisplayNo,nextPurchaseNo,purchaseDate,dispatchedAt.toISOString(),JSON.stringify(exec),keepFillGroup]
   );
   await audit(c,actor.id,AUDIT_ACTIONS.PUBLISH_ORDER,o.id,o.supplier_id,{name:nextDisplayNo,purchaseDate,previousDueDate:o.execution?.dueDate??null,dueDate:exec.dueDate??null});
   const dispatchBatches=await createSupplierDispatchBatches(c,config,actor.id,[o.id],dispatchedAt);
   return {ok:true,number:nextDisplayNo,purchaseDate,dueDate:exec.dueDate??'',dispatchBatches};
  });
 });
}
