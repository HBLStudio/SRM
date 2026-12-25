import {createHash,createHmac,randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import type {Config} from './config.js';
import type {Database} from './db.js';
import {audit,fail,sha} from './auth.js';
import {
 attachmentKey,
 digest,
 fieldText,
 isUnmappedSupplierCode,
 loadVerifiedAttachmentKeys,
 sameSourceBusinessContent,
 snapshotSchema,
 sourceWarnings,
 upsertSnapshotAttachments,
 validQuantity,
 type Snapshot
} from './integration.js';
import {adoptCurrentSnapshotImages} from './source-order-details.js';
import {enqueueOutbox,processNextOutboxTask,type OutboxTask} from './outbox.js';
import {handleFeishuOutboxTask} from './feishu-notify.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';

const MAX_ATTACHMENT_BYTES=20971520;
export function matchesAttachmentFormat(buf:Buffer,type:string):boolean{
 if(type==='image/png')return buf.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
 if(type==='image/jpeg')return buf.subarray(0,3).equals(Buffer.from('ffd8ff','hex'));
 if(type==='image/webp')return buf.subarray(0,4).toString('ascii')==='RIFF'&&buf.subarray(8,12).toString('ascii')==='WEBP';
 return type==='application/pdf'&&buf.subarray(0,5).toString('ascii')==='%PDF-';
}

const queryContractResponseSchema=z.object({
 合同永久编号:z.string().min(1).max(200),
 当前同步序号:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
 数据范围:z.enum(['隔离测试','正式业务']),
 内容摘要:z.string().regex(/^[a-f0-9]{64}$/),
 合同快照:snapshotSchema
}).strict();

export function signAibjRequest(
 config:Config,
 method:'GET'|'POST',
 urlPath:string,
 eventId:string,
 body='',
 timestamp=String(Math.floor(Date.now()/1000))
):Record<string,string>{
 const upper=method.toUpperCase();
 const bodyHash=sha(upper==='GET'?'':body);
 const signing=['1',config.sourceEnv,upper,urlPath,timestamp,eventId,bodyHash].join('\n');
 const signature=createHmac('sha256',config.pushSecret).update(signing).digest('hex');
 return {
  'x-aibj-key-id':config.pushKeyId,
  'x-aibj-timestamp':timestamp,
  'x-aibj-event-id':eventId,
  'x-aibj-signature':signature
 };
}

function safeErrorText(error:unknown,fallback:string):string{
 if(error instanceof Error&&error.message&&!/secret|token|password|authorization|bearer/i.test(error.message)){
  return error.message.slice(0,300);
 }
 return fallback;
}

function resolveAttachmentPath(config:Config,relPath:string):string{
 const root=path.resolve(config.attachmentDir);
 const resolved=path.resolve(root,relPath);
 if(resolved!==root&&!resolved.startsWith(root+path.sep)){
  fail(400,'附件路径无效');
 }
 return resolved;
}

export async function readVerifiedAttachmentFile(config:Config,storagePath:string):Promise<Buffer>{
 const fullPath=resolveAttachmentPath(config,storagePath);
 try{
  return await readFile(fullPath);
 }catch{
  fail(404,'附件文件暂不可用，请重新拉取核验');
 }
}

/**
 * Call 尚达 PCM 接口003 (GET /api/integrations/supplier-collaboration/contracts/:contractId)
 * with x-aibj-event-id = contractId.
 */
export async function fetchAibjContractSnapshot(
 config:Config,
 contractId:string,
 signal?:AbortSignal
){
 if(!config.aibjBaseUrl)fail(503,'尚未配置尚达 PCM 接口地址，暂无法补查来源合同');
 const urlPath=`/api/integrations/supplier-collaboration/contracts/${encodeURIComponent(contractId)}`;
 const headers=signAibjRequest(config,'GET',urlPath,contractId);
 let response:Response;
 try{
  response=await fetch(`${config.aibjBaseUrl}${urlPath}`,{method:'GET',headers,redirect:'error',signal:signal??AbortSignal.timeout(15_000)});
 }catch{
  fail(502,'连接尚达 PCM 补查接口失败，请稍后重试');
 }
 if(!response.ok){
  await response.body?.cancel().catch(()=>{});
  if(response.status===404)fail(404,'尚达 PCM 中未找到对应合同记录');
  if(response.status===401||response.status===403)fail(502,'尚达 PCM 补查鉴权或数据范围不匹配');
  fail(502,`尚达 PCM 补查接口返回异常状态（${response.status}）`);
 }
 let raw:unknown;
 try{raw=await response.json();}catch{fail(502,'尚达 PCM 补查响应格式不正确');}
 const parsed=queryContractResponseSchema.safeParse(raw);
 if(!parsed.success)fail(502,'尚达 PCM 补查返回结构不符合契约要求');
 const data=parsed.data;
 if(data.数据范围!==config.dataScope)fail(403,'尚达 PCM 补查返回的数据范围与当前环境不匹配');
 if(data.合同永久编号!==contractId||data.合同快照.合同永久编号!==contractId)fail(502,'尚达 PCM 补查返回的合同编号不一致');
 if(digest(data.合同快照)!==data.内容摘要)fail(502,'尚达 PCM 补查返回的快照内容摘要不匹配');
 return data;
}

/**
 * Call 尚达 PCM 接口004 (GET /api/integrations/supplier-collaboration/contracts/:contractId/attachments/:attachmentId)
 * with x-aibj-event-id = attachmentId, verify both header digest and snapshot expected digest, and persist atomically.
 */
async function downloadAndVerifyAttachment(
 config:Config,
 contractId:string,
 att:Snapshot['附件清单'][number],
 versioned:boolean,
 signal?:AbortSignal
):Promise<{actualDigest:string;storagePath:string;contentType:string;byteSize:number}>{
 if(!config.aibjBaseUrl)fail(503,'尚未配置尚达 PCM 接口地址，暂无法拉取附件');
 const urlPath=`/api/integrations/supplier-collaboration/contracts/${encodeURIComponent(contractId)}/attachments/${encodeURIComponent(att.附件编号)}${versioned?`?version=${encodeURIComponent(att.资料版本)}`:''}`;
 const headers=signAibjRequest(config,'GET',urlPath,att.附件编号);
 let response:Response;
 try{
  response=await fetch(`${config.aibjBaseUrl}${urlPath}`,{method:'GET',headers,redirect:'error',signal:signal??AbortSignal.timeout(30_000)});
 }catch{
  throw new Error('连接尚达 PCM 附件接口失败');
 }
 if(!response.ok){
  await response.body?.cancel().catch(()=>{});
  if(response.status===404)throw new Error('尚达 PCM 附件不存在或暂不可读取');
  if(response.status===401||response.status===403)throw new Error('尚达 PCM 附件鉴权或数据范围不匹配');
  throw new Error(`尚达 PCM 附件接口返回异常状态（${response.status}）`);
 }

 const headerDigest=(response.headers.get('x-aibj-attachment-digest')??'').trim().toLowerCase();
 if(!/^[a-f0-9]{64}$/.test(headerDigest)){
  await response.body?.cancel().catch(()=>{});
  throw new Error('尚达 PCM 附件响应缺少有效摘要头');
 }

 const declaredLengthRaw=response.headers.get('content-length');
 if(declaredLengthRaw&&/^\d+$/.test(declaredLengthRaw)){
  const declaredBytes=Number(declaredLengthRaw);
  if(!Number.isSafeInteger(declaredBytes)||declaredBytes>MAX_ATTACHMENT_BYTES||declaredBytes!==att.字节数){
   await response.body?.cancel().catch(()=>{});
   throw new Error('附件字节数与合同快照记录不匹配');
  }
 }
 const contentType=(response.headers.get('content-type')??'').split(';')[0].trim().toLowerCase();
 const reader=response.body?.getReader();
 if(!reader)throw new Error('尚达 PCM 返回的附件内容为空');
 if(contentType!==att.实际类型){await reader.cancel();throw new Error('附件响应类型与合同快照记录不匹配');}
 const chunks:Uint8Array[]=[];
 let length=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   length+=value.byteLength;
   if(length>MAX_ATTACHMENT_BYTES||length>att.字节数){await reader.cancel();throw new Error('附件字节数与合同快照记录不匹配');}
   chunks.push(value);
  }
 }finally{reader.releaseLock();}
 if(length!==att.字节数)throw new Error('附件字节数与合同快照记录不匹配');
 const buf=Buffer.concat(chunks,length);

 const actualDigest=createHash('sha256').update(buf).digest('hex');
 if(actualDigest!==headerDigest)throw new Error('附件传输内容与响应头摘要不一致');
 if(actualDigest!==att.内容摘要)throw new Error('附件实际摘要与合同快照记录不匹配');

 if(!matchesAttachmentFormat(buf,contentType))throw new Error('附件文件内容与有效格式不匹配');
 const subDir=sha(contractId).slice(0,16);
 const fileName=`${sha(att.附件编号).slice(0,24)}_${actualDigest}.bin`;
 const relPath=path.join(subDir,fileName);
 const fullPath=resolveAttachmentPath(config,relPath);
 await mkdir(path.dirname(fullPath),{recursive:true});
 const tmpPath=`${fullPath}.${randomUUID()}.tmp`;
 await writeFile(tmpPath,buf);
 await rename(tmpPath,fullPath);

 return {actualDigest,storagePath:relPath,contentType,byteSize:buf.length};
}

/**
 * Reconcile an order against 尚达 PCM 接口003 (e.g., to resolve a sequence gap or verify latest state).
 * Preserves existing confirmed execution/effective_quantity and original receipts.
 */
export async function reconcileOrderFromAibj(
 db:Database,
 config:Config,
 orderId:string,
 actorId:string|null,
 signal?:AbortSignal
){
 const target=(await db.query('SELECT id,source_id,source_seq FROM orders WHERE id=$1',[orderId])).rows[0];
 if(!target)fail(404,'订单不存在');

 const fetched=await fetchAibjContractSnapshot(config,target.source_id,signal);

 return db.transaction(async c=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`contract:${target.source_id}`]);
  const order=(await c.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE',[orderId])).rows[0];
  if(!order)fail(404,'订单不存在');

  const fetchedSeq=fetched.当前同步序号;
  const s=fetched.合同快照;
  if(fetchedSeq>0){
   const existingVersion=(await c.query('SELECT digest FROM source_versions WHERE contract_id=$1 AND seq=$2',[target.source_id,fetchedSeq])).rows[0];
   if(existingVersion&&existingVersion.digest!==fetched.内容摘要){
    fail(409,'补查返回的同序号快照内容与已留档记录冲突');
   }
   if(!existingVersion){
    await c.query(
     'INSERT INTO source_versions(id,contract_id,seq,digest,snapshot,event_type) VALUES($1,$2,$3,$4,$5,$6)',
     [randomUUID(),target.source_id,fetchedSeq,fetched.内容摘要,JSON.stringify(s),'补查校准']
    );
   }
  }

  const newer=fetchedSeq>Number(order.source_seq);
  const effectiveSnapshot:Snapshot=newer?s:order.source_snapshot;
  await upsertSnapshotAttachments(c,order.id,effectiveSnapshot);
  const verifiedKeys=await loadVerifiedAttachmentKeys(c,order.id);
  const warnings=sourceWarnings(effectiveSnapshot,verifiedKeys);

  const mappedCode=effectiveSnapshot.供应商永久编号;
  const supplier=isUnmappedSupplierCode(mappedCode)
   ?undefined
   :(await c.query('SELECT s.*,u.union_id,u.active AS buyer_active FROM suppliers s LEFT JOIN app_users u ON u.id=s.buyer_id WHERE s.source_id=$1',[mappedCode])).rows[0];
  if(!supplier||!supplier.active)warnings.push('供应商尚未关联有效档案');
  if(!supplier?.buyer_active||supplier?.union_id!==effectiveSnapshot.采购员飞书统一身份)warnings.push('采购负责人身份待核对');

  const finalWarnings=[...new Set(warnings)];
  if(newer){
   const q=fieldText(s.下单数量);
   const nextSupplierId=order.status==='review'&&!order.supplier_id?mappedCode:order.source_supplier_id;
   const nextBuyerUnionId=order.status==='review'&&!order.supplier_id?s.采购员飞书统一身份:order.source_buyer_union_id;
   const nextOrderType=s.订单类型.状态==='有值'?fieldText(s.订单类型):s.订单类型.状态==='已清空'?'':null;
   const acceptNow=order.status==='review';
   const identityChanged=order.source_supplier_id!==s.供应商永久编号||order.source_buyer_union_id!==s.采购员飞书统一身份;
   const sourceConflict=!sameSourceBusinessContent(order.source_snapshot,s)
    ||identityChanged
    ||finalWarnings.includes('来源同步序号存在缺口');
   await c.query(
    `UPDATE orders
     SET source_seq=$2,source_snapshot=$3,source_quantity=$4,source_conflict=$5,
         execution=CASE WHEN $6 AND $9::text IS NOT NULL THEN jsonb_set(execution,'{orderType}',to_jsonb($9::text),true) ELSE execution END,
         source_details_accepted_seq=CASE WHEN $6 THEN $2 ELSE source_details_accepted_seq END,
         source_supplier_id=$7,source_buyer_union_id=$8,warnings=$10,updated_at=now()
     WHERE id=$1`,
    [order.id,fetchedSeq,JSON.stringify(s),validQuantity(q)?q:null,sourceConflict,acceptNow,nextSupplierId,nextBuyerUnionId,nextOrderType,JSON.stringify(finalWarnings)]
   );
   if(acceptNow)await adoptCurrentSnapshotImages(c,order.id,s);
   if(s.附件清单.length>0){
    await enqueueOutbox(c,{
     topic:'aibj.fetch_attachments',
     dedupeKey:`att:${order.id}:${fetchedSeq}`,
     payload:{orderId:order.id,contractId:order.source_id,seq:fetchedSeq}
    });
   }
  }else{
   await c.query('UPDATE orders SET warnings=$2,updated_at=now() WHERE id=$1',[order.id,JSON.stringify(finalWarnings)]);
  }

  await audit(c,actorId,AUDIT_ACTIONS.RECONCILE_SOURCE_ORDER,order.id,order.supplier_id,{
   contractId:order.source_id,
   fetchedSeq,
   updated:newer
  });
  return {
   ok:true,
   contractId:order.source_id,
   fetchedSequence:fetchedSeq,
   sourceSequence:newer?fetchedSeq:Number(order.source_seq),
   updated:newer,
   warnings:finalWarnings
  };
 });
}

/**
 * Pull and verify all pending/failed attachments for an order from 尚达 PCM 接口004,
 * then recompute orders.warnings (clearing the attachment blocking warning once all snapshot attachments are verified).
 * Never auto-publishes the order.
 */
export async function syncOrderAttachments(
 db:Database,
 config:Config,
 orderId:string,
 actorId:string|null,
 signal?:AbortSignal
){
 const loaded=await db.transaction(async c=>{
  const order=(await c.query('SELECT id,status,source_id,supplier_id,source_snapshot,warnings FROM orders WHERE id=$1 FOR UPDATE',[orderId])).rows[0];
  if(!order)fail(404,'订单不存在');
  const snapshot:Snapshot=order.source_snapshot;
  await upsertSnapshotAttachments(c,order.id,snapshot);
  return {order,snapshot,verified:await loadVerifiedAttachmentKeys(c,order.id)};
 });

 const {order,snapshot,verified}=loaded;
 const key=(a:Snapshot['附件清单'][number])=>attachmentKey(a.附件编号,a.资料版本,a.分类,a.内容摘要);
 const targets=snapshot.附件清单.filter(a=>!verified.has(key(a)));
 if(targets.length>0&&!config.aibjBaseUrl){
  fail(503,'尚未配置尚达 PCM 接口地址，暂无法拉取附件');
 }

 let verifiedNow=0,failedNow=0;
 const inflightFiles=new Map<string,Promise<Awaited<ReturnType<typeof downloadAndVerifyAttachment>>>>();
 const downloadFile=(att:Snapshot['附件清单'][number])=>{
  const fileKey=JSON.stringify([att.附件编号,att.资料版本]);
  let promise=inflightFiles.get(fileKey);
  if(!promise){
   promise=downloadAndVerifyAttachment(config,order.source_id,att,Boolean(snapshot.图片栏状态)||att.分类==='最终确认',signal);
   inflightFiles.set(fileKey,promise);
  }
  return promise;
 };
 const concurrency=Math.min(4,targets.length);
 let cursor=0;
 const worker=async()=>{
  while(cursor<targets.length){
   const att=targets[cursor++]!;
   try{
    const saved=await downloadFile(att);
    await db.query(
     `UPDATE order_attachments
      SET status='verified',actual_digest=$4,storage_path=$5,content_type=$6,byte_size=$7,
          last_error=NULL,fetched_at=now(),updated_at=now()
      WHERE order_id=$1 AND attachment_id=$2 AND version=$3 AND category=$8 AND expected_digest=$4`,
     [order.id,att.附件编号,att.资料版本,saved.actualDigest,saved.storagePath,saved.contentType,saved.byteSize,att.分类]
    );
    verifiedNow++;
   }catch(error){
    failedNow++;
    await db.query(
     `UPDATE order_attachments
      SET status='failed',last_error=$4,updated_at=now()
      WHERE order_id=$1 AND attachment_id=$2 AND version=$3 AND category=$5 AND status<>'verified'`,
     [order.id,att.附件编号,att.资料版本,safeErrorText(error,'附件拉取或摘要校验失败'),att.分类]
    );
   }
  }
 };
 await Promise.all(Array.from({length:concurrency},()=>worker()));

 return db.transaction(async c=>{
  const fresh=(await c.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE',[orderId])).rows[0];
  if(!fresh)fail(404,'订单不存在');
  const s:Snapshot=fresh.source_snapshot;
  const verifiedKeys=await loadVerifiedAttachmentKeys(c,fresh.id);
  if(Number(fresh.source_details_accepted_seq)===Number(fresh.source_seq))await adoptCurrentSnapshotImages(c,fresh.id,s);
  const warnings=sourceWarnings(s,verifiedKeys);
  const supplier=isUnmappedSupplierCode(fresh.source_supplier_id)
   ?undefined
   :(await c.query('SELECT s.*,u.union_id,u.active AS buyer_active FROM suppliers s LEFT JOIN app_users u ON u.id=s.buyer_id WHERE s.source_id=$1',[fresh.source_supplier_id])).rows[0];
  if(!supplier||!supplier.active)warnings.push('供应商尚未关联有效档案');
  if(!supplier?.buyer_active||supplier?.union_id!==fresh.source_buyer_union_id)warnings.push('采购负责人身份待核对');
  if(Array.isArray(fresh.warnings)&&fresh.warnings.includes('来源同步序号存在缺口'))warnings.push('来源同步序号存在缺口');

  const finalWarnings=[...new Set(warnings)];
  await c.query('UPDATE orders SET warnings=$2,updated_at=now() WHERE id=$1',[fresh.id,JSON.stringify(finalWarnings)]);
  const total=s.附件清单.length;
  const verifiedTotal=s.附件清单.filter(a=>verifiedKeys.has(key(a))).length;
  await audit(c,actorId,AUDIT_ACTIONS.SYNC_ORDER_ATTACHMENTS,fresh.id,fresh.supplier_id,{
   total,verified:verifiedTotal,failed:total-verifiedTotal
  });
  return {
   ok:failedNow===0&&verifiedTotal===total,
   total,
   verified:verifiedTotal,
   newlyVerified:verifiedNow,
   failed:total-verifiedTotal,
   warnings:finalWarnings
  };
 });
}

export async function handleAibjOutboxTask(db:Database,config:Config,task:OutboxTask,signal:AbortSignal){
 if(task.topic==='feishu.digest_notify'||task.topic==='feishu.change_escalation'){
  await handleFeishuOutboxTask(config,task,signal);
  return;
 }
 if(!config.aibjBaseUrl)throw new Error('尚未配置尚达 PCM 接口地址');
 const orderId=typeof task.payload?.orderId==='string'?task.payload.orderId:'';
 if(!orderId)throw new Error('异步任务缺少订单编号');
 if(task.topic==='aibj.fetch_attachments'){
  const res=await syncOrderAttachments(db,config,orderId,null,signal);
  if(res.failed>0)throw new Error(`仍有 ${res.failed} 个附件拉取或摘要校验未通过`);
  return;
 }
 if(task.topic==='aibj.reconcile_contract'){
  await reconcileOrderFromAibj(db,config,orderId,null,signal);
  return;
 }
 throw new Error(`未知异步任务类型：${task.topic}`);
}

export function startAibjOutboxWorker(db:Database,config:Config,intervalMs=10_000):()=>Promise<void>{
 if(!config.aibjBaseUrl&&!config.feishuNotifyEnabled)return async()=>{};
 let stopped=false;
 let activeTick:Promise<void>|null=null;
 const tick=()=>{
  if(stopped||activeTick)return activeTick;
  const run=(async()=>{
   try{
    while(!stopped){
     const result=await processNextOutboxTask(db,(task,signal)=>handleAibjOutboxTask(db,config,task,signal));
     if(result==='empty')break;
    }
   }catch(error){
    console.error('尚达 PCM 异步任务轮询异常',safeErrorText(error,'执行失败'));
   }finally{
    activeTick=null;
   }
  })();
  activeTick=run;
  return run;
 };
 const timer=setInterval(()=>{void tick();},intervalMs);
 timer.unref();
 void tick();
 return async()=>{
  stopped=true;
  clearInterval(timer);
  if(activeTick)await activeTick;
 };
}
