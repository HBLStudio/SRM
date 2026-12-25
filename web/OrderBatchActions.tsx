import {useState} from 'react';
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
 if(!source)return {order,reason:order.orderSource==='manual'?'采购自建订单没有尚达 PCM 来源版本':'暂无待采用的来源资料'};
 return {order,reason:(typeOnly?source.typeOnly:source.all).join('；'),sequence:source.sequence};
}

export function OrderBatchActions({kind,orders,onClose,onCompleted}:{kind:OrderBatchKind;orders:WorkflowOrder[];onClose:()=>void;onCompleted:(completed:string[])=>void}){
 const [typeOnly,setTypeOnly]=useState(false);
 const [urgent,setUrgent]=useState<string[]>([]);
 const [outcomes,setOutcomes]=useState<Outcome[]|null>(null);
 const [dispatchFiles,setDispatchFiles]=useState<Array<{id:string;batchNo:string;supplierName:string;category:string;orderCount:number;fileName:string}>>([]);
 const [busy,setBusy]=useState(false);
 const [progress,setProgress]=useState(0);
 const entries=orders.map(order=>prepare(order,kind,typeOnly));
 const ready=entries.filter(entry=>!entry.reason);
 const title=kind==='adopt'?'批量采用来源资料':'批量下发给供应商';
 const completed=outcomes?.filter(outcome=>outcome.state==='success').length??0;
 const results=new Map(outcomes?.map(outcome=>[outcome.id,outcome]));

 async function confirm(){
  if(busy||outcomes||!ready.length)return;
  setBusy(true);
  if(kind==='publish'){
   try{
    const res=await api<{
     ok:boolean;
     publishedCount:number;
     outcomes:Outcome[];
     dispatchBatches:Array<{id:string;batchNo:string;supplierName:string;category:string;orderCount:number;fileName:string}>;
    }>('/orders/publish-batch','POST',{
     items:ready.map(({order,sequence})=>({
      id:order.id,
      urgent:urgent.includes(order.id),
      ...(order.purchaseNo?{expectedPurchaseNo:order.purchaseNo}:{}),
      ...(sequence!==undefined?{expectedSourceSequence:sequence}:{})
     }))
    });
    const next=res.outcomes??[];
    setDispatchFiles(res.dispatchBatches??[]);
    setProgress(next.length);
    setOutcomes(next);
    setBusy(false);
    onCompleted(next.filter(outcome=>outcome.state==='success').map(outcome=>outcome.id));
   }catch(error){
    const msg=error instanceof Error?error.message:'批量下发失败，请刷新订单后核对';
    const next:Outcome[]=ready.map(entry=>({id:entry.order.id,state:'failed',reason:error instanceof ApiError&&error.status===401?'登录会话失效，本笔未办理':msg}));
    setOutcomes(next);
    setBusy(false);
    onCompleted([]);
   }
   return;
  }
  const next:Outcome[]=[];
  for(const {order,sequence} of ready){
   const path=`/orders/${encodeURIComponent(order.id)}`;
   try{
    await api(`${path}/adopt-source-details`,'POST',{sequence,scope:typeOnly?'type-only':'all'});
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

 return <Modal title={title} onClose={onClose} busy={busy} className={`order-batch-modal${entries.length>5?' has-long-list':''}`} footer={<>
  <button type="button" className="button" disabled={busy} onClick={onClose} data-dialog-safe-focus>{outcomes||!ready.length?'关闭':'取消'}</button>
  {!outcomes&&<button type="button" className="button primary" disabled={busy||!ready.length} onClick={()=>void confirm()}>{busy?(kind==='publish'?'正在批量下发并生成附件…':`正在办理 ${progress}/${ready.length}`):`确认${kind==='adopt'?'采用':'下发'} ${ready.length} 笔`}</button>}
 </>}>
  {kind==='adopt'&&<fieldset className="order-batch-options" disabled={busy||Boolean(outcomes)}>
   <legend>采用范围</legend>
   <label><input type="radio" name="source-adoption-scope" checked={!typeOnly} onChange={()=>setTypeOnly(false)}/>订单类型与图片</label>
   <label><input type="radio" name="source-adoption-scope" checked={typeOnly} onChange={()=>setTypeOnly(true)}/>仅采用订单类型</label>
  </fieldset>}
  {kind==='adopt'&&typeOnly&&<p className="hint">本次只采用订单类型，图片继续按当前来源直接显示，不由本操作改动。</p>}
  {kind==='publish'&&!outcomes&&<p className="hint">每份 Excel 仅含一个采购单号。已选加急 {urgent.length} 款，备注将换行标红。未勾选的款式正常下发。</p>}
  <p role="status">{outcomes?`成功 ${completed} 笔，未完成 ${outcomes.length-completed} 笔，跳过 ${entries.length-ready.length} 笔${dispatchFiles.length?`，已生成 ${dispatchFiles.length} 份下发 Excel`:''}。`:`已选 ${entries.length} 笔，可办理 ${ready.length} 笔，跳过 ${entries.length-ready.length} 笔。`}</p>
  {dispatchFiles.length>0&&<div className="alert success" style={{margin:'8px 0'}}>
   <strong>本次生成的供应商下发批次附件（{dispatchFiles.length} 份）：</strong>
   <ul style={{margin:'6px 0 0 18px',padding:0}}>
    {dispatchFiles.map(f=><li key={f.id}>{f.fileName}（{f.orderCount} 款）</li>)}
   </ul>
  </div>}
  <ul className="order-batch-entries" aria-label="所选订单">
   {entries.map(({order,reason,sequence})=>{
    const result=results.get(order.id);
    const label=`${order.purchaseNo||'采购单号待填写'} · ${order.sku||'SKU 待填写'}`;
    return <li key={order.id}>
     <strong>{label}</strong>
     <small>{order.supplierName}{kind==='adopt'&&sequence?` · 来源第 ${sequence} 版${order.sourceAdoption?.orderType?` · ${order.sourceAdoption.orderType}`:''}`:''}</small>
     {kind==='publish'&&!reason&&!outcomes?<label><input type="checkbox" aria-label={`${label} 加急`} checked={urgent.includes(order.id)} disabled={busy} onChange={event=>setUrgent(event.target.checked?[...urgent,order.id]:urgent.filter(id=>id!==order.id))}/> 加急</label>:<span>{result?.state==='success'?'已办理':result?.reason??(reason?`跳过 · ${reason}`:'可办理')}</span>}
    </li>;
   })}
  </ul>
 </Modal>;
}
