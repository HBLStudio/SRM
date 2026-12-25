import {useEffect} from 'react';
import {Download as DownloadSimple, Printer} from 'lucide-react';
import {qty,time} from './api';
import {ErrorBox,Loading,Modal,useResource} from './common';
import {BusinessImage} from './OrderImagePreview';

export type DeliveryNoteDetail={
 batchId:string;
 shipmentNo:string;
 supplierId:string;
 supplierName:string;
 buyerName:string;
 shippedOn:string;
 actorName:string;
 createdAt:string;
 note:string;
 totalItems:number;
 totalQuantity:string;
 totalSilverWeight:string;
 totalStoneWeight:string;
 items:Array<{
  id:string;
  orderId:string;
  orderNumber:string;
  sku:string;
  material:string;
  style:string;
  unit:string;
  quantity:string;
  orderEffectiveQuantity:string|null;
  orderShippedQuantity:string;
  singleSilverWeight:string;
  totalSilverWeight:string;
  stoneWeight:string;
  note:string;
  productImageUrl:string|null;
 }>;
};

export function DeliveryNotePrintModal({batchId,onClose}:{batchId:string;onClose:()=>void}){
 const res=useResource<DeliveryNoteDetail>(`/shipments/batches/${encodeURIComponent(batchId)}`,{cache:false});
 const note=res.data;

 useEffect(()=>{
  const styleId='srm-delivery-note-print-style';
  if(document.getElementById(styleId))return;
  const style=document.createElement('style');
  style.id=styleId;
  style.textContent=`
   @media print {
    body * { visibility: hidden !important; }
    .srm-print-area, .srm-print-area * { visibility: visible !important; }
    .srm-print-area { position: fixed !important; left: 0 !important; top: 0 !important; width: 100% !important; background: #fff !important; padding: 12mm !important; box-shadow: none !important; }
    .srm-print-hide { display: none !important; }
   }
  `;
  document.head.appendChild(style);
 },[]);

 function exportExcel(){
  window.open(`/api/shipments/batches/${encodeURIComponent(batchId)}/export`,'_blank','noopener');
 }

 return <Modal title={note?`送货单 · ${note.shipmentNo}`:'送货单预览'} onClose={onClose} position="center" className="order-import-modal" footer={
  <div className="panel-actions srm-print-hide">
   <button type="button" className="button" onClick={exportExcel} disabled={!note}><DownloadSimple size={16}/>导出带图送货单 Excel</button>
   <button type="button" className="button primary" onClick={()=>window.print()} disabled={!note}><Printer size={16}/>A4 打印送货单</button>
   <button type="button" className="button" onClick={onClose}>关闭</button>
  </div>
 }>
  {res.loading?<Loading/>:res.error?<ErrorBox message={res.error} requestId={res.errorRequestId} retry={res.reload}/>:note&&<div className="srm-print-area">
   <div style={{textAlign:'center',marginBottom:12}}>
    <h2 style={{margin:0,fontSize:20}}>尚达 SRM 送货单</h2>
    <div style={{fontSize:13,color:'var(--muted)',marginTop:4}}>出货单号：<strong className="mono">{note.shipmentNo}</strong></div>
   </div>
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:'6px 16px',marginBottom:12,fontSize:13,padding:'8px 12px',background:'var(--surface-muted)',borderRadius:8}}>
    <div>供应商：<strong>{note.supplierName}</strong></div>
    <div>发货日期：<strong>{note.shippedOn}</strong></div>
    <div>采购负责人：{note.buyerName||'未分配'}</div>
    <div>登记人：{note.actorName}（{time(note.createdAt)}）</div>
    {note.note&&<div style={{gridColumn:'1 / -1'}}>送货备注：{note.note}</div>}
   </div>
   <div style={{overflowX:'auto'}}>
    <table style={{width:'100%',borderCollapse:'collapse',fontSize:13}}>
     <thead>
      <tr style={{background:'var(--surface-muted)'}}>
       <th style={{border:'1px solid var(--line)',padding:'6px 8px'}}>序号</th>
       <th style={{border:'1px solid var(--line)',padding:'6px 8px'}}>采购单号</th>
       <th style={{border:'1px solid var(--line)',padding:'6px 8px'}}>SKU</th>
       <th style={{border:'1px solid var(--line)',padding:'6px 8px'}}>产品图</th>
       <th style={{border:'1px solid var(--line)',padding:'6px 8px'}}>材质/款式</th>
       <th style={{border:'1px solid var(--line)',padding:'6px 8px'}}>本批出货</th>
       <th style={{border:'1px solid var(--line)',padding:'6px 8px'}}>单银重/总银重(g)</th>
       <th style={{border:'1px solid var(--line)',padding:'6px 8px'}}>石头重(g)</th>
       <th style={{border:'1px solid var(--line)',padding:'6px 8px'}}>备注</th>
      </tr>
     </thead>
     <tbody>
      {note.items.map((item,idx)=><tr key={item.id}>
       <td style={{border:'1px solid var(--line)',padding:'6px 8px',textAlign:'center'}}>{idx+1}</td>
       <td className="mono" style={{border:'1px solid var(--line)',padding:'6px 8px'}}>{item.orderNumber}</td>
       <td style={{border:'1px solid var(--line)',padding:'6px 8px',fontWeight:600}}>{item.sku}</td>
       <td style={{border:'1px solid var(--line)',padding:'4px',textAlign:'center'}}>
        {item.productImageUrl?<BusinessImage src={item.productImageUrl} alt={item.sku} style={{width:48,height:48,objectFit:'cover',borderRadius:4}}/>:'—'}
       </td>
       <td style={{border:'1px solid var(--line)',padding:'6px 8px'}}>{[item.material,item.style].filter(Boolean).join(' / ')||'—'}</td>
       <td style={{border:'1px solid var(--line)',padding:'6px 8px',textAlign:'right',fontWeight:700}}>{qty(item.quantity)} {item.unit}</td>
       <td style={{border:'1px solid var(--line)',padding:'6px 8px',textAlign:'right'}}>{[item.singleSilverWeight,item.totalSilverWeight].filter(Boolean).join(' / ')||'—'}</td>
       <td style={{border:'1px solid var(--line)',padding:'6px 8px',textAlign:'right'}}>{item.stoneWeight||'—'}</td>
       <td style={{border:'1px solid var(--line)',padding:'6px 8px'}}>{item.note||'—'}</td>
      </tr>)}
      <tr style={{background:'var(--surface-muted)',fontWeight:700}}>
       <td colSpan={5} style={{border:'1px solid var(--line)',padding:'8px'}}>合计：共 {note.totalItems} 款</td>
       <td style={{border:'1px solid var(--line)',padding:'8px',textAlign:'right'}}>{qty(note.totalQuantity)}</td>
       <td style={{border:'1px solid var(--line)',padding:'8px',textAlign:'right'}}>{note.totalSilverWeight?`${qty(note.totalSilverWeight)} g`:'—'}</td>
       <td style={{border:'1px solid var(--line)',padding:'8px',textAlign:'right'}}>{note.totalStoneWeight?`${qty(note.totalStoneWeight)} g`:'—'}</td>
       <td style={{border:'1px solid var(--line)',padding:'8px'}}/>
      </tr>
     </tbody>
    </table>
   </div>
   <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:16,marginTop:20,fontSize:13}}>
    <div>送货人签字：__________________</div>
    <div>收货人签字：__________________</div>
    <div>签收日期：____年___月___日</div>
   </div>
  </div>}
 </Modal>;
}
