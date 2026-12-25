import {useMemo,useState,type FormEvent} from 'react';
import {CalendarCheck} from 'lucide-react';
import {api,ApiError,type Order} from './api';
import {Feedback,Modal} from './common';
import {DateField} from './components/DateField';

export function DeliveryProgressModal({
 orders,
 onClose,
 onUpdated
}:{
 orders:Order[];
 onClose:()=>void;
 onUpdated:()=>void;
}){
 const single=orders.length===1?orders[0]:null;
 const [promisedShipDate,setPromisedShipDate]=useState(single?.promisedShipDate??'');
 const [progressNote,setProgressNote]=useState(single?.progressNote??'');
 const [delayReason,setDelayReason]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [reqId,setReqId]=useState('');

 const requiresDelayReason=useMemo(()=>{
  const next=promisedShipDate.trim();
  if(!next)return false;
  return orders.some(o=>{
   const prev=o.promisedShipDate??'';
   const due=o.dueDate??'';
   return (Boolean(prev)&&next>prev)||(Boolean(due)&&next>due);
  });
 },[orders,promisedShipDate]);

 async function submit(e:FormEvent){
  e.preventDefault();
  if(busy)return;
  setError('');setReqId('');
  const dateVal=promisedShipDate.trim();
  const noteVal=progressNote.trim();
  if(!dateVal&&!noteVal&&single===null){
   setError('请至少填写预计出货日或进度备注');return;
  }
  if(requiresDelayReason&&!delayReason.trim()){
   setError('预计出货日晚于最晚交期或较上次承诺延后，请填写延期原因');return;
  }
  setBusy(true);
  try{
   await api('/orders/batch-progress','POST',{
    orderIds:orders.map(o=>o.id),
    ...(dateVal!==''||single?{promisedShipDate:dateVal}:{}),
    ...(noteVal!==''||single?{progressNote:noteVal}:{}),
    ...(delayReason.trim()?{delayReason:delayReason.trim()}:{})
   });
   onUpdated();
  }catch(err){
   setError((err as Error).message);
   setReqId(err instanceof ApiError?err.requestId:'');
  }finally{setBusy(false);}
 }

 return <Modal title={single?`回复预计出货日 · ${single.sku||single.number}`:`批量回复预计出货日（${orders.length} 笔）`} onClose={onClose} footer={
  <div className="panel-actions">
   <button type="button" className="button" onClick={onClose} disabled={busy}>取消</button>
   <button type="submit" form="delivery-progress-form" className="button primary" disabled={busy}><CalendarCheck size={16}/>{busy?'保存中…':'保存交期进度'}</button>
  </div>
 }>
  <form id="delivery-progress-form" className="form-stack" onSubmit={submit}>
   <Feedback error={error} requestId={reqId}/>
   {single&&<div className="inset" style={{fontSize:13}}>
    <div>采购单号：<strong className="mono">{single.purchaseNo||single.number}</strong> · SKU：<strong>{single.sku}</strong></div>
    <div style={{marginTop:4}}>最晚交期：<strong>{single.dueDate||'未填写'}</strong>{single.firstPromisedShipDate?` · 首次承诺出货日：${single.firstPromisedShipDate}`:''}</div>
   </div>}
   {!single&&<p className="hint">将同时更新已选的 <strong>{orders.length}</strong> 笔未发齐订单。留空的字段不会覆盖原有内容。</p>}
   <label>预计出货日（首次填写将保留作为原始承诺记录）
    <DateField label="预计出货日" value={promisedShipDate} onChange={setPromisedShipDate}/>
   </label>
   {requiresDelayReason&&<label style={{color:'var(--warning)'}}>延期原因（必填：预计出货日晚于最晚交期或较原承诺延后）
    <textarea rows={2} value={delayReason} maxLength={500} required placeholder="请简述延期原因，便于采购及时知晓和协调" onChange={e=>setDelayReason(e.target.value)}/>
   </label>}
   <label>进度备注（选填，不限格式）
    <textarea rows={3} value={progressNote} maxLength={500} placeholder="如：首批 50 件周三先发，尾数周五出货" onChange={e=>setProgressNote(e.target.value)}/>
   </label>
  </form>
 </Modal>;
}
