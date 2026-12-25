import {Link} from 'react-router-dom';
import {orderListLink} from './order-list-links';
import {CalendarCheck, MessageCircleMore as ChatCircleDots, Package, TriangleAlert as Warning} from 'lucide-react';
import {isQtyPositive,orderStatus,qty,type Order} from './api';
import {Badge} from './common';
import {BusinessImage,useOrderImagePreview} from './OrderImagePreview';

export function OrderMobileCards({
 orders,
 selectedIds,
 onToggleSelected,
 onOpenProgress,
 onOpenBatchShipment
}:{
 orders:Order[];
 selectedIds:string[];
 onToggleSelected:(id:string)=>void;
 onOpenProgress:(orders:Order[])=>void;
 onOpenBatchShipment:(orderIds:string[])=>void;
}){
 const imagePreview=useOrderImagePreview();
 const selectedSet=new Set(selectedIds);

 return <div className="srm-mobile-cards" style={{display:'flex',flexDirection:'column',gap:10,padding:'6px 2px 16px'}}>
  {orders.map(o=>{
   const checked=selectedSet.has(o.id);
   const remainingPositive=o.status==='published'&&isQtyPositive(o.remainingQuantity);
   const effNum=Number(o.effectiveQuantity??0);
   const shipNum=Number(o.shippedQuantity??0);
   const pct=effNum>0?Math.min(100,Math.round((shipNum/effNum)*100)):0;
   const hasPendingReply=Boolean(o.replyKind||(o.pendingCount&&o.pendingCount>0));
   const overdueDays=o.overdueDays??0;
   const gallery=[
    ...(o.productImageUrl?[{url:o.productImageUrl,name:`${o.sku||o.number} · 产品图片`}]:[]),
    ...(o.finalConfirmImageUrl?[{url:o.finalConfirmImageUrl,name:`${o.sku||o.number} · 最终确认图片`}]:[])
   ];

   return <article key={o.id} style={{background:'var(--card)',border:`1px solid ${checked?'var(--accent)':'var(--line)'}`,borderRadius:8,padding:12,boxShadow:'var(--shadow-card)'}}>
    <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:8,marginBottom:8}}>
     <label style={{display:'flex',alignItems:'center',gap:8,flex:1,minWidth:0,cursor:'pointer'}}>
      <input type="checkbox" checked={checked} onChange={()=>onToggleSelected(o.id)} style={{width:18,height:18,flexShrink:0,accentColor:'var(--accent)'}}/>
      <div style={{minWidth:0}}>
       <div className="mono" style={{fontSize:12,color:'var(--muted)',wordBreak:'break-all'}}>{o.purchaseNo||o.number}</div>
       <div style={{fontSize:15,fontWeight:600,wordBreak:'break-word'}}>{o.sku||'未填SKU'}</div>
      </div>
     </label>
     <div style={{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:4,flexShrink:0}}>
      <Badge tone={overdueDays>0?'danger':hasPendingReply?'amber':pct>=100?'green':'accent'}>{orderStatus(o)}</Badge>
      {overdueDays>0&&<span style={{fontSize:12,color:'var(--danger)',fontWeight:600,display:'inline-flex',alignItems:'center',gap:2}}><Warning size={12}/>逾期{overdueDays}天</span>}
     </div>
    </div>

    <div style={{display:'flex',gap:10,alignItems:'center',marginBottom:10}}>
     <div style={{display:'flex',gap:6,flexShrink:0}}>
      {o.productImageUrl?<button type="button" onClick={()=>imagePreview?.open(gallery[0]!,gallery.length>1?{images:gallery,index:0}:undefined)} style={{padding:0,border:'1px solid var(--line)',borderRadius:6,overflow:'hidden',width:60,height:60,background:'var(--surface-muted)',cursor:'pointer'}}>
       <BusinessImage src={o.productImageUrl} alt={o.sku} style={{width:'100%',height:'100%',objectFit:'cover'}}/>
      </button>:<div style={{width:60,height:60,borderRadius:6,border:'1px dashed var(--line)',display:'grid',placeItems:'center',fontSize:12,color:'var(--muted)'}}>无主图</div>}
      {o.finalConfirmImageUrl&&<button type="button" onClick={()=>imagePreview?.open(gallery[gallery.length-1]!,gallery.length>1?{images:gallery,index:gallery.length-1}:undefined)} style={{padding:0,border:'1px solid var(--line)',borderRadius:6,overflow:'hidden',width:60,height:60,background:'var(--surface-muted)',cursor:'pointer'}}>
       <BusinessImage src={o.finalConfirmImageUrl} alt="确认图" style={{width:'100%',height:'100%',objectFit:'cover'}}/>
      </button>}
     </div>
     <div style={{flex:1,minWidth:0,fontSize:14}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline'}}>
       <span>剩余 <strong style={{fontSize:16,color:remainingPositive?'var(--accent)':'var(--success)',fontVariantNumeric:'tabular-nums'}}>{qty(o.remainingQuantity)}</strong> {o.unit||'件'}</span>
       <span style={{fontSize:12,color:'var(--muted)',fontVariantNumeric:'tabular-nums'}}>已发 {qty(o.shippedQuantity)} / {qty(o.effectiveQuantity)}</span>
      </div>
      <div style={{height:6,borderRadius:999,background:'var(--line-soft)',overflow:'hidden',margin:'6px 0'}}>
       <div style={{height:'100%',width:`${pct}%`,background:pct>=100?'var(--success)':'var(--accent)'}}/>
      </div>
      <div style={{fontSize:12,color:'var(--muted)',display:'flex',flexWrap:'wrap',gap:'2px 10px'}}>
       <span>最晚交期：<strong style={{color:overdueDays>0?'var(--danger)':'inherit'}}>{o.dueDate||'未定'}</strong></span>
       {o.promisedShipDate&&<span>预计出货：<strong style={{color:o.deliveryAlert==='promised_late'?'var(--warning)':'inherit'}}>{o.promisedShipDate}</strong></span>}
      </div>
      {o.progressNote&&<div style={{fontSize:12,color:'var(--muted)',marginTop:2,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>备注：{o.progressNote}</div>}
     </div>
    </div>

    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
     {hasPendingReply&&<Link to={orderListLink(o.id,'/changes')} className="button primary" style={{flex:1,justifyContent:'center',minHeight:40,background:'var(--warning)',borderColor:'var(--warning)'}}>
      <ChatCircleDots size={16}/>去确认变更
     </Link>}
     {remainingPositive&&<>
      <button type="button" className="button" style={{flex:1,justifyContent:'center',minHeight:40}} onClick={()=>onOpenProgress([o])}>
       <CalendarCheck size={16}/>报预计交期
      </button>
      <button type="button" className="button primary" style={{flex:1,justifyContent:'center',minHeight:40}} onClick={()=>onOpenBatchShipment([o.id])}>
       <Package size={16}/>报发货
      </button>
     </>}
    </div>
   </article>;
  })}
 </div>;
}
