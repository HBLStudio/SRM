import {Decimal} from 'decimal.js';
import {canManageOrder,fail,type User} from './auth.js';
import {orderVisibilityFilter,parseListQuery} from './access.js';
import {CONTRACT_TYPES,sourceNotices,fieldText,type Snapshot} from './integration.js';
import {attachmentUrl,FINAL_IMAGE_SQL,HAS_FINAL_IMAGE_SQL,HAS_PRODUCT_IMAGE_SQL,PRODUCT_IMAGE_SQL,sourcePictureGroups} from './source-order-details.js';
import {beijingDate,formatBeijingDate} from './context.js';
import {computeDeliveryAlert,normalizeYmd} from './delivery-progress.js';
import {orderSortField,ORDER_SORTS} from '../shared/order-list-sort.js';
import {
 normalizeOrderSearchScope,
 ORDER_FILTER_FIELD_BY_ID,
 parseOrderFilters,
 type OrderColumnFilter,
} from '../shared/order-workbench.js';
import {
 ORDER_CATEGORIES,ORDER_TYPES,
 categoryFromContractType,contractTypeFromCategory,
 computeOrderTotalAmount,computeTotalSilverWeight,numericStringsEqual
} from '../shared/order-fields.js';

const ORDER_EXECUTION_KEYS=[
 'contractType','sku','material','style','specification','quality','requirements',
 'unit','dueDate','notes','orderType','follower',
 'stoneWeight','singleSilverWeight','totalSilverWeight','goldWeight','totalGoldWeight','fineness',
 'laborFee','versionFee','sampleFee','silverPrice','goldPrice','chainLossToGold',
 'supplementFee','singleTotalPrice','totalAmount'
] as const;

type OrderExecutionKey=(typeof ORDER_EXECUTION_KEYS)[number];

function executionFields(raw:Record<string,any>|null|undefined):Partial<Record<OrderExecutionKey,string>>{
 const src=raw&&typeof raw==='object'?raw:{};
 const out:Partial<Record<OrderExecutionKey,string>>={};
 for(const k of ORDER_EXECUTION_KEYS){
  if(typeof src[k]==='string')out[k]=src[k];
 }
 return out;
}

export const IMAGE_SELECT_SQL=`${PRODUCT_IMAGE_SQL}, ${FINAL_IMAGE_SQL}`;
export const FOLLOWER_NAME_SQL=`(CASE WHEN o.order_source='aibj' AND o.source_snapshot ? '跟单员飞书统一身份' THEN
 CASE WHEN o.source_snapshot->>'跟单员飞书统一身份' IS NOT NULL THEN
  COALESCE((SELECT fu.display_name FROM app_users fu WHERE fu.role<>'supplier' AND fu.union_id=o.source_snapshot->>'跟单员飞书统一身份'),
   o.source_snapshot #>> '{跟单员,值}') END
 ELSE NULLIF(btrim(o.execution->>'follower'),'') END)`;
export const FOLLOWER_AVATAR_SQL=`(SELECT fu.avatar_url FROM app_users fu WHERE fu.role<>'supplier' AND fu.avatar_url IS NOT NULL AND
 (CASE WHEN o.order_source='aibj' AND o.source_snapshot ? '跟单员飞书统一身份' THEN fu.union_id=o.source_snapshot->>'跟单员飞书统一身份'
   ELSE fu.display_name=NULLIF(btrim(o.execution->>'follower'),'') END)
 ORDER BY fu.active DESC,fu.created_at DESC LIMIT 1) AS follower_avatar_url,${FOLLOWER_NAME_SQL} AS follower_name`;

function formatDateColumn(value:unknown):string|null{
 if(!value)return null;
 if(value instanceof Date)return formatBeijingDate(value);
 const s=String(value).trim();
 return /^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(0,10):null;
}

export function orderDto(o:any,user:User,{includeSource=true}={}) {
 const isManual=o.order_source==='manual';
 const s=o.source_snapshot??{};
 const showSource=includeSource&&user.role!=='supplier';
 const exec=executionFields(o.execution);
 const pendingOrderType=showSource&&!isManual&&o.status==='review'&&!exec.orderType?.trim()&&
  Number(o.source_details_accepted_seq)<Number(o.source_seq)&&s.订单类型?.状态==='有值'
  ?fieldText(s.订单类型).trim():'';
 const category=categoryFromContractType(exec.contractType);
 const qtyChanged=!isManual&&o.effective_quantity!==null&&o.source_quantity!==null&&!numericStringsEqual(String(o.effective_quantity),String(o.source_quantity));
 const computedSilver=computeTotalSilverWeight(o.effective_quantity,exec.singleSilverWeight);
 const totalSilverWeight=(!isManual&&!qtyChanged&&exec.totalSilverWeight)?exec.totalSilverWeight:(computedSilver||exec.totalSilverWeight||'');
 const computedAmount=computeOrderTotalAmount(o.effective_quantity,exec.laborFee,exec.versionFee,isManual?exec.sampleFee:undefined);
 const totalAmount=(!isManual&&!qtyChanged&&exec.totalAmount)?exec.totalAmount:(exec.contractType==='金货'&&exec.totalAmount?exec.totalAmount:(computedAmount||exec.totalAmount||''));
 const shown=(f:any)=>f?.状态==='有值'?f.值:f?.状态==='已清空'?'（已清空）':f?.状态==='不提供'?'（不提供）':'（未填写）';
 const comparisons=!showSource||isManual?[]:[['SKU',exec.sku,s.SKU],['数量单位',exec.unit,shown(s.数量单位)],['材质',exec.material,shown(s.材质)],['款式',exec.style,shown(s.款式)],['规格',exec.specification,shown(s.规格)],['品质要求',exec.quality,shown(s.品质要求)],['生产要求',exec.requirements,shown(s.生产要求)],['最晚交期',exec.dueDate,shown(s.来源最晚交期)],['供应商备注',exec.notes,shown(s.供应商备注)],['供应商',o.supplier_name,s.供应商名称],['来源状态','已下发',s.来源状态]].filter(([,a,b])=>(a||'（未填写）')!==b).map(([label,current,source])=>({label,current:current||'（未填写）',source}));
 const purchaseDate=formatDateColumn(o.purchase_date);
 const supplierLeadDays=o.supplier_lead_days===null||o.supplier_lead_days===undefined?null:Number(o.supplier_lead_days);
 const productImageUrl=o.product_image?attachmentUrl(o.id,o.product_image):null;
 const finalConfirmImageUrl=o.final_confirm_image?attachmentUrl(o.id,o.final_confirm_image):null;
 const pictureStates=showSource&&!isManual&&Array.isArray(s.附件清单)?sourcePictureGroups(s as Snapshot).map((group,index)=>{
  if((index===0?productImageUrl:finalConfirmImageUrl))return null;
  if(group.state==='待补')return '来源待补';
  if(group.state==='有值')return group.files.length?'图片待更新':'图片未到';
  return '暂无图片';
 }):[];
 const promisedShipDate=normalizeYmd(o.promised_ship_date);
 const firstPromisedShipDate=normalizeYmd(o.first_promised_ship_date);
 const shortClosedQty=new Decimal(o.short_closed_quantity??0);
 const shippedQty=new Decimal(o.shipped_quantity??0);
 const effQty=o.effective_quantity!==null&&o.effective_quantity!==undefined?new Decimal(o.effective_quantity):null;
 const remainingQty=effQty===null?null:(o.short_closed_at?new Decimal(0):Decimal.max(0,effQty.minus(shippedQty).minus(shortClosedQty)));
 const overShippedQty=effQty===null?new Decimal(0):Decimal.max(0,shippedQty.minus(effQty));
 const {deliveryAlert,overdueDays}=computeDeliveryAlert({
  status:o.status,
  effectiveQuantity:o.effective_quantity,
  shippedQuantity:o.short_closed_at&&o.effective_quantity!==null?o.effective_quantity:o.shipped_quantity,
  dueDate:exec.dueDate??null,
  promisedShipDate,
  today:beijingDate()
 });
 return {
  id:o.id,pendingCount:Number(o.pending_count??0),pendingExceptionCount:Number(o.pending_exception_count??0),...(o.reply_kind?{replyKind:o.reply_kind}:{}),number:o.purchase_no||o.display_no,purchaseNo:o.purchase_no??null,
  orderSource:isManual?'manual':'aibj',category,purchaseDate,supplierLeadDays,
  urgent:o.execution?.urgent===true,downloadedAt:o.first_download_at??null,lastDownloadAt:o.last_download_at??null,pendingChanges:o.pending_ack_count??0,
  supplierId:o.supplier_id??null,supplierName:o.supplier_name??'待关联供应商',buyerName:o.buyer_name??'待分配',
  ...(user.role!=='supplier'?{buyerAvatarUrl:o.buyer_avatar_url??null,followerAvatarUrl:o.follower_avatar_url??null,canManage:canManageOrder(user,o)}:{}),
  ...exec,...(o.follower_name!==undefined&&user.role!=='supplier'?{follower:o.follower_name??''}:{}),totalSilverWeight,totalAmount,productImageUrl,finalConfirmImageUrl,
  ...(pendingOrderType?{pendingOrderType}:{}),
  ...(pictureStates.length?{productImageStatus:pictureStates[0],finalConfirmImageStatus:pictureStates[1]}:{}),
  effectiveQuantity:o.effective_quantity,shippedQuantity:o.shipped_quantity,
  approvedOverQuantity:String(o.approved_over_quantity??'0'),
  overShippedQuantity:overShippedQty.toFixed(4),
  shortClosedQuantity:String(o.short_closed_quantity??'0'),
  shortClosedAt:o.short_closed_at??null,
  shortClosedReason:typeof o.short_closed_reason==='string'?o.short_closed_reason:'',
  remainingQuantity:remainingQty===null?null:remainingQty.toFixed(4),
  promisedShipDate,firstPromisedShipDate,progressNote:typeof o.progress_note==='string'?o.progress_note:'',progressUpdatedAt:o.progress_updated_at??null,
  deliveryAlert,overdueDays,
  status:o.status,productionState:o.production_state,
  ...(showSource?{sourceQuantity:o.source_quantity,sourceUnit:isManual?exec.unit:fieldText(s.数量单位??{状态:'未填写'}),sourceDifferences:comparisons,sourceState:isManual?'采购自建':s.来源状态,sourceConflict:o.source_conflict,warnings:o.warnings,sourceNotices:isManual?[]:sourceNotices(s,o.source_batch_no??null),sourceSequence:Number(o.source_seq),sourceNumber:o.source_id,sourceSupplierId:o.source_supplier_id,sourceBatchNo:o.source_batch_no??null,...(canManageOrder(user,o)?{linkedOrderId:o.linked_order_id}:{})}:{}),
  updatedAt:o.updated_at
 };
}

export function changeDto(c:any){
 return {
  id:c.id,kind:c.kind,status:c.status,before:c.before_value,proposed:c.proposed,reason:c.reason,createdAt:c.created_at,
  notifiedAt:c.notified_at,receivedAt:c.received_at,resolvedAt:c.resolved_at,resumeNotifiedAt:c.resume_notified_at,resumeReceivedAt:c.resume_received_at,
  sourceSeq:c.source_seq!==null&&c.source_seq!==undefined?Number(c.source_seq):null,
  changeItems:Array.isArray(c.change_items)?c.change_items:null,
  escalated24hAt:c.escalated_24h_at??null,
  escalated48hAt:c.escalated_48h_at??null
 };
}

export const SUPPLIER_REPLY_CONDITION="(oc.status='pending' OR (oc.status='resuming' AND oc.resume_notified_at IS NOT NULL))";
export const PENDING_CHANGE_SQL="EXISTS (SELECT 1 FROM order_changes oc WHERE oc.order_id=o.id AND oc.status IN ('pending','resuming'))";
export const PENDING_EXCEPTION_SQL="EXISTS (SELECT 1 FROM shipment_exception_requests ser WHERE ser.order_id=o.id AND ser.status='pending')";
export const OVERDUE_SQL="(o.status='published' AND o.short_closed_at IS NULL AND o.effective_quantity>o.shipped_quantity AND nullif(o.execution->>'dueDate','') IS NOT NULL AND o.execution->>'dueDate'<to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD'))";
export const ATTENTION_SQL=`(o.status='review' OR ${PENDING_CHANGE_SQL} OR ${PENDING_EXCEPTION_SQL} OR o.production_state<>'normal' OR o.source_conflict OR ${OVERDUE_SQL})`;
export const NOTIFIED_CONTRACT_NOTICE_SQL=`(o.pending_ack_count>0 AND EXISTS (SELECT 1 FROM contract_notices n
 WHERE n.order_id=o.id AND n.supplier_id=o.supplier_id AND n.notified_at IS NOT NULL AND n.confirmed_at IS NULL))`;
export const SUPPLIER_REPLY_KIND_SQL=`CASE WHEN ${NOTIFIED_CONTRACT_NOTICE_SQL} THEN '有待确认变更' ELSE (SELECT CASE WHEN oc.status='resuming' THEN '恢复生产确认' WHEN oc.kind='cancel' THEN '取消协商' ELSE '订单变更' END
 FROM order_changes oc WHERE oc.order_id=o.id AND ${SUPPLIER_REPLY_CONDITION} ORDER BY oc.created_at DESC,oc.id LIMIT 1) END`;

const ORDER_STATUS_SQL=`(CASE
 WHEN o.status='review' THEN '待下发'
 WHEN o.production_state='pause_requested' THEN '要求暂停生产'
 WHEN o.production_state='resume_requested' THEN '待确认恢复生产'
 WHEN o.effective_quantity IS NULL THEN '待核对数量'
 WHEN o.short_closed_at IS NOT NULL THEN '短缺结单'
 WHEN o.effective_quantity<=o.shipped_quantity THEN '已发齐'
 ELSE '待发货'
END)`;

const ORDER_CATEGORY_SQL=`(CASE COALESCE(btrim(o.execution->>'contractType'),'')
 WHEN '供应商合同-银' THEN '银'
 WHEN '银' THEN '银'
 WHEN '供应商合同-非银' THEN '非银'
 WHEN '非银' THEN '非银'
 WHEN '金货' THEN '金货'
 WHEN '易发配件' THEN '易发配件'
 ELSE ''
END)`;

const safeNumericSql=(expr:string)=>`(CASE WHEN btrim(COALESCE(${expr},'')) ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN btrim(${expr})::numeric ELSE NULL END)`;

const ORDER_TEXT_FIELD_SQL:Record<string,string>={
 status:ORDER_STATUS_SQL,
 number:`COALESCE(NULLIF(btrim(o.purchase_no),''),'')`,
 sourceBatchNo:`COALESCE(NULLIF(btrim(o.source_batch_no),''),'')`,
 category:ORDER_CATEGORY_SQL,
 orderType:`COALESCE(btrim(o.execution->>'orderType'),'')`,
 supplier:`COALESCE(s.name,'')`,
 sku:`COALESCE(btrim(o.execution->>'sku'),'')`,
 requirements:`COALESCE(o.execution->>'requirements','')`,
 unit:`COALESCE(NULLIF(btrim(o.execution->>'unit'),''),'件')`,
 material:`COALESCE(btrim(o.execution->>'material'),'')`,
 style:`COALESCE(btrim(o.execution->>'style'),'')`,
 follower:`COALESCE(btrim(o.execution->>'follower'),'')`,
 notes:`COALESCE(o.execution->>'notes','')`,
};

const ORDER_NUMBER_FIELD_SQL:Record<string,string>={
 effectiveQuantity:`o.effective_quantity`,
 shippedQuantity:`o.shipped_quantity`,
 remainingQuantity:`(CASE WHEN o.effective_quantity IS NOT NULL THEN CASE WHEN o.short_closed_at IS NOT NULL THEN 0 ELSE GREATEST(0,o.effective_quantity-o.shipped_quantity-o.short_closed_quantity) END END)`,
 silverPrice:safeNumericSql(`o.execution->>'silverPrice'`),
 stoneWeight:safeNumericSql(`o.execution->>'stoneWeight'`),
 singleSilverWeight:safeNumericSql(`o.execution->>'singleSilverWeight'`),
 totalSilverWeight:safeNumericSql(`o.execution->>'totalSilverWeight'`),
 laborFee:safeNumericSql(`o.execution->>'laborFee'`),
 versionFee:safeNumericSql(`o.execution->>'versionFee'`),
 sampleFee:safeNumericSql(`o.execution->>'sampleFee'`),
 totalAmount:safeNumericSql(`o.execution->>'totalAmount'`),
};

const ORDER_DATE_FIELD_SQL:Record<string,string>={
 purchaseDate:`to_char(o.purchase_date,'YYYY-MM-DD')`,
 dueDate:`NULLIF(btrim(o.execution->>'dueDate'),'')`,
};

function buildColumnFilterSql(filter:OrderColumnFilter,isSupplier:boolean,params:unknown[]):string|null{
 const def=ORDER_FILTER_FIELD_BY_ID.get(filter.field);
 if(!def)return null;
 if(isSupplier&&def.internalOnly)fail(400,'当前角色不支持按该字段筛选');
 const op=filter.operator;
 if(def.type==='image'){
  const hasImg=filter.field==='productImage'?HAS_PRODUCT_IMAGE_SQL:HAS_FINAL_IMAGE_SQL;
  return op==='not_empty'?`(${hasImg})`:`(NOT (${hasImg}))`;
 }
 if(def.type==='date'){
  const col=ORDER_DATE_FIELD_SQL[filter.field];
  if(!col)return null;
  if(op==='empty')return `(${col} IS NULL)`;
  if(op==='not_empty')return `(${col} IS NOT NULL)`;
  const first=filter.values[0]?.trim()??'';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(first))fail(400,'日期筛选格式无效，须为 YYYY-MM-DD');
  if(op==='between'){
   const second=filter.values[1]?.trim()??'';
   if(!/^\d{4}-\d{2}-\d{2}$/.test(second))fail(400,'日期区间结束值格式无效');
   const [start,end]=first<=second?[first,second]:[second,first];
   params.push(start,end);
   return `(${col}>=$${params.length-1} AND ${col}<=$${params.length})`;
  }
  params.push(first);
  const idx=params.length;
  const cmp=op==='equals'?'=':op==='before'?'<':op==='after'?'>':op==='onOrBefore'?'<=':'>=';
  return `(${col}${cmp}$${idx})`;
 }
 if(def.type==='number'){
  const col=ORDER_NUMBER_FIELD_SQL[filter.field];
  if(!col)return null;
  if(op==='empty')return `(${col} IS NULL)`;
  if(op==='not_empty')return `(${col} IS NOT NULL)`;
  const first=filter.values[0]?.trim()??'';
  if(!/^-?\d+(\.\d+)?$/.test(first))fail(400,'数值筛选格式无效');
  if(op==='between'){
   const second=filter.values[1]?.trim()??'';
   if(!/^-?\d+(\.\d+)?$/.test(second))fail(400,'数值区间结束值格式无效');
   const [minVal,maxVal]=Number(first)<=Number(second)?[first,second]:[second,first];
   params.push(minVal,maxVal);
   return `(${col}>=$${params.length-1}::numeric AND ${col}<=$${params.length}::numeric)`;
  }
  params.push(first);
  const idx=params.length;
  if(op==='notEquals')return `(${col} IS NULL OR ${col}<>$${idx}::numeric)`;
  const cmp=op==='equals'?'=':op==='greaterThan'?'>':op==='greaterOrEqual'?'>=':op==='lessThan'?'<':'<=';
  return `(${col}${cmp}$${idx}::numeric)`;
 }
 const col=filter.field==='follower'&&!isSupplier?`COALESCE(${FOLLOWER_NAME_SQL},'')`:ORDER_TEXT_FIELD_SQL[filter.field];
 if(!col)return null;
 if(op==='empty')return `(btrim(${col})='')`;
 if(op==='not_empty')return `(btrim(${col})<>'')`;
 if(!filter.values.length)return null;
 if(op==='equals'){
  params.push(filter.values);
  return `(${col}=ANY($${params.length}::text[]))`;
 }
 if(op==='notEquals'){
  params.push(filter.values);
  return `(NOT (${col}=ANY($${params.length}::text[])))`;
 }
 const likes=filter.values.map(val=>{
  params.push(`%${val}%`);
  return `${col} ILIKE $${params.length}`;
 });
 return op==='contains'?`(${likes.join(' OR ')})`:`(NOT (${likes.join(' OR ')}))`;
}

export function buildOrderListFilter(u:User,rawQuery:any){
 const vis=orderVisibilityFilter(u,'o','s');
 const query=parseListQuery(rawQuery,500,500);
 const isSupplier=u.role==='supplier';
 const params:unknown[]=[...vis.params];
 const conditions=[vis.clause];
 if(typeof rawQuery?.order==='string'&&rawQuery.order){
  params.push(rawQuery.order);
  conditions.push(`o.id=$${params.length}`);
 }
 if(query.q){
  const scope=normalizeOrderSearchScope(rawQuery?.searchScope,isSupplier);
  const scopeColumns:Record<string,string[]>={
   all:[
    `COALESCE(o.purchase_no,'')`,
    ...(!isSupplier?[`COALESCE(o.source_batch_no,'')`,`COALESCE(s.name,'')`]:[]),
    `COALESCE(o.execution->>'sku','')`,
    isSupplier?`COALESCE(o.execution->>'follower','')`:`COALESCE(${FOLLOWER_NAME_SQL},'')`,
    `COALESCE(o.execution->>'material','')`,
    `COALESCE(o.execution->>'style','')`,
    `COALESCE(o.execution->>'requirements','')`,
    `COALESCE(o.execution->>'notes','')`,
   ],
   number:[`COALESCE(o.purchase_no,'')`,...(!isSupplier?[`COALESCE(o.source_batch_no,'')`]:[])],
   sku:[`COALESCE(o.execution->>'sku','')`],
   supplier:[`COALESCE(s.name,'')`],
   requirements:[`COALESCE(o.execution->>'requirements','')`,`COALESCE(o.execution->>'notes','')`],
   materialStyle:[`COALESCE(o.execution->>'material','')`,`COALESCE(o.execution->>'style','')`],
   person:[isSupplier?`COALESCE(o.execution->>'follower','')`:`COALESCE(${FOLLOWER_NAME_SQL},'')`],
  };
  const cols=scopeColumns[scope]??scopeColumns.all!;
  const terms=query.q.split(/\s+/).filter(Boolean).slice(0,8);
  for(const term of terms){
   params.push(`%${term}%`);
   const idx=params.length;
   conditions.push(`(${cols.map(col=>`${col} ILIKE $${idx}`).join(' OR ')})`);
  }
 }
 if(query.supplier){
  params.push(query.supplier);
  conditions.push(`s.name=$${params.length}`);
 }
 const supplierIdFilter=typeof rawQuery?.supplierId==='string'?rawQuery.supplierId.trim():'';
 if(supplierIdFilter){
  params.push(supplierIdFilter);
  conditions.push(`o.supplier_id=$${params.length}`);
 }
 const deliveryAlertFilter=typeof rawQuery?.deliveryAlert==='string'?rawQuery.deliveryAlert.trim():'';
 if(deliveryAlertFilter&&deliveryAlertFilter!=='all'){
  const todayStr=beijingDate();
  const soonEnd=formatBeijingDate(new Date(Date.parse(`${todayStr}T00:00:00.000Z`)+3*86_400_000));
  const severeCutoff=formatBeijingDate(new Date(Date.parse(`${todayStr}T00:00:00.000Z`)-7*86_400_000));
  const openPublished=`o.status='published' AND o.short_closed_at IS NULL AND o.effective_quantity IS NOT NULL AND o.effective_quantity>o.shipped_quantity`;
  const dueExpr=`NULLIF(btrim(o.execution->>'dueDate'),'')`;
  if(deliveryAlertFilter==='overdue'){
   params.push(todayStr);
   conditions.push(`(${openPublished} AND ${dueExpr} IS NOT NULL AND ${dueExpr} < $${params.length})`);
  }else if(deliveryAlertFilter==='severe_overdue'){
   params.push(severeCutoff);
   conditions.push(`(${openPublished} AND ${dueExpr} IS NOT NULL AND ${dueExpr} <= $${params.length})`);
  }else if(deliveryAlertFilter==='due_today'){
   params.push(todayStr);
   conditions.push(`(${openPublished} AND ${dueExpr} = $${params.length})`);
  }else if(deliveryAlertFilter==='due_soon'){
   params.push(todayStr,soonEnd);
   conditions.push(`(${openPublished} AND ${dueExpr} > $${params.length-1} AND ${dueExpr} <= $${params.length})`);
  }else if(deliveryAlertFilter==='promised_late'){
   conditions.push(`(${openPublished} AND ${dueExpr} IS NOT NULL AND o.promised_ship_date IS NOT NULL AND o.promised_ship_date::text > ${dueExpr})`);
  }else if(deliveryAlertFilter==='missing_due_date'){
   conditions.push(`(${openPublished} AND ${dueExpr} IS NULL)`);
  }else{
   fail(400,'交期预警筛选条件无效');
  }
 }
 const selectedIds=typeof rawQuery?.ids==='string'?[...new Set(rawQuery.ids.split(',').map((id:string)=>id.trim()).filter(Boolean))]:[];
 if(selectedIds.length>1000)fail(400,'一次最多导出 1000 笔已选订单');
 if(selectedIds.length){
  params.push(selectedIds);
  conditions.push(`o.id=ANY($${params.length}::text[])`);
 }
 const contractType=typeof rawQuery?.contractType==='string'?rawQuery.contractType.trim():'';
 if(contractType){
  if(!(CONTRACT_TYPES as readonly string[]).includes(contractType))fail(400,'合同类型筛选无效');
  params.push(contractType);
  conditions.push(`o.execution->>'contractType'=$${params.length}`);
 }
 const category=typeof rawQuery?.category==='string'?rawQuery.category.trim():'';
 if(category){
  if(!(ORDER_CATEGORIES as readonly string[]).includes(category))fail(400,'品类筛选无效');
  const mapped=contractTypeFromCategory(category);
  params.push(mapped);
  conditions.push(`o.execution->>'contractType'=$${params.length}`);
 }
 const orderType=typeof rawQuery?.orderType==='string'?rawQuery.orderType.trim():'';
 if(orderType){
  if(!(ORDER_TYPES as readonly string[]).includes(orderType))fail(400,'订单类型筛选无效');
  params.push(orderType);
  conditions.push(`o.execution->>'orderType'=$${params.length}`);
 }
 const advancedFilters=parseOrderFilters(rawQuery?.filters);
 if(advancedFilters.length){
  const logic=rawQuery?.filterLogic==='or'?'OR':'AND';
  const clauses=advancedFilters.map(item=>buildColumnFilterSql(item,isSupplier,params)).filter((clause):clause is string=>Boolean(clause));
  if(clauses.length)conditions.push(`(${clauses.join(` ${logic} `)})`);
 }
 const states:Record<string,string>={
  '待下发':"o.status='review'",'待核对':"o.status='review'",'待发货':"o.status='published' AND o.short_closed_at IS NULL AND o.effective_quantity>o.shipped_quantity",
  '已逾期':OVERDUE_SQL,'已发齐':"o.status='published' AND o.effective_quantity IS NOT NULL AND (o.shipped_quantity+o.short_closed_quantity>=o.effective_quantity OR o.short_closed_at IS NOT NULL)",
  '需关注':ATTENTION_SQL
 };
 if(query.status&&query.status!=='全部'){
  if(!states[query.status])fail(400,'订单筛选状态无效');
  conditions.push(`(${states[query.status]})`);
 }
 if(rawQuery?.replies==='1')conditions.push(u.role==='supplier'?`(${NOTIFIED_CONTRACT_NOTICE_SQL} OR EXISTS (SELECT 1 FROM order_changes oc WHERE oc.order_id=o.id AND ${SUPPLIER_REPLY_CONDITION}))`:PENDING_CHANGE_SQL);
 const requestedSort=rawQuery?.sort??'updated';
 if(typeof requestedSort!=='string')fail(400,'订单排序方式无效');
 const sortKeys=requestedSort.split(',');
 const expressions:Record<string,string>={
  updated:'o.updated_at',
  dueDate:"NULLIF(btrim(o.execution->>'dueDate'),'')",
  number:"NULLIF(btrim(o.purchase_no),'')",
  sourceBatchNo:"NULLIF(btrim(o.source_batch_no),'')",
  category:`NULLIF(${ORDER_CATEGORY_SQL},'')`,
  orderType:"NULLIF(btrim(o.execution->>'orderType'),'')",
  supplier:"NULLIF(btrim(s.name),'')",
  purchaseDate:'o.purchase_date',
  sku:"NULLIF(btrim(o.execution->>'sku'),'')",
  effectiveQuantity:ORDER_NUMBER_FIELD_SQL.effectiveQuantity,
  shippedQuantity:ORDER_NUMBER_FIELD_SQL.shippedQuantity,
  remainingQuantity:ORDER_NUMBER_FIELD_SQL.remainingQuantity,
  unit:`COALESCE(NULLIF(btrim(o.execution->>'unit'),''),'件')`,
  material:"NULLIF(btrim(o.execution->>'material'),'')",
  style:"NULLIF(btrim(o.execution->>'style'),'')",
  silverPrice:safeNumericSql(`o.execution->>'silverPrice'`),
  stoneWeight:safeNumericSql(`o.execution->>'stoneWeight'`),
  singleSilverWeight:safeNumericSql(`o.execution->>'singleSilverWeight'`),
  totalSilverWeight:safeNumericSql(`o.execution->>'totalSilverWeight'`),
  laborFee:safeNumericSql(`o.execution->>'laborFee'`),
  versionFee:safeNumericSql(`o.execution->>'versionFee'`),
  sampleFee:safeNumericSql(`o.execution->>'sampleFee'`),
  totalAmount:safeNumericSql(`o.execution->>'totalAmount'`),
  follower:isSupplier?"NULLIF(btrim(o.execution->>'follower'),'')":FOLLOWER_NAME_SQL,
  status:ORDER_STATUS_SQL,
 };
 const seen=new Set<string>();
 if(sortKeys.length>ORDER_SORTS.length)fail(400,'订单排序方式无效');
 const sorts=sortKeys.map(key=>{
  const rule=orderSortField(key);
  if(!rule||seen.has(rule.field)||(isSupplier&&rule.internalOnly))fail(400,'订单排序方式无效');
  seen.add(rule.field);
  return `${expressions[rule.field]} ${key===rule.ascending?'ASC':'DESC'} NULLS LAST`;
 });
 return {query,params,where:conditions.join(' AND '),orderBy:`o.source_batch_no NULLS LAST,${sorts.join(',')},o.id`};
}
