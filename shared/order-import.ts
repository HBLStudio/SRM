export const ORDER_IMPORT_SHEET='采购订单';
export const ORDER_IMPORT_HEADER_ROW=3;
export const ORDER_IMPORT_FIRST_DATA_ROW=4;
export const ORDER_IMPORT_SOURCE_HEADERS=[
 '序号','采购单号','SKU','图片','规格','数量','工费','银价','石头重量','单个银重','总银重','样品费','版费','合计','类型','跟单','供应商备注汇总'
] as const;
export const ORDER_IMPORT_LIMIT=100;
export const ORDER_IMPORT_BYTES=30*1024*1024;
export const ORDER_IMPORT_MAX_IMAGE_BYTES=5*1024*1024;
export const ORDER_IMPORT_IMAGE_KEYS=['productImage'] as const;
export type OrderImportImageKey=(typeof ORDER_IMPORT_IMAGE_KEYS)[number];
export type OrderImportImageContentType='image/jpeg'|'image/png'|'image/webp';

export const ORDER_IMPORT_FIELDS=[
 ['number','采购单号',23,true],['sku','SKU',23,true],['category','品类',16,true],
 ['orderType','订单类型',16,false],['quantity','采购数量',16,true],['unit','采购单位',15,false],
 ['productImage','产品图片',18,false],
 ['material','材质',22,false],['style','款式',22,false],['dueDate','最晚交期',18,false],
 ['requirements','生产要求',32,false],['follower','跟单员',18,false],['notes','供应商备注',32,false],
 ['silverPrice','银价',15,false],['stoneWeight','石头重量',15,false],['singleSilverWeight','单个银重',15,false],
 ['laborFee','工费',15,false],['versionFee','版费',15,false],['sampleFee','样品费',15,false]
] as const;

export function isOrderImportImageField(key:string):key is OrderImportImageKey{
 return key==='productImage';
}

export type OrderImportImageCrop={
 l:number;
 t:number;
 r:number;
 b:number;
};

export type OrderImportImage={
 fileName:string;
 contentType:OrderImportImageContentType;
 dataBase64:string;
 crop?:OrderImportImageCrop;
};

export type OrderImportCommitImage={
 fileName:string;
 contentType:OrderImportImageContentType;
 dataBase64:string;
};

export type OrderImportRowImages={
 productImage?:OrderImportImage;
};

export type OrderImportCommitImages={
 productImage?:OrderImportCommitImage;
};

export type OrderImportRow={
 row:number;
 cells:string[];
 images?:OrderImportRowImages;
 imageErrors?:string[];
};

export type OrderImportCommitRow={
 row:number;
 cells:string[];
 images?:OrderImportCommitImages;
};

export type OrderImportPreviewRow={
 row:number;
 values:string[];
 images?:OrderImportRowImages;
 errors:string[];
};

export type OrderImportPreview={
 supplierId:string;
 supplierName:string;
 rows:OrderImportPreviewRow[];
 validCount:number;
};
