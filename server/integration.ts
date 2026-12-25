import {z} from 'zod';import {createHmac,timingSafeEqual,randomUUID} from 'node:crypto';
import type {FastifyInstance,FastifyRequest} from 'fastify';import type {Database,Queryable} from './db.js';import type {Config} from './config.js';import {fail,sha,audit,requireAdmin} from './auth.js';
import {parseListQuery} from './access.js';
import {enqueueOutbox} from './outbox.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';
import {validDate} from './validation.js';
import {registerPersonnelSync} from './aibj-personnel.js';
import {applyContractIssue} from './contract-notices.js';
const text=z.string().max(10000);const id=z.string().min(1).max(200);
export const field=z.discriminatedUnion('状态',[z.object({状态:z.literal('有值'),值:text}).strict(),z.object({状态:z.enum(['未填写','已清空','不提供'])}).strict()]);
export const attachment=z.object({附件编号:id,归属合同:id,分类:z.enum(['产品','CAD','包装','LOGO','供应商备注','最终确认']),文件名:z.string().min(1).max(200),实际类型:z.enum(['image/jpeg','image/png','image/webp','application/pdf']),字节数:z.number().int().min(1).max(20971520),内容摘要:z.string().regex(/^[a-f0-9]{64}$/),资料版本:id,可见范围:z.literal('供应商可见')}).strict();
const pictureState=z.enum(['有值','未填写','已清空','不提供','待补']);
export const CONTRACT_TYPES=['供应商合同-银','供应商合同-非银','易发配件','金货'] as const;
export const pictureSlots=[['产品图','产品'],['最终确认图片','最终确认']] as const;
export const snapshotSchema=z.object({合同永久编号:id,采购批次号:z.string().regex(/^\d{8,}$/).nullable().optional(),合同显示编号:z.string().max(200),合同类型:z.enum(CONTRACT_TYPES),关联生产单编号:z.string().max(200),来源状态:z.enum(['已下发','已作废','已删除','已撤回']),供应商永久编号:id,供应商名称:z.string().min(1).max(200),采购员飞书统一身份:z.string().max(200),采购员姓名:z.string().max(100),明细永久编号:id,SKU:z.string().max(200),材质:field,款式:field,规格:field,品质要求:field,生产要求:field,下单数量:field,数量单位:field,数量取值来源:z.string().max(200),存在数量冲突:z.boolean(),订单类型:field,跟单员:field,
 跟单员飞书统一身份:z.string().regex(/^on_[A-Za-z0-9_-]+$/).max(200).nullable().optional(),
 工费:field,版费:field,样品费:field.optional(),银价:field,石头重量:field,单个银重:field,总银重:field,金重:field,总金重:field,成色:field,金价:field,连耗折足:field,补口费:field,单款总价:field,合计:field,首次成功下发时间:field,来源最晚交期:field,货期天数:field,日期计算依据:z.string().max(500),供应商备注:field,附件清单:z.array(attachment).max(30),附件资料状态:z.enum(['完整','待补']),图片栏状态:z.object({产品图:pictureState,最终确认图片:pictureState}).strict().optional(),来源更新时间:z.iso.datetime({offset:true}),最近相关导出批次:z.string().max(200),来源核对警告:z.array(z.string().max(500)).max(30)}).strict().superRefine((snapshot,ctx)=>{
  const seen=new Set<string>();
 for(const a of snapshot.附件清单){
  const key=JSON.stringify([a.附件编号,a.资料版本,a.分类]);
  if(seen.has(key)||a.归属合同!==snapshot.合同永久编号)ctx.addIssue({code:'custom',path:['附件清单'],message:'附件归属错误或栏目内附件重复'});
  seen.add(key);
 }
 if(!snapshot.图片栏状态)return;
 for(const [label,category] of pictureSlots){
  const files=snapshot.附件清单.filter(a=>a.分类===category);
  const state=snapshot.图片栏状态[label];
  if((state==='有值'&&!files.length)||(!['有值','待补'].includes(state)&&files.length)||files.some(a=>!a.实际类型.startsWith('image/'))){
   ctx.addIssue({code:'custom',path:['图片栏状态',label],message:'图片栏目状态与附件清单不一致'});
  }
 }
});
export const eventSchema=z.object({协议版本:z.literal(1),事件编号:id,事件类型:z.enum(['首次下发','内容变化','来源状态变化','负责关系变化','历史补推']),来源系统:z.literal('AIBJ'),运行环境:z.enum(['开发','测试','正式']),数据范围:z.enum(['隔离测试','正式业务']),合同永久编号:id,同步序号:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),事件发生时间:z.iso.datetime({offset:true}),内容摘要:z.string().regex(/^[a-f0-9]{64}$/),合同快照:snapshotSchema}).strict();
export type Snapshot=z.infer<typeof snapshotSchema>;export type SourceEvent=z.infer<typeof eventSchema>;
export function canonical(value:any):string{return Array.isArray(value)?'['+value.map(canonical).join(',')+']':value&&typeof value==='object'?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':JSON.stringify(value);}
export const digest=(v:unknown)=>sha(canonical(v));
export const fieldText=(f:z.infer<typeof field>)=>f.状态==='有值'?f.值:'';
export const validQuantity=(s:string)=>/^(0|[1-9]\d{0,11})(\.\d{1,4})?$/.test(s);
export function executionFrom(s:Snapshot) {return {contractType:s.合同类型,sku:s.SKU,material:fieldText(s.材质),style:fieldText(s.款式),specification:fieldText(s.规格),quality:fieldText(s.品质要求),requirements:fieldText(s.生产要求),unit:fieldText(s.数量单位),orderType:fieldText(s.订单类型),follower:fieldText(s.跟单员),laborFee:fieldText(s.工费),versionFee:fieldText(s.版费),sampleFee:s.样品费?fieldText(s.样品费):'',silverPrice:fieldText(s.银价),stoneWeight:fieldText(s.石头重量),singleSilverWeight:fieldText(s.单个银重),totalSilverWeight:fieldText(s.总银重),goldWeight:fieldText(s.金重),totalGoldWeight:fieldText(s.总金重),fineness:fieldText(s.成色),goldPrice:fieldText(s.金价),chainLossToGold:fieldText(s.连耗折足),supplementFee:fieldText(s.补口费),singleTotalPrice:fieldText(s.单款总价),totalAmount:fieldText(s.合计),dueDate:fieldText(s.来源最晚交期),notes:fieldText(s.供应商备注)};}
export function sourcePictureCategories(snapshot:Snapshot,category:'产品'|'最终确认'){
 if(category==='最终确认'&&!snapshot.图片栏状态)return ['最终确认','CAD'];
 return [category];
}
export function sourcePictureGroups(snapshot:Snapshot){
 return pictureSlots.map(([label,category])=>{
  const categories=sourcePictureCategories(snapshot,category);
  const files=snapshot.附件清单.filter(a=>categories.includes(a.分类)&&a.实际类型.startsWith('image/'));
  const state=snapshot.图片栏状态?.[label]??(snapshot.附件资料状态==='待补'?'待补':files.length?'有值':'未填写');
  return {label,category,files,state};
 });
}
export function otherSourceContent(snapshot:Snapshot){
 const {订单类型,图片栏状态,附件清单,附件资料状态,供应商永久编号,供应商名称,采购员飞书统一身份,采购员姓名,跟单员飞书统一身份,来源更新时间,最近相关导出批次,来源核对警告,...rest}=snapshot;
 const pictureCategories=new Set(['产品','最终确认','CAD']);
 return {...rest,附件清单:附件清单.filter(item=>!pictureCategories.has(item.分类))};
}
export function sameSourceBusinessContent(previous:Snapshot,current:Snapshot){
 return digest(otherSourceContent(previous))===digest(otherSourceContent(current));
}
export function isUnmappedSupplierCode(code:string):boolean{
 return code.trim().toUpperCase().startsWith('UNMAPPED:');
}
export function attachmentKey(attachmentId:string,version:string,category:string,digestHex:string):string{
 return JSON.stringify([attachmentId,version,category,digestHex]);
}
export async function loadVerifiedAttachmentKeys(c:Queryable,orderId:string):Promise<Set<string>>{
 const rows=(await c.query(
  `SELECT attachment_id,version,category,actual_digest FROM order_attachments
   WHERE order_id=$1 AND status='verified' AND actual_digest IS NOT NULL AND storage_path IS NOT NULL`,
  [orderId]
 )).rows as Array<{attachment_id:string;version:string;category:string;actual_digest:string}>;
 return new Set(rows.map(r=>attachmentKey(r.attachment_id,r.version,r.category,r.actual_digest)));
}
export async function upsertSnapshotAttachments(c:Queryable,orderId:string,s:Snapshot,adopted=false){
 if(!s.附件清单.length)return;
 const items=s.附件清单.map((a,position)=>({
  id:randomUUID(),
  attachment_id:a.附件编号,
  category:a.分类,
  file_name:a.文件名,
  content_type:a.实际类型,
  byte_size:a.字节数,
  expected_digest:a.内容摘要,
  version:a.资料版本,
  visibility:a.可见范围,
  display_order:position,
 }));
 const itemsJson=JSON.stringify(items);
 const incompatible=(await c.query(
  `SELECT 1 FROM order_attachments oa
   JOIN jsonb_to_recordset($2::jsonb) AS item(attachment_id text,version text,expected_digest text,content_type text,byte_size integer)
     ON oa.attachment_id=item.attachment_id AND oa.version=item.version
   WHERE oa.order_id=$1
     AND (NOT oa.source_import OR oa.expected_digest<>item.expected_digest OR oa.content_type<>item.content_type OR oa.byte_size<>item.byte_size)
   LIMIT 1`,
  [orderId,itemsJson]
 )).rowCount;
 if(incompatible)fail(409,'同一附件资料版本不能替换文件内容或格式');
 await c.query(
  `INSERT INTO order_attachments(id,order_id,contract_id,attachment_id,category,file_name,content_type,byte_size,expected_digest,version,visibility,adopted,display_order)
   SELECT item.id,$1,$2,item.attachment_id,item.category,item.file_name,item.content_type,item.byte_size,item.expected_digest,item.version,item.visibility,$3,item.display_order
   FROM jsonb_to_recordset($4::jsonb) AS item(id text,attachment_id text,category text,file_name text,content_type text,byte_size integer,expected_digest text,version text,visibility text,display_order integer)
   ON CONFLICT(order_id,attachment_id,version,category) DO NOTHING`,
  [orderId,s.合同永久编号,adopted,itemsJson]
 );
}
export function isInformationalSourceWarning(warning:string):boolean{
 const text=warning.trim();
 return text.includes('飞书遗留合同导出时间')&&text.includes('不能保证是首次成功下发时间');
}
export function sourceNotices(s:Snapshot,sourceBatchNo:string|null):string[]{
 const notices=s.来源核对警告.filter(isInformationalSourceWarning);
 if(!sourceBatchNo)notices.push('采购批次号缺失，待尚达 PCM 核对');
 return [...new Set(notices)];
}
export function sourceWarnings(s:Snapshot,verifiedAttachmentKeys?:ReadonlySet<string>) {
 const warnings=s.来源核对警告.filter(w=>!isInformationalSourceWarning(w)); const quantity=fieldText(s.下单数量);
 if(isUnmappedSupplierCode(s.供应商永久编号))warnings.push('供应商永久编号未关联，待花名册显式确认');
 if(!validQuantity(quantity)||Number(quantity)<=0)warnings.push('下单数量缺失或无效');
 if(!fieldText(s.数量单位).trim())warnings.push('缺少数量单位');if(!s.SKU.trim())warnings.push('缺少SKU');
 if(s.存在数量冲突)warnings.push('来源数量存在冲突');if(s.来源状态!=='已下发')warnings.push('来源记录不在有效下发状态');
 const hasUnverifiedAttachments=s.附件清单.length>0&&(!verifiedAttachmentKeys||s.附件清单.some(a=>!verifiedAttachmentKeys.has(attachmentKey(a.附件编号,a.资料版本,a.分类,a.内容摘要))));
 if(hasUnverifiedAttachments)warnings.push('附件待拉取核验，暂不可发布');
 const date=fieldText(s.来源最晚交期);if(date&&!validDate(date))warnings.push('来源交期格式待核对');return [...new Set(warnings)];
}
export function verifySignature(req:FastifyRequest,config:Config,eventId:string) {
 const time=String(req.headers['x-aibj-timestamp']??'');const signature=String(req.headers['x-aibj-signature']??'');
 if(req.headers['x-aibj-key-id']!==config.pushKeyId||req.headers['x-aibj-event-id']!==eventId||!/^\d+$/.test(time)||Math.abs(Date.now()/1000-Number(time))>300||!/^[a-f0-9]{64}$/.test(signature))fail(401,'推送授权无效或已过期');
 const content=req.method==='GET'?'':(req.rawBody??'');
 const expected=createHmac('sha256',config.pushSecret).update(['1',config.sourceEnv,req.method,req.url,time,eventId,sha(content)].join('\n')).digest();
 if(!timingSafeEqual(expected,Buffer.from(signature,'hex')))fail(401,'推送签名不匹配');
}
export function receiptDto(r:any,result?:string){return {事件编号:r.event_id,接收凭证:r.receipt_id,合同编号:r.contract_id,同步序号:Number(r.seq),接收时间:r.received_at,接收结果:result??r.result,业务处理状态:r.business_status};}
export async function receiveEvent(db:Database,raw:unknown,config:Config){
 const e=eventSchema.parse(raw);if(e.运行环境!==config.sourceEnv||e.数据范围!==config.dataScope)fail(403,'推送环境或资料范围不匹配');
 const s=e.合同快照;if(s.合同永久编号!==e.合同永久编号)fail(400,'合同编号不一致');if(s.附件清单.some(a=>a.归属合同!==s.合同永久编号))fail(400,'附件归属合同不一致');
 if(digest(s)!==e.内容摘要)fail(400,'合同内容摘要不匹配');const envelope=digest(e);
 return db.transaction(async c=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`event:${e.事件编号}`]);await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`contract:${e.合同永久编号}`]);
  const existing=(await c.query('SELECT * FROM integration_receipts WHERE event_id=$1',[e.事件编号])).rows[0];
  if(existing){if(existing.envelope_digest!==envelope)fail(409,'相同事件编号包含不同内容');return receiptDto(existing,'重复已接收');}
  const v=(await c.query('SELECT * FROM source_versions WHERE contract_id=$1 AND seq=$2',[e.合同永久编号,e.同步序号])).rows[0];if(v&&v.digest!==e.内容摘要)fail(409,'同合同同序号的内容发生冲突');
  if(!v)await c.query('INSERT INTO source_versions(id,contract_id,seq,digest,snapshot,event_type) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),e.合同永久编号,e.同步序号,e.内容摘要,JSON.stringify(s),e.事件类型]);
  let order=(await c.query('SELECT * FROM orders WHERE source_id=$1 FOR UPDATE',[e.合同永久编号])).rows[0];let result='首次接收';
  let applied=false;
  const verifiedKeys=order?await loadVerifiedAttachmentKeys(c,order.id):undefined;
  const warnings=sourceWarnings(s,verifiedKeys);
  const supplier=isUnmappedSupplierCode(s.供应商永久编号)
   ?undefined
   :(await c.query('SELECT s.*,u.union_id,u.active AS buyer_active FROM suppliers s LEFT JOIN app_users u ON u.id=s.buyer_id WHERE s.source_id=$1',[s.供应商永久编号])).rows[0];
  if(!supplier||!supplier.active)warnings.push('供应商尚未关联有效档案');if(!supplier?.buyer_active||supplier?.union_id!==s.采购员飞书统一身份)warnings.push('采购负责人身份待核对');
  if(!order){
   if(e.同步序号!==1&&e.事件类型!=='历史补推')warnings.push('来源同步序号存在缺口');const q=fieldText(s.下单数量);const quantity=validQuantity(q)?q:null;
   const deduped=[...new Set(warnings)];
   const legacy=!s.图片栏状态&&!s.附件清单.some(a=>a.分类==='最终确认');
   const execution=executionFrom(s);
   order=(await c.query(`INSERT INTO orders(id,source_id,display_no,supplier_id,source_supplier_id,source_buyer_union_id,source_seq,source_snapshot,execution,source_quantity,effective_quantity,warnings,source_details_accepted_seq,source_batch_no) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13) RETURNING *`,[randomUUID(),e.合同永久编号,s.合同显示编号||e.合同永久编号,supplier?.active?supplier.id:null,s.供应商永久编号,s.采购员飞书统一身份,e.同步序号,JSON.stringify(s),JSON.stringify(execution),quantity,JSON.stringify(deduped),e.同步序号,s.采购批次号??null])).rows[0];
   await upsertSnapshotAttachments(c,order.id,s,legacy);
   if(s.附件清单.length>0)await enqueueOutbox(c,{topic:'aibj.fetch_attachments',dedupeKey:`att:${order.id}:${e.同步序号}`,payload:{orderId:order.id,contractId:e.合同永久编号,seq:e.同步序号}});
   if(deduped.includes('来源同步序号存在缺口'))await enqueueOutbox(c,{topic:'aibj.reconcile_contract',dedupeKey:`reconcile:${order.id}:${e.同步序号}`,payload:{orderId:order.id,contractId:e.合同永久编号,seq:e.同步序号}});
   await audit(c,null,AUDIT_ACTIONS.RECEIVE_SOURCE_ORDER,order.id,order.supplier_id,{eventId:e.事件编号});
  }else if(e.同步序号===Number(order.source_seq)+1&&e.事件类型==='负责关系变化'&&'跟单员飞书统一身份' in s&&
    digest({...order.source_snapshot,跟单员飞书统一身份:null})===digest({...s,跟单员飞书统一身份:null})){
   await c.query(`UPDATE orders SET source_seq=$2,source_snapshot=$3,
    source_details_accepted_seq=CASE WHEN source_details_accepted_seq=source_seq THEN $2 ELSE source_details_accepted_seq END,
    updated_at=now() WHERE id=$1`,[order.id,e.同步序号,JSON.stringify(s)]);
   result='已接收负责关系';
  }else if(e.同步序号>Number(order.source_seq)){
   if(e.同步序号>Number(order.source_seq)+1||order.warnings.includes('来源同步序号存在缺口'))warnings.push('来源同步序号存在缺口');
   await upsertSnapshotAttachments(c,order.id,s);
   const nextSupplierCode=order.status==='review'&&!order.supplier_id?s.供应商永久编号:order.source_supplier_id;
   const nextBuyerUnionId=order.status==='review'&&!order.supplier_id?s.采购员飞书统一身份:order.source_buyer_union_id;
   const nextOrderType=s.订单类型.状态==='有值'?fieldText(s.订单类型):s.订单类型.状态==='已清空'?'':null;
   const deduped=[...new Set(warnings)];
   const acceptNow=order.status==='review';
    const identityChanged=order.source_supplier_id!==s.供应商永久编号||order.source_buyer_union_id!==s.采购员飞书统一身份;
   const sourceConflict=!sameSourceBusinessContent(order.source_snapshot,s)
    ||identityChanged
    ||deduped.includes('来源同步序号存在缺口');
   await c.query(`UPDATE orders SET source_seq=$2,source_snapshot=$3,source_quantity=$4,source_conflict=$5,
    execution=CASE WHEN $6 AND $9::text IS NOT NULL THEN jsonb_set(execution,'{orderType}',to_jsonb($9::text),true) ELSE execution END,
    source_details_accepted_seq=CASE WHEN $6 THEN $2 ELSE source_details_accepted_seq END,
    source_supplier_id=$7,source_buyer_union_id=$8,warnings=$10,source_batch_no=COALESCE($11,source_batch_no),
    purchase_no_fill_group_id=CASE WHEN $11::text IS NOT NULL THEN NULL ELSE purchase_no_fill_group_id END,updated_at=now() WHERE id=$1`,
   [order.id,e.同步序号,JSON.stringify(s),validQuantity(fieldText(s.下单数量))?fieldText(s.下单数量):null,sourceConflict,acceptNow,nextSupplierCode,nextBuyerUnionId,nextOrderType,JSON.stringify(deduped),s.采购批次号??null]);
   if(order.status==='published'&&!identityChanged&&supplier?.id===order.supplier_id&&e.事件类型==='内容变化'&&s.最近相关导出批次.trim()&&
      s.最近相关导出批次!==order.source_snapshot.最近相关导出批次){
    applied=await applyContractIssue(c,order,e,executionFrom(s));
   }
   if(s.附件清单.length>0)await enqueueOutbox(c,{topic:'aibj.fetch_attachments',dedupeKey:`att:${order.id}:${e.同步序号}`,payload:{orderId:order.id,contractId:e.合同永久编号,seq:e.同步序号}});
   if(deduped.includes('来源同步序号存在缺口'))await enqueueOutbox(c,{topic:'aibj.reconcile_contract',dedupeKey:`reconcile:${order.id}:${e.同步序号}`,payload:{orderId:order.id,contractId:e.合同永久编号,seq:e.同步序号}});
  }else result='旧序号已留档';
  const business=!applied&&(warnings.length||order.status==='review'||e.同步序号>Number(order.source_seq))?'待业务核对':'已接收';
  const r=(await c.query('INSERT INTO integration_receipts(event_id,envelope_digest,contract_id,seq,receipt_id,result,business_status) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[e.事件编号,envelope,e.合同永久编号,e.同步序号,randomUUID(),result,business])).rows[0];return receiptDto(r);
 });
}
export async function registerIntegration(app:FastifyInstance,db:Database,config:Config) {
 registerPersonnelSync(app,db,config);
 app.post('/api/integrations/aibj/contract-events',async req=>{
  const eventId=typeof (req.body as any)?.事件编号==='string'?(req.body as any).事件编号:'';verifySignature(req,config,eventId);return receiveEvent(db,req.body,config);
 });
 app.get<{Params:{id:string}}>('/api/integrations/aibj/receipts/:id',async req=>{verifySignature(req,config,req.params.id);const r=(await db.query('SELECT * FROM integration_receipts WHERE event_id=$1',[req.params.id])).rows[0];if(!r)fail(404,'未找到此事件的接收记录');return receiptDto(r);});
 app.get<{Querystring:{sort?:string}}>('/api/integration-events',async(req,reply)=>{
  requireAdmin(req);
  const query=parseListQuery(req.query,200,500);
  const params:unknown[]=[];
  const conditions:string[]=['true'];
  if(query.q){
   params.push(`%${query.q}%`);
   const idx=params.length;
   conditions.push(`(COALESCE(o.display_no,'') ILIKE $${idx} OR r.receipt_id ILIKE $${idx} OR r.result ILIKE $${idx} OR r.business_status ILIKE $${idx} OR r.contract_id ILIKE $${idx})`);
  }
  if(query.status){params.push(query.status);conditions.push(`r.business_status=$${params.length}`);}
  const direction=req.query.sort==='received_asc'?'ASC':'DESC';
  const where=conditions.join(' AND ');
  const limitIdx=params.length+1,offsetIdx=params.length+2;
  const [totalRes,rowsRes]=await Promise.all([
   db.query<{n:number}>(`SELECT count(*)::int AS n FROM integration_receipts r LEFT JOIN orders o ON o.source_id=r.contract_id WHERE ${where}`,params),
   db.query(`SELECT r.*,o.display_no,o.id AS order_id FROM integration_receipts r LEFT JOIN orders o ON o.source_id=r.contract_id WHERE ${where} ORDER BY r.received_at ${direction}, r.event_id LIMIT $${limitIdx} OFFSET $${offsetIdx}`,[...params,query.limit,query.offset])
  ]);
  const total=totalRes.rows[0]?.n??0;
  reply.header('X-Total-Count',String(total));
  const rows=rowsRes.rows;
  return query.paged?{items:rows,total,page:query.page,pageSize:query.limit}:rows;
 });
}
