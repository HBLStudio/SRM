import {
 loginPayloadSchema,passwordChangePayloadSchema,internalAccountPayloadSchema,
 supplierAccountPayloadSchema,userActivePayloadSchema,resetPasswordPayloadSchema,
 createSupplierPayloadSchema,updateSupplierPayloadSchema,handoverSupplierPayloadSchema,
 createOrderPayloadSchema,updateOrderPayloadSchema,publishOrderPayloadSchema,uploadOrderImagePayloadSchema,
 proxyConfirmContractNoticePayloadSchema,
 settlementPayloadSchema,revisionPayloadSchema,
 shipmentDraftPayloadSchema,shipmentCommitPayloadSchema,
 batchShipmentCommitPayloadSchema,batchProgressPayloadSchema,batchNotifiedPayloadSchema
} from './contracts.js';

type Schema={parse:(value:unknown)=>unknown};

function schemaFor(path:string,method:string):Schema|null{
 const normalized=path.split('?')[0];
 if(method==='POST'&&normalized==='/auth/login')return loginPayloadSchema;
 if(method==='POST'&&normalized==='/auth/password')return passwordChangePayloadSchema;
 if(method==='POST'&&normalized==='/admin/supplier-accounts')return supplierAccountPayloadSchema;
 if(method==='POST'&&normalized==='/admin/internal-accounts')return internalAccountPayloadSchema;
 if(method==='PATCH'&&/^\/admin\/users\/[^/]+$/.test(normalized))return userActivePayloadSchema;
 if(method==='POST'&&/^\/admin\/users\/[^/]+\/reset-password$/.test(normalized))return resetPasswordPayloadSchema;
 if(method==='POST'&&normalized==='/suppliers')return createSupplierPayloadSchema;
 if(method==='PATCH'&&/^\/suppliers\/[^/]+$/.test(normalized))return updateSupplierPayloadSchema;
 if(method==='POST'&&/^\/suppliers\/[^/]+\/handover$/.test(normalized))return handoverSupplierPayloadSchema;
 if(method==='POST'&&normalized==='/orders')return createOrderPayloadSchema;
 if(method==='PATCH'&&/^\/orders\/[^/]+$/.test(normalized))return updateOrderPayloadSchema;
 if(method==='POST'&&/^\/orders\/[^/]+\/publish$/.test(normalized))return publishOrderPayloadSchema;
 if(method==='POST'&&/^\/orders\/[^/]+\/images$/.test(normalized))return uploadOrderImagePayloadSchema;
 if(method==='POST'&&/^\/contract-notices\/[^/]+\/proxy-confirm$/.test(normalized))return proxyConfirmContractNoticePayloadSchema;
 if(method==='POST'&&/^\/changes\/[^/]+\/settlement$/.test(normalized))return settlementPayloadSchema;
 if(method==='POST'&&/^\/changes\/[^/]+\/(accept|reject)$/.test(normalized))return revisionPayloadSchema;
 if(method==='PUT'&&/^\/orders\/[^/]+\/draft$/.test(normalized))return shipmentDraftPayloadSchema;
 if(method==='POST'&&/^\/orders\/[^/]+\/shipments$/.test(normalized))return shipmentCommitPayloadSchema;
 if(method==='POST'&&normalized==='/shipments/batch')return batchShipmentCommitPayloadSchema;
 if(method==='POST'&&normalized==='/orders/batch-progress')return batchProgressPayloadSchema;
 if(method==='POST'&&normalized==='/changes/batch-notified')return batchNotifiedPayloadSchema;
 return null;
}

/** Parse and serialize client payloads with the same schemas used by the server. */
export function serializeRequest(path:string,method:string,body:unknown):string|undefined{
 if(body===undefined)return undefined;
 const schema=schemaFor(path,method.toUpperCase());
 return JSON.stringify(schema?schema.parse(body):body);
}

export function requestSchema(path:string,method:string):Schema|null{
 return schemaFor(path,method.toUpperCase());
}
