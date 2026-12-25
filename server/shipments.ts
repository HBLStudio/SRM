import {requireCurrentActor} from './actor.js';
import {randomUUID} from 'node:crypto';
import {Decimal} from 'decimal.js';
import ExcelJS from 'exceljs';
import type {FastifyInstance} from 'fastify';
import type {Config} from './config.js';
import type {Database} from './db.js';
import {audit,canReadOrder,fail,requireUser,type User} from './auth.js';
import {orderVisibilityFilter,parseListQuery} from './access.js';
import {digest} from './integration.js';
import {loadOrder} from './orders.js';
import {createOverShipmentRequestInTx,type CreatedOverShipmentRequest} from './shipment-exceptions.js';
import {readVerifiedAttachmentFile} from './aibj-client.js';
import {attachmentUrl,PRODUCT_IMAGE_SQL} from './source-order-details.js';
import {beijingDate,requestContext} from './context.js';
import {
 batchShipmentCommitPayloadSchema,
 dateStringSchema,
 nextShipmentDateError,
 formatQty,
 nonnegativeQuantitySchema,
 positiveQuantitySchema,
 shipmentCommitPayloadSchema,
 shipmentDraftPayloadSchema,
 shipmentWorkbenchCommitPayloadSchema,
 shipmentWorkbenchDraftPayloadSchema
} from '../shared/contracts.js';
import {categoryFromContractType} from '../shared/order-fields.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';

export const quantitySchema=positiveQuantitySchema;
export const nonnegativeQuantity=nonnegativeQuantitySchema;
export const dateSchema=dateStringSchema;

function checkNextShipment(item:{quantity:string;nextShipmentDate?:string},remaining:Decimal,shippedOn:string,order:{purchase_no:string;display_no:string;execution:{sku?:string}}){
 if(remaining.lte(item.quantity))return null;
 const message=nextShipmentDateError(shippedOn,item.nextShipmentDate);
 if(message)fail(400,`${order.purchase_no||order.display_no}（${order.execution?.sku??''}）：${message}`);
 return item.nextShipmentDate!;
}

export function buildShipmentListFilter(u:User,rawQuery:any){
 const vis=orderVisibilityFilter(u,'o','s');
 const query=parseListQuery(rawQuery,200,500);
 const params:unknown[]=[...vis.params];
 const conditions=[vis.clause];
 if(typeof rawQuery?.order==='string'&&rawQuery.order){
  params.push(rawQuery.order);
  conditions.push(`o.id=$${params.length}`);
 }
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

async function loadDeliveryNote(db:Database,u:User,idOrNo:string){
 const key=idOrNo.trim();
 if(!key)fail(404,'送货单不存在');
 const vis=orderVisibilityFilter(u,'o','s');
 const rows=(await db.query(
  `SELECT sh.id,sh.batch_id AS "batchId",sh.shipment_no AS "shipmentNo",sh.order_id AS "orderId",
    COALESCE(o.purchase_no,o.display_no,'') AS "orderNumber",
    COALESCE(o.execution->>'sku','') AS sku,
    COALESCE(o.execution->>'material','') AS material,
    COALESCE(o.execution->>'style','') AS style,
    COALESCE(NULLIF(o.execution->>'unit',''),'件') AS unit,
    s.id AS "supplierId",COALESCE(s.name,'') AS "supplierName",
    COALESCE(bu.display_name,'') AS "buyerName",
    sh.quantity,sh.shipped_on::text AS "shippedOn",sh.note,
    sh.single_silver_weight AS "singleSilverWeight",sh.total_silver_weight AS "totalSilverWeight",sh.stone_weight AS "stoneWeight",
    u.display_name AS "actorName",sh.created_at AS "createdAt",
    o.effective_quantity AS "orderEffectiveQuantity",o.shipped_quantity AS "orderShippedQuantity",
    sb.note AS "batchNote",
    (SELECT json_build_object('id',oa.id,'attachment_id',oa.attachment_id,'file_name',oa.file_name,'storage_path',oa.storage_path,'content_type',oa.content_type)
     FROM order_attachments oa
     WHERE oa.order_id=o.id AND oa.adopted AND oa.status='verified' AND oa.content_type LIKE 'image/%'
       AND oa.actual_digest=oa.expected_digest AND oa.storage_path IS NOT NULL AND oa.category='产品'
     ORDER BY oa.source_import,oa.display_order,oa.created_at DESC,oa.id LIMIT 1) AS product_image
   FROM shipments sh
   JOIN orders o ON o.id=sh.order_id
   LEFT JOIN shipment_batches sb ON sb.id=sh.batch_id
   LEFT JOIN suppliers s ON s.id=o.supplier_id
   LEFT JOIN app_users bu ON bu.id=s.buyer_id
   JOIN app_users u ON u.id=sh.actor_id
   WHERE (${vis.clause}) AND (sh.batch_id=$${vis.params.length+1} OR sh.shipment_no=$${vis.params.length+1} OR sh.id=$${vis.params.length+1})
   ORDER BY sh.created_at ASC, sh.id ASC`,
  [...vis.params,key]
 )).rows;
 if(!rows.length)fail(404,'送货单不存在或无权查看');
 const first=rows[0];
 let totalQuantity=new Decimal(0);
 let totalSilver=new Decimal(0);
 let totalStone=new Decimal(0);
 let hasSilver=false;
 let hasStone=false;
 for(const r of rows){
  totalQuantity=totalQuantity.plus(r.quantity??0);
  if(r.totalSilverWeight&&/^-?\d+(\.\d+)?$/.test(String(r.totalSilverWeight).trim())){
   totalSilver=totalSilver.plus(String(r.totalSilverWeight).trim());
   hasSilver=true;
  }
  if(r.stoneWeight&&/^-?\d+(\.\d+)?$/.test(String(r.stoneWeight).trim())){
   totalStone=totalStone.plus(String(r.stoneWeight).trim());
   hasStone=true;
  }
 }
 return {
  batchId:first.batchId??first.id,
  shipmentNo:first.shipmentNo,
  supplierId:first.supplierId,
  supplierName:first.supplierName,
  buyerName:first.buyerName,
  shippedOn:first.shippedOn,
  actorName:first.actorName,
  createdAt:first.createdAt,
  note:first.batchNote??first.note??'',
  totalItems:rows.length,
  totalQuantity:totalQuantity.toFixed(4),
  totalSilverWeight:hasSilver?totalSilver.toFixed(4):'',
  totalStoneWeight:hasStone?totalStone.toFixed(4):'',
  items:rows.map(r=>({
   id:r.id,
   orderId:r.orderId,
   orderNumber:r.orderNumber,
   sku:r.sku,
   material:r.material,
   style:r.style,
   unit:r.unit||'件',
   quantity:String(r.quantity),
   orderEffectiveQuantity:r.orderEffectiveQuantity!==null?String(r.orderEffectiveQuantity):null,
   orderShippedQuantity:String(r.orderShippedQuantity??'0'),
   singleSilverWeight:r.singleSilverWeight??'',
   totalSilverWeight:r.totalSilverWeight??'',
   stoneWeight:r.stoneWeight??'',
   note:r.note??'',
   productImageUrl:r.product_image?attachmentUrl(r.orderId,r.product_image):null,
   _productImage:r.product_image??null
  }))
 };
}

export async function registerShipments(app:FastifyInstance,db:Database,config?:Config){
 // Cascade selector endpoint: only uncompleted published orders belonging to current supplier
 app.get('/api/shipments/open-orders',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'仅供应商可使用出货单级联选择');
  const all=Boolean(u.all_suppliers);
  const supplier=all?null:(await db.query('SELECT id,name FROM suppliers WHERE id=$1 AND active',[u.supplier_id])).rows[0];
  if(!all&&!supplier)fail(409,'供应商档案不可用，请联系管理员');
  const includeCompleted=String((req.query as Record<string,unknown>)?.includeCompleted??'')==='1';
  const rows=(await db.query(
   `SELECT o.id,COALESCE(o.purchase_no,'') AS number,o.execution->>'sku' AS sku,
    o.execution->>'contractType' AS "contractType",
    o.execution->>'material' AS material,
    o.execution->>'style' AS style,
    o.production_state AS "productionState",
    o.supplier_id AS "supplierId",s.name AS supplier_name,
    COALESCE(NULLIF(o.execution->>'unit',''),'件') AS unit,
    o.effective_quantity AS "effectiveQuantity",o.shipped_quantity AS "shippedQuantity",
    o.short_closed_quantity AS "shortClosedQuantity",
    o.execution->>'singleSilverWeight' AS "singleSilverWeight",
    o.execution->>'stoneWeight' AS "stoneWeight",
    NULLIF(btrim(o.execution->>'dueDate'),'') AS "dueDate",
    ${PRODUCT_IMAGE_SQL}
    FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
    WHERE ${all?'TRUE':'o.supplier_id=$1'} AND o.status='published' AND o.production_state='normal' AND o.short_closed_at IS NULL AND NULLIF(BTRIM(o.purchase_no),'') IS NOT NULL AND o.effective_quantity IS NOT NULL${includeCompleted?'':' AND o.shipped_quantity < o.effective_quantity'}
    ORDER BY (o.shipped_quantity < o.effective_quantity) DESC, o.updated_at DESC, o.id`,
   all?[]:[u.supplier_id]
  )).rows;
  return {
   supplierId:supplier?.id??'',
   supplierName:supplier?.name??'全部供应商',
   orders:rows.map(r=>{
    const eff=new Decimal(r.effectiveQuantity);
    const shipped=new Decimal(r.shippedQuantity??0);
    const remaining=Decimal.max(0,eff.minus(shipped));
    const overShipped=Decimal.max(0,shipped.minus(eff));
    return {
     id:r.id,
     supplierId:r.supplierId??'',
     number:r.number,
     sku:r.sku??'',
     category:categoryFromContractType(r.contractType),
     material:r.material??'',
     style:r.style??'',
     supplierName:r.supplier_name??'待关联供应商',
     unit:r.unit||'件',
     dueDate:r.dueDate??'',
     effectiveQuantity:r.effectiveQuantity,
     shippedQuantity:r.shippedQuantity,
     remainingQuantity:remaining.toFixed(4),
     overShippedQuantity:overShipped.toFixed(4),
     completed:shipped.gte(eff),
     singleSilverWeight:r.singleSilverWeight??'',
     stoneWeight:r.stoneWeight??'',
     productImageUrl:r.product_image?attachmentUrl(r.id,r.product_image):null
    };
   })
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
    SELECT sh.id,sh.batch_id AS "batchId",sh.shipment_no AS "shipmentNo",sh.order_id AS "orderId",
    COALESCE(o.purchase_no,'') AS "orderNumber",
    o.execution->>'sku' AS sku,COALESCE(NULLIF(o.execution->>'unit',''),'件') AS unit,
    s.name AS "supplierName",bu.display_name AS "buyerName",
    sh.quantity,sh.shipped_on::text AS "shippedOn",sh.next_shipment_date::text AS "nextShipmentDate",sh.note,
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

 // SRM-1: Batch merged shipment creation (multiple orders under one unified shipment_no)
 app.post('/api/shipments/batch',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'请由供应商确认实际发货');
  const b=batchShipmentCommitPayloadSchema.parse(req.body);
  const today=beijingDate();
  if(b.shippedOn>today)fail(400,'发货日期不能晚于今天');
  const orderIds=b.items.map(item=>item.orderId);
  if(new Set(orderIds).size!==orderIds.length)fail(400,'同一批次送货单包含重复订单，请合并数量后再提交');

  return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`shipment-batch:${u.id}:${b.requestKey}`]);
   const sortedItems=[...b.items].sort((a,x)=>a.orderId.localeCompare(x.orderId));
   const fingerprint=digest({
    shippedOn:b.shippedOn,
    note:b.note,
    items:sortedItems.map(i=>({
     orderId:i.orderId,
     quantity:new Decimal(i.quantity).toString(),
     ...(i.nextShipmentDate&&{nextShipmentDate:i.nextShipmentDate}),
     singleSilverWeight:i.singleSilverWeight,
     totalSilverWeight:i.totalSilverWeight,
     stoneWeight:i.stoneWeight,
     note:i.note
    }))
   });
   const existingBatch=(await c.query(
    'SELECT id,shipment_no,request_digest,total_items,total_quantity FROM shipment_batches WHERE actor_id=$1 AND request_key=$2',
    [u.id,b.requestKey]
   )).rows[0];
   if(existingBatch){
    if(existingBatch.request_digest!==fingerprint)fail(409,'相同提交编号的合并发货内容不同，请刷新后核对');
    return {
     batchId:existingBatch.id,
     shipmentNo:existingBatch.shipment_no,
     itemCount:Number(existingBatch.total_items),
     totalQuantity:String(existingBatch.total_quantity)
    };
   }

   const sortedIds=sortedItems.map(i=>i.orderId);
   const pointers=(await c.query<{id:string;supplier_id:string|null}>('SELECT id,supplier_id FROM orders WHERE id=ANY($1::text[])',[sortedIds])).rows;
   if(pointers.length!==sortedIds.length)fail(404,'部分订单不存在或无权发货');
   const supplierIds=[...new Set(pointers.map(p=>p.supplier_id).filter((sid):sid is string=>Boolean(sid)))].sort();
   if(supplierIds.length!==1)fail(400,'同一张合并送货单只能包含同一家供应商的订单');
   const supplierId=supplierIds[0]!;
   await c.query('SELECT id FROM suppliers WHERE id=$1 FOR SHARE',[supplierId]);

   const lockedOrders=(await c.query(
    `SELECT o.*,s.buyer_id,s.active AS supplier_active
     FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
     WHERE o.id=ANY($1::text[]) ORDER BY o.id FOR UPDATE OF o`,
    [sortedIds]
   )).rows;
   if(lockedOrders.length!==sortedIds.length)fail(404,'部分订单不存在或无权发货');
   const byId=new Map<string,any>(lockedOrders.map(o=>[o.id,o]));

   const conflicts:string[]=[];
   let totalQuantity=new Decimal(0);
   for(const item of sortedItems){
    const o=byId.get(item.orderId);
    if(!o||!canReadOrder(u,o,false))fail(404,'部分订单不存在或无权发货');
    if(!o.supplier_active)fail(409,'供应商档案不可用，请联系管理员');
    if(o.status!=='published'){
     conflicts.push(`${o.purchase_no||o.display_no}（${o.execution?.sku??''}）：订单尚未下发`);
     continue;
    }
    if(o.short_closed_at){
     conflicts.push(`${o.purchase_no||o.display_no}（${o.execution?.sku??''}）：该 SKU 已短缺结单，无法继续发货`);
     continue;
    }
    const rem=o.effective_quantity!==null?Decimal.max(0,new Decimal(o.effective_quantity).minus(o.shipped_quantity)):null;
    if(!rem||new Decimal(item.quantity).gt(rem)){
     conflicts.push(`${o.purchase_no||o.display_no}（${o.execution?.sku??''}）：本批 ${formatQty(item.quantity)} 超过剩余可发 ${rem?formatQty(rem.toFixed(4)):'0'}，超发需在发货工作台填写原因提交采购员批准`);
     continue;
    }
    item.nextShipmentDate=checkNextShipment(item,rem,b.shippedOn,o)??undefined;
    totalQuantity=totalQuantity.plus(item.quantity);
   }
   if(conflicts.length){
    fail(409,`合并发货校验未通过：${conflicts.slice(0,5).join('；')}${conflicts.length>5?` 等共 ${conflicts.length} 笔`:''}`);
   }

   const batchId=randomUUID();
   const seq=Number((await c.query<{seq:string}>("SELECT nextval('shipment_no_seq')::text AS seq")).rows[0].seq);
   const shipmentNo=`SH-${today.replaceAll('-','')}-${String(seq).padStart(4,'0')}`;

   await c.query(
    `INSERT INTO shipment_batches(id,shipment_no,supplier_id,actor_id,request_key,request_digest,shipped_on,total_items,total_quantity,note)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [batchId,shipmentNo,supplierId,u.id,b.requestKey,fingerprint,b.shippedOn,sortedItems.length,totalQuantity.toFixed(4),b.note]
   );

   const requestId=requestContext.getStore()?.requestId??null;
   for(const item of sortedItems){
    const o=byId.get(item.orderId)!;
    const shipId=randomUUID();
    const itemNote=item.note.trim()||b.note.trim();
    const itemKey=`${b.requestKey}:${item.orderId}`.slice(0,180);
    const itemDigest=digest({batchId,orderId:item.orderId,quantity:new Decimal(item.quantity).toString(),shippedOn:b.shippedOn});
    await c.query(
     `INSERT INTO shipments(id,batch_id,shipment_no,order_id,supplier_id,actor_id,request_key,request_digest,quantity,shipped_on,note,single_silver_weight,total_silver_weight,stone_weight,next_shipment_date)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
     [shipId,batchId,shipmentNo,o.id,supplierId,u.id,itemKey,itemDigest,item.quantity,b.shippedOn,itemNote,item.singleSilverWeight,item.totalSilverWeight,item.stoneWeight,item.nextShipmentDate]
    );
    await c.query('UPDATE orders SET shipped_quantity=shipped_quantity+$2,updated_at=now() WHERE id=$1',[o.id,item.quantity]);
    await c.query('DELETE FROM shipment_drafts WHERE user_id=$1 AND order_id=$2',[u.id,o.id]);
    await c.query(
     `INSERT INTO audit_logs(actor_id,action,order_id,supplier_id,detail,request_id)
      VALUES($1,$2,$3,$4,$5,$6)`,
     [
      u.id,
      AUDIT_ACTIONS.CONFIRM_SHIPMENT_BATCH,
      o.id,
      supplierId,
      JSON.stringify({
       batchId,
       shipmentId:shipId,
       name:shipmentNo,
       quantity:item.quantity,
       itemCount:sortedItems.length,
       shippedOn:b.shippedOn,
       previousShippedQuantity:o.shipped_quantity,
       shippedQuantity:new Decimal(o.shipped_quantity).plus(item.quantity).toString()
      }),
      requestId
     ]
    );
   }

   return {
    batchId,
    shipmentNo,
    itemCount:sortedItems.length,
    totalQuantity:totalQuantity.toFixed(4)
   };
  });
 });

 // SRM-1: Delivery note detail (for A4 print view)
 app.get<{Params:{id:string}}>('/api/shipments/batches/:id',async req=>{
  const u=requireUser(req);
  const note=await loadDeliveryNote(db,u,req.params.id);
  return {
   ...note,
   items:note.items.map(({_productImage,...rest})=>rest)
  };
 });

 // SRM-1: Delivery note Excel export with embedded product thumbnails & totals
 app.get<{Params:{id:string}}>('/api/shipments/batches/:id/export',async(req,reply)=>{
  const u=requireUser(req);
  const note=await loadDeliveryNote(db,u,req.params.id);

  const wb=new ExcelJS.Workbook();
  wb.creator='尚达 SRM';
  const ws=wb.addWorksheet('送货单',{
   pageSetup:{paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0}
  });

  ws.columns=[
   {key:'seq',width:6},
   {key:'orderNumber',width:18},
   {key:'sku',width:20},
   {key:'image',width:14},
   {key:'material',width:12},
   {key:'style',width:12},
   {key:'quantity',width:12},
   {key:'unit',width:8},
   {key:'singleSilverWeight',width:12},
   {key:'totalSilverWeight',width:12},
   {key:'stoneWeight',width:12},
   {key:'note',width:22}
  ];

  // Title banner
  ws.mergeCells('A1:L1');
  const titleCell=ws.getCell('A1');
  titleCell.value=`尚达 SRM 送货单（${note.shipmentNo}）`;
  titleCell.font={size:15,bold:true};
  titleCell.alignment={horizontal:'center',vertical:'middle'};
  ws.getRow(1).height=28;

  // Header metadata
  ws.mergeCells('A2:D2');
  ws.getCell('A2').value=`供应商：${note.supplierName}`;
  ws.mergeCells('E2:H2');
  ws.getCell('E2').value=`发货日期：${note.shippedOn}`;
  ws.mergeCells('I2:L2');
  ws.getCell('I2').value=`登记人：${note.actorName}  |  采购负责人：${note.buyerName}`;
  ws.getRow(2).height=20;

  if(note.note){
   ws.mergeCells('A3:L3');
   ws.getCell('A3').value=`送货备注：${note.note}`;
   ws.getRow(3).height=19;
  }

  const headerRowIdx=note.note?4:3;
  const headers=['序号','采购单号','SKU','产品图片','材质','款式','本批出货数','单位','单个银重(g)','总银重(g)','石头重量(g)','明细备注'];
  const headerRow=ws.getRow(headerRowIdx);
  headerRow.values=headers;
  headerRow.font={bold:true};
  headerRow.alignment={horizontal:'center',vertical:'middle'};
  headerRow.height=22;
  headerRow.eachCell(cell=>{
   cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF3F5F8'}};
   cell.border={top:{style:'thin'},left:{style:'thin'},bottom:{style:'thin'},right:{style:'thin'}};
  });

  for(let i=0;i<note.items.length;i++){
   const item=note.items[i]!;
   const rowIdx=headerRowIdx+1+i;
   const row=ws.getRow(rowIdx);
   row.values=[
    i+1,
    item.orderNumber,
    item.sku,
    '',
    item.material,
    item.style,
    Number(item.quantity),
    item.unit,
    item.singleSilverWeight?Number(item.singleSilverWeight):'',
    item.totalSilverWeight?Number(item.totalSilverWeight):'',
    item.stoneWeight?Number(item.stoneWeight):'',
    item.note
   ];
   row.height=58;
   row.alignment={vertical:'middle',wrapText:true};
   row.eachCell(cell=>{
    cell.border={top:{style:'thin'},left:{style:'thin'},bottom:{style:'thin'},right:{style:'thin'}};
   });

   if(config&&item._productImage?.storage_path){
    const ct=String(item._productImage.content_type??'').toLowerCase();
    const ext=ct==='image/png'?'png':ct==='image/jpeg'?'jpeg':null;
    if(ext){
     try{
      const buf=await readVerifiedAttachmentFile(config,item._productImage.storage_path);
      const imageId=wb.addImage({buffer:buf as any,extension:ext});
      ws.addImage(imageId,{
       tl:{col:3.1,row:rowIdx-1+0.08} as any,
       ext:{width:68,height:68}
      });
     }catch{
      row.getCell(4).value='有图';
     }
    }else{
     row.getCell(4).value='有图';
    }
   }else{
    row.getCell(4).value='—';
    row.getCell(4).alignment={horizontal:'center',vertical:'middle'};
   }
  }

  const totalRowIdx=headerRowIdx+1+note.items.length;
  const totalRow=ws.getRow(totalRowIdx);
  totalRow.values=[
   '合计',
   `共 ${note.totalItems} 款`,
   '',
   '',
   '',
   '',
   Number(note.totalQuantity),
   '',
   '',
   note.totalSilverWeight?Number(note.totalSilverWeight):'',
   note.totalStoneWeight?Number(note.totalStoneWeight):'',
   ''
  ];
  totalRow.font={bold:true};
  totalRow.height=24;
  totalRow.eachCell(cell=>{
   cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFAFBFD'}};
   cell.border={top:{style:'thin'},left:{style:'thin'},bottom:{style:'thin'},right:{style:'thin'}};
  });

  const signRowIdx=totalRowIdx+2;
  ws.mergeCells(`A${signRowIdx}:D${signRowIdx}`);
  ws.getCell(`A${signRowIdx}`).value='送货人签字：____________________';
  ws.mergeCells(`E${signRowIdx}:H${signRowIdx}`);
  ws.getCell(`E${signRowIdx}`).value='收货人签字：____________________';
  ws.mergeCells(`I${signRowIdx}:L${signRowIdx}`);
  ws.getCell(`I${signRowIdx}`).value='签收日期：______年____月____日';
  ws.getRow(signRowIdx).height=24;

  const buffer=Buffer.from(await wb.xlsx.writeBuffer());
  const filename=`送货单_${note.shipmentNo}_${note.shippedOn}.xlsx`;
  reply
   .header('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
   .header('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(filename)}`)
   .header('Cache-Control','private, no-store');
  return reply.send(buffer);
 });

 app.put<{Params:{id:string}}>('/api/orders/:id/draft',async req=>{
  const u=requireUser(req);if(u.role!=='supplier')fail(403,'请由供应商登记实际发货');const b=shipmentDraftPayloadSchema.parse(req.body);
  if(b.nextShipmentDate){
   const message=nextShipmentDateError(b.shippedOn,b.nextShipmentDate);
   if(message)fail(400,message);
  }
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);const o=await loadOrder(c,req.params.id,u,true);
   await c.query(
    `INSERT INTO shipment_drafts(id,user_id,order_id,quantity,shipped_on,note,single_silver_weight,total_silver_weight,stone_weight,next_shipment_date)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT(user_id,order_id) DO UPDATE SET quantity=$4,shipped_on=$5,note=$6,single_silver_weight=$7,total_silver_weight=$8,stone_weight=$9,next_shipment_date=$10,updated_at=now()`,
    [randomUUID(),u.id,o.id,b.quantity,b.shippedOn,b.note,b.singleSilverWeight,b.totalSilverWeight,b.stoneWeight,b.nextShipmentDate||null]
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
    ...(b.nextShipmentDate&&{nextShipmentDate:b.nextShipmentDate}),
    singleSilverWeight:b.singleSilverWeight,totalSilverWeight:b.totalSilverWeight,stoneWeight:b.stoneWeight
   });
   const old=(await c.query('SELECT id,shipment_no,request_digest FROM shipments WHERE actor_id=$1 AND request_key=$2',[u.id,b.requestKey])).rows[0];
   if(old){if(old.request_digest!==fingerprint)fail(409,'相同提交编号的发货内容不同，请刷新后核对');return {id:old.id,shipmentNo:old.shipment_no};}
   if(o.short_closed_at)fail(409,'该 SKU 已短缺结单，无法继续发货');
   if(o.effective_quantity===null||new Decimal(o.shipped_quantity).plus(b.quantity).gt(o.effective_quantity))fail(409,'本批数量超过当前剩余应发量，任何超发须提交采购员批准');
   const nextShipmentDate=checkNextShipment(b,new Decimal(o.effective_quantity).minus(o.shipped_quantity),b.shippedOn,o);
   const id=randomUUID();
   const seq=Number((await c.query<{seq:string}>("SELECT nextval('shipment_no_seq')::text AS seq")).rows[0].seq);
   const shipmentNo=`SH-${today.replaceAll('-','')}-${String(seq).padStart(4,'0')}`;
   await c.query(
    `INSERT INTO shipments(id,shipment_no,order_id,supplier_id,actor_id,request_key,request_digest,quantity,shipped_on,note,single_silver_weight,total_silver_weight,stone_weight,next_shipment_date)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [id,shipmentNo,o.id,o.supplier_id,u.id,b.requestKey,fingerprint,b.quantity,b.shippedOn,b.note,b.singleSilverWeight,b.totalSilverWeight,b.stoneWeight,nextShipmentDate]
   );
   await c.query('UPDATE orders SET shipped_quantity=shipped_quantity+$2,updated_at=now() WHERE id=$1',[o.id,b.quantity]);
   await c.query('DELETE FROM shipment_drafts WHERE user_id=$1 AND order_id=$2',[u.id,o.id]);
   await audit(c,u.id,AUDIT_ACTIONS.CONFIRM_SHIPMENT,o.id,o.supplier_id,{quantity:b.quantity,shipmentId:id,name:shipmentNo,shippedOn:b.shippedOn,previousShippedQuantity:o.shipped_quantity,shippedQuantity:new Decimal(o.shipped_quantity).plus(b.quantity).toString()});
   return {id,shipmentNo};
  });
 });

 // Supplier shipment workbench: single auto-persisted working draft per user + multi-row commit
 app.get('/api/shipment-workbench/draft',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'仅供应商可使用发货工作台');
  const row=(await db.query(
   `SELECT id,title,shipped_on::text AS "shippedOn",note,rows,row_count AS "rowCount",
     created_at AS "createdAt",updated_at AS "updatedAt"
    FROM shipment_workbench_drafts
    WHERE user_id=$1
    ORDER BY updated_at DESC, id DESC
    LIMIT 1`,
   [u.id]
  )).rows[0];
  return {draft:row?{...row,rows:Array.isArray(row.rows)?row.rows:[]}:null};
 });

 app.put('/api/shipment-workbench/draft',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'仅供应商可使用发货工作台');
  const b=shipmentWorkbenchDraftPayloadSchema.parse(req.body);
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);
   const draftId=`active:${u.id}`;
   const res=(await c.query(
    `INSERT INTO shipment_workbench_drafts(id,user_id,supplier_id,title,shipped_on,note,rows,row_count)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT(id) DO UPDATE SET shipped_on=$5,note=$6,rows=$7,row_count=$8,updated_at=now()
     RETURNING id,title,shipped_on::text AS "shippedOn",note,rows,row_count AS "rowCount",created_at AS "createdAt",updated_at AS "updatedAt"`,
    [draftId,u.id,u.all_suppliers?null:u.supplier_id,b.title.trim()||'工作台草稿',b.shippedOn,b.note,JSON.stringify(b.rows),b.rows.length]
   )).rows[0];
   return {draft:{...res,rows:Array.isArray(res.rows)?res.rows:[]}};
  });
 });

 app.delete('/api/shipment-workbench/draft',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'仅供应商可使用发货工作台');
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);
   await c.query('DELETE FROM shipment_workbench_drafts WHERE user_id=$1',[u.id]);
   return {ok:true};
  });
 });

 // Legacy multi-draft endpoints retained for backward compatibility
 app.get('/api/shipment-workbench/drafts',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'仅供应商可使用发货工作台草稿箱');
  const rows=(await db.query(
   `SELECT id,title,shipped_on::text AS "shippedOn",note,rows,row_count AS "rowCount",
     created_at AS "createdAt",updated_at AS "updatedAt"
    FROM shipment_workbench_drafts
    WHERE user_id=$1
    ORDER BY updated_at DESC, id DESC`,
   [u.id]
  )).rows;
  return {
   items:rows.map(r=>({
    ...r,
    rows:Array.isArray(r.rows)?r.rows:[]
   }))
  };
 });

 app.post('/api/shipment-workbench/drafts',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'仅供应商可使用发货工作台草稿箱');
  const b=shipmentWorkbenchDraftPayloadSchema.parse(req.body);
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);
   const id=randomUUID();
   const nowLabel=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date()).replaceAll('/','-');
   const title=b.title.trim()||`发货草稿 ${nowLabel}`;
   const res=(await c.query(
    `INSERT INTO shipment_workbench_drafts(id,user_id,supplier_id,title,shipped_on,note,rows,row_count)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING id,title,shipped_on::text AS "shippedOn",note,rows,row_count AS "rowCount",created_at AS "createdAt",updated_at AS "updatedAt"`,
    [id,u.id,u.all_suppliers?null:u.supplier_id,title,b.shippedOn,b.note,JSON.stringify(b.rows),b.rows.length]
   )).rows[0];
   return {...res,rows:Array.isArray(res.rows)?res.rows:[]};
  });
 });

 app.put<{Params:{id:string}}>('/api/shipment-workbench/drafts/:id',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'仅供应商可使用发货工作台草稿箱');
  const b=shipmentWorkbenchDraftPayloadSchema.parse(req.body);
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);
   const nowLabel=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date()).replaceAll('/','-');
   const title=b.title.trim()||`发货草稿 ${nowLabel}`;
   const res=(await c.query(
    `UPDATE shipment_workbench_drafts
     SET title=$3,shipped_on=$4,note=$5,rows=$6,row_count=$7,updated_at=now()
     WHERE id=$1 AND user_id=$2
     RETURNING id,title,shipped_on::text AS "shippedOn",note,rows,row_count AS "rowCount",created_at AS "createdAt",updated_at AS "updatedAt"`,
    [req.params.id,u.id,title,b.shippedOn,b.note,JSON.stringify(b.rows),b.rows.length]
   )).rows[0];
   if(!res)fail(404,'发货草稿不存在或已被删除');
   return {...res,rows:Array.isArray(res.rows)?res.rows:[]};
  });
 });

 app.delete<{Params:{id:string}}>('/api/shipment-workbench/drafts/:id',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'仅供应商可使用发货工作台草稿箱');
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);
   const deleted=await c.query('DELETE FROM shipment_workbench_drafts WHERE id=$1 AND user_id=$2',[req.params.id,u.id]);
   if(!deleted.rowCount)fail(404,'发货草稿不存在或已被删除');
   return {ok:true};
  });
 });

 app.post('/api/shipment-workbench/commit',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'请由供应商在发货工作台提交发货');
  const b=shipmentWorkbenchCommitPayloadSchema.parse(req.body);
  const today=beijingDate();
  if(b.shippedOn>today)fail(400,'发货日期不能晚于今天');
  for(const item of b.items){
   if(item.shippedOn&&item.shippedOn>today)fail(400,'发货日期不能晚于今天');
  }
  const orderIds=b.items.map(i=>i.orderId);
  if(new Set(orderIds).size!==orderIds.length)fail(400,'同一批次包含重复的订单 SKU，请合并数量后再提交');

  return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`shipment-workbench:${u.id}:${b.requestKey}`]);
   const sortedItems=[...b.items].sort((a,x)=>a.orderId.localeCompare(x.orderId));
   const fingerprint=digest({
    shippedOn:b.shippedOn,
    note:b.note,
    items:sortedItems.map(i=>({
     orderId:i.orderId,
     quantity:new Decimal(i.quantity).toString(),
     singleSilverWeight:i.singleSilverWeight,
     totalSilverWeight:i.totalSilverWeight,
     stoneWeight:i.stoneWeight,
     shippedOn:i.shippedOn??b.shippedOn,
     ...(i.nextShipmentDate&&{nextShipmentDate:i.nextShipmentDate}),
     note:i.note,
     overShipReason:i.overShipReason
    }))
   });

   const [existingBatchesRes,existingOverRes]=await Promise.all([
    c.query(
     `SELECT sb.id,sb.shipment_no,sb.request_digest,sb.shipped_on::text AS shipped_on,sb.total_items,sb.total_quantity,
       COALESCE(s.name,'') AS supplier_name
      FROM shipment_batches sb LEFT JOIN suppliers s ON s.id=sb.supplier_id
      WHERE sb.actor_id=$1 AND (sb.request_key=$2 OR sb.request_key LIKE $3)
      ORDER BY sb.created_at ASC, sb.id ASC`,
     [u.id,b.requestKey,`${b.requestKey}:%`]
    ),
    c.query(
     `SELECT r.id,r.order_id,r.requested_quantity,r.over_quantity,r.shipped_on::text AS shipped_on,r.reason,
       COALESCE(o.purchase_no,o.display_no,'') AS order_number,COALESCE(o.execution->>'sku','') AS sku,
       COALESCE(s.name,'') AS supplier_name
      FROM shipment_exception_requests r
      JOIN orders o ON o.id=r.order_id
      LEFT JOIN suppliers s ON s.id=o.supplier_id
      WHERE r.actor_id=$1 AND r.kind='over_shipment' AND r.request_key LIKE $2
      ORDER BY r.created_at ASC, r.id ASC`,
     [u.id,`${b.requestKey}:over:%`]
    )
   ]);
   const existingBatches=existingBatchesRes.rows;
   const existingOver=existingOverRes.rows;
   if(existingBatches.length||existingOver.length){
    if(existingBatches.some(eb=>eb.request_digest!==fingerprint))fail(409,'相同提交编号的发货内容不同，请刷新后核对');
    let totItems=0;
    let totQty=new Decimal(0);
    for(const eb of existingBatches){
     totItems+=Number(eb.total_items);
     totQty=totQty.plus(eb.total_quantity);
    }
    return {
     ok:true,
     batches:existingBatches.map(eb=>({
      batchId:eb.id,
      shipmentNo:eb.shipment_no,
      supplierName:eb.supplier_name,
      shippedOn:eb.shipped_on,
      itemCount:Number(eb.total_items),
      totalQuantity:String(eb.total_quantity)
     })),
     overShipmentRequests:existingOver.map(r=>({
      id:r.id,
      orderId:r.order_id,
      orderNumber:r.order_number,
      sku:r.sku,
      supplierName:r.supplier_name,
      requestedQuantity:String(r.requested_quantity),
      overQuantity:String(r.over_quantity),
      shippedOn:r.shipped_on,
      reason:r.reason
     })),
     totalItems:totItems,
     totalQuantity:totQty.toFixed(4),
     overRequestCount:existingOver.length
    };
   }

   const sortedIds=sortedItems.map(i=>i.orderId);
   const pointers=(await c.query<{id:string;supplier_id:string|null}>('SELECT id,supplier_id FROM orders WHERE id=ANY($1::text[])',[sortedIds])).rows;
   if(pointers.length!==sortedIds.length)fail(404,'部分订单不存在或无权发货');
   const supplierIds=[...new Set(pointers.map(p=>p.supplier_id).filter((sid):sid is string=>Boolean(sid)))].sort();
   if(!supplierIds.length)fail(409,'订单未关联有效供应商档案');
   await c.query('SELECT id FROM suppliers WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE',[supplierIds]);

   const lockedOrders=(await c.query(
    `SELECT o.*,s.name AS supplier_name,s.buyer_id,s.active AS supplier_active
     FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
     WHERE o.id=ANY($1::text[]) ORDER BY o.id FOR UPDATE OF o`,
    [sortedIds]
   )).rows;
   if(lockedOrders.length!==sortedIds.length)fail(404,'部分订单不存在或无权发货');
   const byId=new Map<string,any>(lockedOrders.map(o=>[o.id,o]));

   const conflicts:string[]=[];
   const normalItems:typeof sortedItems=[];
   const overItems:typeof sortedItems=[];
   for(const item of sortedItems){
    const o=byId.get(item.orderId);
    if(!o||!canReadOrder(u,o,false))fail(404,'部分订单不存在或无权发货');
    if(!o.supplier_active)fail(409,'供应商档案不可用，请联系管理员');
    if(o.status!=='published'){
     conflicts.push(`${o.purchase_no||o.display_no}（${o.execution?.sku??''}）：订单尚未下发`);
     continue;
    }
    if(o.production_state!=='normal'){
     conflicts.push(`${o.purchase_no||o.display_no}（${o.execution?.sku??''}）：当前生产状态暂不可发货`);
     continue;
    }
    if(o.short_closed_at){
     conflicts.push(`${o.purchase_no||o.display_no}（${o.execution?.sku??''}）：该 SKU 已短缺结单，无法继续发货`);
     continue;
    }
    if(o.effective_quantity===null||o.effective_quantity===undefined){
     conflicts.push(`${o.purchase_no||o.display_no}（${o.execution?.sku??''}）：订单应交总量待核对`);
     continue;
    }
    const rem=Decimal.max(0,new Decimal(o.effective_quantity).minus(o.shipped_quantity));
    if(new Decimal(item.quantity).gt(rem)){
     if(!item.overShipReason.trim()){
      conflicts.push(`${o.purchase_no||o.display_no}（${o.execution?.sku??''}）：本批 ${formatQty(item.quantity)} 超过剩余可发 ${formatQty(rem.toFixed(4))}，请填写超发原因提交采购员批准`);
      continue;
     }
     overItems.push(item);
    }else{
     item.nextShipmentDate=checkNextShipment(item,rem,item.shippedOn??b.shippedOn,o)??undefined;
     normalItems.push(item);
    }
   }
   if(conflicts.length){
    fail(409,`发货校验未通过：${conflicts.slice(0,5).join('；')}${conflicts.length>5?` 等共 ${conflicts.length} 笔`:''}`);
   }

   // Group normal items by (supplierId, effectiveShippedOn) so each supplier+date produces one unified shipment_batch
   const groups=new Map<string,{supplierId:string;supplierName:string;shippedOn:string;items:typeof normalItems}>();
   for(const item of normalItems){
    const o=byId.get(item.orderId)!;
    const effectiveDate=item.shippedOn??b.shippedOn;
    const key=`${o.supplier_id}\u0000${effectiveDate}`;
    const existing=groups.get(key);
    if(existing)existing.items.push(item);
    else groups.set(key,{supplierId:o.supplier_id,supplierName:o.supplier_name??'',shippedOn:effectiveDate,items:[item]});
   }

   const requestId=requestContext.getStore()?.requestId??null;
   const groupList=[...groups.values()];
   const createdBatches:Array<{batchId:string;shipmentNo:string;supplierName:string;shippedOn:string;itemCount:number;totalQuantity:string}>=[];
   let grandTotalQty=new Decimal(0);

   for(let gi=0;gi<groupList.length;gi+=1){
    const grp=groupList[gi]!;
    const batchId=randomUUID();
    const seq=Number((await c.query<{seq:string}>("SELECT nextval('shipment_no_seq')::text AS seq")).rows[0].seq);
    const shipmentNo=`SH-${today.replaceAll('-','')}-${String(seq).padStart(4,'0')}`;
    let groupQty=new Decimal(0);
    for(const item of grp.items)groupQty=groupQty.plus(item.quantity);
    grandTotalQty=grandTotalQty.plus(groupQty);
    const batchReqKey=groupList.length===1?b.requestKey:`${b.requestKey}:${gi}`.slice(0,180);

    await c.query(
     `INSERT INTO shipment_batches(id,shipment_no,supplier_id,actor_id,request_key,request_digest,shipped_on,total_items,total_quantity,note)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
     [batchId,shipmentNo,grp.supplierId,u.id,batchReqKey,fingerprint,grp.shippedOn,grp.items.length,groupQty.toFixed(4),b.note]
    );

    for(const item of grp.items){
     const o=byId.get(item.orderId)!;
     const shipId=randomUUID();
     const itemNote=item.note.trim()||b.note.trim();
     const itemKey=`${b.requestKey}:${item.orderId}`.slice(0,180);
     const itemDigest=digest({batchId,orderId:item.orderId,quantity:new Decimal(item.quantity).toString(),shippedOn:grp.shippedOn});
     await c.query(
      `INSERT INTO shipments(id,batch_id,shipment_no,order_id,supplier_id,actor_id,request_key,request_digest,quantity,shipped_on,note,single_silver_weight,total_silver_weight,stone_weight,next_shipment_date)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [shipId,batchId,shipmentNo,o.id,grp.supplierId,u.id,itemKey,itemDigest,item.quantity,grp.shippedOn,itemNote,item.singleSilverWeight,item.totalSilverWeight,item.stoneWeight,item.nextShipmentDate]
     );
     await c.query('UPDATE orders SET shipped_quantity=shipped_quantity+$2,updated_at=now() WHERE id=$1',[o.id,item.quantity]);
     await c.query('DELETE FROM shipment_drafts WHERE user_id=$1 AND order_id=$2',[u.id,o.id]);
     await c.query(
      `INSERT INTO audit_logs(actor_id,action,order_id,supplier_id,detail,request_id)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [
       u.id,
       AUDIT_ACTIONS.CONFIRM_SHIPMENT_BATCH,
       o.id,
       grp.supplierId,
       JSON.stringify({
        batchId,
        shipmentId:shipId,
        name:shipmentNo,
        quantity:item.quantity,
        itemCount:grp.items.length,
        shippedOn:grp.shippedOn,
        previousShippedQuantity:o.shipped_quantity,
        shippedQuantity:new Decimal(o.shipped_quantity).plus(item.quantity).toString(),
        source:'shipment_workbench'
       }),
       requestId
      ]
     );
    }

    createdBatches.push({
     batchId,
     shipmentNo,
     supplierName:grp.supplierName,
     shippedOn:grp.shippedOn,
     itemCount:grp.items.length,
     totalQuantity:groupQty.toFixed(4)
    });
   }

   // Create pending buyer-approval requests for any over-shipment SKU rows (never directly written to shipments)
   const createdOverRequests:CreatedOverShipmentRequest[]=[];
   for(const item of overItems){
    const o=byId.get(item.orderId)!;
    const effectiveDate=item.shippedOn??b.shippedOn;
    const reqKey=`${b.requestKey}:over:${item.orderId}`.slice(0,180);
    const created=await createOverShipmentRequestInTx(c,u,o,{
     quantity:item.quantity,
     shippedOn:effectiveDate,
     singleSilverWeight:item.singleSilverWeight,
     totalSilverWeight:item.totalSilverWeight,
     stoneWeight:item.stoneWeight,
     note:item.note.trim()||b.note.trim(),
     reason:item.overShipReason.trim(),
     requestKey:reqKey
    });
    createdOverRequests.push(created);
   }

   if(b.draftId){
    await c.query('DELETE FROM shipment_workbench_drafts WHERE id=$1 AND user_id=$2',[b.draftId,u.id]);
   }
   await c.query('DELETE FROM shipment_workbench_drafts WHERE id=$1 AND user_id=$2',[`active:${u.id}`,u.id]);

   return {
    ok:true,
    batches:createdBatches,
    overShipmentRequests:createdOverRequests,
    totalItems:normalItems.length,
    totalQuantity:grandTotalQty.toFixed(4),
    overRequestCount:createdOverRequests.length
   };
  });
 });
}
