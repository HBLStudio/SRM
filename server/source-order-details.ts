import type {Queryable} from './db.js';
import {fail} from './auth.js';
import {attachmentKey,digest,fieldText,loadVerifiedAttachmentKeys,pictureSlots,type Snapshot} from './integration.js';

export const legacyFinalCategories=['CAD','LOGO','包装'];

const activeImage=`oa.order_id=o.id AND oa.adopted AND oa.status='verified' AND oa.content_type LIKE 'image/%' AND oa.actual_digest=oa.expected_digest AND oa.storage_path IS NOT NULL`;
const imageDatum=`json_build_object('id',oa.id,'attachment_id',oa.attachment_id,'file_name',oa.file_name)`;
export const PRODUCT_IMAGE_SQL=`(SELECT ${imageDatum} FROM order_attachments oa WHERE ${activeImage} AND oa.category='产品' ORDER BY oa.source_import,oa.display_order,oa.created_at DESC,oa.id LIMIT 1) AS product_image`;
export const FINAL_IMAGE_SQL=`(SELECT ${imageDatum} FROM order_attachments oa WHERE ${activeImage} AND oa.category IN ('最终确认','CAD','LOGO','包装') ORDER BY (oa.category='最终确认') DESC,oa.source_import,oa.display_order,oa.created_at DESC,oa.id LIMIT 1) AS final_confirm_image`;
export const HAS_PRODUCT_IMAGE_SQL=`EXISTS (SELECT 1 FROM order_attachments oa WHERE ${activeImage} AND oa.category='产品')`;
export const HAS_FINAL_IMAGE_SQL=`EXISTS (SELECT 1 FROM order_attachments oa WHERE ${activeImage} AND oa.category IN ('最终确认','CAD','LOGO','包装'))`;

export function attachmentUrl(orderId:string,row:{id:string;attachment_id:string},candidate=false){
 return `/api/orders/${encodeURIComponent(orderId)}/attachments/${encodeURIComponent(row.attachment_id)}?ref=${encodeURIComponent(row.id)}${candidate?'&candidate=1':''}`;
}

export function sourcePictureGroups(snapshot:Snapshot){
 return pictureSlots.map(([label,category])=>{
  const categories=category==='最终确认'&&!snapshot.图片栏状态?[category,...legacyFinalCategories]:[category];
  const files=snapshot.附件清单.filter(a=>categories.includes(a.分类)&&a.实际类型.startsWith('image/'));
  const state=snapshot.图片栏状态?.[label]??(snapshot.附件资料状态==='待补'?'待补':files.length?'有值':'未填写');
  return {label,category,files,state};
 });
}

type SourceReviewOrder={id:string;source_seq:string;source_details_accepted_seq:string;source_snapshot:Snapshot;execution:Record<string,unknown>;source_conflict:boolean;warnings:string[]};

function otherSourceContent(snapshot:Snapshot){
 const {订单类型,图片栏状态,附件清单,附件资料状态,供应商永久编号,供应商名称,采购员飞书统一身份,采购员姓名,来源更新时间,最近相关导出批次,来源核对警告,...rest}=snapshot;
 const pictureKeys=new Set(sourcePictureGroups(snapshot).flatMap(group=>group.files));
 return {...rest,附件清单:附件清单.filter(item=>!pictureKeys.has(item))};
}

export async function adoptSourceDetails(c:Queryable,order:SourceReviewOrder){
 const snapshot=order.source_snapshot;
 const groups=sourcePictureGroups(snapshot);
 const verified=await loadVerifiedAttachmentKeys(c,order.id);
 if(groups.some(group=>group.state==='待补'||group.files.some(a=>!verified.has(attachmentKey(a.附件编号,a.资料版本,a.分类,a.内容摘要))))){
  fail(409,'来源图片还有待补或未校验的文件，暂不能采纳');
 }
 const previousType=typeof order.execution.orderType==='string'?order.execution.orderType:'';
 const type=snapshot.订单类型.状态==='已清空'?'':fieldText(snapshot.订单类型)||previousType;
 for(const group of groups){
  if(group.state!=='有值'&&group.state!=='已清空')continue;
  const categories=group.category==='最终确认'?[group.category,...legacyFinalCategories]:[group.category];
  await c.query(`UPDATE order_attachments SET adopted=false
   WHERE order_id=$1 AND adopted AND (category=$2 OR (source_import AND category=ANY($3)))`,[order.id,group.category,categories]);
  for(const [position,a] of group.files.entries()){
   await c.query(`UPDATE order_attachments SET adopted=true,display_order=$6
    WHERE order_id=$1 AND attachment_id=$2 AND version=$3 AND category=$4 AND actual_digest=$5 AND status='verified'`,
   [order.id,a.附件编号,a.资料版本,a.分类,a.内容摘要,position]);
  }
 }
 if(Number(order.source_details_accepted_seq)===0){
  const pictured=new Set(groups.flatMap(group=>group.files));
  for(const a of snapshot.附件清单.filter(item=>!pictured.has(item))){
   if(!verified.has(attachmentKey(a.附件编号,a.资料版本,a.分类,a.内容摘要)))fail(409,'来源附件尚未校验，暂不能采纳首版资料');
   await c.query(`UPDATE order_attachments SET adopted=true WHERE order_id=$1 AND attachment_id=$2 AND version=$3 AND category=$4`,[order.id,a.附件编号,a.资料版本,a.分类]);
  }
 }
 const baseline=(await c.query<{snapshot:Snapshot}>(`SELECT v.snapshot FROM orders o JOIN source_versions v ON v.contract_id=o.source_id
  WHERE o.id=$1 ORDER BY (v.received_at=o.created_at) DESC,v.received_at,v.seq LIMIT 1`,[order.id])).rows[0];
 const otherDifferences=order.source_conflict&&(!baseline||digest(otherSourceContent(snapshot))!==digest(otherSourceContent(baseline.snapshot)));
 const conflict=otherDifferences||order.warnings.includes('来源同步序号存在缺口');
 await c.query(`UPDATE orders SET execution=$2,source_details_accepted_seq=$3,source_conflict=$4,updated_at=now() WHERE id=$1`,
  [order.id,JSON.stringify({...order.execution,orderType:type}),order.source_seq,conflict]);
 return {previousType,type};
}
