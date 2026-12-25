import {randomUUID} from 'node:crypto';
import Decimal from 'decimal.js';
import type {FastifyInstance} from 'fastify';
import type {Database,Queryable} from './db.js';
import {requireCurrentActor} from './actor.js';
import {audit,canManageOrder,canReadOrder,fail,requireInternal,requireUser,type User} from './auth.js';
import {orderVisibilityFilter,parseListQuery} from './access.js';
import {beijingDate,requestContext} from './context.js';
import {digest} from './integration.js';
import {attachmentUrl,PRODUCT_IMAGE_SQL} from './source-order-details.js';
import {
 formatQty,
 overShipmentRequestPayloadSchema,
 shipmentExceptionReviewPayloadSchema,
 SHORTAGE_CLOSE_MAX_QUANTITY,
 shortageCloseRequestPayloadSchema
} from '../shared/contracts.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';

export type CreatedOverShipmentRequest={
 id:string;
 orderId:string;
 orderNumber:string;
 sku:string;
 supplierName:string;
 requestedQuantity:string;
 overQuantity:string;
 shippedOn:string;
 reason:string;
};

export async function createOverShipmentRequestInTx(
 c:Queryable,
 u:User,
 order:any,
 input:{
  quantity:string;
  shippedOn:string;
  singleSilverWeight:string;
  totalSilverWeight:string;
  stoneWeight:string;
  note:string;
  reason:string;
  requestKey:string;
 }
):Promise<CreatedOverShipmentRequest>{
 const existing=(await c.query(
  'SELECT id,order_id,requested_quantity,over_quantity,shipped_on::text AS shipped_on,reason FROM shipment_exception_requests WHERE actor_id=$1 AND request_key=$2',
  [u.id,input.requestKey]
 )).rows[0];
 if(existing){
  return {
   id:existing.id,
   orderId:existing.order_id,
   orderNumber:order.purchase_no||order.display_no||'',
   sku:order.execution?.sku??'',
   supplierName:order.supplier_name??'',
   requestedQuantity:String(existing.requested_quantity),
   overQuantity:String(existing.over_quantity),
   shippedOn:existing.shipped_on,
   reason:existing.reason
  };
 }
 if(!order.supplier_active)fail(409,'供应商档案不可用，请联系管理员');
 if(order.status!=='published')fail(409,'订单尚未下发，无法申请超发');
 if(order.production_state!=='normal')fail(409,'当前生产状态暂不可申请超发');
 if(order.short_closed_at)fail(409,'该 SKU 已短缺结单，无法继续超发');
 if(order.effective_quantity===null||order.effective_quantity===undefined)fail(409,'订单应交总量待核对，无法申请超发');

 const eff=new Decimal(order.effective_quantity);
 const shipped=new Decimal(order.shipped_quantity??0);
 const reqQty=new Decimal(input.quantity);
 const remaining=Decimal.max(0,eff.minus(shipped));
 if(reqQty.lte(remaining)){
  fail(400,`SKU ${order.execution?.sku??''} 本次数量未超过剩余可发量（${formatQty(remaining.toFixed(4))}），请直接正常发货`);
 }
 const overQty=shipped.plus(reqQty).minus(Decimal.max(eff,shipped));
 const id=randomUUID();
 await c.query(
  `INSERT INTO shipment_exception_requests(
    id,kind,status,order_id,supplier_id,actor_id,request_key,
    requested_quantity,over_quantity,shipped_on,
    single_silver_weight,total_silver_weight,stone_weight,note,reason
   ) VALUES($1,'over_shipment','pending',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
  [
   id,order.id,order.supplier_id,u.id,input.requestKey,
   reqQty.toFixed(4),overQty.toFixed(4),input.shippedOn,
   input.singleSilverWeight,input.totalSilverWeight,input.stoneWeight,
   input.note,input.reason
  ]
 );
 await audit(c,u.id,AUDIT_ACTIONS.REQUEST_OVER_SHIPMENT,order.id,order.supplier_id,{
  requestId:id,
  name:order.execution?.sku||order.purchase_no||'',
  quantity:reqQty.toFixed(4),
  overQuantity:overQty.toFixed(4),
  shippedOn:input.shippedOn,
  reason:input.reason
 });
 return {
  id,
  orderId:order.id,
  orderNumber:order.purchase_no||order.display_no||'',
  sku:order.execution?.sku??'',
  supplierName:order.supplier_name??'',
  requestedQuantity:reqQty.toFixed(4),
  overQuantity:overQty.toFixed(4),
  shippedOn:input.shippedOn,
  reason:input.reason
 };
}

function exceptionDto(r:any,user:User){
 const canReview=user.role!=='supplier'&&user.role!=='follower'&&r.status==='pending'&&canManageOrder(user,{buyer_id:r.buyer_id});
 const eff=r.order_effective_quantity!==null&&r.order_effective_quantity!==undefined?new Decimal(r.order_effective_quantity):null;
 const shipped=new Decimal(r.order_shipped_quantity??0);
 const shortClosed=new Decimal(r.order_short_closed_quantity??0);
 const remaining=eff?Decimal.max(0,eff.minus(shipped).minus(shortClosed)).toFixed(4):null;
 const overShipped=eff?Decimal.max(0,shipped.minus(eff)).toFixed(4):'0';
 return {
  id:r.id,
  kind:r.kind as 'over_shipment'|'shortage_close',
  status:r.status as 'pending'|'approved'|'rejected',
  orderId:r.order_id,
  orderNumber:r.order_number??'',
  sku:r.sku??'',
  unit:r.unit||'件',
  supplierId:r.supplier_id,
  supplierName:r.supplier_name??'',
  buyerName:r.buyer_name??'',
  actorName:r.actor_name??'',
  reviewerName:r.reviewer_name??null,
  requestedQuantity:r.requested_quantity!==null&&r.requested_quantity!==undefined?String(r.requested_quantity):null,
  overQuantity:r.over_quantity!==null&&r.over_quantity!==undefined?String(r.over_quantity):null,
  shortageQuantity:r.shortage_quantity!==null&&r.shortage_quantity!==undefined?String(r.shortage_quantity):null,
  shippedOn:r.shipped_on??null,
  singleSilverWeight:r.single_silver_weight??'',
  totalSilverWeight:r.total_silver_weight??'',
  stoneWeight:r.stone_weight??'',
  note:r.note??'',
  reason:r.reason??'',
  reviewNote:r.review_note??'',
  reviewedAt:r.reviewed_at??null,
  shipmentId:r.shipment_id??null,
  batchId:r.batch_id??null,
  shipmentNo:r.shipment_no??null,
  orderEffectiveQuantity:r.order_effective_quantity!==null&&r.order_effective_quantity!==undefined?String(r.order_effective_quantity):null,
  orderShippedQuantity:String(r.order_shipped_quantity??'0'),
  orderRemainingQuantity:remaining,
  orderOverShippedQuantity:overShipped,
  orderShortClosedQuantity:String(r.order_short_closed_quantity??'0'),
  productImageUrl:r.product_image?attachmentUrl(r.order_id,r.product_image):null,
  canReview,
  createdAt:r.created_at,
  updatedAt:r.updated_at
 };
}

export async function loadOrderShipmentExceptions(db:Queryable,orderId:string,user:User){
 if(user.role==='follower')return [];
 const rows=(await db.query(
  `SELECT r.id,r.kind,r.status,r.order_id,r.supplier_id,r.requested_quantity,r.over_quantity,r.shortage_quantity,
    r.shipped_on::text AS shipped_on,r.single_silver_weight,r.total_silver_weight,r.stone_weight,
    r.note,r.reason,r.review_note,r.reviewed_at,r.shipment_id,r.batch_id,r.created_at,r.updated_at,
    COALESCE(o.purchase_no,o.display_no,'') AS order_number,
    COALESCE(o.execution->>'sku','') AS sku,
    COALESCE(NULLIF(o.execution->>'unit',''),'件') AS unit,
    o.effective_quantity AS order_effective_quantity,
    o.shipped_quantity AS order_shipped_quantity,
    o.short_closed_quantity AS order_short_closed_quantity,
    s.name AS supplier_name,s.buyer_id,
    bu.display_name AS buyer_name,
    au.display_name AS actor_name,
    ru.display_name AS reviewer_name,
    sh.shipment_no,
    ${PRODUCT_IMAGE_SQL}
   FROM shipment_exception_requests r
   JOIN orders o ON o.id=r.order_id
   LEFT JOIN suppliers s ON s.id=o.supplier_id
   LEFT JOIN app_users bu ON bu.id=s.buyer_id
   LEFT JOIN app_users au ON au.id=r.actor_id
   LEFT JOIN app_users ru ON ru.id=r.reviewer_id
   LEFT JOIN shipments sh ON sh.id=r.shipment_id
   WHERE r.order_id=$1
   ORDER BY (r.status='pending') DESC, r.created_at DESC, r.id DESC`,
  [orderId]
 )).rows;
 return rows.map(row=>exceptionDto(row,user));
}

export async function registerShipmentExceptions(app:FastifyInstance,db:Database){
 app.get('/api/shipment-exceptions',async(req,reply)=>{
  const u=requireUser(req);
  if(u.role==='follower')fail(403,'当前角色无权查看超发与短缺审批');
  const rawQuery=req.query as Record<string,unknown>;
  const query=parseListQuery(rawQuery,50,200);
  const vis=orderVisibilityFilter(u,'o','s');
  const params:unknown[]=[...vis.params];
  const conditions=[vis.clause];

  const kind=typeof rawQuery?.kind==='string'?rawQuery.kind.trim():'';
  if(kind){
   if(!['over_shipment','shortage_close'].includes(kind))fail(400,'异常审批类型无效');
   params.push(kind);
   conditions.push(`r.kind=$${params.length}`);
  }
  const status=typeof rawQuery?.status==='string'?rawQuery.status.trim():'';
  if(status){
   if(!['pending','approved','rejected'].includes(status))fail(400,'审批状态无效');
   params.push(status);
   conditions.push(`r.status=$${params.length}`);
  }
  const orderId=typeof rawQuery?.orderId==='string'?rawQuery.orderId.trim():'';
  if(orderId){
   params.push(orderId);
   conditions.push(`r.order_id=$${params.length}`);
  }
  if(query.q){
   params.push(`%${query.q}%`);
   const idx=params.length;
   conditions.push(`(COALESCE(o.purchase_no,o.display_no,'') ILIKE $${idx} OR COALESCE(o.execution->>'sku','') ILIKE $${idx} OR COALESCE(s.name,'') ILIKE $${idx} OR r.reason ILIKE $${idx} OR r.review_note ILIKE $${idx} OR COALESCE(au.display_name,'') ILIKE $${idx})`);
  }

  const where=conditions.join(' AND ');
  const limitIdx=params.length+1,offsetIdx=params.length+2;
  const [totalRes,pendingRes,rowsRes]=await Promise.all([
   db.query<{n:number}>(
    `SELECT count(*)::int AS n
     FROM shipment_exception_requests r
     JOIN orders o ON o.id=r.order_id
     LEFT JOIN suppliers s ON s.id=o.supplier_id
     LEFT JOIN app_users au ON au.id=r.actor_id
     WHERE ${where}`,
    params
   ),
   db.query<{n:number}>(
    `SELECT count(*)::int AS n
     FROM shipment_exception_requests r
     JOIN orders o ON o.id=r.order_id
     LEFT JOIN suppliers s ON s.id=o.supplier_id
     WHERE (${vis.clause}) AND r.status='pending'`,
    vis.params
   ),
   db.query(
    `SELECT r.id,r.kind,r.status,r.order_id,r.supplier_id,r.requested_quantity,r.over_quantity,r.shortage_quantity,
      r.shipped_on::text AS shipped_on,r.single_silver_weight,r.total_silver_weight,r.stone_weight,
      r.note,r.reason,r.review_note,r.reviewed_at,r.shipment_id,r.batch_id,r.created_at,r.updated_at,
      COALESCE(o.purchase_no,o.display_no,'') AS order_number,
      COALESCE(o.execution->>'sku','') AS sku,
      COALESCE(NULLIF(o.execution->>'unit',''),'件') AS unit,
      o.effective_quantity AS order_effective_quantity,
      o.shipped_quantity AS order_shipped_quantity,
      o.short_closed_quantity AS order_short_closed_quantity,
      s.name AS supplier_name,s.buyer_id,
      bu.display_name AS buyer_name,
      au.display_name AS actor_name,
      ru.display_name AS reviewer_name,
      sh.shipment_no,
      ${PRODUCT_IMAGE_SQL}
     FROM shipment_exception_requests r
     JOIN orders o ON o.id=r.order_id
     LEFT JOIN suppliers s ON s.id=o.supplier_id
     LEFT JOIN app_users bu ON bu.id=s.buyer_id
     LEFT JOIN app_users au ON au.id=r.actor_id
     LEFT JOIN app_users ru ON ru.id=r.reviewer_id
     LEFT JOIN shipments sh ON sh.id=r.shipment_id
     WHERE ${where}
     ORDER BY (r.status='pending') DESC, r.created_at DESC, r.id DESC
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    [...params,query.limit,query.offset]
   )
  ]);

  const total=totalRes.rows[0]?.n??0;
  const pendingCount=pendingRes.rows[0]?.n??0;
  reply.header('X-Total-Count',String(total));
  const items=rowsRes.rows.map(row=>exceptionDto(row,u));
  return query.paged
   ?{items,total,pendingCount,page:query.page,pageSize:query.limit}
   :{items,total,pendingCount};
 });

 // Eligible SKUs for supplier shortage-close application (0 < remaining <= 3, no pending shortage close)
 app.get('/api/shipment-exceptions/shortage-eligible',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'仅供应商可查询可申请短缺结单的 SKU');
  const all=Boolean(u.all_suppliers);
  const rows=(await db.query(
   `SELECT o.id,COALESCE(o.purchase_no,o.display_no,'') AS number,
     COALESCE(o.execution->>'sku','') AS sku,
     COALESCE(NULLIF(o.execution->>'unit',''),'件') AS unit,
     s.name AS "supplierName",
     o.effective_quantity AS "effectiveQuantity",
     o.shipped_quantity AS "shippedQuantity",
     (o.effective_quantity - o.shipped_quantity) AS "shortageQuantity",
     ${PRODUCT_IMAGE_SQL}
    FROM orders o
    LEFT JOIN suppliers s ON s.id=o.supplier_id
    WHERE ${all?'TRUE':'o.supplier_id=$1'}
      AND o.status='published'
      AND o.production_state='normal'
      AND o.short_closed_at IS NULL
      AND o.effective_quantity IS NOT NULL
      AND (o.effective_quantity - o.shipped_quantity) > 0
      AND (o.effective_quantity - o.shipped_quantity) <= ${all?'$1':'$2'}::numeric
      AND NOT EXISTS (
       SELECT 1 FROM shipment_exception_requests r
       WHERE r.order_id=o.id AND r.kind='shortage_close' AND r.status='pending'
      )
    ORDER BY o.updated_at DESC, o.id`,
   all?[SHORTAGE_CLOSE_MAX_QUANTITY]:[u.supplier_id,SHORTAGE_CLOSE_MAX_QUANTITY]
  )).rows;
  return {
   maxShortage:SHORTAGE_CLOSE_MAX_QUANTITY,
   items:rows.map(r=>({
    id:r.id,
    number:r.number,
    sku:r.sku,
    unit:r.unit||'件',
    supplierName:r.supplierName??'',
    effectiveQuantity:String(r.effectiveQuantity),
    shippedQuantity:String(r.shippedQuantity),
    shortageQuantity:String(r.shortageQuantity),
    productImageUrl:r.product_image?attachmentUrl(r.id,r.product_image):null
   }))
  };
 });

 app.post('/api/shipment-exceptions/over-shipment',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'请由供应商提交 SKU 超发申请');
  const b=overShipmentRequestPayloadSchema.parse(req.body);
  const today=beijingDate();
  if(b.shippedOn>today)fail(400,'发货日期不能晚于今天');
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`over-ship:${u.id}:${b.requestKey}`]);
   const pointer=(await c.query<{supplier_id:string|null}>('SELECT supplier_id FROM orders WHERE id=$1',[b.orderId])).rows[0];
   if(!pointer)fail(404,'SKU 订单不存在或无权操作');
   if(pointer.supplier_id)await c.query('SELECT id FROM suppliers WHERE id=$1 FOR SHARE',[pointer.supplier_id]);
   const order=(await c.query(
    `SELECT o.*,s.name AS supplier_name,s.buyer_id,s.active AS supplier_active
     FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
     WHERE o.id=$1 FOR UPDATE OF o`,
    [b.orderId]
   )).rows[0];
   if(!order||!canReadOrder(u,order,false))fail(404,'SKU 订单不存在或无权操作');
   return createOverShipmentRequestInTx(c,u,order,{
    quantity:b.quantity,
    shippedOn:b.shippedOn,
    singleSilverWeight:b.singleSilverWeight,
    totalSilverWeight:b.totalSilverWeight,
    stoneWeight:b.stoneWeight,
    note:b.note,
    reason:b.reason,
    requestKey:b.requestKey
   });
  });
 });

 app.post('/api/shipment-exceptions/shortage-close',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'请由供应商提交 SKU 短缺结单申请');
  const b=shortageCloseRequestPayloadSchema.parse(req.body);
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`short-close:${u.id}:${b.requestKey}`]);
   const existing=(await c.query(
    'SELECT id,order_id,shortage_quantity,reason FROM shipment_exception_requests WHERE actor_id=$1 AND request_key=$2',
    [u.id,b.requestKey]
   )).rows[0];
   if(existing){
    return {
     id:existing.id,
     orderId:existing.order_id,
     shortageQuantity:String(existing.shortage_quantity),
     reason:existing.reason
    };
   }
   const pointer=(await c.query<{supplier_id:string|null}>('SELECT supplier_id FROM orders WHERE id=$1',[b.orderId])).rows[0];
   if(!pointer)fail(404,'SKU 订单不存在或无权操作');
   if(pointer.supplier_id)await c.query('SELECT id FROM suppliers WHERE id=$1 FOR SHARE',[pointer.supplier_id]);
   const order=(await c.query(
    `SELECT o.*,s.name AS supplier_name,s.buyer_id,s.active AS supplier_active
     FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
     WHERE o.id=$1 FOR UPDATE OF o`,
    [b.orderId]
   )).rows[0];
   if(!order||!canReadOrder(u,order,false))fail(404,'SKU 订单不存在或无权操作');
   if(!order.supplier_active)fail(409,'供应商档案不可用，请联系管理员');
   if(order.status!=='published')fail(409,'订单尚未下发，无法申请短缺结单');
   if(order.production_state!=='normal')fail(409,'当前生产状态暂不可申请短缺结单');
   if(order.short_closed_at)fail(409,'该 SKU 已短缺结单，无需重复申请');
   if(order.effective_quantity===null||order.effective_quantity===undefined)fail(409,'应交总量待核对，无法申请短缺结单');

   const eff=new Decimal(order.effective_quantity);
   const shipped=new Decimal(order.shipped_quantity??0);
   const remaining=eff.minus(shipped);
   const unit=order.execution?.unit||'件';
   if(remaining.lte(0))fail(409,'该 SKU 已发齐，无需申请短缺结单');
   if(remaining.gt(SHORTAGE_CLOSE_MAX_QUANTITY)){
    fail(400,`该 SKU 当前短缺 ${formatQty(remaining.toFixed(4))} ${unit}，超过 ${SHORTAGE_CLOSE_MAX_QUANTITY} 件上限，不可申请短缺结单`);
   }

   const pendingDup=(await c.query(
    "SELECT id FROM shipment_exception_requests WHERE order_id=$1 AND kind='shortage_close' AND status='pending'",
    [order.id]
   )).rows[0];
   if(pendingDup)fail(409,'该 SKU 已有待采购审批的短缺结单申请，请勿重复提交');

   const id=randomUUID();
   await c.query(
    `INSERT INTO shipment_exception_requests(
      id,kind,status,order_id,supplier_id,actor_id,request_key,shortage_quantity,reason
     ) VALUES($1,'shortage_close','pending',$2,$3,$4,$5,$6,$7)`,
    [id,order.id,order.supplier_id,u.id,b.requestKey,remaining.toFixed(4),b.reason]
   );
   await audit(c,u.id,AUDIT_ACTIONS.REQUEST_SHORTAGE_CLOSE,order.id,order.supplier_id,{
    requestId:id,
    name:order.execution?.sku||order.purchase_no||'',
    shortageQuantity:remaining.toFixed(4),
    reason:b.reason
   });
   return {
    id,
    orderId:order.id,
    shortageQuantity:remaining.toFixed(4),
    reason:b.reason
   };
  });
 });

 app.post<{Params:{id:string}}>('/api/shipment-exceptions/:id/review',async req=>{
  requireInternal(req);
  const b=shipmentExceptionReviewPayloadSchema.parse(req.body??{});
  if(b.decision==='reject'&&!b.reviewNote.trim())fail(400,'驳回申请时请填写说明原因');
  return db.transaction(async c=>{
   const actor=await requireCurrentActor(c,req,['superadmin','admin','buyer']);
   const pointer=(await c.query<{order_id:string;supplier_id:string}>('SELECT order_id,supplier_id FROM shipment_exception_requests WHERE id=$1',[req.params.id])).rows[0];
   if(!pointer)fail(404,'审批申请不存在或无权操作');
   await c.query('SELECT id FROM suppliers WHERE id=$1 FOR SHARE',[pointer.supplier_id]);
   const order=(await c.query(
    `SELECT o.*,s.name AS supplier_name,s.buyer_id,s.active AS supplier_active
     FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
     WHERE o.id=$1 FOR UPDATE OF o`,
    [pointer.order_id]
   )).rows[0];
   if(!order||!canManageOrder(actor,order))fail(404,'审批申请不存在或无权操作');

   const ex=(await c.query('SELECT *, shipped_on::text AS shipped_on_text FROM shipment_exception_requests WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
   if(!ex)fail(404,'审批申请不存在');
   if(ex.status!=='pending')fail(409,'该申请已审批处理，请刷新查看最新状态');

   if(b.decision==='reject'){
    await c.query(
     `UPDATE shipment_exception_requests SET status='rejected',reviewer_id=$2,reviewed_at=now(),review_note=$3,updated_at=now() WHERE id=$1`,
     [ex.id,actor.id,b.reviewNote.trim()]
    );
    await audit(
     c,
     actor.id,
     ex.kind==='over_shipment'?AUDIT_ACTIONS.REJECT_OVER_SHIPMENT:AUDIT_ACTIONS.REJECT_SHORTAGE_CLOSE,
     order.id,
     order.supplier_id,
     {requestId:ex.id,name:order.execution?.sku||order.purchase_no||'',reason:b.reviewNote.trim()}
    );
    return {ok:true,status:'rejected'};
   }

   // Approve
   if(!order.supplier_active)fail(409,'供应商档案不可用，无法批准');
   if(order.status!=='published')fail(409,'订单未处于已下发状态，无法批准');
   if(order.production_state!=='normal')fail(409,'订单当前处于暂停/恢复协商状态，暂不可批准');
   if(order.short_closed_at)fail(409,'该 SKU 已短缺结单，无法再次批准');
   if(order.effective_quantity===null||order.effective_quantity===undefined)fail(409,'订单应交总量待核对，无法批准');

   const eff=new Decimal(order.effective_quantity);
   const shipped=new Decimal(order.shipped_quantity??0);

   if(ex.kind==='shortage_close'){
    const liveRemaining=eff.minus(shipped);
    if(liveRemaining.lte(0))fail(409,'审批时该 SKU 已发齐，无需短缺结单，请驳回此申请');
    if(liveRemaining.gt(SHORTAGE_CLOSE_MAX_QUANTITY)){
     fail(409,`审批时该 SKU 剩余短缺 ${formatQty(liveRemaining.toFixed(4))}，已超过 ${SHORTAGE_CLOSE_MAX_QUANTITY} 件上限，无法批准短缺结单`);
    }
    await c.query(
     `UPDATE orders SET short_closed_quantity=$2,short_closed_at=now(),short_closed_by=$3,short_closed_reason=$4,updated_at=now() WHERE id=$1`,
     [order.id,liveRemaining.toFixed(4),actor.id,ex.reason]
    );
    await c.query(
     `UPDATE shipment_exception_requests SET status='approved',shortage_quantity=$2,reviewer_id=$3,reviewed_at=now(),review_note=$4,updated_at=now() WHERE id=$1`,
     [ex.id,liveRemaining.toFixed(4),actor.id,b.reviewNote.trim()]
    );
    await audit(c,actor.id,AUDIT_ACTIONS.APPROVE_SHORTAGE_CLOSE,order.id,order.supplier_id,{
     requestId:ex.id,
     name:order.execution?.sku||order.purchase_no||'',
     shortageQuantity:liveRemaining.toFixed(4),
     reason:b.reviewNote.trim()||ex.reason
    });
    return {ok:true,status:'approved',shortClosedQuantity:liveRemaining.toFixed(4)};
   }

   // Approve over_shipment: update approved_over_quantity, create formal shipment_batch & shipment, increment shipped_quantity
   const reqQty=new Decimal(ex.requested_quantity);
   const newShipped=shipped.plus(reqQty);
   const currentApprovedOver=new Decimal(order.approved_over_quantity??0);
   const neededOver=Decimal.max(0,newShipped.minus(eff));
   const thisOver=Decimal.max(0,newShipped.minus(Decimal.max(eff,shipped)));
   const nextApprovedOver=Decimal.max(currentApprovedOver,neededOver);
   const shippedOn=ex.shipped_on_text?String(ex.shipped_on_text).slice(0,10):beijingDate();
   const today=beijingDate();

   const batchId=randomUUID();
   const shipId=randomUUID();
   const seq=Number((await c.query<{seq:string}>("SELECT nextval('shipment_no_seq')::text AS seq")).rows[0].seq);
   const shipmentNo=`SH-${today.replaceAll('-','')}-${String(seq).padStart(4,'0')}`;
   const batchKey=`over-ship-approved:${ex.id}`;
   const itemDigest=digest({batchId,orderId:order.id,quantity:reqQty.toString(),shippedOn,overShipmentRequestId:ex.id});
   const combinedNote=[ex.note?.trim(),`超发审批通过：${ex.reason}`].filter(Boolean).join('；');

   await c.query(
    `INSERT INTO shipment_batches(id,shipment_no,supplier_id,actor_id,request_key,request_digest,shipped_on,total_items,total_quantity,note)
     VALUES($1,$2,$3,$4,$5,$6,$7,1,$8,$9)`,
    [batchId,shipmentNo,order.supplier_id,ex.actor_id,batchKey,itemDigest,shippedOn,reqQty.toFixed(4),combinedNote]
   );
   await c.query(
    `INSERT INTO shipments(id,batch_id,shipment_no,order_id,supplier_id,actor_id,request_key,request_digest,quantity,shipped_on,note,single_silver_weight,total_silver_weight,stone_weight)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [shipId,batchId,shipmentNo,order.id,order.supplier_id,ex.actor_id,batchKey,itemDigest,reqQty.toFixed(4),shippedOn,combinedNote,ex.single_silver_weight??'',ex.total_silver_weight??'',ex.stone_weight??'']
   );
   await c.query(
    `UPDATE orders SET approved_over_quantity=$2,shipped_quantity=shipped_quantity+$3,updated_at=now() WHERE id=$1`,
    [order.id,nextApprovedOver.toFixed(4),reqQty.toFixed(4)]
   );
   await c.query(
    `UPDATE shipment_exception_requests SET status='approved',over_quantity=$2,reviewer_id=$3,reviewed_at=now(),review_note=$4,shipment_id=$5,batch_id=$6,updated_at=now() WHERE id=$1`,
    [ex.id,thisOver.toFixed(4),actor.id,b.reviewNote.trim(),shipId,batchId]
   );
   const requestId=requestContext.getStore()?.requestId??null;
   await c.query(
    `INSERT INTO audit_logs(actor_id,action,order_id,supplier_id,detail,request_id) VALUES($1,$2,$3,$4,$5,$6)`,
    [
     actor.id,
     AUDIT_ACTIONS.APPROVE_OVER_SHIPMENT,
     order.id,
     order.supplier_id,
     JSON.stringify({
      requestId:ex.id,
      batchId,
      shipmentId:shipId,
      name:shipmentNo,
      quantity:reqQty.toFixed(4),
      overQuantity:thisOver.toFixed(4),
      totalOverQuantity:neededOver.toFixed(4),
      shippedOn,
      previousShippedQuantity:shipped.toString(),
      shippedQuantity:newShipped.toString(),
      reason:b.reviewNote.trim()||ex.reason
     }),
     requestId
    ]
   );
   return {ok:true,status:'approved',batchId,shipmentId:shipId,shipmentNo,overQuantity:thisOver.toFixed(4),totalOverQuantity:neededOver.toFixed(4)};
  });
 });
}
