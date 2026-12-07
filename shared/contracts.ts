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
 follower:z.string().trim().max(100).optional(),
 notes:z.string().max(5000).optional(),
 dueDate:z.string().trim().refine(v=>v===''||isValidDateString(v),'请填写真实的最晚交期').optional()
}).strict();

export const publishOrderPayloadSchema=z.object({
 purchaseNo:z.string().trim().min(1,'请填写采购单号').max(100).optional(),
 expectedPurchaseNo:z.string().min(1).max(100).optional(),
 expectedSourceSequence:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional()
}).strict();

export const uploadOrderImagePayloadSchema=z.object({
 category:z.enum(['产品','最终确认']),
 fileName:z.string().trim().min(1).max(200),
 contentType:z.enum(['image/jpeg','image/png','image/webp']),
 dataBase64:z.string().min(1).max(7_500_000)
}).strict();

export const orderLinkPayloadSchema=z.object({
 previousOrderId:z.string().min(1),
 reason:z.string().trim().min(1).max(1000)
}).strict();

export const proposeChangePayloadSchema=z.discriminatedUnion('kind',[
 z.object({
  kind:z.literal('amend'),
  reason:z.string().trim().min(1).max(1000),
  quantity:positiveQuantitySchema,
  dueDate:dateStringSchema,
  requirements:z.string().max(10000),
  specification:z.string().max(10000).optional()
 }).strict(),
 z.object({
  kind:z.literal('cancel'),
  reason:z.string().trim().min(1).max(1000)
 }).strict()
]);

export const settlementPayloadSchema=z.object({
 cancelQuantity:nonnegativeQuantitySchema,
 continueQuantity:nonnegativeQuantitySchema
}).strict();

export const revisionPayloadSchema=z.object({
 revision:z.number().int().positive()
}).strict();

export const shipmentDraftPayloadSchema=z.object({
 quantity:positiveQuantitySchema,
 shippedOn:dateStringSchema,
 note:z.string().max(1000).default(''),
 singleSilverWeight:optionalNumericText.default(''),
 totalSilverWeight:optionalNumericText.default(''),
 stoneWeight:optionalNumericText.default('')
}).strict();

export const shipmentCommitPayloadSchema=shipmentDraftPayloadSchema.extend({
 requestKey:z.string().min(8).max(100)
}).strict();
