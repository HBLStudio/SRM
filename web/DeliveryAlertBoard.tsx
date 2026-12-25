import {useState} from 'react';
import {BarChart3 as ChartBar, ClockAlert as ClockCountdown, TriangleAlert as Warning} from 'lucide-react';
import {qty} from './api';
import {Badge,ErrorBox,Loading,Modal,useResource} from './common';

export type DeliverySummaryResponse={
 today:string;
 range:'30d'|'90d'|'all';
 alerts:{
  severeOverdue:number;
  overdue:number;
  dueToday:number;
  dueSoon:number;
  promisedLate:number;
  missingDueDate:number;
  totalOpen:number;
 };
 suppliers:Array<{
  supplierId:string;
  supplierName:string;
  buyerName:string;
  openOrders:number;
  openQuantity:string;
  overdueOrders:number;
  severeOverdueOrders:number;
  overdueQuantity:string;
  dueSoonOrders:number;
  promisedLateOrders:number;
  completedWithDue:number;
  onTimeCompleted:number;
  onTimeRate:number|null;
  avgOverdueDays:number;
 }>;
};

export function DeliveryAlertStrip({
 activeAlert,
 onSelectAlert,
 onOpenBoard,
 showBoardButton
}:{
 activeAlert:string;
 onSelectAlert:(alert:string)=>void;
 onOpenBoard:()=>void;
 showBoardButton:boolean;
}){
 const res=useResource<DeliverySummaryResponse>('/orders/delivery-summary?range=30d');
 const alerts=res.data?.alerts;
 if(!alerts)return null;
 const pills:Array<{key:string;label:string;count:number;tone:'danger'|'amber'|'default'}>=[
  {key:'severe_overdue',label:'严重逾期(≥7天)',count:alerts.severeOverdue,tone:'danger'},
  {key:'overdue',label:'全部逾期',count:alerts.overdue,tone:'danger'},
  {key:'due_today',label:'今日到期',count:alerts.dueToday,tone:'amber'},
  {key:'due_soon',label:'3天临期',count:alerts.dueSoon,tone:'amber'},
  {key:'promised_late',label:'预计交期晚于交期',count:alerts.promisedLate,tone:'amber'},
  {key:'missing_due_date',label:'交期缺失',count:alerts.missingDueDate,tone:'default'},
 ];
 const visiblePills=pills.filter(p=>p.count>0||activeAlert===p.key);
 if(!visiblePills.length&&!showBoardButton)return null;

 return <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:6,padding:'4px 0',fontSize:12}}>
  <span style={{display:'inline-flex',alignItems:'center',gap:4,color:'var(--muted)',fontWeight:600}}><ClockCountdown size={14}/>交期预警：</span>
  {visiblePills.map(p=>{
   const selected=activeAlert===p.key;
   const borderColor=selected?'var(--accent)':p.tone==='danger'?'var(--danger-border)':p.tone==='amber'?'var(--warning-border)':'var(--line)';
   const bg=selected?'var(--accent-soft)':p.tone==='danger'?'var(--danger-soft)':p.tone==='amber'?'var(--warning-soft)':'var(--card)';
   const color=selected?'var(--accent)':p.tone==='danger'?'var(--danger)':p.tone==='amber'?'var(--warning)':'var(--ink)';
   return <button key={p.key} type="button" aria-pressed={selected} onClick={()=>onSelectAlert(selected?'':p.key)}
    style={{display:'inline-flex',alignItems:'center',gap:4,padding:'3px 9px',borderRadius:999,border:`1px solid ${borderColor}`,background:bg,color,cursor:'pointer',fontSize:12,fontWeight:selected?600:500}}>
    {p.tone==='danger'&&<Warning size={13}/>}
    <span>{p.label}</span>
    <strong>{p.count}</strong>
   </button>;
  })}
  {showBoardButton&&<button type="button" onClick={onOpenBoard}
   style={{marginLeft:'auto',display:'inline-flex',alignItems:'center',gap:5,padding:'3px 10px',borderRadius:6,border:'1px solid var(--line)',background:'var(--card)',color:'var(--ink)',cursor:'pointer',fontSize:12,fontWeight:500}}>
   <ChartBar size={14}/>供应商履约看板
  </button>}
 </div>;
}

export function DeliveryPerformanceModal({
 onClose,
 onDrillDown
}:{
 onClose:()=>void;
 onDrillDown:(filter:{supplier?:string;deliveryAlert?:string})=>void;
}){
 const [range,setRange]=useState<'30d'|'90d'|'all'>('30d');
 const res=useResource<DeliverySummaryResponse>(`/orders/delivery-summary?range=${range}`,{cache:false});
 const data=res.data;

 return <Modal title="供应商交期履约看板" onClose={onClose} position="center" className="order-import-modal" footer={
  <div className="panel-actions">
   <span className="hint" style={{marginRight:'auto'}}>准交率口径：已全部发齐且有最晚交期的订单中，最后一次正式发货日期 ≤ 最晚交期的占比。</span>
   <button type="button" className="button" onClick={onClose}>关闭</button>
  </div>
 }>
  <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,marginBottom:12,flexWrap:'wrap'}}>
   <div style={{display:'flex',gap:6}}>
    {([['30d','近 30 天'],['90d','近 90 天'],['all','全部']] as const).map(([val,label])=>
     <button key={val} type="button" className={`button${range===val?' primary':''}`} onClick={()=>setRange(val)}>{label}</button>
    )}
   </div>
   {data&&<span className="hint">统计基准日（北京）：{data.today} · 在途未发齐总计 {data.alerts.totalOpen} 笔</span>}
  </div>
  {res.loading?<Loading/>:res.error?<ErrorBox message={res.error} requestId={res.errorRequestId} retry={res.reload}/>:data&&<>
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))',gap:8,marginBottom:14}}>
    {[
     ['严重逾期(≥7天)',data.alerts.severeOverdue,'severe_overdue','var(--danger)'],
     ['全部逾期',data.alerts.overdue,'overdue','var(--danger)'],
     ['今日到期',data.alerts.dueToday,'due_today','var(--warning)'],
     ['3天内临期',data.alerts.dueSoon,'due_soon','var(--warning)'],
     ['预计晚于交期',data.alerts.promisedLate,'promised_late','var(--warning)'],
     ['交期缺失',data.alerts.missingDueDate,'missing_due_date','var(--muted)']
    ].map(([label,count,alertKey,color])=><button key={String(alertKey)} type="button"
     onClick={()=>{onDrillDown({deliveryAlert:String(alertKey)});onClose();}}
     style={{textAlign:'left',padding:'10px 12px',borderRadius:8,border:'1px solid var(--line)',background:'var(--card)',cursor:'pointer'}}>
     <div style={{fontSize:12,color:'var(--muted)'}}>{label}</div>
     <div style={{fontSize:22,fontWeight:700,color:String(color),marginTop:4,fontVariantNumeric:'tabular-nums'}}>{count}</div>
    </button>)}
   </div>
   <div style={{maxHeight:380,overflow:'auto',border:'1px solid var(--line)',borderRadius:8}}>
    <table style={{width:'100%',borderCollapse:'collapse',fontSize:14}}>
     <thead>
      <tr style={{background:'var(--surface-muted)',position:'sticky',top:0}}>
       <th style={{padding:'8px 10px',textAlign:'left'}}>供应商</th>
       <th style={{padding:'8px 10px',textAlign:'left'}}>采购员</th>
       <th style={{padding:'8px 10px',textAlign:'right'}}>在途款数</th>
       <th style={{padding:'8px 10px',textAlign:'right'}}>在途件数</th>
       <th style={{padding:'8px 10px',textAlign:'right'}}>逾期款数</th>
       <th style={{padding:'8px 10px',textAlign:'right'}}>严重逾期</th>
       <th style={{padding:'8px 10px',textAlign:'right'}}>平均逾期</th>
       <th style={{padding:'8px 10px',textAlign:'right'}}>阶段准交率</th>
      </tr>
     </thead>
     <tbody>
      {data.suppliers.length===0?<tr><td colSpan={8} style={{padding:20,textAlign:'center',color:'var(--muted)'}}>当前范围内暂无履约统计记录</td></tr>:data.suppliers.map(s=><tr key={s.supplierId||s.supplierName} style={{borderTop:'1px solid var(--line-soft)'}}>
       <td style={{padding:'8px 10px',fontWeight:600}}>
        <button type="button" className="text-button" onClick={()=>{onDrillDown({supplier:s.supplierName});onClose();}}>{s.supplierName}</button>
       </td>
       <td style={{padding:'8px 10px'}}>{s.buyerName}</td>
       <td style={{padding:'8px 10px',textAlign:'right'}}>{s.openOrders}</td>
       <td style={{padding:'8px 10px',textAlign:'right'}}>{qty(s.openQuantity)}</td>
       <td style={{padding:'8px 10px',textAlign:'right'}}>
        {s.overdueOrders>0?<button type="button" className="text-button" style={{color:'var(--danger)',fontWeight:600}} onClick={()=>{onDrillDown({supplier:s.supplierName,deliveryAlert:'overdue'});onClose();}}>{s.overdueOrders} 款</button>:'0'}
       </td>
       <td style={{padding:'8px 10px',textAlign:'right'}}>
        {s.severeOverdueOrders>0?<Badge tone="danger">{s.severeOverdueOrders}</Badge>:'0'}
       </td>
       <td style={{padding:'8px 10px',textAlign:'right'}}>{s.avgOverdueDays>0?`${s.avgOverdueDays} 天`:'—'}</td>
       <td style={{padding:'8px 10px',textAlign:'right'}}>
        {s.onTimeRate!==null?<Badge tone={s.onTimeRate>=90?'green':s.onTimeRate>=75?'amber':'danger'}>{s.onTimeRate}%（{s.onTimeCompleted}/{s.completedWithDue}）</Badge>:'暂无已发齐'}
       </td>
      </tr>)}
     </tbody>
    </table>
   </div>
  </>}
 </Modal>;
}
