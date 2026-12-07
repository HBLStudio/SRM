import {requireCurrentActor} from './actor.js';
import {randomUUID} from 'node:crypto';
import {Decimal} from 'decimal.js';
import type {FastifyInstance} from 'fastify';
import type {Database} from './db.js';
import {audit,fail,requireUser,type User} from './auth.js';
import {orderVisibilityFilter,parseListQuery} from './access.js';
import {digest} from './integration.js';
import {loadOrder} from './orders.js';
import {attachmentUrl,PRODUCT_IMAGE_SQL} from './source-order-details.js';
import {beijingDate} from './context.js';
import {dateStringSchema,nonnegativeQuantitySchema,positiveQuantitySchema,shipmentCommitPayloadSchema,shipmentDraftPayloadSchema} from '../shared/contracts.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';

export const quantitySchema=positiveQuantitySchema;
export const nonnegativeQuantity=nonnegativeQuantitySchema;
export const dateSchema=dateStringSchema;

export function buildShipmentListFilter(u:User,rawQuery:any){
 const vis=orderVisibilityFilter(u,'o','s');
 const query=parseListQuery(rawQuery,200,500);
 const params:unknown[]=[...vis.params];
 const conditions=[vis.clause];
 if(query.q){
  params.push(`%${query.q}%`);
  const idx=params.length;
  conditions.push(`(sh.shipment_no ILIKE $${idx} OR COALESCE(o.purchase_no,'') ILIKE $${idx} OR COALESCE(o.execution->>'sku','') ILIKE $${idx} OR COALESCE(s.name,'') ILIKE $${idx} OR COALESCE(u.display_name,'') ILIKE $${idx} OR sh.note ILIKE $${idx} OR sh.shipped_on::text ILIKE $${idx})`);
 }
 if(query.supplier){params.push(query.supplier);conditions.push(`s.name=$${params.length}`);}
 const shippedFrom=typeof rawQuery?.shippedFrom==='string'?rawQuery.shippedFrom.trim():'';
 const shippedTo=typeof rawQuery?.shippedTo==='string'?rawQuery.shippedTo.trim():'';
 if(shippedFrom&&!dateStringSchema.safeParse(shippedFrom).success)fail(400,'发货开始日期无效');
 if(shippedTo&&!dateStringSchema.safeParse(shippedTo).success)fail(400,'发货结束日期无效');
 if(shippedFrom&&shippedTo&&shippedFrom>shippedTo)fail(400,'发货开始日期不能晚于结束日期');
 if(shippedFrom){params.push(shippedFrom);conditions.push(`sh.shipped_on >= $${params.length}::date`);}
 if(shippedTo){params.push(shippedTo);conditions.push(`sh.shipped_on <= $${params.length}::date`);}
 const requestedSort=typeof rawQuery?.sort==='string'&&rawQuery.sort?rawQuery.sort:'shipped_desc';
 const sorts:Record<string,string>={
  shipped_desc:'sh.shipped_on DESC,sh.created_at DESC,sh.id',
  shipped_asc:'sh.shipped_on ASC,sh.created_at ASC,sh.id',
  confirmed_desc:'sh.created_at DESC,sh.id'
 };
 if(!sorts[requestedSort])fail(400,'发货记录排序方式无效');
 return {query,params,where:conditions.join(' AND '),orderBy:sorts[requestedSort]};
}

export async function registerShipments(app:FastifyInstance,db:Database){
 // Cascade selector endpoint: only uncompleted published orders belonging to current supplier
 app.get('/api/shipments/open-orders',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'仅供应商可使用出货单级联选择');
  const all=Boolean(u.all_suppliers);
  const supplier=all?null:(await db.query('SELECT id,name FROM suppliers WHERE id=$1 AND active',[u.supplier_id])).rows[0];
  if(!all&&!supplier)fail(409,'供应商档案不可用，请联系管理员');
  const rows=(await db.query(
   `SELECT o.id,COALESCE(o.purchase_no,'') AS number,o.execution->>'sku' AS sku,
    s.name AS supplier_name,
    COALESCE(NULLIF(o.execution->>'unit',''),'件') AS unit,
    o.effective_quantity AS "effectiveQuantity",o.shipped_quantity AS "shippedQuantity",
    o.execution->>'singleSilverWeight' AS "singleSilverWeight",
    o.execution->>'stoneWeight' AS "stoneWeight",
    ${PRODUCT_IMAGE_SQL}
    FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
    WHERE ${all?'TRUE':'o.supplier_id=$1'} AND o.status='published' AND NULLIF(BTRIM(o.purchase_no),'') IS NOT NULL AND o.effective_quantity IS NOT NULL AND o.shipped_quantity < o.effective_quantity
    ORDER BY o.updated_at DESC, o.id`,
   all?[]:[u.supplier_id]
  )).rows;
  return {
   supplierId:supplier?.id??'',
   supplierName:supplier?.name??'全部供应商',
   orders:rows.map(r=>({
    id:r.id,
    number:r.number,
    sku:r.sku??'',
    supplierName:r.supplier_name??'待关联供应商',
    unit:r.unit||'件',
    effectiveQuantity:r.effectiveQuantity,
    shippedQuantity:r.shippedQuantity,
    remainingQuantity:Decimal.max(0,new Decimal(r.effectiveQuantity).minus(r.shippedQuantity)).toFixed(4),
    singleSilverWeight:r.singleSilverWeight??'',
    stoneWeight:r.stoneWeight??'',
    productImageUrl:r.product_image?attachmentUrl(r.id,r.product_image):null
   }))
  };
 });

 app.get('/api/shipments',async(req,reply)=>{
  const u=requireUser(req);
  const {query,params,where,orderBy}=buildShipmentListFilter(u,req.query);
  const limitIdx=params.length+1,offsetIdx=params.length+2;
  const [totalRes,rowsRes]=await Promise.all([
   db.query<{n:number}>(
    `SELECT count(*)::int AS n FROM shipments sh JOIN orders o ON o.id=sh.order_id LEFT JOIN suppliers s ON s.id=o.supplier_id JOIN app_users u ON u.id=sh.actor_id WHERE ${where}`,
    params
   ),
   db.query(`WITH page AS (
     SELECT sh.id, sh.order_id, ROW_NUMBER() OVER (ORDER BY ${orderBy}) AS _ord
     FROM shipments sh
     JOIN orders o ON o.id=sh.order_id
     LEFT JOIN suppliers s ON s.id=o.supplier_id
     JOIN app_users u ON u.id=sh.actor_id
     WHERE ${where}
     ORDER BY ${orderBy}
     LIMIT $${limitIdx} OFFSET $${offsetIdx}
    ), ranked AS (
     SELECT sh.id, ROW_NUMBER() OVER (PARTITION BY sh.order_id ORDER BY sh.created_at ASC, sh.id ASC) AS batch_no
     FROM shipments sh
     WHERE sh.order_id IN (SELECT DISTINCT order_id FROM page)
    )
    SELECT sh.id,sh.shipment_no AS "shipmentNo",sh.order_id AS "orderId",
    COALESCE(o.purchase_no,'') AS "orderNumber",
    o.execution->>'sku' AS sku,COALESCE(NULLIF(o.execution->>'unit',''),'件') AS unit,
    s.name AS "supplierName",bu.display_name AS "buyerName",
    sh.quantity,sh.shipped_on::text AS "shippedOn",sh.note,
    sh.single_silver_weight AS "singleSilverWeight",sh.total_silver_weight AS "totalSilverWeight",sh.stone_weight AS "stoneWeight",
    u.display_name AS "actorName",
    sh.created_at AS "createdAt",r.batch_no::int AS "batchNo",
    o.effective_quantity AS "orderEffectiveQuantity",o.shipped_quantity AS "orderShippedQuantity",
    ${PRODUCT_IMAGE_SQL}
    FROM page p
    JOIN shipments sh ON sh.id=p.id
    JOIN ranked r ON r.id=sh.id
    JOIN orders o ON o.id=sh.order_id
    LEFT JOIN suppliers s ON s.id=o.supplier_id
    LEFT JOIN app_users bu ON bu.id=s.buyer_id
    JOIN app_users u ON u.id=sh.actor_id
    ORDER BY p._ord`,[...params,query.limit,query.offset])
  ]);
  const total=totalRes.rows[0]?.n??0;
  reply.header('X-Total-Count',String(total));
  const rows=rowsRes.rows.map(r=>({
   ...r,
   productImageUrl:r.product_image?attachmentUrl(r.orderId,r.product_image):null,
   product_image:undefined
  }));
  return query.paged?{items:rows,total,page:query.page,pageSize:query.limit}:rows;
 });

 app.put<{Params:{id:string}}>('/api/orders/:id/draft',async req=>{
  const u=requireUser(req);if(u.role!=='supplier')fail(403,'请由供应商登记实际发货');const b=shipmentDraftPayloadSchema.parse(req.body);
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);const o=await loadOrder(c,req.params.id,u,true);
   await c.query(
    `INSERT INTO shipment_drafts(id,user_id,order_id,quantity,shipped_on,note,single_silver_weight,total_silver_weight,stone_weight)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT(user_id,order_id) DO UPDATE SET quantity=$4,shipped_on=$5,note=$6,single_silver_weight=$7,total_silver_weight=$8,stone_weight=$9,updated_at=now()`,
    [randomUUID(),u.id,o.id,b.quantity,b.shippedOn,b.note,b.singleSilverWeight,b.totalSilverWeight,b.stoneWeight]
   );
   return {ok:true};
  });
 });

 app.post<{Params:{id:string}}>('/api/orders/:id/shipments',async req=>{
  const u=requireUser(req);if(u.role!=='supplier')fail(403,'请由供应商确认实际发货');
  const b=shipmentCommitPayloadSchema.parse(req.body);
  const today=beijingDate();
  if(b.shippedOn>today)fail(400,'发货日期不能晚于今天');
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`shipment:${u.id}:${b.requestKey}`]);
   const o=await loadOrder(c,req.params.id,u,true);
   const fingerprint=digest({
    orderId:o.id,quantity:new Decimal(b.quantity).toString(),shippedOn:b.shippedOn,note:b.note,
    singleSilverWeight:b.singleSilverWeight,totalSilverWeight:b.totalSilverWeight,stoneWeight:b.stoneWeight
   });
   const old=(await c.query('SELECT id,shipment_no,request_digest FROM shipments WHERE actor_id=$1 AND request_key=$2',[u.id,b.requestKey])).rows[0];
   if(old){if(old.request_digest!==fingerprint)fail(409,'相同提交编号的发货内容不同，请刷新后核对');return {id:old.id,shipmentNo:old.shipment_no};}
   if(o.effective_quantity===null||new Decimal(o.shipped_quantity).plus(b.quantity).gt(o.effective_quantity))fail(409,'本批数量超过当前剩余应发量，请核对或联系采购');
   const id=randomUUID();
   const seq=Number((await c.query<{seq:string}>("SELECT nextval('shipment_no_seq')::text AS seq")).rows[0].seq);
   const shipmentNo=`SH-${today.replaceAll('-','')}-${String(seq).padStart(4,'0')}`;
   await c.query(
    `INSERT INTO shipments(id,shipment_no,order_id,supplier_id,actor_id,request_key,request_digest,quantity,shipped_on,note,single_silver_weight,total_silver_weight,stone_weight)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [id,shipmentNo,o.id,o.supplier_id,u.id,b.requestKey,fingerprint,b.quantity,b.shippedOn,b.note,b.singleSilverWeight,b.totalSilverWeight,b.stoneWeight]
   );
   await c.query('UPDATE orders SET shipped_quantity=shipped_quantity+$2,updated_at=now() WHERE id=$1',[o.id,b.quantity]);
   await c.query('DELETE FROM shipment_drafts WHERE user_id=$1 AND order_id=$2',[u.id,o.id]);
   await audit(c,u.id,AUDIT_ACTIONS.CONFIRM_SHIPMENT,o.id,o.supplier_id,{quantity:b.quantity,shipmentId:id,name:shipmentNo,shippedOn:b.shippedOn,previousShippedQuantity:o.shipped_quantity,shippedQuantity:new Decimal(o.shipped_quantity).plus(b.quantity).toString()});
   return {id,shipmentNo};
  });
 });
}
