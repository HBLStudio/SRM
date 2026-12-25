import {formatQty,isQtyPositive,isQtyZero,isValidDateString} from '../shared/contracts.js';
import {serializeRequest} from '../shared/serialize.js';
import {changeStatusLabel,formatAuditSummary} from '../shared/dictionary.js';

export const CONTRACT_TYPES=['供应商合同-银','供应商合同-非银','易发配件','金货'] as const;
export type ContractType=(typeof CONTRACT_TYPES)[number];
export type OrderAttachment={attachmentId:string;category:string;fileName:string;contentType:string;byteSize:number;version:string;status:'pending'|'verified'|'failed';downloadUrl?:string;lastError?:string|null;fetchedAt?:string|null};
export type OrderImageStatus='来源待补'|'图片待更新'|'图片未到'|'暂无图片';
export type User={id:string;name:string;username:string;role:'superadmin'|'admin'|'buyer'|'follower'|'unassigned'|'supplier';supplierId:string|null;isBuyer?:boolean;allSuppliers?:boolean;mustChangePassword:boolean;avatarUrl:string|null};
export type Order={id:string;number:string;canManage?:boolean;purchaseNo?:string|null;orderSource?:'aibj'|'manual';sourceBatchNo?:string|null;category?:string;purchaseDate?:string|null;supplierLeadDays?:number|null;supplierId?:string|null;supplierName:string;buyerName:string;buyerAvatarUrl?:string|null;contractType?:ContractType;sku:string;material:string;style:string;specification:string;quality:string;requirements:string;unit:string;dueDate:string;notes:string;orderType?:string;pendingOrderType?:string;follower?:string;followerAvatarUrl?:string|null;stoneWeight?:string;singleSilverWeight?:string;totalSilverWeight?:string;goldWeight?:string;totalGoldWeight?:string;fineness?:string;laborFee?:string;versionFee?:string;sampleFee?:string;silverPrice?:string;goldPrice?:string;chainLossToGold?:string;supplementFee?:string;singleTotalPrice?:string;totalAmount?:string;productImageUrl?:string|null;finalConfirmImageUrl?:string|null;productImageStatus?:OrderImageStatus|null;finalConfirmImageStatus?:OrderImageStatus|null;effectiveQuantity:string|null;shippedQuantity:string;approvedOverQuantity?:string;overShippedQuantity?:string;shortClosedQuantity?:string;shortClosedAt?:string|null;shortClosedReason?:string;remainingQuantity:string|null;promisedShipDate?:string|null;firstPromisedShipDate?:string|null;progressNote?:string;progressUpdatedAt?:string|null;deliveryAlert?:string;overdueDays?:number;status:'review'|'published';productionState:string;sourceConflict?:boolean;warnings?:string[];sourceNotices?:string[];sourceQuantity?:string;sourceSequence?:number;sourceNumber?:string;sourceSupplierId?:string;sourceUnit?:string;sourceState?:string;sourceDifferences?:{label:string;current:string;source:string}[];pendingCount?:number;pendingExceptionCount?:number;replyKind?:'订单变更'|'取消协商'|'恢复生产确认';linkedOrderId?:string;updatedAt:string};
export type ShipmentExceptionRecord={id:string;kind:'over_shipment'|'shortage_close';status:'pending'|'approved'|'rejected';orderId:string;orderNumber:string;sku:string;unit:string;supplierId:string;supplierName:string;buyerName:string;actorName:string;reviewerName:string|null;requestedQuantity:string|null;overQuantity:string|null;shortageQuantity:string|null;shippedOn:string|null;singleSilverWeight:string;totalSilverWeight:string;stoneWeight:string;note:string;reason:string;reviewNote:string;reviewedAt:string|null;shipmentId:string|null;batchId:string|null;shipmentNo:string|null;orderEffectiveQuantity:string|null;orderShippedQuantity:string;orderRemainingQuantity:string|null;orderOverShippedQuantity:string;orderShortClosedQuantity:string;productImageUrl:string|null;canReview:boolean;createdAt:string;updatedAt:string};
export type ChangeItemDiff={field:string;label:string;before:string;after:string};
export type Change={id:string;kind:'amend'|'cancel';status:string;before:any;proposed:any;reason:string;notifiedAt:string|null;receivedAt:string|null;resolvedAt:string|null;resumeNotifiedAt:string|null;resumeReceivedAt:string|null;sourceSeq?:number|null;changeItems?:ChangeItemDiff[]|null;escalated24hAt?:string|null;escalated48hAt?:string|null;createdAt:string};
export type ChangeRecord=Change&{orderId:string;orderNumber:string;sku:string;unit:string;supplierName:string;buyerName:string;actorName:string;productionState:string;orderStatus:string;effectiveQuantity:string|null;shippedQuantity:string};
export type Shipment={id:string;batchId?:string|null;shipmentNo?:string;submissionKey?:string;quantity:string;shippedOn:string;nextShipmentDate?:string|null;note:string;singleSilverWeight?:string;totalSilverWeight?:string;stoneWeight?:string;actorName:string;createdAt:string};
export type ShipmentRecord=Shipment&{orderId:string;orderNumber:string;sku:string;unit:string;supplierName:string;buyerName:string;productImageUrl?:string|null;batchNo:number;orderEffectiveQuantity:string|null;orderShippedQuantity:string};
export type OpenOrderOption={id:string;supplierId?:string;number:string;sku:string;category?:string;material?:string;style?:string;supplierName:string;unit:string;dueDate?:string;effectiveQuantity:string;shippedQuantity:string;remainingQuantity:string;overShippedQuantity?:string;completed?:boolean;singleSilverWeight:string;stoneWeight:string;productImageUrl:string|null};
export type DispatchBatch={id:string;batchNo:string;dispatchGroupId:string;supplierId:string;supplierName:string;category:string;dispatchedAt:string;orderCount:number;totalQuantity:string|null;purchaseNos:string[];skus:string[];fileName:string;fileSize:number|null;actorName:string;actorAvatarUrl:string|null;downloadUrl:string;downloadedAt?:string;lastDownloadAt?:string;orderStatus?:string;urgentCount?:number;pendingChanges?:number};
export type DispatchBatchDetail=DispatchBatch&{orders:Order[]};
export type ShipmentWorkbenchDraftRow={rowId:string;orderNumber:string;orderId:string;sku:string;quantity:string;singleSilverWeight:string;totalSilverWeight:string;stoneWeight:string;shippedOn:string;nextShipmentDate?:string;note:string;overShipReason?:string};
export type ShipmentWorkbenchDraft={id:string;title:string;shippedOn:string;note:string;rowCount:number;rows:ShipmentWorkbenchDraftRow[];createdAt:string;updatedAt:string};
export type OrderWorkflow={publishBlockers?:string[];sourceAdoption?:{sequence:number;orderType:string;all:string[];typeOnly:string[]}};
export type Detail=Order&OrderWorkflow&{shipments:Shipment[];changes:Change[];draft:Pick<Shipment,'quantity'|'shippedOn'|'nextShipmentDate'|'note'|'singleSilverWeight'|'totalSilverWeight'|'stoneWeight'>|null;attachments?:OrderAttachment[];shipmentExceptions?:ShipmentExceptionRecord[];sourceReview?:{sequence:number;orderType:string;orderTypeState:string;canAdopt:boolean;canAdoptTypeOnly?:boolean;pendingAttachments:boolean;groups:{label:string;state:string;files:OrderAttachment[]}[]};sourceConflictDifferences?:{label:string;previous:string;latest:string}[]};
export type Supplier={id:string;source_id:string;name:string;buyer_id:string|null;buyer_name:string|null;buyer_avatar_url?:string|null;buyer_valid?:boolean;contact_name:string;phone:string;lead_days?:number|null;active:boolean};
export type AuditEntry={id:string|number;actor_id:string|null;actor_name:string|null;action:string;order_id:string|null;order_number?:string|null;supplier_id:string|null;supplier_name?:string|null;detail?:Record<string,any>|null;created_at:string};
export type ApiErrorKind='validation'|'unauthorized'|'forbidden'|'conflict'|'rate_limit'|'server'|'timeout'|'network';
export class ApiError extends Error{constructor(public status:number,message:string,public requestId:string='',public kind:ApiErrorKind='server'){super(message);}}
function makeRequestId():string{try{if(typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function')return crypto.randomUUID();}catch{}return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}`;}
function classifyStatus(status:number):ApiErrorKind{if(status===400||status===422)return 'validation';if(status===401)return 'unauthorized';if(status===403)return 'forbidden';if(status===409)return 'conflict';if(status===429)return 'rate_limit';return 'server';}
let businessFrozen=false;let serverTimeMs:number|null=null;let serverSyncAt=0;
export function isBusinessFrozen(){return businessFrozen;} export function thawBusinessRequests(){businessFrozen=false;} export function freezeBusinessRequests(){businessFrozen=true;}
function syncServerClock(value:string|undefined){const parsed=value?Date.parse(value):NaN;if(Number.isNaN(parsed))return;const now=Date.now();if(serverTimeMs===null||parsed+Math.max(0,now-serverSyncAt)>=serverTimeMs){serverTimeMs=parsed;serverSyncAt=now;}}
export function setServerTime(value:string|undefined){syncServerClock(value);}
export function startServerTimeSync(){
 const sync=()=>{
  if(document.visibilityState!=='visible'||Date.now()-serverSyncAt<55_000)return;
  void api('/auth/options','GET',undefined,{background:true,timeoutMs:8000}).catch(()=>{});
 };
 const timer=window.setInterval(sync,60_000);
 document.addEventListener('visibilitychange',sync);
 return ()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',sync);};
}
export async function api<T=any>(path:string,method='GET',body?:unknown,options?:{idempotencyKey?:string;timeoutMs?:number;background?:boolean}):Promise<T>{
 const requestId=makeRequestId(),upperMethod=method.toUpperCase(),isWrite=upperMethod!=='GET'&&upperMethod!=='HEAD';
 if(businessFrozen&&!['/auth/me','/auth/login','/auth/logout','/auth/options','/readyz'].includes(path))throw new ApiError(401,'登录已失效，请先恢复当前账号',requestId,'unauthorized');
 const timeoutMs=options?.timeoutMs??(isWrite?30000:25000),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs),headers:Record<string,string>={'X-Request-Id':requestId};
 if(body!==undefined)headers['Content-Type']='application/json';if(options?.idempotencyKey)headers['X-Idempotency-Key']=options.idempotencyKey;
 try{
  let serialized:string|undefined;
  try{serialized=body!==undefined?serializeRequest(path,upperMethod,body):undefined;}catch{throw new ApiError(400,'填写内容不完整或格式不正确，请核对必填项',requestId,'validation');}
  const r=await fetch('/api'+path,{method:upperMethod,credentials:'same-origin',headers,signal:controller.signal,...(body!==undefined?{body:serialized}:{})});
  const serverReqId=r.headers.get('x-request-id')||requestId;let data:any;
  try{data=await r.json();}catch(error){if(controller.signal.aborted)throw error;throw new ApiError(r.ok?502:r.status,'服务响应格式不正确，请稍后重试',serverReqId,r.ok?'server':classifyStatus(r.status));}
  if(!r.ok){
   const kind=classifyStatus(r.status);
   if(!options?.background){
    const detail={requestId:serverReqId,path};
    if(r.status===401&&path!=='/auth/me'&&path!=='/auth/login'){
     freezeBusinessRequests();
     window.dispatchEvent(new CustomEvent('session-expired',{detail}));
    }
    if(r.status===403)window.dispatchEvent(new CustomEvent('access-denied',{detail}));
   }
   const fallback=kind==='conflict'?'资料已发生变化，请刷新页面后核对':kind==='forbidden'?'当前账号无权执行此操作':kind==='rate_limit'?'操作过于频繁，请稍后再试':'操作未完成';
   throw new ApiError(r.status,data?.message??fallback,data?.requestId??serverReqId,kind);
  }
  syncServerClock(data?.serverTime);setServerDate(data?.serverDate);return data as T;
 }catch(error:any){if(error instanceof ApiError)throw error;const isTimeout=error?.name==='AbortError';const msg=isWrite?(isTimeout?'请求超时，提交结果尚未确认，请先刷新核对列表，勿盲目重复提交':'网络连接中断，提交结果尚未核实，请保留页面后重试'):(isTimeout?'读取超时，请稍后重试':'网络连接中断，请检查网络后重试');throw new ApiError(0,msg,requestId,isTimeout?'timeout':'network');}finally{clearTimeout(timer);}
}
let syncedServerDate:string|null=null;export function setServerDate(date:string|null|undefined){if(date&&isValidDateString(date))syncedServerDate=date;}
export const qty=formatQty;export {isQtyZero,isQtyPositive,changeStatusLabel};export const auditSummary=(entry:AuditEntry)=>formatAuditSummary(entry.detail);
export const time=(s:string|null|undefined)=>s?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(s)):'尚未登记';
export function orderStatus(o:Order){if(o.status==='review')return '待下发';if(o.productionState==='pause_requested')return '要求暂停生产';if(o.productionState==='resume_requested')return '待确认恢复生产';if(o.shortClosedAt)return '短缺结单';if(o.remainingQuantity===null||o.effectiveQuantity===null)return '待核对数量';if(isQtyZero(o.remainingQuantity))return '已发齐';return '待发货';}
export const today=()=>serverTimeMs===null&&syncedServerDate?syncedServerDate:new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date(serverTimeMs===null?Date.now():serverTimeMs+Math.max(0,Date.now()-serverSyncAt)));
export function isOverdue(o:Order){return o.status==='published'&&!!o.dueDate&&o.dueDate<today()&&isQtyPositive(o.remainingQuantity);} export const isValidDate=isValidDateString;
