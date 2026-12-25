export type OrderSortRuleDef={
 field:string;
 label:string;
 ascending:string;
 descending:string;
 ascLabel:string;
 descLabel:string;
 defaultDirection:'ascending'|'descending';
 defaultSort?:true;
 internalOnly?:true;
};

export const ORDER_SORTS:readonly OrderSortRuleDef[]=[
 {field:'updated',label:'最近更新',ascending:'updated_asc',descending:'updated',ascLabel:'从旧到新',descLabel:'从新到旧',defaultDirection:'descending',defaultSort:true},
 {field:'dueDate',label:'最晚交期',ascending:'due',descending:'due_desc',ascLabel:'从早到晚',descLabel:'从晚到早',defaultDirection:'ascending'},
 {field:'number',label:'采购单号',ascending:'number:asc',descending:'number:desc',ascLabel:'A→Z',descLabel:'Z→A',defaultDirection:'ascending'},
 {field:'sourceBatchNo',label:'采购批次号',ascending:'sourceBatchNo:asc',descending:'sourceBatchNo:desc',ascLabel:'从早到晚',descLabel:'从晚到早',defaultDirection:'descending',internalOnly:true},
 {field:'category',label:'品类',ascending:'category:asc',descending:'category:desc',ascLabel:'升序',descLabel:'降序',defaultDirection:'ascending'},
 {field:'orderType',label:'订单类型',ascending:'orderType:asc',descending:'orderType:desc',ascLabel:'升序',descLabel:'降序',defaultDirection:'ascending'},
 {field:'supplier',label:'供应商',ascending:'supplier:asc',descending:'supplier:desc',ascLabel:'A→Z',descLabel:'Z→A',defaultDirection:'ascending',internalOnly:true},
 {field:'purchaseDate',label:'采购日期',ascending:'purchaseDate:asc',descending:'purchaseDate:desc',ascLabel:'从早到晚',descLabel:'从晚到早',defaultDirection:'descending'},
 {field:'sku',label:'SKU',ascending:'sku:asc',descending:'sku:desc',ascLabel:'A→Z',descLabel:'Z→A',defaultDirection:'ascending'},
 {field:'effectiveQuantity',label:'采购数量',ascending:'effectiveQuantity:asc',descending:'effectiveQuantity:desc',ascLabel:'从少到多',descLabel:'从多到少',defaultDirection:'descending'},
 {field:'shippedQuantity',label:'已发数量',ascending:'shippedQuantity:asc',descending:'shippedQuantity:desc',ascLabel:'从少到多',descLabel:'从多到少',defaultDirection:'descending'},
 {field:'remainingQuantity',label:'剩余数量',ascending:'remaining_asc',descending:'remaining',ascLabel:'从少到多',descLabel:'从多到少',defaultDirection:'descending'},
 {field:'unit',label:'采购单位',ascending:'unit:asc',descending:'unit:desc',ascLabel:'升序',descLabel:'降序',defaultDirection:'ascending'},
 {field:'material',label:'材质',ascending:'material:asc',descending:'material:desc',ascLabel:'升序',descLabel:'降序',defaultDirection:'ascending'},
 {field:'style',label:'款式',ascending:'style:asc',descending:'style:desc',ascLabel:'升序',descLabel:'降序',defaultDirection:'ascending'},
 {field:'silverPrice',label:'银价',ascending:'silverPrice:asc',descending:'silverPrice:desc',ascLabel:'从低到高',descLabel:'从高到低',defaultDirection:'descending'},
 {field:'stoneWeight',label:'石头重量',ascending:'stoneWeight:asc',descending:'stoneWeight:desc',ascLabel:'从轻到重',descLabel:'从重到轻',defaultDirection:'descending'},
 {field:'singleSilverWeight',label:'单个银重',ascending:'singleSilverWeight:asc',descending:'singleSilverWeight:desc',ascLabel:'从轻到重',descLabel:'从重到轻',defaultDirection:'descending'},
 {field:'totalSilverWeight',label:'总银重',ascending:'totalSilverWeight:asc',descending:'totalSilverWeight:desc',ascLabel:'从轻到重',descLabel:'从重到轻',defaultDirection:'descending'},
 {field:'laborFee',label:'工费',ascending:'laborFee:asc',descending:'laborFee:desc',ascLabel:'从低到高',descLabel:'从高到低',defaultDirection:'descending'},
 {field:'versionFee',label:'版费',ascending:'versionFee:asc',descending:'versionFee:desc',ascLabel:'从低到高',descLabel:'从高到低',defaultDirection:'descending'},
 {field:'sampleFee',label:'样品费',ascending:'sampleFee:asc',descending:'sampleFee:desc',ascLabel:'从低到高',descLabel:'从高到低',defaultDirection:'descending'},
 {field:'totalAmount',label:'合计',ascending:'totalAmount:asc',descending:'totalAmount:desc',ascLabel:'从低到高',descLabel:'从高到低',defaultDirection:'descending'},
 {field:'follower',label:'跟单员',ascending:'follower:asc',descending:'follower:desc',ascLabel:'A→Z',descLabel:'Z→A',defaultDirection:'ascending'},
 {field:'status',label:'状态',ascending:'status:asc',descending:'status:desc',ascLabel:'升序',descLabel:'降序',defaultDirection:'ascending'},
] as const;

export function orderSortsForRole(isSupplier:boolean):readonly OrderSortRuleDef[]{
 return isSupplier?ORDER_SORTS.filter(item=>!item.internalOnly):ORDER_SORTS;
}

export function orderSortField(value:string){
 return ORDER_SORTS.find(rule=>rule.ascending===value||rule.descending===value);
}

export function orderSortByField(field:string){
 return ORDER_SORTS.find(rule=>rule.field===field);
}
