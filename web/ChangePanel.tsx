import {useRef,useState,type FormEvent} from 'react';
import {Copy, CircleCheck as CheckCircle, MessageCircleMore as ChatCircleDots} from 'lucide-react';
import {api,ApiError,qty,time,type Change,type Detail} from './api';
import {Badge,Feedback,invalidateResource} from './common';
import {useAuth} from './App';

const STATUS_TEXT:Record<string,string>={
 pending:'等待回复',
 accepted:'双方已确认',
 rejected:'未达成一致',
 resuming:'待确认恢复生产',
 resumed:'已确认恢复生产'
};

export function ChangePanel({change:c,order:o,reload,replyTarget=false}:{change:Change;order:Detail;reload:()=>void;replyTarget?:boolean}){
 const {user}=useAuth();
 const supplier=user.role==='supplier';
 const canManage=!supplier&&user.role!=='follower'&&o.canManage!==false;
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[reqId,setReqId]=useState(''),[success,setSuccess]=useState('');
 const cancel=c.kind==='cancel';
 const submitting=useRef(false);

 async function action(name:string,body:unknown={}){
  if(submitting.current)return;
  submitting.current=true;
  setBusy(true);setError('');setReqId('');
  try{await api(`/changes/${c.id}/${name}`,'POST',body);invalidateResource('/orders','/changes');reload();}
  catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{submitting.current=false;setBusy(false);}
 }

 async function settlement(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  const f=new FormData(e.currentTarget);
  await action('settlement',{cancelQuantity:f.get('cancelQuantity'),continueQuantity:f.get('continueQuantity')});
 }

 async function copy(){
  try{
   const link=window.location.origin+'/orders?'+new URLSearchParams({reply:o.id});
   await navigator.clipboard.writeText(`【${o.purchaseNo||'采购单号待填写'} / ${o.sku}】${c.status==='resuming'?'请确认恢复生产':cancel?'请暂停生产，并核对取消协商':'请核对订单变更'}。原因：${c.reason}\n登录查看并回复：${link}`);
   setSuccess('文案已复制，请发送微信。实际发出后，再登记“已通知”。');
  }catch{
   setError('浏览器未能复制，请手动复制当前订单链接并通知供应商。');
  }
 }

 return <article id={replyTarget?'supplier-replies':undefined} tabIndex={replyTarget?-1:undefined} className="panel change-panel order-detail-section">
  <div className="section-head">
   <h3><ChatCircleDots size={22}/>{cancel?'取消协商':'订单变更'}{c.sourceSeq?<small style={{fontWeight:400,marginLeft:6,color:'var(--muted)'}}>（源自尚达 PCM 第 {c.sourceSeq} 版）</small>:null}</h3>
   <div style={{display:'flex',gap:6,alignItems:'center'}}>
    {c.escalated48hAt&&['pending','resuming'].includes(c.status)?<Badge tone="danger">超48h已升级</Badge>:c.escalated24hAt&&['pending','resuming'].includes(c.status)?<Badge tone="amber">超24h未确认</Badge>:null}
    <Badge tone={['pending','resuming'].includes(c.status)?'amber':'green'}>{STATUS_TEXT[c.status]??c.status}</Badge>
   </div>
  </div>
  <div className="inset">
   <p className="change-reason">{c.reason}</p>
   <p className="hint">{time(c.createdAt)} 提出</p>
   {c.changeItems&&c.changeItems.length>0&&<div style={{margin:'8px 0',overflowX:'auto'}}>
    <table style={{width:'100%',borderCollapse:'collapse',fontSize:14}}>
     <thead>
      <tr style={{background:'var(--surface-muted)'}}>
       <th style={{border:'1px solid var(--line)',padding:'6px 8px',textAlign:'left'}}>变更字段</th>
       <th style={{border:'1px solid var(--line)',padding:'6px 8px',textAlign:'left'}}>变更前</th>
       <th style={{border:'1px solid var(--line)',padding:'6px 8px',textAlign:'left'}}>变更后</th>
      </tr>
     </thead>
     <tbody>
      {c.changeItems.map(item=><tr key={item.field}>
       <td style={{border:'1px solid var(--line)',padding:'6px 8px',fontWeight:600}}>{item.label}</td>
       <td style={{border:'1px solid var(--line)',padding:'6px 8px',color:'var(--muted)'}}>{item.before}</td>
       <td style={{border:'1px solid var(--line)',padding:'6px 8px',fontWeight:600}}>{item.after}</td>
      </tr>)}
     </tbody>
    </table>
   </div>}
   {cancel?(
    <div className="proposal-summary">
     {c.proposed.cancelQuantity!==undefined?<>
      <span>最终取消 <strong>{qty(c.proposed.cancelQuantity)} {o.unit}</strong></span>
      <span>继续待交 <strong>{qty(c.proposed.continueQuantity)} {o.unit}</strong></span>
      <small>继续待交不含已经发出的数量；确认时系统重新核对最新发货记录。</small>
     </>:<p>最终取消数量尚未填写，当前应交总量保持不变。</p>}
    </div>
   ):(
    <div className="proposal-summary">
     <span>应交总量 <strong>{qty(c.before.quantity)} → {qty(c.proposed.quantity)} {o.unit}</strong></span>
     <span>最晚交期 <strong>{c.before.dueDate||'未填写'} → {c.proposed.dueDate}</strong></span>
     <span>规格 <strong>{c.proposed.specification??c.before.specification??'未填写'}</strong></span>
     <span>生产要求 <strong>{c.proposed.requirements||'未填写'}</strong></span>
    </div>
   )}
   <div className="notification-status">
    <span>采购已通知：{time(c.notifiedAt)}</span>
    <span>供应商确认收到：{time(c.receivedAt)}</span>
    {c.status==='resuming'&&<><span>恢复生产已通知：{time(c.resumeNotifiedAt)}</span><span>供应商确认恢复：{time(c.resumeReceivedAt)}</span></>}
   </div>
   {canManage&&c.status==='pending'&&<>
    {cancel&&<form className="settlement-form form-stack" onSubmit={settlement}>
     <h4>采购填写最终协商数量</h4>
     <div className="form-row">
      <label>最终取消量<input name="cancelQuantity" inputMode="decimal" defaultValue={c.proposed.cancelQuantity??''} required/></label>
      <label>继续待交数量<input name="continueQuantity" inputMode="decimal" defaultValue={c.proposed.continueQuantity??''} required/></label>
     </div>
     <p className="hint">当前已发 {qty(o.shippedQuantity)} {o.unit}。取消量 + 继续待交量 + 已发量 = 当前应交总量。</p>
     <button className="button" disabled={busy}>保存最终方案，等待供应商确认</button>
    </form>}
    <div className="panel-actions compact">
     <button className="button" onClick={copy}><Copy/>复制微信提醒</button>
     <button className="button" disabled={busy||!!c.notifiedAt} onClick={()=>action('notified')}>{c.notifiedAt?'已登记通知':'实际发送后，登记已通知'}</button>
    </div>
   </>}
   {supplier&&c.status==='pending'&&<>
    <p className="hint">“确认收到”只表示你看到了通知；同意最终方案后，数量与交期才会改变。</p>
    <div className="panel-actions compact">
     <button className="button" disabled={busy||!!c.receivedAt} onClick={()=>action('received')}>{c.receivedAt?'已确认收到':'我已收到通知'}</button>
     <button className="button primary" disabled={busy||(cancel&&c.proposed.cancelQuantity===undefined)} onClick={()=>action('accept',{revision:c.proposed.revision})}><CheckCircle/>同意以上最终方案</button>
     <button className="button caution" disabled={busy} onClick={()=>action('reject',{revision:c.proposed.revision})}>不同意，继续沟通</button>
    </div>
   </>}
   {c.status==='resuming'&&<>
    <p>取消协商未达成一致，原交付安排保留。双方确认后恢复生产。</p>
    {canManage?(
     <div className="panel-actions compact">
      <button className="button" onClick={copy}><Copy/>复制恢复生产提醒</button>
      <button className="button primary" disabled={busy||!!c.resumeNotifiedAt} onClick={()=>action('resume-notified')}>{c.resumeNotifiedAt?'已登记恢复生产通知':'确认恢复生产并登记已通知'}</button>
     </div>
    ):supplier&&(
     <button className="button primary" disabled={busy||!c.resumeNotifiedAt} onClick={()=>action('resume-received')}>{c.resumeNotifiedAt?'我已收到，同意恢复生产':'等待采购确认并通知恢复生产'}</button>
    )}
   </>}
   <Feedback error={error} requestId={reqId} success={success}/>
  </div>
 </article>;
}
