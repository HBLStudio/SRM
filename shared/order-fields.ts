import {isValidDateString} from './contracts.js';

export const ORDER_CATEGORIES=['银','非银','金货','易发配件'] as const;
export type OrderCategory=(typeof ORDER_CATEGORIES)[number];

export const ORDER_TYPES=['大货','样品'] as const;
export type OrderType=(typeof ORDER_TYPES)[number];

const NUMERIC_RE=/^\d+(\.\d+)?$/;

export function categoryFromContractType(contractType:string|null|undefined):OrderCategory|''{
 const raw=(contractType??'').trim();
 if(raw==='供应商合同-银'||raw==='银')return '银';
 if(raw==='供应商合同-非银'||raw==='非银')return '非银';
 if(raw==='金货')return '金货';
 if(raw==='易发配件')return '易发配件';
 return '';
}

export function contractTypeFromCategory(category:string|null|undefined):'供应商合同-银'|'供应商合同-非银'|'金货'|'易发配件'|''{
 const raw=(category??'').trim();
 if(raw==='银'||raw==='供应商合同-银')return '供应商合同-银';
 if(raw==='非银'||raw==='供应商合同-非银')return '供应商合同-非银';
 if(raw==='金货')return '金货';
 if(raw==='易发配件')return '易发配件';
 return '';
}

function parseScaled6(value:string|null|undefined):bigint|null{
 if(value===null||value===undefined)return null;
 const s=String(value).trim();
 if(!NUMERIC_RE.test(s))return null;
 const [i,f='']=s.split('.');
 if(i.length>15)return null;
 const frac=f.slice(0,6).padEnd(6,'0');
 return BigInt(i)*1_000_000n+BigInt(frac);
}

function formatScaled(scaled:bigint,scaleDigits:number):string{
 const neg=scaled<0n;
 const abs=neg?-scaled:scaled;
 const factor=10n**BigInt(scaleDigits);
 const intPart=abs/factor;
 const fracPart=(abs%factor).toString().padStart(scaleDigits,'0').replace(/0+$/,'');
 // Trim to at most 4 decimal places by rounding half-up when needed
 if(fracPart.length<=4)return `${neg?'-':''}${intPart}${fracPart?'.'+fracPart:''}`;
 const rounded=(abs+5n*(10n**BigInt(scaleDigits-5)))/(10n**BigInt(scaleDigits-4));
 const rInt=rounded/10000n;
 const rFrac=(rounded%10000n).toString().padStart(4,'0').replace(/0+$/,'');
 return `${neg?'-':''}${rInt}${rFrac?'.'+rFrac:''}`;
}

export function numericStringsEqual(a:string|null|undefined,b:string|null|undefined):boolean{
 const pa=parseScaled6(a),pb=parseScaled6(b);
 return pa!==null&&pb!==null&&pa===pb;
}

/** Auto-calculate 总银重 = 采购数量 * 单个银重 */
export function computeTotalSilverWeight(quantity:string|null|undefined,singleSilverWeight:string|null|undefined):string{
 const q=parseScaled6(quantity);
 const w=parseScaled6(singleSilverWeight);
 if(q===null||w===null)return '';
 return formatScaled(q*w,12);
}

/** Auto-calculate 合计 = 采购数量 * 工费 + 版费 + 样品费（如适用） */
export function computeOrderTotalAmount(
 quantity:string|null|undefined,
 laborFee:string|null|undefined,
 versionFee:string|null|undefined,
 sampleFee?:string|null
):string{
 const q=parseScaled6(quantity);
 if(q===null)return '';
 const labor=parseScaled6(laborFee);
 const version=parseScaled6(versionFee);
 const sample=parseScaled6(sampleFee);
 if(labor===null&&version===null&&sample===null)return '';
 const prod=q*(labor??0n);
 const ver=(version??0n)*1_000_000n;
 return formatScaled(prod+ver+(sample??0n)*1_000_000n,12);
}

/** Auto-calculate 最晚交期 = 采购日期 + 供应商货期天数 */
export function computeDueDate(purchaseDate:string|null|undefined,leadDays:number|null|undefined):string{
 if(!purchaseDate||!isValidDateString(purchaseDate))return '';
 if(typeof leadDays!=='number'||!Number.isInteger(leadDays)||leadDays<0||leadDays>3650)return '';
 const base=new Date(`${purchaseDate}T00:00:00.000Z`);
 base.setUTCDate(base.getUTCDate()+leadDays);
 return base.toISOString().slice(0,10);
}

export type ExportFieldDef={key:string;label:string;defaultSelected:boolean};

export const ORDER_EXPORT_FIELDS:readonly ExportFieldDef[]=[
 {key:'number',label:'采购单号',defaultSelected:true},
 {key:'sourceBatchNo',label:'采购批次号',defaultSelected:true},
 {key:'category',label:'品类',defaultSelected:true},
 {key:'orderType',label:'订单类型',defaultSelected:true},
 {key:'supplierName',label:'供应商',defaultSelected:true},
 {key:'purchaseDate',label:'采购日期',defaultSelected:true},
 {key:'dueDate',label:'最晚交期',defaultSelected:true},
 {key:'sku',label:'SKU',defaultSelected:true},
 {key:'productImage',label:'产品图片',defaultSelected:true},
 {key:'requirements',label:'生产要求',defaultSelected:true},
 {key:'finalConfirmImage',label:'最终确认图片',defaultSelected:true},
 {key:'effectiveQuantity',label:'采购数量',defaultSelected:true},
 {key:'unit',label:'采购单位',defaultSelected:true},
 {key:'material',label:'材质',defaultSelected:true},
 {key:'style',label:'款式',defaultSelected:true},
 {key:'silverPrice',label:'银价',defaultSelected:true},
 {key:'stoneWeight',label:'石头重量',defaultSelected:true},
 {key:'singleSilverWeight',label:'单个银重',defaultSelected:true},
 {key:'totalSilverWeight',label:'总银重',defaultSelected:true},
 {key:'laborFee',label:'工费',defaultSelected:true},
 {key:'versionFee',label:'版费',defaultSelected:true},
 {key:'sampleFee',label:'样品费',defaultSelected:true},
 {key:'totalAmount',label:'合计',defaultSelected:true},
 {key:'follower',label:'跟单员',defaultSelected:true},
 {key:'notes',label:'供应商备注',defaultSelected:true},
 {key:'shippedQuantity',label:'已发数量',defaultSelected:false},
 {key:'remainingQuantity',label:'剩余数量',defaultSelected:false},
 {key:'statusLabel',label:'订单状态',defaultSelected:false}
];

export const SUPPLIER_ORDER_EXPORT_FIELDS=ORDER_EXPORT_FIELDS.filter(field=>field.key!=='sourceBatchNo');

export const SHIPMENT_EXPORT_FIELDS:readonly ExportFieldDef[]=[
 {key:'shipmentNo',label:'出货单号',defaultSelected:true},
 {key:'supplierName',label:'供应商',defaultSelected:true},
 {key:'orderNumber',label:'采购单号',defaultSelected:true},
 {key:'sku',label:'SKU',defaultSelected:true},
 {key:'productImage',label:'产品图片',defaultSelected:true},
 {key:'orderEffectiveQuantity',label:'采购数量',defaultSelected:true},
 {key:'quantity',label:'本单出货数量',defaultSelected:true},
 {key:'singleSilverWeight',label:'单个银重',defaultSelected:true},
 {key:'totalSilverWeight',label:'总银重',defaultSelected:true},
 {key:'stoneWeight',label:'石头重量',defaultSelected:true},
 {key:'shippedOn',label:'发货日期',defaultSelected:false},
 {key:'nextShipmentDate',label:'预计下次发货日期',defaultSelected:false},
 {key:'actorName',label:'登记人',defaultSelected:false},
 {key:'note',label:'补充说明',defaultSelected:false}
];
