import {useMemo,useRef,useState} from 'react';
import Decimal from 'decimal.js';
import {needsNextShipment,nextShipmentDateError} from '../shared/contracts';
import {CircleCheck as CheckCircle, Download as DownloadSimple, Package, Printer, Trash2 as Trash} from 'lucide-react';
import {api,ApiError,isQtyPositive,isValidDate,qty,today,type OpenOrderOption} from './api';
import {ErrorBox,Feedback,Loading,Modal,useResource} from './common';
import {BusinessImage} from './OrderImagePreview';
import {DateField} from './components/DateField';
import {DeliveryNotePrintModal} from './DeliveryNotePrintModal';

type OpenOrdersResponse={supplierId:string;supplierName:string;orders:OpenOrderOption[]};

type BatchRowDraft={
 orderId:string;
 quantity:string;
 nextShipmentDate?:string;
 singleSilverWeight:string;
 totalSilverWeight:string;
 stoneWeight:string;
 note:string;
};

function makeKey(){
 try{if(typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function')return crypto.randomUUID();}catch{}
 return `batch-ship-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}`;
}

export function BatchShipmentModal({
 initialOrderIds,
 onClose,
 onCreated
}:{
 initialOrderIds?:string[];
 onClose:()=>void;
 onCreated:()=>void;
}){
 const res=useResource<OpenOrdersResponse>('/shipments/open-orders',{cache:false});
 const openOrders=res.data?.orders??[];
 const byId=useMemo(()=>new Map(openOrders.map(o=>[o.id,o])),[openOrders]);

 const [search,setSearch]=useState('');
 const [shippedOn,setShippedOn]=useState(today());
 const [batchNote,setBatchNote]=useState('');
 const [drafts,setDrafts]=useState<Record<string,BatchRowDraft>>({});
 const [initialized,setInitialized]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [reqId,setReqId]=useState('');
 const [created,setCreated]=useState<{batchId:string;shipmentNo:string;itemCount:number;totalQuantity:string}|null>(null);
 const [printOpen,setPrintOpen]=useState(false);
 const requestKeyRef=useRef(makeKey());
 const submitting=useRef(false);

 // Initialize selected rows once openOrders load
 if(!initialized&&res.data&&initialOrderIds?.length){
  const next:Record<string,BatchRowDraft>={};
  let firstSupplier:string|null=null;
  for(const id of initialOrderIds){
   const o=byId.get(id);
   if(!o)continue;
   const supKey=o.supplierId||o.supplierName;
   if(firstSupplier===null)firstSupplier=supKey;
   else if(supKey!==firstSupplier)continue;
   const defaultQty=qty(o.remainingQuantity);
   let totalSilver='';
   if(o.singleSilverWeight&&/^\d+(\.\d+)?$/.test(o.singleSilverWeight)&&/^\d+(\.\d+)?$/.test(defaultQty)){
    totalSilver=new Decimal(o.singleSilverWeight).times(defaultQty).toDecimalPlaces(4).toString();
   }
   next[o.id]={
    orderId:o.id,
    quantity:defaultQty,
    singleSilverWeight:o.singleSilverWeight??'',
    totalSilverWeight:totalSilver,
    stoneWeight:o.stoneWeight??'',
    note:''
   };
  }
  setDrafts(next);
  setInitialized(true);
 }else if(!initialized&&res.data){
  setInitialized(true);
 }

 const selectedIds=useMemo(()=>Object.keys(drafts).filter(id=>byId.has(id)),[drafts,byId]);
 const activeSupplierKey=useMemo(()=>{
  const first=selectedIds[0]?byId.get(selectedIds[0]):null;
  return first?(first.supplierId||first.supplierName):null;
 },[selectedIds,byId]);

 const candidateOrders=useMemo(()=>{
  const q=search.trim().toLowerCase();
  return openOrders.filter(o=>{
   if(q&&!o.number.toLowerCase().includes(q)&&!o.sku.toLowerCase().includes(q)&&!o.supplierName.toLowerCase().includes(q))return false;
   return true;
  });
 },[openOrders,search]);

 function toggleOrder(o:OpenOrderOption){
  setError('');
  setDrafts(prev=>{
   if(prev[o.id]){
    const copy={...prev};
    delete copy[o.id];
    return copy;
   }
   const supKey=o.supplierId||o.supplierName;
   if(activeSupplierKey&&supKey!==activeSupplierKey){
    setError('同一张合并送货单只能包含同一家供应商的订单');
    return prev;
   }
   if(Object.keys(prev).length>=100){
    setError('单次合并发货最多 100 笔订单');
    return prev;
   }
   const defaultQty=qty(o.remainingQuantity);
   let totalSilver='';
   if(o.singleSilverWeight&&/^\d+(\.\d+)?$/.test(o.singleSilverWeight)&&/^\d+(\.\d+)?$/.test(defaultQty)){
    totalSilver=new Decimal(o.singleSilverWeight).times(defaultQty).toDecimalPlaces(4).toString();
   }
   return {
    ...prev,
    [o.id]:{
     orderId:o.id,
     quantity:defaultQty,
     singleSilverWeight:o.singleSilverWeight??'',
     totalSilverWeight:totalSilver,
     stoneWeight:o.stoneWeight??'',
     note:''
    }
   };
  });
 }

 function updateDraft(orderId:string,patch:Partial<BatchRowDraft>){
  setDrafts(prev=>{
   const cur=prev[orderId];
   if(!cur)return prev;
   const next={...cur,...patch};
   if(patch.quantity!==undefined&&isQtyPositive(next.quantity)&&!needsNextShipment(next.quantity.trim(),byId.get(orderId)?.remainingQuantity))next.nextShipmentDate=undefined;
   if((patch.quantity!==undefined||patch.singleSilverWeight!==undefined)&&patch.totalSilverWeight===undefined){
    const q=next.quantity.trim();
    const s=next.singleSilverWeight.trim();
    if(/^\d+(\.\d{1,4})?$/.test(q)&&/^\d+(\.\d{1,4})?$/.test(s)){
     next.totalSilverWeight=new Decimal(q).times(s).toDecimalPlaces(4).toString();
    }
   }
   return {...prev,[orderId]:next};
  });
 }

 const totalQuantity=useMemo(()=>{
  let sum=new Decimal(0);
  for(const id of selectedIds){
   const q=drafts[id]?.quantity.trim()??'';
   if(/^\d+(\.\d{1,4})?$/.test(q))sum=sum.plus(q);
  }
  return sum.toFixed(4);
 },[selectedIds,drafts]);

 async function submit(){
  if(submitting.current)return;
  setError('');setReqId('');
  if(!selectedIds.length){setError('请至少勾选一笔未发齐订单');return;}
  if(!isValidDate(shippedOn)){setError('请填写有效的实际发货日期');return;}
  if(shippedOn>today()){setError('实际发货日期不能晚于今天');return;}
  const items=[];
  for(const id of selectedIds){
   const o=byId.get(id)!;
   const d=drafts[id]!;
   const q=d.quantity.trim();
   if(!/^(0|[1-9]\d{0,11})(\.\d{1,4})?$/.test(q)||!isQtyPositive(q)){
    setError(`订单 ${o.number}（${o.sku}）的本批出货数量无效`);return;
   }
   if(new Decimal(q).gt(o.remainingQuantity)){
    setError(`订单 ${o.number}（${o.sku}）本批出货 ${qty(q)} 超过剩余可发 ${qty(o.remainingQuantity)} ${o.unit}`);return;
   }
   const partial=needsNextShipment(q,o.remainingQuantity);
   const nextShipmentDate=partial?d.nextShipmentDate?.trim():undefined;
   const dateError=partial?nextShipmentDateError(shippedOn,nextShipmentDate):'';
   if(dateError){setError(`订单 ${o.number}（${o.sku}）：${dateError}`);return;}
   for(const [label,val] of [['单个银重',d.singleSilverWeight],['总银重',d.totalSilverWeight],['石头重量',d.stoneWeight]]){
    if(val.trim()&&!/^(0|[1-9]\d{0,11})(\.\d{1,4})?$/.test(val.trim())){
     setError(`订单 ${o.number}（${o.sku}）的${label}格式无效`);return;
    }
   }
   items.push({
    orderId:id,
    quantity:q,
    nextShipmentDate,
    singleSilverWeight:d.singleSilverWeight.trim(),
    totalSilverWeight:d.totalSilverWeight.trim(),
    stoneWeight:d.stoneWeight.trim(),
    note:d.note.trim()
   });
  }
  submitting.current=true;setBusy(true);
  try{
   const result=await api<{batchId:string;shipmentNo:string;itemCount:number;totalQuantity:string}>('/shipments/batch','POST',{
    shippedOn,
    note:batchNote.trim(),
    requestKey:requestKeyRef.current,
    items
   });
   setCreated(result);
   onCreated();
  }catch(e){
   setError((e as Error).message);
   setReqId(e instanceof ApiError?e.requestId:'');
  }finally{submitting.current=false;setBusy(false);}
 }

 if(printOpen&&created){
  return <DeliveryNotePrintModal batchId={created.batchId} onClose={()=>{setPrintOpen(false);onClose();}}/>;
 }

 return <Modal title="批量合并发货（生成统一送货单）" onClose={onClose} position="center" className="order-import-modal" footer={
  created?<div className="panel-actions">
   <button type="button" className="button" onClick={()=>window.open(`/api/shipments/batches/${encodeURIComponent(created.batchId)}/export`,'_blank','noopener')}><DownloadSimple size={16}/>导出带图送货单 Excel</button>
   <button type="button" className="button primary" onClick={()=>setPrintOpen(true)}><Printer size={16}/>A4 打印送货单</button>
   <button type="button" className="button" onClick={onClose}>完成</button>
  </div>:<div className="panel-actions">
   <span style={{marginRight:'auto',fontSize:13,color:'var(--muted)'}}>已选 <strong>{selectedIds.length}</strong> 款 · 合计 <strong>{qty(totalQuantity)}</strong> 件</span>
   <button type="button" className="button" onClick={onClose} disabled={busy}>取消</button>
   <button type="button" className="button primary" onClick={submit} disabled={busy||selectedIds.length===0}><Package size={16}/>{busy?'提交中…':`确认合并发货（${selectedIds.length} 款）`}</button>
  </div>
 }>
  {created?<div className="inset" style={{textAlign:'center',padding:'24px 16px'}}>
   <CheckCircle size={40} color="var(--success)"/>
   <h3 style={{margin:'10px 0 6px'}}>合并发货已正式确认</h3>
   <p>统一出货单号：<strong className="mono">{created.shipmentNo}</strong> · 共 <strong>{created.itemCount}</strong> 款 · 合计 <strong>{qty(created.totalQuantity)}</strong> 件</p>
   <p className="hint">现在可直接打印纸质送货单随货贴箱，或导出带产品缩略图的送货单 Excel。</p>
  </div>:res.loading?<Loading/>:res.error?<ErrorBox message={res.error} requestId={res.errorRequestId} retry={res.reload}/>:<div className="form-stack">
   <Feedback error={error} requestId={reqId}/>
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(200px,1fr))',gap:12}}>
    <label>实际发货日期
     <DateField label="实际发货日期" value={shippedOn} max={today()} onChange={setShippedOn}/>
    </label>
    <label>整批送货备注（选填）
     <input value={batchNote} maxLength={500} placeholder="如：顺丰单号、件数箱数说明" onChange={e=>setBatchNote(e.target.value)}/>
    </label>
   </div>
   <div style={{display:'grid',gridTemplateColumns:'1fr',gap:12}}>
    <div>
     <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:6,gap:8}}>
      <strong style={{fontSize:13}}>1. 勾选本批发货的未发齐订单（同供应商）</strong>
      <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜索采购单号、SKU" style={{maxWidth:240,padding:'4px 8px',fontSize:13}}/>
     </div>
     <div style={{maxHeight:180,overflowY:'auto',border:'1px solid var(--line)',borderRadius:8}}>
      {candidateOrders.length===0?<div style={{padding:16,textAlign:'center',color:'var(--muted)',fontSize:13}}>没有符合条件的未发齐已下发订单</div>:candidateOrders.map(o=>{
       const checked=Boolean(drafts[o.id]);
       const supKey=o.supplierId||o.supplierName;
       const disabled=!checked&&Boolean(activeSupplierKey&&supKey!==activeSupplierKey);
       return <label key={o.id} style={{display:'flex',alignItems:'center',gap:10,padding:'6px 10px',borderBottom:'1px solid var(--line-soft)',opacity:disabled?0.5:1,cursor:disabled?'not-allowed':'pointer',fontSize:13}}>
        <input type="checkbox" checked={checked} disabled={disabled} onChange={()=>toggleOrder(o)}/>
        {o.productImageUrl&&<BusinessImage src={o.productImageUrl} alt={o.sku} style={{width:28,height:28,borderRadius:4,objectFit:'cover'}}/>}
        <span className="mono" style={{minWidth:110}}>{o.number}</span>
        <strong style={{minWidth:100}}>{o.sku}</strong>
        <span style={{color:'var(--muted)',fontSize:12}}>剩余 {qty(o.remainingQuantity)} {o.unit}{o.dueDate?` · 交期 ${o.dueDate}`:''}</span>
       </label>;
      })}
     </div>
    </div>
    {selectedIds.length>0&&<div>
     <strong style={{fontSize:13,display:'block',marginBottom:6}}>2. 核对并填写各款出货数量与重量</strong>
     <div style={{maxHeight:260,overflowY:'auto',border:'1px solid var(--line)',borderRadius:8}}>
      <table style={{width:'100%',borderCollapse:'collapse',fontSize:14}}>
       <thead>
        <tr style={{background:'var(--surface-muted)'}}>
         <th style={{padding:'6px 8px',textAlign:'left'}}>单号 / SKU</th>
         <th style={{padding:'6px 8px',textAlign:'right'}}>剩余</th>
         <th style={{padding:'6px 8px'}}>本批数量*</th>
         <th style={{padding:'6px 8px',minWidth:150}}>预计下次发货日期</th>
         <th style={{padding:'6px 8px'}}>单银重</th>
         <th style={{padding:'6px 8px'}}>总银重</th>
         <th style={{padding:'6px 8px'}}>石头重</th>
         <th style={{padding:'6px 8px'}}>明细备注</th>
         <th style={{padding:'6px 8px'}}/>
        </tr>
       </thead>
       <tbody>
        {selectedIds.map(id=>{
         const o=byId.get(id)!;
         const d=drafts[id]!;
         return <tr key={id} style={{borderTop:'1px solid var(--line-soft)'}}>
          <td style={{padding:'6px 8px'}}><div className="mono">{o.number}</div><strong>{o.sku}</strong></td>
          <td style={{padding:'6px 8px',textAlign:'right',whiteSpace:'nowrap'}}>{qty(o.remainingQuantity)} {o.unit}</td>
          <td style={{padding:'4px 6px'}}><input inputMode="decimal" value={d.quantity} onChange={e=>updateDraft(id,{quantity:e.target.value})} style={{width:78,padding:'4px 6px'}}/></td>
          <td style={{padding:'4px 6px'}}>{needsNextShipment(d.quantity.trim(),o.remainingQuantity)?<>
           <DateField compact required label={`${o.number} ${o.sku} 预计下次发货日期`} value={d.nextShipmentDate??''} onChange={value=>updateDraft(id,{nextShipmentDate:value})}/>
           {!d.nextShipmentDate&&<span className="sw-next-required">未发齐，必填</span>}
          </>:'—'}</td>
          <td style={{padding:'4px 6px'}}><input inputMode="decimal" value={d.singleSilverWeight} onChange={e=>updateDraft(id,{singleSilverWeight:e.target.value})} style={{width:68,padding:'4px 6px'}}/></td>
          <td style={{padding:'4px 6px'}}><input inputMode="decimal" value={d.totalSilverWeight} onChange={e=>updateDraft(id,{totalSilverWeight:e.target.value})} style={{width:74,padding:'4px 6px'}}/></td>
          <td style={{padding:'4px 6px'}}><input inputMode="decimal" value={d.stoneWeight} onChange={e=>updateDraft(id,{stoneWeight:e.target.value})} style={{width:68,padding:'4px 6px'}}/></td>
          <td style={{padding:'4px 6px'}}><input value={d.note} onChange={e=>updateDraft(id,{note:e.target.value})} placeholder="选填" style={{width:110,padding:'4px 6px'}}/></td>
          <td style={{padding:'4px 6px'}}><button type="button" className="text-button" title="移除" onClick={()=>toggleOrder(o)}><Trash size={15}/></button></td>
         </tr>;
        })}
       </tbody>
      </table>
     </div>
    </div>}
   </div>
  </div>}
 </Modal>;
}
