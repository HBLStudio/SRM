import {Decimal} from 'decimal.js';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {Config} from './config.js';
import type {Database} from './db.js';
import {requireCurrentActor} from './actor.js';
import {audit,canReadOrder,fail,requireUser} from './auth.js';
import {orderVisibilityFilter} from './access.js';
import {beijingDate,formatBeijingDate,requestContext} from './context.js';
import {verifySignature} from './integration.js';
import {batchProgressPayloadSchema,type DeliveryAlertKind} from '../shared/contracts.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';

const MS_PER_DAY=86_400_000;

export function dateDiffDays(fromYmd:string,toYmd:string):number{
 const a=Date.parse(`${fromYmd}T00:00:00.000Z`);
 const b=Date.parse(`${toYmd}T00:00:00.000Z`);
 if(Number.isNaN(a)||Number.isNaN(b))return 0;
 return Math.round((b-a)/MS_PER_DAY);
}

export function normalizeYmd(value:unknown):string|null{
 if(!value)return null;
 if(value instanceof Date)return formatBeijingDate(value);
 const s=String(value).trim();
 return /^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(0,10):null;
}

export function computeDeliveryAlert(input:{
 status:string;
 effectiveQuantity:string|number|null|undefined;
 shippedQuantity:string|number|null|undefined;
 dueDate:string|null|undefined;
 promisedShipDate:string|null|undefined;
 today?:string;
}):{deliveryAlert:DeliveryAlertKind;overdueDays:number}{
 const today=input.today??beijingDate();
 if(input.status!=='published')return {deliveryAlert:'normal',overdueDays:0};
 const eff=input.effectiveQuantity!==null&&input.effectiveQuantity!==undefined&&input.effectiveQuantity!==''
  ?new Decimal(input.effectiveQuantity)
  :null;
 const shipped=new Decimal(input.shippedQuantity??0);
 if(eff&&shipped.gte(eff))return {deliveryAlert:'completed',overdueDays:0};
 const due=normalizeYmd(input.dueDate);
 const promised=normalizeYmd(input.promisedShipDate);
 if(!due)return {deliveryAlert:'missing_due_date',overdueDays:0};
 const overdueDays=Math.max(0,dateDiffDays(due,today));
 if(overdueDays>=7)return {deliveryAlert:'severe_overdue',overdueDays};
 if(overdueDays>=1)return {deliveryAlert:'overdue',overdueDays};
 if(due===today)return {deliveryAlert:'due_today',overdueDays:0};
 const daysUntilDue=dateDiffDays(today,due);
 if(daysUntilDue>=1&&daysUntilDue<=3)return {deliveryAlert:'due_soon',overdueDays:0};
 if(promised&&promised>due)return {deliveryAlert:'promised_late',overdueDays:0};
 return {deliveryAlert:'normal',overdueDays:0};
}

const deliveryProgressQuerySchema=z.object({
 运行环境:z.enum(['开发','测试','正式']),
 数据范围:z.enum(['隔离测试','正式业务']),
 合同永久编号列表:z.array(z.string().trim().min(1).max(200)).min(1).max(100)
}).strict();

export async function registerDeliveryProgress(app:FastifyInstance,db:Database,config:Config){
 // SRM-5: Supplier batch/single expected delivery date & progress note (lightweight, no strict shop-floor stage tracking)
 app.post('/api/orders/batch-progress',async req=>{
  const u=requireUser(req);
  if(u.role!=='supplier')fail(403,'仅供应商可更新预计出货日与进度备注');
  const body=batchProgressPayloadSchema.parse(req.body);
  if(body.promisedShipDate===undefined&&body.progressNote===undefined){
   fail(400,'请至少填写预计出货日或进度备注');
  }
  const uniqueIds=[...new Set(body.orderIds)].sort();
  return db.transaction(async c=>{
   await requireCurrentActor(c,req,undefined);
   const pointers=(await c.query<{id:string;supplier_id:string|null}>('SELECT id,supplier_id FROM orders WHERE id=ANY($1::text[])',[uniqueIds])).rows;
   if(pointers.length!==uniqueIds.length)fail(404,'部分订单不存在或无权操作');
   const supplierIds=[...new Set(pointers.map(p=>p.supplier_id).filter((sid):sid is string=>Boolean(sid)))].sort();
   if(supplierIds.length)await c.query('SELECT id FROM suppliers WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE',[supplierIds]);
   const rows=(await c.query(
    `SELECT o.*,s.buyer_id,s.active AS supplier_active
     FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
     WHERE o.id=ANY($1::text[]) ORDER BY o.id FOR UPDATE OF o`,
    [uniqueIds]
   )).rows;
   if(rows.length!==uniqueIds.length)fail(404,'部分订单不存在或无权操作');
   for(const o of rows){
    if(!canReadOrder(u,o,false))fail(404,'部分订单不存在或无权操作');
    if(o.status!=='published')fail(409,'仅已下发订单可更新预计出货日与进度备注');
    if(o.short_closed_at)fail(409,'该 SKU 已短缺结单，无需更新交期进度');
    if(o.effective_quantity!==null&&new Decimal(o.shipped_quantity).gte(o.effective_quantity)){
     fail(409,'已发齐订单无需更新交期进度');
    }
   }

   const nextDateProvided=body.promisedShipDate!==undefined;
   const nextDate=nextDateProvided?(body.promisedShipDate||null):undefined;
   const delayReason=(body.delayReason??'').trim();

   // If supplier pushes back an existing promised date or promises later than dueDate, require delayReason
   if(nextDateProvided&&nextDate){
    for(const o of rows){
     const prevPromised=normalizeYmd(o.promised_ship_date);
     const due=normalizeYmd(o.execution?.dueDate);
     const pushedBack=Boolean(prevPromised&&nextDate>prevPromised);
     const laterThanDue=Boolean(due&&nextDate>due);
     if((pushedBack||laterThanDue)&&!delayReason){
      fail(400,'预计出货日晚于最晚交期或较上次承诺延后，请填写延期原因');
     }
    }
   }

   const requestId=requestContext.getStore()?.requestId??null;
   const updated:Array<{id:string;promisedShipDate:string|null;firstPromisedShipDate:string|null;progressNote:string}>=[];

   for(const o of rows){
    const prevPromised=normalizeYmd(o.promised_ship_date);
    const prevFirst=normalizeYmd(o.first_promised_ship_date);
    const finalPromised=nextDateProvided?(nextDate??null):prevPromised;
    const finalFirst=prevFirst??finalPromised;
    let finalNote=body.progressNote!==undefined?body.progressNote.trim():String(o.progress_note??'');
    if(delayReason){
     const prefix=`[延期原因] ${delayReason}`;
     if(!finalNote)finalNote=prefix;
     else if(!finalNote.includes(delayReason))finalNote=`${finalNote}；${prefix}`.slice(0,500);
    }
    await c.query(
     `UPDATE orders
      SET promised_ship_date=$2,
          first_promised_ship_date=COALESCE(first_promised_ship_date,$3),
          progress_note=$4,
          progress_updated_at=now(),
          updated_at=now()
      WHERE id=$1`,
     [o.id,finalPromised,finalFirst,finalNote]
    );
    await c.query(
     `INSERT INTO audit_logs(actor_id,action,order_id,supplier_id,detail,request_id)
      VALUES($1,$2,$3,$4,$5,$6)`,
     [
      u.id,
      AUDIT_ACTIONS.UPDATE_DELIVERY_PROGRESS,
      o.id,
      o.supplier_id,
      JSON.stringify({
       previousPromisedShipDate:prevPromised,
       promisedShipDate:finalPromised,
       firstPromisedShipDate:finalFirst,
       progressNote:finalNote,
       ...(delayReason?{reason:delayReason}:{})
      }),
      requestId
     ]
    );
    updated.push({id:o.id,promisedShipDate:finalPromised,firstPromisedShipDate:finalFirst,progressNote:finalNote});
   }
   return {ok:true,updatedCount:updated.length,items:updated};
  });
 });

 // SRM-4: Delivery alert counters & supplier performance summary
 app.get('/api/orders/delivery-summary',async req=>{
  const u=requireUser(req);
  const rawRange=typeof (req.query as any)?.range==='string'?(req.query as any).range.trim():'30d';
  if(!['30d','90d','all'].includes(rawRange))fail(400,'统计时间范围无效');
  const today=beijingDate();
  const vis=orderVisibilityFilter(u,'o','s');
  const params:unknown[]=[...vis.params];

  let rangeClause='TRUE';
  if(rawRange==='30d'||rawRange==='90d'){
   const days=rawRange==='30d'?30:90;
   rangeClause=`COALESCE(o.published_at,o.created_at) >= now() - interval '${days} days'`;
  }

  const rows=(await db.query(
   `SELECT o.id,o.supplier_id,COALESCE(s.name,'待关联供应商') AS supplier_name,
     COALESCE(bu.display_name,'待分配') AS buyer_name,
     o.status,o.effective_quantity,o.shipped_quantity,o.short_closed_at,o.short_closed_quantity,
     NULLIF(btrim(o.execution->>'dueDate'),'') AS due_date,
     o.promised_ship_date,
     (SELECT max(sh.shipped_on)::text FROM shipments sh WHERE sh.order_id=o.id) AS last_shipped_on,
     (${rangeClause}) AS in_range
    FROM orders o
    LEFT JOIN suppliers s ON s.id=o.supplier_id
    LEFT JOIN app_users bu ON bu.id=s.buyer_id
    WHERE ${vis.clause} AND o.status='published'`,
   params
  )).rows;

  const alerts={
   severeOverdue:0,
   overdue:0,
   dueToday:0,
   dueSoon:0,
   promisedLate:0,
   missingDueDate:0,
   totalOpen:0
  };

  type SupplierAgg={
   supplierId:string;
   supplierName:string;
   buyerName:string;
   openOrders:number;
   openQuantity:Decimal;
   overdueOrders:number;
   severeOverdueOrders:number;
   overdueQuantity:Decimal;
   overdueDaysSum:number;
   dueSoonOrders:number;
   promisedLateOrders:number;
   completedWithDue:number;
   onTimeCompleted:number;
  };
  const bySupplier=new Map<string,SupplierAgg>();

  const ensureSupplier=(supplierId:string,supplierName:string,buyerName:string):SupplierAgg=>{
   let agg=bySupplier.get(supplierId);
   if(!agg){
    agg={
     supplierId,supplierName,buyerName,
     openOrders:0,openQuantity:new Decimal(0),
     overdueOrders:0,severeOverdueOrders:0,overdueQuantity:new Decimal(0),overdueDaysSum:0,
     dueSoonOrders:0,promisedLateOrders:0,
     completedWithDue:0,onTimeCompleted:0
    };
    bySupplier.set(supplierId,agg);
   }
   return agg;
  };

  for(const r of rows){
   const eff=r.effective_quantity!==null&&r.effective_quantity!==undefined?new Decimal(r.effective_quantity):null;
   const shipped=new Decimal(r.shipped_quantity??0);
   const shortClosed=new Decimal(r.short_closed_quantity??0);
   const remaining=eff?(r.short_closed_at?new Decimal(0):Decimal.max(0,eff.minus(shipped).minus(shortClosed))):new Decimal(0);
   const due=normalizeYmd(r.due_date);
   const promised=normalizeYmd(r.promised_ship_date);
   const {deliveryAlert,overdueDays}=computeDeliveryAlert({
    status:r.status,
    effectiveQuantity:r.effective_quantity,
    shippedQuantity:r.short_closed_at&&r.effective_quantity!==null?r.effective_quantity:r.shipped_quantity,
    dueDate:due,
    promisedShipDate:promised,
    today
   });

   const supKey=r.supplier_id??'__unlinked__';
   const agg=ensureSupplier(supKey,r.supplier_name,r.buyer_name);

   if(deliveryAlert==='completed'){
    if(r.in_range&&due&&r.last_shipped_on){
     agg.completedWithDue+=1;
     if(String(r.last_shipped_on)<=due)agg.onTimeCompleted+=1;
    }
    continue;
   }

   alerts.totalOpen+=1;
   agg.openOrders+=1;
   agg.openQuantity=agg.openQuantity.plus(remaining);

   if(deliveryAlert==='severe_overdue'){
    alerts.severeOverdue+=1;
    alerts.overdue+=1;
    agg.overdueOrders+=1;
    agg.severeOverdueOrders+=1;
    agg.overdueQuantity=agg.overdueQuantity.plus(remaining);
    agg.overdueDaysSum+=overdueDays;
   }else if(deliveryAlert==='overdue'){
    alerts.overdue+=1;
    agg.overdueOrders+=1;
    agg.overdueQuantity=agg.overdueQuantity.plus(remaining);
    agg.overdueDaysSum+=overdueDays;
   }else if(deliveryAlert==='due_today'){
    alerts.dueToday+=1;
    agg.dueSoonOrders+=1;
   }else if(deliveryAlert==='due_soon'){
    alerts.dueSoon+=1;
    agg.dueSoonOrders+=1;
   }else if(deliveryAlert==='promised_late'){
    alerts.promisedLate+=1;
    agg.promisedLateOrders+=1;
   }else if(deliveryAlert==='missing_due_date'){
    alerts.missingDueDate+=1;
   }
  }

  const suppliers=[...bySupplier.values()]
   .filter(s=>s.openOrders>0||s.completedWithDue>0)
   .map(s=>({
    supplierId:s.supplierId==='__unlinked__'?'':s.supplierId,
    supplierName:s.supplierName,
    buyerName:s.buyerName,
    openOrders:s.openOrders,
    openQuantity:s.openQuantity.toFixed(4),
    overdueOrders:s.overdueOrders,
    severeOverdueOrders:s.severeOverdueOrders,
    overdueQuantity:s.overdueQuantity.toFixed(4),
    dueSoonOrders:s.dueSoonOrders,
    promisedLateOrders:s.promisedLateOrders,
    completedWithDue:s.completedWithDue,
    onTimeCompleted:s.onTimeCompleted,
    onTimeRate:s.completedWithDue>0?Math.round((s.onTimeCompleted/s.completedWithDue)*1000)/10:null,
    avgOverdueDays:s.overdueOrders>0?Math.round((s.overdueDaysSum/s.overdueOrders)*10)/10:0
   }))
   .sort((a,b)=>b.severeOverdueOrders-a.severeOverdueOrders||b.overdueOrders-a.overdueOrders||b.openOrders-a.openOrders||a.supplierName.localeCompare(b.supplierName,'zh-CN'));

  return {
   today,
   range:rawRange,
   alerts,
   suppliers:u.role==='supplier'?suppliers.slice(0,1):suppliers
  };
 });

 // PCM-1: Cross-system HMAC-signed read-only delivery progress query for 尚达 PCM
 app.post('/api/integrations/v1/delivery-progress/query',async req=>{
  const eventId=String(req.headers['x-aibj-event-id']??'').trim();
  if(!eventId)fail(401,'缺少请求事件编号');
  verifySignature(req,config,eventId);
  const body=deliveryProgressQuerySchema.parse(req.body);
  if(body.运行环境!==config.sourceEnv||body.数据范围!==config.dataScope){
   fail(403,'查询环境或数据范围不匹配');
  }
  const contractIds=[...new Set(body.合同永久编号列表)];
  const today=beijingDate();
  const rows=(await db.query(
   `SELECT o.id,o.source_id,o.purchase_no,o.status,o.production_state,o.source_conflict,
     o.effective_quantity,o.shipped_quantity,
     COALESCE(NULLIF(btrim(o.execution->>'unit'),''),'件') AS unit,
     NULLIF(btrim(o.execution->>'dueDate'),'') AS due_date,
     o.promised_ship_date,o.first_promised_ship_date,o.progress_note,o.progress_updated_at,o.updated_at,
     (SELECT count(*)::int FROM shipments sh WHERE sh.order_id=o.id) AS shipment_count,
     (SELECT max(sh.shipped_on)::text FROM shipments sh WHERE sh.order_id=o.id) AS last_shipped_on,
     EXISTS (SELECT 1 FROM order_changes oc WHERE oc.order_id=o.id AND oc.status IN ('pending','resuming')) AS has_pending_change
    FROM orders o
    WHERE o.order_source='aibj' AND o.source_id=ANY($1::text[])`,
   [contractIds]
  )).rows;

  const items=rows.map(r=>{
   const eff=r.effective_quantity!==null&&r.effective_quantity!==undefined?String(r.effective_quantity):null;
   const shipped=String(r.shipped_quantity??'0');
   const remaining=eff!==null?Decimal.max(0,new Decimal(eff).minus(shipped)).toFixed(4):null;
   const dueDate=normalizeYmd(r.due_date);
   const promisedShipDate=normalizeYmd(r.promised_ship_date);
   const firstPromisedShipDate=normalizeYmd(r.first_promised_ship_date);
   const {deliveryAlert,overdueDays}=computeDeliveryAlert({
    status:r.status,
    effectiveQuantity:eff,
    shippedQuantity:shipped,
    dueDate,
    promisedShipDate,
    today
   });
   return {
    contractId:r.source_id,
    orderId:r.id,
    purchaseNo:r.purchase_no??'',
    status:r.status as 'review'|'published',
    statusLabel:r.status==='published'?'已下发':'待下发',
    effectiveQuantity:eff,
    shippedQuantity:shipped,
    remainingQuantity:remaining,
    unit:r.unit||'件',
    dueDate,
    promisedShipDate,
    firstPromisedShipDate,
    progressNote:r.progress_note??'',
    progressUpdatedAt:r.progress_updated_at?new Date(r.progress_updated_at).toISOString():null,
    overdueDays,
    deliveryAlert,
    shipmentCount:Number(r.shipment_count??0),
    lastShippedOn:r.last_shipped_on??null,
    productionState:r.production_state,
    hasPendingChange:Boolean(r.has_pending_change),
    sourceConflict:Boolean(r.source_conflict),
    updatedAt:new Date(r.updated_at).toISOString()
   };
  });

  return {items};
 });
}
