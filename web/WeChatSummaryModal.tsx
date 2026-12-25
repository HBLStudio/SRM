import {useMemo,useState} from 'react';
import {CircleCheck as CheckCircle, Copy} from 'lucide-react';
import {api,ApiError,qty,type ChangeRecord,type Order} from './api';
import {Feedback,Modal,useResource} from './common';

type Scene='dispatch'|'urge'|'change';

export function WeChatSummaryModal({
 orders,
 onClose,
 onNotified
}:{
 orders:Order[];
 onClose:()=>void;
 onNotified?:()=>void;
}){
 const groups=useMemo(()=>{
  const map=new Map<string,Order[]>();
  for(const o of orders){
   const key=o.supplierName||'待关联供应商';
   const list=map.get(key)??[];
   list.push(o);
   map.set(key,list);
  }
  return [...map.entries()].map(([supplierName,list])=>({supplierName,orders:list}));
 },[orders]);

 const [activeSupplier,setActiveSupplier]=useState(groups[0]?.supplierName??'');
 const [scene,setScene]=useState<Scene>('dispatch');
 const [copied,setCopied]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [reqId,setReqId]=useState('');

 // Fetch pending changes when user switches to 'change' scene
 const pendingChangesRes=useResource<{items:ChangeRecord[]}|ChangeRecord[]>(scene==='change'?'/changes?status=待处理&limit=200':null,{cache:false});
 const pendingChanges=useMemo(()=>{
  const raw=pendingChangesRes.data;
  const list=Array.isArray(raw)?raw:raw?.items??[];
  const currentOrders=groups.find(g=>g.supplierName===activeSupplier)?.orders??[];
  const ids=new Set(currentOrders.map(o=>o.id));
  return list.filter(c=>ids.has(c.orderId)&&c.status==='pending');
 },[pendingChangesRes.data,groups,activeSupplier]);

 const currentGroup=groups.find(g=>g.supplierName===activeSupplier)??groups[0];
 const groupOrders=currentGroup?.orders??[];

 const messageText=useMemo(()=>{
  if(!currentGroup)return '';
  const origin=typeof window!=='undefined'?window.location.origin:'';
  const totalQty=groupOrders.reduce((acc,o)=>acc+(Number(o.remainingQuantity??o.effectiveQuantity??0)||0),0);
  if(scene==='dispatch'){
   const lines=groupOrders.map((o,idx)=>`${idx+1}. 单号 ${o.purchaseNo||o.number} | ${o.sku} | ${qty(o.effectiveQuantity)} ${o.unit||'件'} | 最晚交期：${o.dueDate||'待定'}`);
   return `【尚达 SRM 新单下发提醒】${currentGroup.supplierName}\n本次共 ${groupOrders.length} 款（待发合计 ${qty(String(totalQty))} 件）：\n${lines.join('\n')}\n请登录尚达 SRM 核对并回复预计出货日：${origin}/orders`;
  }
  if(scene==='urge'){
   const sorted=[...groupOrders].sort((a,b)=>(b.overdueDays??0)-(a.overdueDays??0));
   const lines=sorted.map((o,idx)=>{
    const overdueTag=(o.overdueDays??0)>0?`【已逾期${o.overdueDays}天】`:o.deliveryAlert==='due_today'?'【今日到期】':'';
    return `${idx+1}. ${overdueTag}单号 ${o.purchaseNo||o.number} | ${o.sku} | 剩余 ${qty(o.remainingQuantity)} ${o.unit||'件'} | 交期 ${o.dueDate||'未定'}${o.promisedShipDate?` | 原预计 ${o.promisedShipDate}`:''}`;
   });
   return `【尚达 SRM 交期跟进提醒】${currentGroup.supplierName}\n以下 ${sorted.length} 款订单需重点跟进出货（剩余合计 ${qty(String(totalQty))} 件）：\n${lines.join('\n')}\n烦请在尚达 SRM 更新最新预计出货日或登记发货：${origin}/orders`;
  }
  const changeLines=pendingChanges.length
   ?pendingChanges.map((c,idx)=>`${idx+1}. 单号 ${c.orderNumber} | ${c.sku} | ${c.kind==='cancel'?'【请暂停生产并确认取消】':'【请确认订单变更】'}原因：${c.reason}`)
   :groupOrders.map((o,idx)=>`${idx+1}. 单号 ${o.purchaseNo||o.number} | ${o.sku} | 请登录确认最新变更事项`);
  return `【尚达 SRM 变更确认提醒】${currentGroup.supplierName}\n以下 ${changeLines.length} 笔订单有待确认变更，请尽快核对回复：\n${changeLines.join('\n')}\n登录查看并确认：${origin}/changes`;
 },[currentGroup,groupOrders,scene,pendingChanges]);

 const unnotifiedIds=useMemo(()=>pendingChanges.filter(c=>!c.notifiedAt).map(c=>c.id),[pendingChanges]);

 async function copyText(){
  setError('');setCopied('');
  try{
   await navigator.clipboard.writeText(messageText);
   setCopied(`已复制「${currentGroup?.supplierName}」的微信提醒文案，请直接粘贴发送至对应供应商微信群。`);
  }catch{
   setError('浏览器未能自动复制，请手动全选下方文本框复制。');
  }
 }

 async function markBatchNotified(){
  if(!unnotifiedIds.length||busy)return;
  setBusy(true);setError('');setReqId('');
  try{
   const res=await api<{updatedCount:number}>('/changes/batch-notified','POST',{changeIds:unnotifiedIds});
   setCopied(`已批量登记 ${res.updatedCount} 笔变更单为「采购已通知」。`);
   pendingChangesRes.reload();
   onNotified?.();
  }catch(e){
   setError((e as Error).message);
   setReqId(e instanceof ApiError?e.requestId:'');
  }finally{setBusy(false);}
 }

 return <Modal title={`生成微信汇总提醒文案（已选 ${orders.length} 笔）`} onClose={onClose} position="center" className="order-import-modal" footer={
  <div className="panel-actions">
   {scene==='change'&&unnotifiedIds.length>0&&<button type="button" className="button" disabled={busy} onClick={markBatchNotified}><CheckCircle size={16}/>{busy?'登记中…':`发送后批量登记已通知（${unnotifiedIds.length} 笔）`}</button>}
   <button type="button" className="button primary" onClick={copyText}><Copy size={16}/>复制当前供应商文案</button>
   <button type="button" className="button" onClick={onClose}>关闭</button>
  </div>
 }>
  <div className="form-stack">
   <Feedback error={error} requestId={reqId} success={copied}/>
   {groups.length>1&&<div style={{display:'flex',flexWrap:'wrap',gap:6,alignItems:'center'}}>
    <span style={{fontSize:12,color:'var(--warning)',fontWeight:600}}>已按供应商自动分组（防错发他厂）：</span>
    {groups.map(g=><button key={g.supplierName} type="button" className={`button${activeSupplier===g.supplierName?' primary':''}`} onClick={()=>{setActiveSupplier(g.supplierName);setCopied('');}}>
     {g.supplierName}（{g.orders.length}）
    </button>)}
   </div>}
   <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
    {([['dispatch','新单下发提醒'],['urge','交期催货 / 逾期清单'],['change','变更确认提醒']] as const).map(([key,label])=>
     <button key={key} type="button" className={`button${scene===key?' primary':''}`} onClick={()=>{setScene(key);setCopied('');}}>{label}</button>
    )}
   </div>
   <label>可直接复制到微信的提醒文案（仅含供应商可见字段，不含内部成本与客户信息）
    <textarea rows={10} value={messageText} readOnly style={{fontFamily:'inherit',lineHeight:1.6}} onFocus={e=>e.currentTarget.select()}/>
   </label>
  </div>
 </Modal>;
}
