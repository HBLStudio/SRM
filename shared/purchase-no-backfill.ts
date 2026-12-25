export const PURCHASE_NO_BACKFILL_BYTES=20*1024*1024;
export const PURCHASE_NO_BACKFILL_LIMIT=500;
export const PURCHASE_NO_BACKFILL_MATCH_HEADER='匹配码';
export const PURCHASE_NO_BACKFILL_NUMBER_HEADER='采购单号';

export type PurchaseNoBackfillRowStatus='update'|'skip'|'error';

export type PurchaseNoBackfillPreviewRow={
 sheetName:string;
 row:number;
 matchCode:string;
 purchaseNo:string;
 sku:string;
 supplierName:string;
 batchNo:string;
 orderId:string|null;
 previousNumber:string|null;
 status:PurchaseNoBackfillRowStatus;
 reason:string;
 errors:string[];
 publishEligible?:boolean;
 publishBlockers?:string[];
};

export type PurchaseNoBackfillPreview={
 totalRows:number;
 updateCount:number;
 skipCount:number;
 errorCount:number;
 publishEligibleCount?:number;
 sheetNames:string[];
 rows:PurchaseNoBackfillPreviewRow[];
};

export type PurchaseNoBackfillCommitItem={
 orderId:string;
 matchCode:string;
 purchaseNo:string;
 previousNumber:string|null;
};
