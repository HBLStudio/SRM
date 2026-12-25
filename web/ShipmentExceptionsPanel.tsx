import {useMemo,useRef,useState,type FormEvent} from 'react';
import {CheckCircle2,Search,X,XCircle} from 'lucide-react';
import {
 api,ApiError,qty,
 type ShipmentExceptionRecord
} from './api';
import {Badge,Empty,ErrorBox,Feedback,Loading,Modal,invalidateResource,useResource} from './common';
import {BusinessImage} from './OrderImagePreview';
import {SHORTAGE_CLOSE_MAX_QUANTITY} from '../shared/contracts';

export type ShortageEligibleItem={
 id:string;
 number:string;
 sku:string;
 unit:string;
 supplierName:string;
 effectiveQuantity:string;
 shippedQuantity:string;
 shortageQuantity:string;
 productImageUrl:string|null;
};

type ShortageEligibleResponse={
 maxShortage:number;
 items:ShortageEligibleItem[];
};

function makeKey(prefix:string){
 try{if(typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function')return `${prefix}-${crypto.randomUUID()}`;}catch{}
 return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}`;
}

export function exceptionKindLabel(kind:ShipmentExceptionRecord['kind']){
 return kind==='over_shipment'?'超发审批':'短缺结单';
}

export function exceptionStatusMeta(status:ShipmentExceptionRecord['status']):{label:string;tone:'amber'|'green'|'danger'}{
 if(status==='approved')return {label:'已批准',tone:'green'};
 if(status==='rejected')return {label:'已驳回',tone:'danger'};
 return {label:'待采购审批',tone:'amber'};
}

export function ReviewExceptionModal({
 item,
 initialDecision,
 onClose,
 onDone
}:{
 item:ShipmentExceptionRecord;
 initialDecision:'approve'|'reject';
 onClose:()=>void;
 onDone:(message:string)=>void;
}){
 const [decision,setDecision]=useState<'approve'|'reject'>(initialDecision);
 const [reviewNote,setReviewNote]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [reqId,setReqId]=useState('');

 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(busy)return;
  if(decision==='reject'&&!reviewNote.trim()){
   setError('驳回申请时请填写说明原因');
   return;
  }
  setBusy(true);setError('');setReqId('');
  try{
   const res=await api<{ok:true;status:'approved'|'rejected';shipmentNo?:string;shortClosedQuantity?:string}>(
    `/shipment-exceptions/${encodeURIComponent(item.id)}/review`,
    'POST',
    {decision,reviewNote:reviewNote.trim()}
   );
   invalidateResource('/shipment-exceptions','/shipments','/shipments/open-orders','/orders');
   if(res.status==='approved'){
    onDone(item.kind==='over_shipment'
     ?`已批准 SKU ${item.sku} 的超发申请，并正式写入送货单 ${res.shipmentNo??''}`
     :`已批准 SKU ${item.sku} 的短缺结单（短缺 ${qty(res.shortClosedQuantity??item.shortageQuantity)} ${item.unit}）`);
   }else{
    onDone(`已驳回 SKU ${item.sku} 的${exceptionKindLabel(item.kind)}申请`);
   }
  }catch(err){
   setError((err as Error).message);
   setReqId(err instanceof ApiError?err.requestId:'');
  }finally{
   setBusy(false);
  }
 }

 return <Modal
  title={`${decision==='approve'?'批准':'驳回'} SKU ${exceptionKindLabel(item.kind)}申请`}
  onClose={onClose}
  busy={busy}
  position="center"
  className="se-action-dialog"
  footer={<div className="panel-actions">
   <button type="button" className="button" disabled={busy} onClick={onClose}>取消</button>
   <button type="submit" form="exception-review" className={decision==='approve'?'button primary':'button caution'} disabled={busy}>
    {busy?'提交中…':decision==='approve'?'确认批准':'确认驳回'}
   </button>
  </div>}
 >
  <form id="exception-review" className="form-stack" onSubmit={submit} inert={busy}>
   <div className="inset se-review-summary">
    <div className="se-review-identity"><span><strong>SKU：</strong><span className="mono">{item.sku||'—'}</span></span><span>采购单号：<span className="mono">{item.orderNumber||'—'}</span></span></div>
    <div className="se-review-identity"><span><strong>供应商：</strong>{item.supplierName||'—'}</span><span>申请人：{item.actorName||'—'}</span></div>
    {item.kind==='over_shipment'
     ?<div><strong>本次申请数量：</strong>{qty(item.requestedQuantity)} {item.unit}（预计超发 <strong className="se-over-text">+{qty(item.overQuantity)} {item.unit}</strong>，发货日期 {item.shippedOn||'—'}）</div>
     :<div><strong>申请短缺结单数量：</strong><strong className="se-short-text">{qty(item.shortageQuantity)} {item.unit}</strong>（采购 {qty(item.orderEffectiveQuantity)} / 已发 {qty(item.orderShippedQuantity)}）</div>}
    <div><strong>供应商原因：</strong>{item.reason}</div>
    {item.note&&<div><strong>明细备注：</strong>{item.note}</div>}
   </div>

   <div className="se-decision-toggle" role="radiogroup" aria-label="审批结果">
    <label className={'button'+(decision==='approve'?' primary':'')}>
     <input className="visually-hidden" type="radio" name="decision" value="approve" checked={decision==='approve'} onChange={()=>{setDecision('approve');setError('');}}/>
     <CheckCircle2 size={15} aria-hidden="true"/>批准申请
    </label>
    <label className={'button'+(decision==='reject'?' caution':'')}>
     <input className="visually-hidden" type="radio" name="decision" value="reject" checked={decision==='reject'} onChange={()=>{setDecision('reject');setError('');}}/>
     <XCircle size={15} aria-hidden="true"/>驳回申请
    </label>
   </div>

   <div className={`alert ${decision==='approve'?'warning':'info'}`} style={{margin:0}}>
    {decision==='approve'
     ?(item.kind==='over_shipment'
      ?'批准后系统将立即为该 SKU 生成正式发货记录，并同步增加已发数量与显示超发标记。'
      :'批准后该 SKU 将按当前实际短缺数量（≤3件）正式短缺结单，剩余待发清零且不再计入逾期，其他 SKU 不受影响。')
     :'驳回后该申请不会写入正式发货记录或结单，供应商可核对后重新提交。'}
   </div>

   <label>
    {decision==='reject'?'驳回说明（必填）':'审批备注（选填）'}
    <textarea
     rows={3}
     maxLength={1000}
     required={decision==='reject'}
     value={reviewNote}
     placeholder={decision==='reject'?'请说明驳回原因，便于供应商核对处理':'选填：补充审批说明'}
     onChange={e=>setReviewNote(e.target.value)}
    />
   </label>

   <Feedback error={error} requestId={reqId}/>

  </form>
 </Modal>;
}

export function ShortageCloseModal({
 fixedOrder,
 batchId,
 onClose,
 onSubmitted
}:{
 fixedOrder?:ShortageEligibleItem|null;
 batchId?:string;
 onClose:()=>void;
 onSubmitted:(message:string)=>void;
}){
 const eligibleRes=useResource<ShortageEligibleResponse>(fixedOrder?null:'/shipment-exceptions/shortage-eligible',{cache:false});
 const batch=useResource<{orders:{id:string}[]}>(batchId?`/dispatch-batches/${encodeURIComponent(batchId)}`:null,{cache:false});
 const orderIds=new Set(batch.data?.orders.map(order=>order.id));
 const items=fixedOrder?[fixedOrder]:(eligibleRes.data?.items??[]).filter(item=>!batchId||orderIds.has(item.id));
 const [search,setSearch]=useState('');
 const [selectedId,setSelectedId]=useState<string>(fixedOrder?.id??'');
 const [reason,setReason]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [reqId,setReqId]=useState('');
 const requestKeyRef=useRef(makeKey('short-close'));

 const filtered=useMemo(()=>{
  const tokens=search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if(!tokens.length)return items;
  return items.filter(it=>tokens.every(t=>`${it.number} ${it.sku} ${it.supplierName}`.toLowerCase().includes(t)));
 },[items,search]);

 const selected=useMemo(()=>items.find(it=>it.id===selectedId)??(fixedOrder??null),[items,selectedId,fixedOrder]);

 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(busy)return;
  if(!selected){setError('请先选择需要申请短缺结单的 SKU');return;}
  if(!reason.trim()){setError('请填写短缺结单原因');return;}
  setBusy(true);setError('');setReqId('');
  try{
   await api('/shipment-exceptions/shortage-close','POST',{
    orderId:selected.id,
    reason:reason.trim(),
    requestKey:requestKeyRef.current
   });
   invalidateResource('/shipment-exceptions','/shipments/open-orders','/orders');
   onSubmitted(`已提交 SKU ${selected.sku}（短缺 ${qty(selected.shortageQuantity)} ${selected.unit}）的短缺结单申请，请等待采购员审批`);
  }catch(err){
   setError((err as Error).message);
   setReqId(err instanceof ApiError?err.requestId:'');
  }finally{
   setBusy(false);
  }
 }

 return <Modal title="申请 SKU 短缺结单（短缺 ≤ 3 件）" onClose={onClose} busy={busy} position="center" className="se-action-dialog"
  footer={<>
   {selected&&<div className="se-chosen" role="status"><strong>{selected.number} · {selected.sku}</strong><span>短缺 {qty(selected.shortageQuantity)} {selected.unit}</span></div>}
   <Feedback error={error} requestId={reqId}/>
   <div className="panel-actions">
    <button type="button" className="button" disabled={busy} onClick={onClose}>取消</button>
    <button type="submit" form="shortage-request" className="button primary" disabled={busy||!selected}>
     {busy?'提交中…':'提交采购审批'}
    </button>
   </div>
  </>}>
  <form id="shortage-request" className="form-stack" onSubmit={submit} inert={busy}>
   <p className="hint" style={{margin:0}}>
    仅限单款短缺不超过 {SHORTAGE_CLOSE_MAX_QUANTITY} 件，采购员批准后生效。
   </p>

   {fixedOrder?(
    <div className="inset se-review-summary">
     <div><strong>SKU：</strong><span className="mono">{fixedOrder.sku}</span>（采购单号 <span className="mono">{fixedOrder.number}</span>）</div>
     <div><strong>供应商：</strong>{fixedOrder.supplierName}</div>
     <div><strong>采购 / 已发 / 当前短缺：</strong>{qty(fixedOrder.effectiveQuantity)} / {qty(fixedOrder.shippedQuantity)} / <strong className="se-short-text">{qty(fixedOrder.shortageQuantity)} {fixedOrder.unit}</strong></div>
    </div>
   ):(
    eligibleRes.loading&&!eligibleRes.data?<Loading/>:
    eligibleRes.error?<ErrorBox message={eligibleRes.error} requestId={eligibleRes.errorRequestId} retry={eligibleRes.reload}/>:
    batchId&&batch.loading?<Loading/>:batch.error?<ErrorBox message={batch.error} retry={batch.reload}/>:
    items.length===0?<Empty>暂无可申请短缺结单的 SKU</Empty>:<>
     <div className="sw-combo-search" style={{border:'1px solid var(--line)',borderRadius:8}}>
      <Search size={14} aria-hidden="true"/>
      <input
       value={search}
       placeholder="搜索采购单号、SKU、供应商"
       aria-label="搜索可短缺结单 SKU"
       onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing)event.preventDefault();}}
       onChange={e=>setSearch(e.target.value)}
      />
      {search&&<button type="button" className="sw-combo-clear" aria-label="清空搜索" onClick={()=>setSearch('')}><X size={13}/></button>}
     </div>
     <div className="se-eligible-list" role="radiogroup" aria-label="选择短缺结单 SKU">
      {filtered.length===0?<p className="hint" style={{padding:12,margin:0}}>无匹配 SKU</p>:filtered.map(it=>{
       const active=it.id===selectedId;
       return <button
        key={it.id}
        type="button"
        role="radio"
        aria-checked={active}
        className={'se-eligible-item'+(active?' selected':'')}
        onKeyDown={event=>{
         if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key))return;
         event.preventDefault();
         const direction=event.key==='ArrowDown'||event.key==='ArrowRight'?1:-1;
         const next=(filtered.indexOf(it)+direction+filtered.length)%filtered.length;
         const option=event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role=radio]')[next];
         option?.focus();option?.click();
        }}
        onClick={()=>{setSelectedId(it.id);setError('');}}
       >
        {it.productImageUrl&&<BusinessImage src={it.productImageUrl} alt="" className="sw-combo-thumb"/>}
        <span className="se-eligible-main">
         <strong><span className="mono">{it.sku}</span> · 单号 <span className="mono">{it.number}</span></strong>
         <small>{it.supplierName} · 采购 {qty(it.effectiveQuantity)} · 已发 {qty(it.shippedQuantity)}</small>
        </span>
        <Badge tone="amber">短缺 {qty(it.shortageQuantity)} {it.unit}</Badge>
       </button>;
      })}
     </div>
    </>
   )}

   {(fixedOrder||items.length>0)&&<>
    <label>
     短缺结单原因（必填）
     <textarea
      rows={3}
      maxLength={1000}
      required
      value={reason}
      placeholder="如：尾数损耗 2 件，经确认不再补产，申请短缺结单"
      onChange={e=>setReason(e.target.value)}
     />
    </label>
   </>}
  </form>
 </Modal>;
}

