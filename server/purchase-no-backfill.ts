import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {
 PURCHASE_NO_BACKFILL_BYTES,
 PURCHASE_NO_BACKFILL_LIMIT,
 PURCHASE_NO_BACKFILL_MATCH_HEADER,
 PURCHASE_NO_BACKFILL_NUMBER_HEADER,
 type PurchaseNoBackfillCommitItem,
 type PurchaseNoBackfillPreview,
 type PurchaseNoBackfillPreviewRow,
} from '../shared/purchase-no-backfill.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';
import {fail,type User} from './auth.js';
import {beijingDate,requestContext} from './context.js';
import type {Config} from './config.js';
import type {Queryable} from './db.js';
import {createSupplierDispatchBatches,type CreatedDispatchBatch} from './dispatch-batches.js';
import {loadVerifiedAttachmentKeys,sourceWarnings,type Snapshot} from './integration.js';

const MAX_WORKBOOK_CONTENT=60*1024*1024;
const MAX_ZIP_FILES=1000;
const HEADER_SCAN_ROWS=15;

export type ParsedBackfillRow={
 sheetName:string;
 row:number;
 matchCode:string;
 purchaseNo:string;
 sku:string;
 parseError?:string;
};

type ExtractedCell={text:string;error?:string};

function extractCellText(raw:unknown,options?:{forPurchaseNo?:boolean}):ExtractedCell{
 if(raw==null)return {text:''};
 if(typeof raw==='string'){
  if(raw.length>10000)return {text:raw.slice(0,200),error:'单元格内容过长'};
  return {text:raw.trim()};
 }
 if(typeof raw==='number'){
  if(!Number.isFinite(raw))return {text:'',error:'单元格数值无效'};
  if(options?.forPurchaseNo&&Math.abs(raw)>=1e15){
   return {text:String(raw),error:'采购单号位数过长，Excel 数值格式可能丢失精度，请将该列设为文本格式后重填'};
  }
  return {text:String(raw).trim()};
 }
 if(typeof raw==='boolean')return {text:raw?'TRUE':'FALSE'};
 if(raw instanceof Date){
  if(Number.isNaN(raw.getTime()))return {text:'',error:'日期单元格无效'};
  return {text:raw.toISOString().slice(0,10)};
 }
 if(typeof raw==='object'){
  const obj=raw as Record<string,unknown>;
  if('error' in obj&&obj.error!=null)return {text:'',error:'单元格公式存在错误'};
  if('result' in obj)return extractCellText(obj.result,options);
  if(Array.isArray(obj.richText)){
   const combined=obj.richText.map(part=>typeof (part as any)?.text==='string'?(part as any).text:'').join('').trim();
   return {text:combined};
  }
  if('text' in obj)return extractCellText(obj.text,options);
 }
 return {text:String(raw).trim()};
}

function normalizedHeader(raw:unknown):string{
 return extractCellText(raw).text.replace(/\s+/g,'');
}

function isTotalRow(row:ExcelJS.Row,maxScanCol:number):boolean{
 for(let col=1;col<=Math.min(maxScanCol,6);col++){
  const text=extractCellText(row.getCell(col).value).text;
  if(text.startsWith('合计'))return true;
 }
 return false;
}

export async function readPurchaseNoBackfillWorkbook(encoded:string):Promise<{sheetNames:string[];rows:ParsedBackfillRow[]}>{
 const bytes=Buffer.from(encoded,'base64');
 if(!bytes.length||bytes.length>PURCHASE_NO_BACKFILL_BYTES||bytes.toString('base64')!==encoded){
  fail(400,'请选择 20 MB 以内的 .xlsx 文件');
 }
 const workbook=new ExcelJS.Workbook();
 try{
  const zip=await JSZip.loadAsync(bytes);
  const files=Object.values(zip.files).filter(entry=>!entry.dir);
  if(files.length>MAX_ZIP_FILES)throw new Error('zip_too_many_files');
  let contentSize=0;
  for(const file of files){
   if(file.unsafeOriginalName!==file.name)throw new Error('zip_unsafe_path');
   await new Promise<void>((resolve,reject)=>{
    const stream=file.nodeStream();
    stream.on('data',(chunk:Buffer)=>{
     contentSize+=chunk.length;
     if(contentSize>MAX_WORKBOOK_CONTENT){stream.pause();reject(new Error('zip_too_large'));}
    }).on('error',reject).on('end',resolve);
   });
  }
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
 }catch{
  fail(400,'无法打开此 Excel 文件，或工作簿内容过大，请上传尚达 PCM 导出的原始 .xlsx 合同文件');
 }

 const parsedRows:ParsedBackfillRow[]=[];
 const matchedSheets:string[]=[];
 let sawMatchHeader=false;

 for(const sheet of workbook.worksheets){
  let headerRow=0;
  let matchCol=0;
  let numberCol=0;
  let skuCol=0;

  const limit=Math.min(HEADER_SCAN_ROWS,sheet.rowCount);
  for(let r=1;r<=limit;r++){
   const row=sheet.getRow(r);
   let foundMatch=0;
   let foundNumber=0;
   let foundSku=0;
   row.eachCell({includeEmpty:false},(cell,col)=>{
    const label=normalizedHeader(cell.value);
    if(label===PURCHASE_NO_BACKFILL_MATCH_HEADER&&!foundMatch)foundMatch=col;
    else if(label===PURCHASE_NO_BACKFILL_NUMBER_HEADER&&!foundNumber)foundNumber=col;
    else if(label.toUpperCase()==='SKU'&&!foundSku)foundSku=col;
   });
   if(foundMatch){
    headerRow=r;
    matchCol=foundMatch;
    numberCol=foundNumber;
    skuCol=foundSku;
    break;
   }
  }

  if(!headerRow)continue;
  sawMatchHeader=true;
  if(!numberCol){
   fail(400,`工作表「${sheet.name}」缺少「${PURCHASE_NO_BACKFILL_NUMBER_HEADER}」列，请保留原表头后重新上传`);
  }
  matchedSheets.push(sheet.name);

  for(let r=headerRow+1;r<=sheet.rowCount;r++){
   const row=sheet.getRow(r);
   const matchCell=row.getCell(matchCol);
   if(matchCell.isMerged&&Number(matchCell.master.row)!==r)continue;
   const numberCell=row.getCell(numberCol);
   if(numberCell.isMerged&&Number(numberCell.master.row)!==r)continue;

   const matchExtracted=extractCellText(matchCell.isMerged?matchCell.master.value:matchCell.value);
   const numberExtracted=extractCellText(numberCell.isMerged?numberCell.master.value:numberCell.value,{forPurchaseNo:true});
   const skuCell=skuCol?row.getCell(skuCol):null;
   const skuExtracted=skuCell?extractCellText(skuCell.isMerged?skuCell.master.value:skuCell.value):{text:''};

   const matchCode=matchExtracted.text;
   const purchaseNo=numberExtracted.text;
   const parseError=matchExtracted.error||numberExtracted.error;

   if(!matchCode){
    if(!purchaseNo&&!parseError)continue;
    if(isTotalRow(row,Math.max(matchCol,numberCol)))continue;
    parsedRows.push({
     sheetName:sheet.name,
     row:r,
     matchCode:'',
     purchaseNo,
     sku:skuExtracted.text,
     parseError:parseError||'该行填写了采购单号但缺少系统匹配码，请检查是否手动新增行或删除了匹配码',
    });
    continue;
   }

   parsedRows.push({
    sheetName:sheet.name,
    row:r,
    matchCode,
    purchaseNo,
    sku:skuExtracted.text,
    ...(parseError?{parseError}:{}),
   });
   if(parsedRows.length>PURCHASE_NO_BACKFILL_LIMIT){
    fail(400,`单次最多识别 ${PURCHASE_NO_BACKFILL_LIMIT} 笔合同订单，请分批上传`);
   }
  }
 }

 if(!sawMatchHeader){
  fail(400,`未识别到「${PURCHASE_NO_BACKFILL_MATCH_HEADER}」列，请上传新版尚达 PCM 导出的供应商合同 Excel 文件`);
 }
 if(!parsedRows.length){
  fail(400,'文件中没有可识别的合同订单行');
 }
 return {sheetNames:matchedSheets,rows:parsedRows};
}

type OrderRowForBackfill={
 id:string;
 source_id:string;
 source_display_no:string;
 order_source:string;
 status:string;
 supplier_id:string|null;
 supplier_name:string|null;
 supplier_active?:boolean|null;
 supplier_lead_days?:number|null;
 buyer_id:string|null;
 buyer_active?:boolean|null;
 buyer_union_id?:string|null;
 source_buyer_union_id?:string|null;
 source_conflict?:boolean;
 source_seq?:string|number;
 source_details_accepted_seq?:string|number;
 source_snapshot?:Snapshot;
 execution?:Record<string,any>;
 warnings?:string[];
 purchase_no:string|null;
 source_batch_no:string|null;
 purchase_no_fill_group_id:string|null;
 sku:string|null;
};

function backfillPublishBlockers(order:OrderRowForBackfill,verifiedKeys?:ReadonlySet<string>):string[]{
 if(!order.supplier_active)return ['供应商档案不可用，请核对档案关联'];
 const snapshot=order.source_snapshot;
 if(!snapshot||typeof snapshot.SKU!=='string'||!Array.isArray(snapshot.来源核对警告)){
  return ['来源资料不完整，请向尚达 PCM 补查来源'];
 }
 const warnings=sourceWarnings(snapshot,verifiedKeys);
 if(order.source_conflict)warnings.push('来源与当前协作资料有差异，请核对来源');
 if(Number(order.source_details_accepted_seq??0)<Number(order.source_seq??0))warnings.push('来源版本待采用，请先确认本版订单信息');
 if(Array.isArray(order.warnings)&&order.warnings.includes('来源同步序号存在缺口'))warnings.push('来源同步序号存在缺口，请向尚达 PCM 补查来源');
 if(!order.buyer_active||order.buyer_union_id!==order.source_buyer_union_id)warnings.push('采购负责人身份待核对');
 return [...new Set(warnings)];
}

const normCode=(code:string)=>code.trim().toUpperCase();
const samePurchaseNo=(left:string|null,right:string|null)=>(left??'').trim().toLowerCase()===(right??'').trim().toLowerCase();

export async function reviewPurchaseNoBackfill(
 c:Queryable,
 user:User,
 sheetNames:string[],
 parsedRows:ParsedBackfillRow[],
):Promise<{preview:PurchaseNoBackfillPreview;commitItems:PurchaseNoBackfillCommitItem[]}>{
 const upperCodes=[...new Set(parsedRows.map(r=>normCode(r.matchCode)).filter(Boolean))];
 const rawCodes=[...new Set(parsedRows.map(r=>r.matchCode.trim()).filter(Boolean))];
 const dbOrders=upperCodes.length
  ?(await c.query<OrderRowForBackfill>(
   `SELECT o.id,o.source_id,COALESCE(btrim(o.source_snapshot->>'合同显示编号'),'') AS source_display_no,
     o.order_source,o.status,o.supplier_id,COALESCE(s.name,o.source_snapshot->>'供应商名称','') AS supplier_name,
     s.active AS supplier_active,s.lead_days AS supplier_lead_days,
     s.buyer_id,bu.active AS buyer_active,bu.union_id AS buyer_union_id,
     o.source_buyer_union_id,o.source_conflict,o.source_seq,o.source_details_accepted_seq,
     o.source_snapshot,o.execution,o.warnings,
     o.purchase_no,NULLIF(btrim(COALESCE(o.source_batch_no,'')),'') AS source_batch_no,
     o.purchase_no_fill_group_id,COALESCE(o.execution->>'sku',o.source_snapshot->>'SKU','') AS sku
    FROM orders o
    LEFT JOIN suppliers s ON s.id=o.supplier_id
    LEFT JOIN app_users bu ON bu.id=s.buyer_id
    WHERE o.order_source='aibj'
      AND (upper(btrim(COALESCE(o.source_snapshot->>'合同显示编号','')))=ANY($1::text[])
        OR o.source_id=ANY($2::text[]))`,
   [upperCodes,rawCodes],
  )).rows
  :[];

 const byDisplayNo=new Map<string,OrderRowForBackfill[]>();
 const bySourceId=new Map<string,OrderRowForBackfill>();
 for(const order of dbOrders){
  bySourceId.set(order.source_id,order);
  const key=normCode(order.source_display_no);
  if(key){
   const list=byDisplayNo.get(key)??[];
   list.push(order);
   byDisplayNo.set(key,list);
  }
 }

 const duplicateCodes=new Set<string>();
 const seenCodes=new Set<string>();
 for(const row of parsedRows){
  const key=normCode(row.matchCode);
  if(!key)continue;
  if(seenCodes.has(key))duplicateCodes.add(key);
  else seenCodes.add(key);
 }

 type WorkingEntry={
  parsed:ParsedBackfillRow;
  order:OrderRowForBackfill|null;
  status:'update'|'skip'|'error';
  reason:string;
  errors:string[];
 };

 const entries:WorkingEntry[]=parsedRows.map(parsed=>{
  const errors:string[]=[];
  if(parsed.parseError)errors.push(parsed.parseError);
  const key=normCode(parsed.matchCode);
  if(!key){
   return {parsed,order:null,status:'error',reason:'',errors:errors.length?errors:['缺少系统匹配码，无法定位订单']};
  }
  if(duplicateCodes.has(key))errors.push('同一 Excel 文件内该匹配码重复出现，请去重后重新上传');

  const displayMatches=byDisplayNo.get(key)??[];
  const sourceMatch=bySourceId.get(parsed.matchCode.trim())??null;
  let order:OrderRowForBackfill|null=null;
  if(displayMatches.length>1){
   errors.push('系统内存在多个相同合同显示编号，请联系管理员核查');
  }else{
   order=displayMatches[0]??sourceMatch;
  }

  if(!order){
   if(!errors.some(e=>e.includes('多个相同')))errors.push('未在 SRM 中找到对应尚达 PCM 订单，请确认该合同已推送到达');
   return {parsed,order:null,status:'error',reason:'',errors};
  }

  if(user.role==='buyer'&&(!order.supplier_id||order.buyer_id!==user.id)){
   errors.push('无权操作该订单（非本人负责的供应商）');
  }

  const trimmedNo=parsed.purchaseNo.trim();
  if(trimmedNo.length>100){
   errors.push('采购单号不能超过 100 个字符');
  }

  if(errors.length)return {parsed,order,status:'error',reason:'',errors};

  if(!trimmedNo){
   return {parsed,order,status:'skip',reason:'Excel 未填写采购单号，自动跳过',errors:[]};
  }

  if(samePurchaseNo(trimmedNo,order.purchase_no)){
   return {
    parsed,
    order,
    status:'skip',
    reason:order.status==='published'?'订单已下发且采购单号一致，自动跳过':'与系统当前采购单号一致，无需修改',
    errors:[],
   };
  }

  if(order.status!=='review'){
   errors.push('订单已下发给供应商，不允许通过回填修改采购单号');
   return {parsed,order,status:'error',reason:'',errors};
  }

  return {parsed,order,status:'update',reason:'待回填',errors:[]};
 });

 const updateOrderIds=[...new Set(entries.filter(e=>e.status==='update'&&e.order).map(e=>e.order!.id))];
 const verifiedByOrder=new Map<string,Set<string>>();
 if(updateOrderIds.length){
  const attRows=(await c.query<{order_id:string;attachment_id:string;version:string;category:string;actual_digest:string}>(
   `SELECT order_id,attachment_id,version,category,actual_digest FROM order_attachments
    WHERE order_id=ANY($1::text[]) AND status='verified' AND actual_digest IS NOT NULL AND storage_path IS NOT NULL`,
   [updateOrderIds]
  )).rows;
  for(const a of attRows){
   let set=verifiedByOrder.get(a.order_id);
   if(!set){set=new Set();verifiedByOrder.set(a.order_id,set);}
   set.add(JSON.stringify([a.attachment_id,a.version,a.category,a.actual_digest]));
  }
 }

 const rows:PurchaseNoBackfillPreviewRow[]=entries.map(entry=>{
  let publishEligible=false;
  let publishBlockers:string[]=[];
  if(entry.status==='update'&&entry.order){
   publishBlockers=backfillPublishBlockers(entry.order,verifiedByOrder.get(entry.order.id)??new Set());
   publishEligible=publishBlockers.length===0;
  }
  return {
   sheetName:entry.parsed.sheetName,
   row:entry.parsed.row,
   matchCode:entry.parsed.matchCode,
   purchaseNo:entry.parsed.purchaseNo.trim(),
   sku:entry.order?.sku||entry.parsed.sku||'',
   supplierName:entry.order?.supplier_name||'',
   batchNo:entry.order?.source_batch_no||'',
   orderId:entry.order?.id??null,
   previousNumber:entry.order?.purchase_no??null,
   status:entry.status,
   reason:entry.reason,
   errors:entry.errors,
   publishEligible,
   publishBlockers,
  };
 });

 const updateCount=rows.filter(r=>r.status==='update').length;
 const skipCount=rows.filter(r=>r.status==='skip').length;
 const errorCount=rows.filter(r=>r.status==='error').length;
 const publishEligibleCount=rows.filter(r=>r.status==='update'&&r.publishEligible).length;

 const commitItems:PurchaseNoBackfillCommitItem[]=errorCount===0
  ?rows.filter(r=>r.status==='update'&&r.orderId).map(r=>({
   orderId:r.orderId!,
   matchCode:r.matchCode,
   purchaseNo:r.purchaseNo,
   previousNumber:r.previousNumber,
  }))
  :[];

 return {
  preview:{
   totalRows:rows.length,
   updateCount,
   skipCount,
   errorCount,
   publishEligibleCount,
   sheetNames,
   rows,
  },
  commitItems,
 };
}

export async function commitPurchaseNoBackfill(
 c:Queryable,
 user:User,
 items:PurchaseNoBackfillCommitItem[],
 options?:{publishAfterSave?:boolean;config?:Config}
):Promise<{
 ok:true;
 updatedCount:number;
 publishedCount?:number;
 publishedOrderIds?:string[];
 skippedPublish?:Array<{orderId:string;purchaseNo:string;sku:string;blockers:string[]}>;
 dispatchBatches?:CreatedDispatchBatch[];
}>{
 if(!items.length)fail(400,'没有需要回填的采购单号');
 const uniqueOrderIds=new Set(items.map(item=>item.orderId));
 if(uniqueOrderIds.size!==items.length)fail(400,'回填明细包含重复订单');

 // Lock suppliers first (matching loadOrder lock hierarchy), then lock target orders in deterministic order.
 const sortedIds=[...uniqueOrderIds].sort();
 const pointers=(await c.query<{id:string;supplier_id:string|null}>('SELECT id,supplier_id FROM orders WHERE id=ANY($1::text[])',[sortedIds])).rows;
 if(pointers.length!==sortedIds.length)fail(404,'部分订单不存在，请重新上传核对');
 const supplierIds=[...new Set(pointers.map(p=>p.supplier_id).filter((sid):sid is string=>Boolean(sid)))].sort();
 if(supplierIds.length)await c.query('SELECT id FROM suppliers WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE',[supplierIds]);
 const lockedRows=(await c.query<OrderRowForBackfill>(
  `SELECT o.id,o.source_id,COALESCE(btrim(o.source_snapshot->>'合同显示编号'),'') AS source_display_no,
    o.order_source,o.status,o.supplier_id,COALESCE(s.name,o.source_snapshot->>'供应商名称','') AS supplier_name,
    s.active AS supplier_active,s.lead_days AS supplier_lead_days,
    s.buyer_id,bu.active AS buyer_active,bu.union_id AS buyer_union_id,
    o.source_buyer_union_id,o.source_conflict,o.source_seq,o.source_details_accepted_seq,
    o.source_snapshot,o.execution,o.warnings,
    o.purchase_no,NULLIF(btrim(COALESCE(o.source_batch_no,'')),'') AS source_batch_no,
    o.purchase_no_fill_group_id,COALESCE(o.execution->>'sku',o.source_snapshot->>'SKU','') AS sku
   FROM orders o
   LEFT JOIN suppliers s ON s.id=o.supplier_id
   LEFT JOIN app_users bu ON bu.id=s.buyer_id
   WHERE o.id=ANY($1::text[])
   ORDER BY o.id
   FOR UPDATE OF o`,
  [sortedIds],
 )).rows;
 if(lockedRows.length!==sortedIds.length)fail(404,'部分订单不存在，请重新上传核对');
 const lockedMap=new Map<string,OrderRowForBackfill>();
 for(const order of lockedRows){
  if(user.role==='buyer'&&(!order.supplier_id||order.buyer_id!==user.id)){
   fail(403,'无权修改其他采购员负责供应商的订单');
  }
  lockedMap.set(order.id,order);
 }

 // Verify matchCode, status, optimistic concurrency
 for(const item of items){
  const order=lockedMap.get(item.orderId)!;
  const code=item.matchCode.trim();
  const codeMatches=normCode(order.source_display_no)===normCode(code)||order.source_id===code;
  if(order.order_source!=='aibj'||!codeMatches)fail(409,'订单匹配码校验不一致，请重新上传核对');
  if(order.status!=='review')fail(409,'部分订单已下发或状态已变化，请刷新后重新上传');
  if(order.purchase_no!==item.previousNumber)fail(409,'部分订单采购单号已被其他人修改，请刷新后重新上传');
 }

 // Apply updates and audit logs in two batched statements
 const updates=items.map(item=>({id:item.orderId,purchase_no:item.purchaseNo.trim()}));
 await c.query(
  `UPDATE orders AS o
   SET display_no=u.purchase_no,purchase_no=u.purchase_no,purchase_no_fill_group_id=NULL,updated_at=now()
   FROM jsonb_to_recordset($1::jsonb) AS u(id text,purchase_no text)
   WHERE o.id=u.id`,
  [JSON.stringify(updates)],
 );
 const requestId=requestContext.getStore()?.requestId??null;
 const auditRows=items.map(item=>{
  const order=lockedMap.get(item.orderId)!;
  const nextNo=item.purchaseNo.trim();
  return {
   actor_id:user.id,
   action:AUDIT_ACTIONS.UPDATE_ORDER,
   order_id:order.id,
   supplier_id:order.supplier_id,
   detail:{
    name:nextNo,
    previousNumber:order.purchase_no,
    matchCode:item.matchCode.trim(),
    batchNo:order.source_batch_no,
    source:'excel_backfill',
   },
   request_id:requestId,
  };
 });
 await c.query(
  `INSERT INTO audit_logs(actor_id,action,order_id,supplier_id,detail,request_id)
   SELECT actor_id,action,order_id,supplier_id,detail,request_id
   FROM jsonb_to_recordset($1::jsonb) AS item(actor_id text,action text,order_id text,supplier_id text,detail jsonb,request_id text)`,
  [JSON.stringify(auditRows)],
 );

 const publishedOrderIds:string[]=[];
 const skippedPublish:Array<{orderId:string;purchaseNo:string;sku:string;blockers:string[]}>=[];

 const dispatchedAt=new Date();
 if(options?.publishAfterSave){
  const purchaseDate=beijingDate();
  for(const item of items){
   const order=lockedMap.get(item.orderId)!;
   const nextNo=item.purchaseNo.trim();
   const verifiedKeys=await loadVerifiedAttachmentKeys(c,order.id);
   const blockers=backfillPublishBlockers(order,verifiedKeys);
   if(blockers.length){
    skippedPublish.push({orderId:order.id,purchaseNo:nextNo,sku:order.sku??'',blockers});
    continue;
   }
   const exec={...(order.execution??{}),dueDate:''};
   await c.query(
    `UPDATE orders
     SET status='published',purchase_date=$2,published_at=$4,execution=$3,warnings='[]',updated_at=now()
     WHERE id=$1`,
    [order.id,purchaseDate,JSON.stringify(exec),dispatchedAt.toISOString()]
   );
   await c.query(
    `INSERT INTO audit_logs(actor_id,action,order_id,supplier_id,detail,request_id)
     VALUES($1,$2,$3,$4,$5,$6)`,
    [
     user.id,
     AUDIT_ACTIONS.PUBLISH_ORDER,
     order.id,
     order.supplier_id,
     JSON.stringify({
      name:nextNo,
      purchaseDate,
      previousDueDate:order.execution?.dueDate??null,
      dueDate:exec.dueDate??null,
      source:'excel_backfill_publish'
     }),
     requestId
    ]
   );
   publishedOrderIds.push(order.id);
  }
 }

 if(!options?.publishAfterSave){
  return {ok:true,updatedCount:items.length};
 }

 const dispatchBatches=publishedOrderIds.length&&options?.config
  ?await createSupplierDispatchBatches(c,options.config,user.id,publishedOrderIds,dispatchedAt)
  :[];

 return {
  ok:true,
  updatedCount:items.length,
  publishedCount:publishedOrderIds.length,
  publishedOrderIds,
  skippedPublish,
  dispatchBatches
 };
}
