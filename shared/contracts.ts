import {z} from 'zod';

export const PASSWORD_MIN_LENGTH=6;
export const DEFAULT_SUPPLIER_PASSWORD='123456';

export const validQuantityString=(value:string)=>/^(0|[1-9]\d{0,11})(\.\d{1,4})?$/.test(value);

export function isValidDateString(value:string):boolean{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const date=new Date(`${value}T00:00:00.000Z`);
 return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===value;
}

/**
 * Pure string-based quantity formatter: preserves precision up to 4 decimals,
 * strips trailing fractional zeros, and NEVER converts null/undefined to 0.
 */
export function formatQty(value:string|null|undefined):string{
 if(value===null||value===undefined||value==='')return '待核对';
 const trimmed=String(value).trim();
 if(!/^-?\d+(\.\d+)?$/.test(trimmed))return trimmed;
 if(!trimmed.includes('.'))return trimmed.replace(/^(-?)0+(?=\d)/,'$1');
 const [intPart,fracPart]=trimmed.split('.');
 const cleanInt=intPart.replace(/^(-?)0+(?=\d)/,'$1');
 const cleanFrac=fracPart.replace(/0+$/,'');
 return cleanFrac?`${cleanInt}.${cleanFrac}`:cleanInt;
}

/** Strict numeric string comparison helpers that never confuse null/empty with 0. */
function parseScaled4(value:string|null|undefined):bigint|null{
 if(value===null||value===undefined)return null;
 const trimmed=String(value).trim();
 if(!/^-?\d+(\.\d{1,4})?$/.test(trimmed))return null;
 const neg=trimmed.startsWith('-');
 const unsigned=neg?trimmed.slice(1):trimmed;
 const [i,f='']=unsigned.split('.');
 const scaled=BigInt(i)*10000n+BigInt(f.padEnd(4,'0'));
 return neg?-scaled:scaled;
}

export function isQtyZero(value:string|null|undefined):boolean{
 const n=parseScaled4(value);
 return n!==null&&n===0n;
}

export function isQtyPositive(value:string|null|undefined):boolean{
 const n=parseScaled4(value);
 return n!==null&&n>0n;
}

export function needsNextShipment(quantity:string,remaining:string|null|undefined):boolean{
 if(!validQuantityString(quantity))return false;
 const amount=parseScaled4(quantity),available=parseScaled4(remaining);
 return amount!==null&&amount>0n&&available!==null&&amount<available;
}

export function nextShipmentDateError(shippedOn:string,nextShipmentDate?:string):string{
 if(!nextShipmentDate)return '本次未发齐，请填写预计下次发货日期';
 if(!isValidDateString(nextShipmentDate)||nextShipmentDate.startsWith('0000-'))return '请填写有效的预计下次发货日期';
 return nextShipmentDate<shippedOn?'预计下次发货日期不能早于本次发货日期':'';
}

export const positiveQuantitySchema=z.string().refine(v=>{
 if(!validQuantityString(v))return false;
 return isQtyPositive(v);
},'请填写大于零的数量，最多四位小数');

export const nonnegativeQuantitySchema=z.string().refine(validQuantityString,'请填写有效数量，最多四位小数');
export const dateStringSchema=z.string().refine(isValidDateString,'请填写真实的日期');

export const loginPayloadSchema=z.object({
 username:z.string().trim().min(1).max(100),
 password:z.string().min(1).max(128)
}).strict();

export const passwordChangePayloadSchema=z.object({
 newPassword:z.string().min(PASSWORD_MIN_LENGTH).max(128)
}).strict();

export const internalAccountPayloadSchema=z.object({
 unionId:z.string().trim().min(5).max(200),
 role:z.enum(['buyer','admin','unassigned'])
}).strict();

export const supplierAccountPayloadSchema=z.object({
 username:z.string().trim().min(3).max(100),
 name:z.string().trim().min(1).max(100),
 supplierId:z.string().min(1),
 buyerId:z.string().min(1),
 password:z.string().min(PASSWORD_MIN_LENGTH).max(128).default(DEFAULT_SUPPLIER_PASSWORD)
}).strict();

export const userActivePayloadSchema=z.object({active:z.boolean()}).strict();
export const resetPasswordPayloadSchema=z.object({password:z.string().min(PASSWORD_MIN_LENGTH).max(128).default(DEFAULT_SUPPLIER_PASSWORD)}).strict();

export const createSupplierPayloadSchema=z.object({
 sourceId:z.string().trim().min(1).max(200),
 name:z.string().trim().min(1).max(100),
 buyerId:z.string().min(1),
 contactName:z.string().max(100).default(''),
 phone:z.string().max(100).default(''),
 leadDays:z.number().int().min(0).max(3650).nullable().optional()
}).strict();

export const updateSupplierPayloadSchema=z.object({
 contactName:z.string().max(100).optional(),
 phone:z.string().max(100).optional(),
 leadDays:z.number().int().min(0).max(3650).nullable().optional()
}).strict();

export const handoverSupplierPayloadSchema=z.object({
 buyerId:z.string().min(1),
 reason:z.string().trim().min(1).max(1000)
}).strict();

const optionalNumericText=z.string().trim().max(40).refine(v=>v===''||/^(0|[1-9]\d{0,11})(\.\d{1,4})?$/.test(v),'请填写有效数字，最多四位小数');

export const createOrderPayloadSchema=z.object({
 number:z.string().trim().min(1,'请填写采购单号').max(100),
 category:z.enum(['银','非银','金货','易发配件']),
 orderType:z.enum(['大货','样品']).default('大货'),
 supplierId:z.string().trim().min(1,'请选择供应商'),
 sku:z.string().trim().min(1,'请填写SKU').max(200),
 quantity:positiveQuantitySchema,
 unit:z.string().trim().min(1).max(40).default('件'),
 material:z.string().trim().max(200).default(''),
 style:z.string().trim().max(200).default(''),
 requirements:z.string().max(10000).default(''),
 silverPrice:optionalNumericText.default(''),
 stoneWeight:optionalNumericText.default(''),
 singleSilverWeight:optionalNumericText.default(''),
 laborFee:optionalNumericText.default(''),
 versionFee:optionalNumericText.default(''),
 sampleFee:optionalNumericText.default(''),
 follower:z.string().trim().max(100).default(''),
 notes:z.string().max(5000).default(''),
 dueDate:z.string().trim().refine(v=>v===''||isValidDateString(v),'请填写真实的最晚交期').default(''),
 publishNow:z.boolean().default(false)
}).strict();

export const updateOrderPayloadSchema=z.object({
 number:z.string().trim().min(1,'请填写采购单号').max(100).optional(),
 category:z.enum(['银','非银','金货','易发配件']).optional(),
 orderType:z.enum(['大货','样品']).optional(),
 supplierId:z.string().trim().min(1).optional(),
 sku:z.string().trim().min(1).max(200).optional(),
 quantity:positiveQuantitySchema.optional(),
 unit:z.string().trim().min(1).max(40).optional(),
 material:z.string().trim().max(200).optional(),
 style:z.string().trim().max(200).optional(),
 requirements:z.string().max(10000).optional(),
 silverPrice:optionalNumericText.optional(),
 stoneWeight:optionalNumericText.optional(),
 singleSilverWeight:optionalNumericText.optional(),
 laborFee:optionalNumericText.optional(),
 versionFee:optionalNumericText.optional(),
 sampleFee:optionalNumericText.optional(),
 follower:z.string().trim().max(100).optional(),
 notes:z.string().max(5000).optional(),
 dueDate:z.string().trim().refine(v=>v===''||isValidDateString(v),'请填写真实的最晚交期').optional()
}).strict();

export const publishOrderPayloadSchema=z.object({
 urgent:z.boolean().optional(),
 purchaseNo:z.string().trim().min(1,'请填写采购单号').max(100).optional(),
 expectedPurchaseNo:z.string().min(1).max(100).optional(),
 expectedSourceSequence:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional()
}).strict();

export const publishBatchItemSchema=z.object({
 urgent:z.boolean().optional(),
 id:z.string().trim().min(1).max(100),
 expectedPurchaseNo:z.string().min(1).max(100).optional(),
 expectedSourceSequence:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional()
}).strict();

export const publishBatchPayloadSchema=z.object({
 items:z.array(publishBatchItemSchema).min(1,'请至少选择一笔订单').max(500,'单次批量下发最多 500 笔订单')
}).strict();

export const uploadOrderImagePayloadSchema=z.object({
 category:z.enum(['产品','最终确认']),
 fileName:z.string().trim().min(1).max(200),
 contentType:z.enum(['image/jpeg','image/png','image/webp']),
 dataBase64:z.string().min(1).max(7_500_000)
}).strict();

export const proxyConfirmContractNoticePayloadSchema=z.object({
 evidence:z.array(z.object({
  fileName:z.string().trim().min(1).max(200),
  contentType:z.enum(['image/jpeg','image/png','image/webp']),
  dataBase64:z.string().min(1).max(7_000_000)
 }).strict()).min(1,'请至少上传一张聊天记录图片').max(10,'一次最多上传10张聊天记录图片')
}).strict();

export const settlementPayloadSchema=z.object({
 cancelQuantity:nonnegativeQuantitySchema,
 continueQuantity:nonnegativeQuantitySchema
}).strict();

export const revisionPayloadSchema=z.object({
 revision:z.number().int().positive()
}).strict();

const nextShipmentDateSchema=z.string().trim().max(20).optional();

export const shipmentDraftPayloadSchema=z.object({
 quantity:positiveQuantitySchema,
 shippedOn:dateStringSchema,
 nextShipmentDate:nextShipmentDateSchema,
 note:z.string().max(1000).default(''),
 singleSilverWeight:optionalNumericText.default(''),
 totalSilverWeight:optionalNumericText.default(''),
 stoneWeight:optionalNumericText.default('')
}).strict();

export const shipmentCommitPayloadSchema=shipmentDraftPayloadSchema.extend({
 requestKey:z.string().min(8).max(100)
}).strict();

export const batchShipmentItemSchema=z.object({
 orderId:z.string().trim().min(1).max(100),
 quantity:positiveQuantitySchema,
 nextShipmentDate:nextShipmentDateSchema,
 singleSilverWeight:optionalNumericText.default(''),
 totalSilverWeight:optionalNumericText.default(''),
 stoneWeight:optionalNumericText.default(''),
 note:z.string().max(1000).default('')
}).strict();

export const batchShipmentCommitPayloadSchema=z.object({
 shippedOn:dateStringSchema,
 note:z.string().max(1000).default(''),
 requestKey:z.string().trim().min(8).max(120),
 items:z.array(batchShipmentItemSchema).min(1,'请至少选择一笔订单').max(100,'单次合并发货最多 100 笔订单')
}).strict();

export const shipmentWorkbenchDraftRowSchema=z.object({
 rowId:z.string().trim().min(1).max(100),
 orderNumber:z.string().trim().max(100).default(''),
 orderId:z.string().trim().max(100).default(''),
 sku:z.string().trim().max(200).default(''),
 quantity:z.string().trim().max(40).default(''),
 singleSilverWeight:z.string().trim().max(40).default(''),
 totalSilverWeight:z.string().trim().max(40).default(''),
 stoneWeight:z.string().trim().max(40).default(''),
 shippedOn:z.string().trim().max(20).default(''),
 nextShipmentDate:nextShipmentDateSchema,
 note:z.string().max(1000).default(''),
 overShipReason:z.string().max(1000).default('')
}).strict();

export const shipmentWorkbenchDraftPayloadSchema=z.object({
 title:z.string().trim().max(120).default(''),
 shippedOn:dateStringSchema,
 note:z.string().max(1000).default(''),
 rows:z.array(shipmentWorkbenchDraftRowSchema).min(1,'草稿至少包含一行明细').max(200,'单份草稿最多 200 行')
}).strict();

export const SHORTAGE_CLOSE_MAX_QUANTITY=3;

export const shipmentWorkbenchCommitItemSchema=z.object({
 orderId:z.string().trim().min(1).max(100),
 quantity:positiveQuantitySchema,
 nextShipmentDate:nextShipmentDateSchema,
 singleSilverWeight:optionalNumericText.default(''),
 totalSilverWeight:z.string().trim().max(40).default(''),
 stoneWeight:optionalNumericText.default(''),
 shippedOn:dateStringSchema.optional(),
 note:z.string().max(1000).default(''),
 overShipReason:z.string().trim().max(1000).default('')
}).strict();

export const shipmentWorkbenchCommitPayloadSchema=z.object({
 shippedOn:dateStringSchema,
 note:z.string().max(1000).default(''),
 draftId:z.string().trim().min(1).max(100).optional(),
 requestKey:z.string().trim().min(8).max(120),
 items:z.array(shipmentWorkbenchCommitItemSchema).min(1,'请至少录入一行有效发货明细').max(200,'单次提交最多 200 行发货明细')
}).strict();

export const overShipmentRequestPayloadSchema=z.object({
 orderId:z.string().trim().min(1).max(100),
 quantity:positiveQuantitySchema,
 shippedOn:dateStringSchema,
 singleSilverWeight:optionalNumericText.default(''),
 totalSilverWeight:optionalNumericText.default(''),
 stoneWeight:optionalNumericText.default(''),
 note:z.string().max(1000).default(''),
 reason:z.string().trim().min(1,'请填写超发原因').max(1000),
 requestKey:z.string().trim().min(8).max(120)
}).strict();

export const shortageCloseRequestPayloadSchema=z.object({
 orderId:z.string().trim().min(1).max(100),
 reason:z.string().trim().min(1,'请填写短缺结单原因').max(1000),
 requestKey:z.string().trim().min(8).max(120)
}).strict();

export const shipmentExceptionReviewPayloadSchema=z.object({
 decision:z.enum(['approve','reject']),
 reviewNote:z.string().trim().max(1000).default('')
}).strict();

export const batchProgressPayloadSchema=z.object({
 orderIds:z.array(z.string().trim().min(1).max(100)).min(1,'请至少选择一笔订单').max(200,'单次最多更新 200 笔订单'),
 promisedShipDate:z.string().trim().refine(v=>v===''||isValidDateString(v),'请填写真实的预计出货日').optional(),
 progressNote:z.string().max(500).optional(),
 delayReason:z.string().trim().max(500).optional()
}).strict();

export const batchNotifiedPayloadSchema=z.object({
 changeIds:z.array(z.string().trim().min(1).max(100)).min(1).max(200)
}).strict();

export type DeliveryAlertKind=
 |'completed'
 |'severe_overdue'
 |'overdue'
 |'due_today'
 |'due_soon'
 |'promised_late'
 |'missing_due_date'
 |'normal';

export const DELIVERY_ALERT_LABELS:Record<DeliveryAlertKind,string>={
 completed:'已发齐',
 severe_overdue:'严重逾期（≥7天）',
 overdue:'已逾期（1-6天）',
 due_today:'今日到期',
 due_soon:'3天内临期',
 promised_late:'预计交期晚于交期',
 missing_due_date:'交期缺失',
 normal:'正常跟进'
};
