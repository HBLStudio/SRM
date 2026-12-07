import {useState} from 'react';
import {Link} from 'react-router-dom';
import {api,ApiError,type Order,type OrderWorkflow} from './api';
import {Modal} from './common';

export type OrderBatchKind='adopt'|'publish';
export type WorkflowOrder=Order&OrderWorkflow;
type Entry={order:WorkflowOrder;reason:string;sequence?:number};
type Outcome={id:string;state:'success'|'failed';reason?:string};

function prepare(order:WorkflowOrder,kind:OrderBatchKind,typeOnly:boolean):Entry{
 if(order.canManage===false)return {order,reason:'当前账号没有办理权限'};
 if(kind==='publish'){
  const reason=order.status!=='review'?'订单已下发':[
   ...(!order.purchaseNo?['请先填写或批量回填采购单号']:[]),...(order.publishBlockers??[]),
  ].join('；');
  return {order,reason,sequence:order.sourceSequence};
 }
 const source=order.sourceAdoption;
 if(!source)return {order,reason:order.orderSource==='manual'?'采购自建订单没有尚达 PCM 来源版本':'暂无待采纳的来源资料'};
 return {order,reason:(typeOnly?source.typeOnly:source.all).join('；'),sequence:source.sequence};
}

export function OrderBatchActions({kind,orders,onClose,onCompleted}:{kind:OrderBatchKind;orders:WorkflowOrder[];onClose:()=>void;onCompleted:(completed:string[])=>void}){
 const [typeOnly,setTypeOnly]=useState(false);
 const [outcomes,setOutcomes]=useState<Outcome[]|null>(null);
 const [busy,setBusy]=useState(false);
 const [progress,setProgress]=useState(0);
 const entries=orders.map(order=>prepare(order,kind,typeOnly));
 const ready=entries.filter(entry=>!entry.reason);
 const title=kind==='adopt'?'批量采纳来源资料':'批量下发给供应商';
 const completed=outcomes?.filter(outcome=>outcome.state==='success').length??0;
 const results=new Map(outcomes?.map(outcome=>[outcome.id,outcome]));

 async function confirm(){
  if(busy||outcomes||!ready.length)return;
  setBusy(true);
  const next:Outcome[]=[];
  for(const {order,sequence} of ready){
   const path=`/orders/${encodeURIComponent(order.id)}`;
   try{
    if(kind==='adopt')await api(`${path}/adopt-source-details`,'POST',{sequence,scope:typeOnly?'type-only':'all'});
    else await api(`${path}/publish`,'POST',{expectedPurchaseNo:order.purchaseNo,expectedSourceSequence:sequence});
    next.push({id:order.id,state:'success'});
   }catch(error){
    next.push({id:order.id,state:'failed',reason:error instanceof Error?error.message:'办理失败，请刷新订单后核对'});
    if(error instanceof ApiError&&error.status===401){
     const remaining=ready.slice(next.length);
     next.push(...remaining.map(entry=>({id:entry.order.id,state:'failed' as const,reason:'登录会话失效，本笔未办理'})));
     break;
    }
   }
   setProgress(next.length);
  }
  setOutcomes(next);
  setBusy(false);
  onCompleted(next.filter(outcome=>outcome.state==='success').map(outcome=>outcome.id));
 }

 return <Modal title={title} onClose={onClose} busy={busy} className="order-batch-modal" footer={<>
  <button type="button" className="button" disabled={busy} onClick={onClose} data-dialog-safe-focus>{outcomes||!ready.length?'关闭':'取消'}</button>
  {!outcomes&&<button type="button" className="button primary" disabled={busy||!ready.length} onClick={()=>void confirm()}>{busy?`正在办理 ${progress}/${ready.length}`:`确认${kind==='adopt'?'采纳':'下发'} ${ready.length} 笔`}</button>}
 </>}>
  {kind==='adopt'&&<fieldset className="order-batch-options" disabled={busy||Boolean(outcomes)}>
   <legend>采纳范围</legend>
   <label><input type="radio" name="source-adoption-scope" checked={!typeOnly} onChange={()=>setTypeOnly(false)}/>订单类型与图片</label>
   <label><input type="radio" name="source-adoption-scope" checked={typeOnly} onChange={()=>setTypeOnly(true)}/>仅采纳订单类型</label>
  </fieldset>}
  {kind==='adopt'&&typeOnly&&<p className="hint">图片继续待核对，缺少的外发资料仍需由尚达 PCM 补齐。</p>}
  {kind==='publish'&&!outcomes&&<p className="hint">下发使用每笔已填写的采购单号。下发后，对应供应商即可查看订单。</p>}
  <p role="status">{outcomes?`成功 ${completed} 笔，未完成 ${outcomes.length-completed} 笔，跳过 ${entries.length-ready.length} 笔。`:`已选 ${entries.length} 笔，可办理 ${ready.length} 笔，跳过 ${entries.length-ready.length} 笔。`}</p>
  <ul className="order-batch-entries" aria-label="所选订单">
   {entries.map(({order,reason,sequence})=>{
    const result=results.get(order.id);
    const label=`${order.purchaseNo||'采购单号待填写'} · ${order.sku||'SKU 待填写'}`;
    return <li key={order.id}>
     <strong>{busy?label:<Link className="inline-link" to={`/orders/${order.id}#${kind==='adopt'?'order-source-adoption':'order-details'}`} target="_blank" rel="noopener">{label}</Link>}</strong>
     <small>{order.supplierName}{kind==='adopt'&&sequence?` · 来源第 ${sequence} 版${order.sourceAdoption?.orderType?` · ${order.sourceAdoption.orderType}`:''}`:''}</small>
     <span>{result?.state==='success'?'已办理':result?.reason??(reason?`跳过 · ${reason}`:'可办理')}</span>
    </li>;
   })}
  </ul>
 </Modal>;
}
