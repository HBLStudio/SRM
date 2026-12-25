import {ORDER_CATEGORIES,ORDER_TYPES} from './order-fields.js';

export type OrderSearchScope='all'|'number'|'sku'|'supplier'|'requirements'|'materialStyle'|'person';

export type OrderSearchScopeOption={
 value:OrderSearchScope;
 label:string;
 internalOnly?:boolean;
};

export const ORDER_SEARCH_SCOPES:readonly OrderSearchScopeOption[]=[
 {value:'all',label:'全部'},
 {value:'number',label:'采购单号'},
 {value:'sku',label:'SKU'},
 {value:'supplier',label:'供应商',internalOnly:true},
 {value:'requirements',label:'生产要求'},
 {value:'materialStyle',label:'材质款式'},
 {value:'person',label:'跟单员'},
] as const;

export function orderSearchScopeOptions(isSupplier:boolean):readonly OrderSearchScopeOption[]{
 return isSupplier?ORDER_SEARCH_SCOPES.filter(item=>!item.internalOnly):ORDER_SEARCH_SCOPES;
}

export function normalizeOrderSearchScope(raw:unknown,isSupplier=false):OrderSearchScope{
 const value=typeof raw==='string'?raw.trim():'';
 const allowed=orderSearchScopeOptions(isSupplier);
 return allowed.some(item=>item.value===value)?(value as OrderSearchScope):'all';
}

export type OrderFilterFieldType='select'|'text'|'number'|'date'|'image'|'person';

export type OrderFilterOperator=
 |'equals'
 |'notEquals'
 |'contains'
 |'notContains'
 |'before'
 |'after'
 |'onOrBefore'
 |'onOrAfter'
 |'greaterThan'
 |'greaterOrEqual'
 |'lessThan'
 |'lessOrEqual'
 |'between'
 |'empty'
 |'not_empty';

export type OrderFilterLogic='and'|'or';

export type OrderColumnFilter={
 field:string;
 operator:OrderFilterOperator;
 values:string[];
};

export type OrderFilterFieldDef={
 field:string;
 label:string;
 type:OrderFilterFieldType;
 internalOnly?:boolean;
 staticOptions?:readonly string[];
};

export const ORDER_STATUS_FILTER_OPTIONS=[
 '待下发',
 '待发货',
 '已发齐',
 '要求暂停生产',
 '待确认恢复生产',
 '待核对数量',
] as const;

export const ORDER_FILTER_FIELDS:readonly OrderFilterFieldDef[]=[
 {field:'status',label:'状态',type:'select',staticOptions:ORDER_STATUS_FILTER_OPTIONS},
 {field:'number',label:'采购单号',type:'text'},
 {field:'sourceBatchNo',label:'采购批次号',type:'text',internalOnly:true},
 {field:'category',label:'品类',type:'select',staticOptions:ORDER_CATEGORIES},
 {field:'orderType',label:'订单类型',type:'select',staticOptions:ORDER_TYPES},
 {field:'supplier',label:'供应商',type:'select',internalOnly:true},
 {field:'sku',label:'SKU',type:'text'},
 {field:'purchaseDate',label:'采购日期',type:'date'},
 {field:'dueDate',label:'最晚交期',type:'date'},
 {field:'productImage',label:'产品图片',type:'image'},
 {field:'requirements',label:'生产要求',type:'text'},
 {field:'finalImage',label:'最终确认图片',type:'image'},
 {field:'effectiveQuantity',label:'采购数量',type:'number'},
 {field:'shippedQuantity',label:'已发数量',type:'number'},
 {field:'remainingQuantity',label:'剩余数量',type:'number'},
 {field:'unit',label:'采购单位',type:'select'},
 {field:'material',label:'材质',type:'select'},
 {field:'style',label:'款式',type:'select'},
 {field:'silverPrice',label:'银价',type:'number'},
 {field:'stoneWeight',label:'石头重量',type:'number'},
 {field:'singleSilverWeight',label:'单个银重',type:'number'},
 {field:'totalSilverWeight',label:'总银重',type:'number'},
 {field:'laborFee',label:'工费',type:'number'},
 {field:'versionFee',label:'版费',type:'number'},
 {field:'sampleFee',label:'样品费',type:'number'},
 {field:'totalAmount',label:'合计',type:'number'},
 {field:'follower',label:'跟单员',type:'person'},
 {field:'notes',label:'供应商备注',type:'text'},
] as const;

export const ORDER_FILTER_FIELD_BY_ID=new Map(ORDER_FILTER_FIELDS.map(item=>[item.field,item]));

export function orderFilterFieldsForRole(isSupplier:boolean):readonly OrderFilterFieldDef[]{
 return isSupplier?ORDER_FILTER_FIELDS.filter(item=>!item.internalOnly):ORDER_FILTER_FIELDS;
}

export const ORDER_FILTER_OPERATOR_LABELS:Record<OrderFilterOperator,string>={
 equals:'等于',
 notEquals:'不等于',
 contains:'包含',
 notContains:'不包含',
 before:'早于',
 after:'晚于',
 onOrBefore:'早于或等于',
 onOrAfter:'晚于或等于',
 greaterThan:'大于',
 greaterOrEqual:'大于等于',
 lessThan:'小于',
 lessOrEqual:'小于等于',
 between:'介于',
 empty:'为空',
 not_empty:'不为空',
};

export const ORDER_FILTER_OPERATORS_BY_TYPE:Record<OrderFilterFieldType,readonly OrderFilterOperator[]>={
 select:['equals','notEquals','contains','notContains','empty','not_empty'],
 person:['equals','notEquals','contains','notContains','empty','not_empty'],
 text:['contains','notContains','equals','notEquals','empty','not_empty'],
 date:['equals','before','after','onOrBefore','onOrAfter','between','empty','not_empty'],
 number:['equals','notEquals','greaterThan','greaterOrEqual','lessThan','lessOrEqual','between','empty','not_empty'],
 image:['empty','not_empty'],
};

export function defaultOrderFilterOperator(type:OrderFilterFieldType):OrderFilterOperator{
 if(type==='image')return 'empty';
 if(type==='text')return 'contains';
 return 'equals';
}

export function isOrderFilterEmptyOperator(operator:OrderFilterOperator):boolean{
 return operator==='empty'||operator==='not_empty';
}

export function orderFilterHasValue(filter:OrderColumnFilter|undefined):boolean{
 if(!filter)return false;
 if(isOrderFilterEmptyOperator(filter.operator))return true;
 if(filter.operator==='between')return filter.values.length>=2&&Boolean(filter.values[0]?.trim())&&Boolean(filter.values[1]?.trim());
 return filter.values.some(value=>value.trim().length>0);
}

export function serializeOrderFilters(filters:readonly OrderColumnFilter[]):string{
 const valid=filters.filter(orderFilterHasValue).slice(0,12).map(item=>({
  field:item.field,
  operator:item.operator,
  values:isOrderFilterEmptyOperator(item.operator)?[]:item.values.map(v=>v.trim()).filter(Boolean).slice(0,50),
 }));
 return valid.length?JSON.stringify(valid):'';
}

export function parseOrderFilters(raw:unknown):OrderColumnFilter[]{
 if(typeof raw!=='string'||!raw.trim())return [];
 try{
  const parsed:unknown=JSON.parse(raw);
  if(!Array.isArray(parsed))return [];
  const result:OrderColumnFilter[]=[];
  for(const item of parsed.slice(0,12)){
   if(!item||typeof item!=='object'||Array.isArray(item))continue;
   const field=typeof (item as any).field==='string'?(item as any).field.trim():'';
   const def=ORDER_FILTER_FIELD_BY_ID.get(field);
   if(!def)continue;
   const operator=typeof (item as any).operator==='string'?(item as any).operator.trim() as OrderFilterOperator:'' as OrderFilterOperator;
   if(!ORDER_FILTER_OPERATORS_BY_TYPE[def.type].includes(operator))continue;
   const rawValues=Array.isArray((item as any).values)?(item as any).values:[];
   const normalized:string[]=rawValues.filter((v:unknown):v is string=>typeof v==='string').map((v:string)=>v.trim().slice(0,200)).filter(Boolean).map((v:string)=>field==='status'&&v==='待采购核对'?'待下发':v);
   const values=[...new Set<string>(normalized)].slice(0,50);
   const filter:OrderColumnFilter={field,operator,values:isOrderFilterEmptyOperator(operator)?[]:values};
   if(orderFilterHasValue(filter))result.push(filter);
  }
  return result;
 }catch{
  return [];
 }
}
