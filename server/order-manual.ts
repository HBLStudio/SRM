import {createHash,randomUUID} from 'node:crypto';
import {mkdir,rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import type {Config} from './config.js';
import type {Queryable} from './db.js';
import {audit,fail,type User} from './auth.js';
import {beijingDate} from './context.js';
import {createOrderPayloadSchema} from '../shared/contracts.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';
import {
 isOrderImportImageField,
 ORDER_IMPORT_FIELDS,
 ORDER_IMPORT_LIMIT,
 ORDER_IMPORT_MAX_IMAGE_BYTES,
 type OrderImportImageContentType,
 type OrderImportImageKey,
 type OrderImportPreview,
 type OrderImportRow
} from '../shared/order-import.js';
import {
 contractTypeFromCategory,
 computeOrderTotalAmount,computeTotalSilverWeight
} from '../shared/order-fields.js';

export const MAX_MANUAL_IMAGE_BYTES=5*1024*1024;

export function hasValidImageMagic(buf:Buffer,contentType:string):boolean{
 if(contentType==='image/jpeg')return buf.length>=3&&buf[0]===0xff&&buf[1]===0xd8&&buf[2]===0xff;
 if(contentType==='image/png')return buf.length>=8&&buf[0]===0x89&&buf[1]===0x50&&buf[2]===0x4e&&buf[3]===0x47&&buf[4]===0x0d&&buf[5]===0x0a&&buf[6]===0x1a&&buf[7]===0x0a;
 if(contentType==='image/webp')return buf.length>=12&&buf.subarray(0,4).toString('ascii')==='RIFF'&&buf.subarray(8,12).toString('ascii')==='WEBP';
 return false;
}

type PurchaseNoScope={orderIds?:string[];batchNo?:string|null;fillGroupId?:string|null};
export const samePurchaseNo=(left:string|null,right:string|null)=>left?.trim().toLowerCase()===right?.trim().toLowerCase();

export async function assertPurchaseNoUnique(_c:Queryable,purchaseNo:string,_scope:PurchaseNoScope={}):Promise<string>{
 const trimmed=purchaseNo.trim();
 if(!trimmed)fail(400,'请填写采购单号');
 return trimmed;
}

const orderImportImageSchema=z.object({
 fileName:z.string().trim().min(1).max(200),
 contentType:z.enum(['image/jpeg','image/png','image/webp']),
 dataBase64:z.string().min(4).max(Math.ceil(ORDER_IMPORT_MAX_IMAGE_BYTES/3)*4+4),
}).strict();

const orderImportRowImagesSchema=z.object({
 productImage:orderImportImageSchema.optional(),
}).strict();

export const orderImportPayload=z.object({
 supplierId:z.string().trim().min(1).max(200),
 supplierName:z.string().trim().min(1).max(200),
 rows:z.array(z.object({
  row:z.number().int().min(4).max(1048576),
  cells:z.array(z.string().max(10000)).length(ORDER_IMPORT_FIELDS.length),
  images:orderImportRowImagesSchema.optional(),
 }).strict()).min(1).max(ORDER_IMPORT_LIMIT)
}).strict().refine(({rows})=>rows.every((entry,index)=>index===0||entry.row>rows[index-1]!.row),'请按 Excel 原始行顺序上传');

export type ValidatedImportImage={
 category:'产品'|'最终确认';
 fileName:string;
 contentType:OrderImportImageContentType;
 bytes:Buffer;
};

const IMPORT_IMAGE_CATEGORY:Record<OrderImportImageKey,{category:'产品'|'最终确认';label:string}>={
 productImage:{category:'产品',label:'产品图片'},
};

export async function manualOrderSupplier(c:Queryable,user:User,supplierId:string){
 const supplier=(await c.query<{id:string;source_id:string;buyer_id:string|null;buyer_union_id:string|null;lead_days:number|null}>(
  'SELECT s.id,s.source_id,s.buyer_id,s.lead_days,u.union_id AS buyer_union_id FROM suppliers s LEFT JOIN app_users u ON u.id=s.buyer_id WHERE s.id=$1 AND s.active FOR SHARE OF s',
  [supplierId]
 )).rows[0];
 if(!supplier)fail(400,'请选择有效的合作供应商');
 if(user.role==='buyer'&&supplier.buyer_id!==user.id)fail(403,'只能为本人负责的供应商创建采购订单');
 return supplier;
}

export async function manualOrderSupplierByName(c:Queryable,user:User,supplierName:string){
 const matches=await c.query<{id:string}>(
  `SELECT id FROM suppliers WHERE active AND btrim(name)=$1 ORDER BY id LIMIT 2 FOR SHARE`,
  [supplierName.trim()]
 );
 if(matches.rows.length===0)fail(400,`未找到名称为「${supplierName.trim()}」的有效供应商档案`);
 if(matches.rows.length>1)fail(409,`供应商「${supplierName.trim()}」名称重复，请先由管理员整理档案`);
 return manualOrderSupplier(c,user,matches.rows[0]!.id);
}

export function reviewOrderImport(supplierId:string,supplierName:string,rows:OrderImportRow[]){
 const preview:OrderImportPreview={supplierId,supplierName,rows:[],validCount:0};
 const valid:{order:ReturnType<typeof createOrderPayloadSchema.parse>;images:ValidatedImportImage[]}[]=[];
 for(const entry of rows){
  const values=entry.cells.map(value=>value.trim());
  const errors:string[]=ORDER_IMPORT_FIELDS.flatMap(([,label,,required],column)=>required&&!values[column]?[`请填写${label}`]:[]);
  const fields=Object.fromEntries(
   ORDER_IMPORT_FIELDS.flatMap(([field],column)=>!isOrderImportImageField(field)&&values[column]?[[field,values[column]]]:[])
  );
  const result=createOrderPayloadSchema.safeParse({...fields,supplierId});
  if(!result.success)for(const issue of result.error.issues){
   const field=ORDER_IMPORT_FIELDS.find(([candidate])=>candidate===issue.path[0]);
   if(field&&!(field[3]&&!fields[field[0]]))errors.push(`请核对${field[1]}的格式或长度`);
  }
  const validatedImages:ValidatedImportImage[]=[];
  for(const [column,[field,label]] of ORDER_IMPORT_FIELDS.entries()){
   if(!isOrderImportImageField(field))continue;
   if(values[column])errors.push(`${label}请直接插入或嵌入图片，不能填写文字或路径`);
   const rawImg=entry.images?.[field];
   if(!rawImg)continue;
   const buf=Buffer.from(rawImg.dataBase64,'base64');
   if(!buf.length||buf.length>ORDER_IMPORT_MAX_IMAGE_BYTES||buf.toString('base64')!==rawImg.dataBase64){
    errors.push(`${label}大小须在 5MB 以内`);
    continue;
   }
   if(!hasValidImageMagic(buf,rawImg.contentType)){
    errors.push(`${label}文件内容与格式不匹配，仅支持 JPG、PNG、WEBP`);
    continue;
   }
   validatedImages.push({
    category:IMPORT_IMAGE_CATEGORY[field].category,
    fileName:rawImg.fileName,
    contentType:rawImg.contentType,
    bytes:buf,
   });
  }
  if(entry.imageErrors?.length)errors.push(...entry.imageErrors);
  if(result.success&&!errors.length)valid.push({order:result.data,images:validatedImages});
  const hasPreviewImages=Boolean(entry.images?.productImage);
  preview.rows.push({row:entry.row,values,errors,...(hasPreviewImages?{images:entry.images}:{})});
 }
 preview.validCount=valid.length;
 return {preview,valid};
}

export async function persistManualOrderImage(
 c:Queryable,
 user:User,
 order:{id:string;source_id:string;supplier_id:string|null},
 config:Config,
 image:ValidatedImportImage,
 writtenFiles?:string[]
){
 const ext=image.contentType==='image/png'?'png':image.contentType==='image/webp'?'webp':'jpg';
 const digestHex=createHash('sha256').update(image.bytes).digest('hex');
 const attId=`img-${randomUUID()}`;
 const relDir=path.join('manual',order.id);
 const relPath=path.join(relDir,`${attId}.${ext}`);
 const absDir=path.resolve(config.attachmentDir,relDir);
 const absPath=path.resolve(config.attachmentDir,relPath);
 await mkdir(absDir,{recursive:true});
 const tmpPath=`${absPath}.${randomUUID()}.tmp`;
 await writeFile(tmpPath,image.bytes);
 await rename(tmpPath,absPath);
 writtenFiles?.push(absPath);
 await c.query(
  `INSERT INTO order_attachments(id,order_id,contract_id,attachment_id,category,file_name,content_type,byte_size,expected_digest,actual_digest,version,visibility,status,storage_path,fetched_at,source_import,adopted)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,'v1','供应商可见','verified',$10,now(),false,true)`,
  [randomUUID(),order.id,order.source_id,attId,image.category,image.fileName,image.contentType,image.bytes.length,digestHex,relPath]
 );
 await audit(c,user.id,AUDIT_ACTIONS.UPLOAD_ORDER_IMAGE,order.id,order.supplier_id,{name:`${image.category}：${image.fileName}`});
 return {attachmentId:attId,category:image.category,downloadUrl:`/api/orders/${encodeURIComponent(order.id)}/attachments/${encodeURIComponent(attId)}`};
}

export async function insertManualOrder(c:Queryable,user:User,b:ReturnType<typeof createOrderPayloadSchema.parse>,supplier:Awaited<ReturnType<typeof manualOrderSupplier>>,purchaseNo:string,config:Config){
 const id=randomUUID();
 const purchaseDate=b.publishNow?beijingDate():null;
 const dueDate=b.publishNow?'':b.dueDate||'';
 const execution={
  contractType:contractTypeFromCategory(b.category),sku:b.sku,material:b.material,style:b.style,
  specification:'',quality:'',requirements:b.requirements,unit:b.unit||'件',orderType:b.orderType,
  follower:b.follower,laborFee:b.laborFee,versionFee:b.versionFee,sampleFee:b.sampleFee,silverPrice:b.silverPrice,
  stoneWeight:b.stoneWeight,singleSilverWeight:b.singleSilverWeight,
  totalSilverWeight:computeTotalSilverWeight(b.quantity,b.singleSilverWeight),
  goldWeight:'',totalGoldWeight:'',fineness:'',goldPrice:'',chainLossToGold:'',supplementFee:'',singleTotalPrice:'',
  totalAmount:computeOrderTotalAmount(b.quantity,b.laborFee,b.versionFee,b.sampleFee),dueDate,notes:b.notes
 };
 const snapshot={来源状态:'采购自建',附件清单:[]};
 const status=b.publishNow?'published':'review';
 await c.query(
  `INSERT INTO orders(id,source_id,display_no,purchase_no,order_source,supplier_id,source_supplier_id,source_buyer_union_id,source_seq,source_snapshot,execution,source_quantity,effective_quantity,status,purchase_date,published_at,warnings,data_scope)
   VALUES($1,$2,$3,$3,'manual',$4,$5,$6,0,$7,$8,$9,$9,$10,$11,$12,'[]',$13)`,
  [id,`manual:${id}`,purchaseNo,supplier.id,supplier.source_id,supplier.buyer_union_id??'',JSON.stringify(snapshot),JSON.stringify(execution),b.quantity,status,purchaseDate,b.publishNow?new Date().toISOString():null,config.dataScope]
 );
 await audit(c,user.id,AUDIT_ACTIONS.CREATE_MANUAL_ORDER,id,supplier.id,{name:purchaseNo,quantity:b.quantity});
 if(b.publishNow)await audit(c,user.id,AUDIT_ACTIONS.PUBLISH_ORDER,id,supplier.id,{name:purchaseNo,purchaseDate,dueDate});
 return {id,number:purchaseNo,status,purchaseDate,dueDate};
}
