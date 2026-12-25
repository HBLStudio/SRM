import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import path from 'node:path';
import {Decimal} from 'decimal.js';
import type {Config} from './config.js';
import {orderVisibilityFilter,parseListQuery} from './access.js';
import {requireCurrentActor} from './actor.js';
import {audit,fail,requireUser,type User} from './auth.js';
import type {Database,Queryable} from './db.js';
import type {SourceEvent} from './integration.js';
import {adoptCurrentSnapshotImages} from './source-order-details.js';
import {proxyConfirmContractNoticePayloadSchema} from '../shared/contracts.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';
import {hasValidImageMagic,MAX_MANUAL_IMAGE_BYTES} from './order-manual.js';

const dueExpression=`COALESCE(to_char(($2::timestamptz AT TIME ZONE 'Asia/Shanghai')::date + COALESCE(s.lead_days,
 CASE WHEN o.source_snapshot#>>'{货期天数,值}' ~ '^[0-9]{1,4}$' THEN (o.source_snapshot#>>'{货期天数,值}')::int END),'YYYY-MM-DD'),'')`;

export async function recordDownload(client:Queryable,request:FastifyRequest,id:string){
 const actor=await requireCurrentActor(client,request,['supplier']);
 const batch=(await client.query(`UPDATE supplier_dispatch_batches SET first_download_at=coalesce(first_download_at,clock_timestamp()),
  last_download_at=clock_timestamp(),last_download_by=$2 WHERE id=$1 AND (supplier_id=$3 OR $4) RETURNING supplier_id,first_download_at,last_download_at`,
 [id,actor.id,actor.supplier_id,!!actor.all_suppliers])).rows[0];
 if(!batch)fail(404,'附件不存在或无权下载');
 await client.query(`UPDATE orders o SET first_download_at=coalesce(o.first_download_at,$2),last_download_at=$3,
  execution=CASE WHEN o.first_download_at IS NULL AND o.latest_change_seq IS NULL THEN jsonb_set(o.execution,'{dueDate}',to_jsonb(${dueExpression})) ELSE o.execution END
  FROM supplier_dispatch_batch_orders link,suppliers s WHERE link.batch_id=$1 AND o.id=link.order_id AND o.supplier_id=s.id AND s.id=$4 AND o.status='published'`,
 [id,batch.first_download_at,batch.last_download_at,batch.supplier_id]);
}

const labels:Record<string,string>={sku:'SKU',quantity:'采购数量',contractType:'合同类型',material:'材质',style:'款式',specification:'规格',quality:'品质要求',requirements:'生产要求',unit:'采购单位',orderType:'订单类型',follower:'跟单员',laborFee:'工费',versionFee:'版费',sampleFee:'样品费',silverPrice:'银价',stoneWeight:'石头重量',singleSilverWeight:'单个银重',totalSilverWeight:'总银重',goldWeight:'金重',totalGoldWeight:'总金重',fineness:'成色',goldPrice:'金价',chainLossToGold:'连耗折足',supplementFee:'补口费',singleTotalPrice:'单款总价',totalAmount:'合计',notes:'供应商备注'};

export async function applyContractIssue(client:Queryable,order:any,event:SourceEvent,execution:Record<string,string>){
 const snapshot=event.合同快照;
 const quantity=snapshot.下单数量.状态==='有值'?snapshot.下单数量.值:'';
 const previous={...order.execution,quantity:String(order.effective_quantity)};
 const next:Record<string,string>={...execution,quantity};
 for(const [field,label] of Object.entries({...labels,unit:'数量单位'})){
  const source=snapshot[label as keyof typeof snapshot];
  if(source&&typeof source==='object'&&'状态' in source&&['未填写','不提供'].includes(source.状态))next[field]=previous[field]??'';
 }
 const changes=Object.entries(labels).flatMap(([field,label])=>{
  const before=String(previous[field]??'');
  const after=next[field]??'';
  if(before===after||field==='quantity'&&new Decimal(before).eq(after))return [];
  return [{label,before,after}];
 });
 const images=(source:typeof snapshot)=>source.附件清单.map(file=>[file.分类,file.内容摘要]);
 if(JSON.stringify(images(snapshot))!==JSON.stringify(images(order.source_snapshot)))changes.push({label:'附件',before:'原版',after:'新版'});
 if(!changes.length)return false;
 const inserted=await client.query(`INSERT INTO contract_notices(id,order_id,supplier_id,seq,issue_id,changes,issued_at)
  VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,[randomUUID(),order.id,order.supplier_id,event.同步序号,snapshot.最近相关导出批次,JSON.stringify(changes),event.事件发生时间]);
 if(!inserted.rowCount)return false;
 delete next.quantity;
 await client.query(`UPDATE orders SET execution=execution || $2::jsonb,effective_quantity=$3,latest_change_seq=$4,
  pending_ack_count=pending_ack_count+1,source_details_accepted_seq=$4,source_conflict=false,updated_at=now() WHERE id=$1`,
 [order.id,JSON.stringify({...next,dueDate:''}),quantity,event.同步序号]);
 await adoptCurrentSnapshotImages(client,order.id,snapshot);
 return true;
}

function evidencePath(config:Config,noticeId:string,evidenceId:string,contentType:string){
 const ext=contentType==='image/png'?'png':contentType==='image/webp'?'webp':'jpg';
 const relative=path.join('contract-notices',noticeId,`${evidenceId}.${ext}`);
 const root=path.resolve(config.attachmentDir),absolute=path.resolve(root,relative);
 if(!absolute.startsWith(root+path.sep))fail(400,'聊天记录图片保存位置无效');
 return {relative,absolute};
}

function purchaserNoticeScope(user:User){
 if(user.role==='buyer')return orderVisibilityFilter(user,'o','s',false);
 if(user.is_buyer)return {clause:'s.buyer_id=$1',params:[user.id]};
 fail(403,'此操作需要采购员本人办理');
}

export async function registerContractNotices(app:FastifyInstance,db:Database,config:Config){
 app.get('/api/contract-notices',async request=>{
  const user=requireUser(request);
  const scope=orderVisibilityFilter(user,'o','s',false);
  const query=parseListQuery(request.query,50);
  const {sort}=request.query as {sort?:string};
  const ordering=sort==='issued_asc'?'n.issued_at ASC':sort==='issued_desc'?'n.issued_at DESC':'n.confirmed_at IS NULL DESC,n.issued_at DESC';
  const status=query.status==='待确认'?' AND n.confirmed_at IS NULL':query.status==='已确认'?' AND n.confirmed_at IS NOT NULL':'';
  const values=[...scope.params,`%${query.q}%`];
  const where=`FROM contract_notices n JOIN orders o ON o.id=n.order_id AND o.supplier_id=n.supplier_id JOIN suppliers s ON s.id=o.supplier_id
   WHERE (${scope.clause}) AND (o.purchase_no ILIKE $${values.length} OR o.execution->>'sku' ILIKE $${values.length})${status}`;
  const counts=(await db.query(`SELECT count(*)::int AS total,count(*) FILTER(WHERE n.confirmed_at IS NULL)::int AS pending ${where}`,values)).rows[0];
  const evidenceSelect=`COALESCE((
   SELECT json_agg(json_build_object('id',e.id,'fileName',e.file_name,'contentType',e.content_type,'uploadedAt',e.uploaded_at,'uploadedBy',au.display_name)
    ORDER BY e.uploaded_at,e.id)
   FROM contract_notice_evidence e JOIN app_users au ON au.id=e.uploaded_by WHERE e.notice_id=n.id
  ),'[]'::json)`;
  const items=(await db.query(`SELECT n.id,n.order_id AS "orderId",o.purchase_no AS "purchaseNo",o.execution->>'sku' AS sku,s.name AS supplier,n.changes,
   n.issued_at AS "issuedAt",n.buyer_confirmed_at AS "buyerConfirmedAt",
   (SELECT display_name FROM app_users WHERE id=n.buyer_confirmed_by) AS "buyerConfirmedBy",
   n.notified_at AS "notifiedAt",n.confirmed_at AS "confirmedAt",
   (SELECT display_name FROM app_users WHERE id=n.notified_by) AS "notifiedBy",
   (SELECT display_name FROM app_users WHERE id=n.confirmed_by) AS "confirmedBy",n.confirmation_method AS "confirmationMethod",
   ${evidenceSelect} AS evidence,
   COALESCE($${values.length+3}::boolean AND s.buyer_id=$${values.length+4},false) AS "canManageConfirmation",
   EXTRACT(epoch FROM (n.confirmed_at-n.issued_at))::bigint AS seconds ${where}
   ORDER BY ${ordering},n.seq DESC,n.id LIMIT $${values.length+1} OFFSET $${values.length+2}`,
   [...values,query.limit,query.offset,user.role==='buyer'||!!user.is_buyer,user.id])).rows;
  return {...counts,items,page:query.page,pageSize:query.limit};
 });
 const confirmAndNotify=(request:FastifyRequest<{Params:{id:string}}>)=>db.transaction(async client=>{
  const user=await requireCurrentActor(client,request,['buyer','admin','superadmin']);
  const scope=purchaserNoticeScope(user);
  const notice=(await client.query(`SELECT n.* FROM contract_notices n JOIN orders o ON o.id=n.order_id AND n.supplier_id=o.supplier_id
   JOIN suppliers s ON s.id=o.supplier_id WHERE (${scope.clause}) AND n.id=$${scope.params.length+1} FOR UPDATE OF o,n`,[...scope.params,request.params.id])).rows[0];
  if(!notice)fail(404,'变更记录不存在或无权办理');
  if(notice.notified_at)return {ok:true};
  if(notice.confirmed_at)fail(409,'供应商已确认变更，请刷新列表');
  await client.query(`UPDATE contract_notices SET (buyer_confirmed_at,buyer_confirmed_by,notified_at,notified_by)=
   (SELECT COALESCE(buyer_confirmed_at,stamp),COALESCE(buyer_confirmed_by,$2),stamp,$2
    FROM (SELECT clock_timestamp() AS stamp) action_time) WHERE id=$1`,[notice.id,user.id]);
  await audit(client,user.id,AUDIT_ACTIONS.CONFIRM_AND_NOTIFY_CONTRACT_NOTICE,notice.order_id,notice.supplier_id,{noticeId:notice.id});
  return {ok:true};
 });
 app.post<{Params:{id:string}}>('/api/contract-notices/:id/purchase-confirm',confirmAndNotify);
 app.post<{Params:{id:string}}>('/api/contract-notices/:id/notify',confirmAndNotify);
 app.post<{Params:{id:string}}>(
  '/api/contract-notices/:id/proxy-confirm',
  {bodyLimit:56*1024*1024},
  async request=>{
   const body=proxyConfirmContractNoticePayloadSchema.parse(request.body);
   const files: string[]=[];
   try{
    const result=await db.transaction(async client=>{
     const user=await requireCurrentActor(client,request,['buyer','admin','superadmin']);
     const scope=purchaserNoticeScope(user);
     const notice=(await client.query(`SELECT n.* FROM contract_notices n JOIN orders o ON o.id=n.order_id AND n.supplier_id=o.supplier_id
      JOIN suppliers s ON s.id=o.supplier_id WHERE (${scope.clause}) AND n.id=$${scope.params.length+1} FOR UPDATE OF o,n`,[...scope.params,request.params.id])).rows[0];
     if(!notice)fail(404,'变更记录不存在或无权办理');
     if(notice.confirmed_at){
      if(notice.confirmation_method==='buyer_proxy')return {ok:true};
      fail(409,'供应商已自行确认变更，请刷新列表');
     }
     if(!notice.notified_at)fail(409,'请先由采购确认并通知供应商');
     const verified=body.evidence.map(image=>{
      const bytes=Buffer.from(image.dataBase64,'base64');
      if(!bytes.length||bytes.length>MAX_MANUAL_IMAGE_BYTES||bytes.toString('base64')!==image.dataBase64)fail(400,'每张聊天记录图片须在5MB以内');
      if(!hasValidImageMagic(bytes,image.contentType))fail(400,'聊天记录图片内容与格式不匹配，仅支持JPG、PNG、WEBP');
      return {...image,bytes};
     });
     if(verified.reduce((total,image)=>total+image.bytes.length,0)>25*1024*1024)fail(400,'聊天记录图片合计不能超过25MB');
     for(const image of verified){
      const id=randomUUID(),saved=evidencePath(config,notice.id,id,image.contentType);
      await mkdir(path.dirname(saved.absolute),{recursive:true});
      const temporary=`${saved.absolute}.${randomUUID()}.tmp`;
      files.push(temporary,saved.absolute);
      await writeFile(temporary,image.bytes);
      await rename(temporary,saved.absolute);
      await client.query(`INSERT INTO contract_notice_evidence(id,notice_id,file_name,content_type,byte_size,content_digest,storage_path,uploaded_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,notice.id,image.fileName,image.contentType,image.bytes.length,createHash('sha256').update(image.bytes).digest('hex'),saved.relative,user.id]);
     }
     const stamp=(await client.query("UPDATE contract_notices SET confirmed_at=clock_timestamp(),confirmed_by=$2,confirmation_method='buyer_proxy' WHERE id=$1 RETURNING confirmed_at",[notice.id,user.id])).rows[0].confirmed_at;
     await client.query(`UPDATE orders o SET pending_ack_count=pending_ack_count-1,updated_at=now(),
      execution=CASE WHEN latest_change_seq=$3 THEN jsonb_set(execution,'{dueDate}',to_jsonb(${dueExpression})) ELSE execution END
      FROM suppliers s WHERE o.id=$1 AND o.supplier_id=s.id`,[notice.order_id,stamp,notice.seq]);
     await audit(client,user.id,AUDIT_ACTIONS.PROXY_CONFIRM_CONTRACT_NOTICE,notice.order_id,notice.supplier_id,{noticeId:notice.id,evidenceCount:verified.length});
     return {ok:true};
    });
    return result;
   }catch(error){
    await Promise.all(files.map(file=>rm(file,{force:true}).catch(()=>{})));
    throw error;
   }
  }
 );
 app.get<{Params:{id:string;evidenceId:string}}>('/api/contract-notices/:id/evidence/:evidenceId',async(request,reply)=>{
  const item=await db.transaction(async client=>{
   const user=await requireCurrentActor(client,request,['buyer','admin','superadmin','supplier']);
   const scope=orderVisibilityFilter(user,'o','s',false);
   return (await client.query(`SELECT e.file_name,e.content_type,e.byte_size,e.content_digest,e.storage_path
    FROM contract_notice_evidence e JOIN contract_notices n ON n.id=e.notice_id
    JOIN orders o ON o.id=n.order_id AND n.supplier_id=o.supplier_id JOIN suppliers s ON s.id=o.supplier_id
    WHERE (${scope.clause}) AND n.id=$${scope.params.length+1} AND e.id=$${scope.params.length+2}`,[...scope.params,request.params.id,request.params.evidenceId])).rows[0];
  });
  if(!item)fail(404,'聊天记录图片不存在或无权查看');
  const saved=evidencePath(config,request.params.id,request.params.evidenceId,item.content_type);
  if(saved.relative!==item.storage_path)fail(404,'聊天记录图片不存在或无权查看');
  let content:Buffer;
  try{content=await readFile(saved.absolute);}catch{fail(404,'聊天记录图片暂不可读取');}
  if(content.length!==item.byte_size||createHash('sha256').update(content).digest('hex')!==item.content_digest||!hasValidImageMagic(content,item.content_type))fail(404,'聊天记录图片核验失败');
  reply.header('Content-Type',item.content_type).header('Content-Disposition',`inline; filename*=UTF-8''${encodeURIComponent(item.file_name)}`).header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff');
  return reply.send(content);
 });
 app.post<{Params:{id:string}}>('/api/contract-notices/:id/confirm',async request=>db.transaction(async client=>{
  const user=await requireCurrentActor(client,request,['supplier']);
  const scope=orderVisibilityFilter(user,'o','s',false);
  const notice=(await client.query(`SELECT n.* FROM contract_notices n JOIN orders o ON o.id=n.order_id AND n.supplier_id=o.supplier_id
   JOIN suppliers s ON s.id=o.supplier_id WHERE (${scope.clause}) AND n.id=$${scope.params.length+1} FOR UPDATE OF o,n`,[...scope.params,request.params.id])).rows[0];
  if(!notice)fail(404,'变更记录不存在或无权办理');
  if(notice.confirmation_method==='buyer_proxy')fail(409,'采购已代供应商确认变更，请刷新列表');
  if(!notice.confirmed_at){
   if(!notice.notified_at)fail(409,'请等待采购确认并通知供应商');
   const stamp=(await client.query("UPDATE contract_notices SET confirmed_at=clock_timestamp(),confirmed_by=$2,confirmation_method='supplier' WHERE id=$1 RETURNING confirmed_at",[notice.id,user.id])).rows[0].confirmed_at;
   await client.query(`UPDATE orders o SET pending_ack_count=pending_ack_count-1,updated_at=now(),
    execution=CASE WHEN latest_change_seq=$3 THEN jsonb_set(execution,'{dueDate}',to_jsonb(${dueExpression})) ELSE execution END
    FROM suppliers s WHERE o.id=$1 AND o.supplier_id=s.id`,[notice.order_id,stamp,notice.seq]);
   await audit(client,user.id,AUDIT_ACTIONS.CONFIRM_SUPPLIER_CONTRACT_NOTICE,notice.order_id,notice.supplier_id,{noticeId:notice.id});
  }
  return {ok:true};
 }));
}
