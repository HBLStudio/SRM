import {useRef,useState,type FormEvent,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import {api,ApiError} from './api';
import {Feedback,useResource} from './common';
import {useAuth} from './App';
import {SelectField} from './components/SelectField';

function makeKey(){
 try{if(typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function')return crypto.randomUUID();}catch{}
 return `idem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}`;
}

export function BuyerSelect({
 assignedBuyerId,
 assignedBuyerName,
 blocked,
 value,
 onChange
}:{
 assignedBuyerId?:string;
 assignedBuyerName?:string;
 blocked?:boolean;
 value?:string;
 onChange?:(v:string)=>void;
}={}){
 const {user}=useAuth();
 const r=useResource<{id:string;name:string;avatarUrl?:string|null}[]>('/admin/buyers',{cache:false});
 const assignedBuyer=r.data?.find(person=>person.id===assignedBuyerId);
 const options=(r.data??[]).filter(person=>!assignedBuyer||person.id===assignedBuyer.id);
 const needsAssignment=!!assignedBuyerId&&!assignedBuyer&&!r.loading&&!r.error&&!!r.data;
 return <>
  <SelectField
   label="采购负责人"
   name="buyerId"
   required
   value={value}
   onChange={onChange}
   options={options.map(person=>({value:person.id,label:person.name,avatar:{url:person.avatarUrl}}))}
   placeholder="请选择采购负责人"
   unavailable={blocked?'请先选择所属供应商。':r.loading?'正在核实采购员…':r.error?'通讯录读取失败，请重试。':!options.length?'暂无符合条件的采购员。':undefined}
   describedBy="buyer-help"
  />
  <p className="hint" id="buyer-help">只可选择从尚达 PCM 同步、已启用且仍在职的采购员。{assignedBuyer?`该供应商当前采购员为${assignedBuyer.name||assignedBuyerName}。如需更换，请先在供应商管理页面交接负责人。`:'采购员使用飞书登录，一个采购员可负责多家供应商。'}</p>
  {needsAssignment&&<p className="hint">原采购负责人已不在有效采购员名单中，请重新指定；保存账号时一并更新该供应商的采购负责人。</p>}
  {r.error?(
   <div><Feedback error={r.error} requestId={r.errorRequestId}/><button className="text-button" type="button" onClick={r.reload}>重新读取负责人</button></div>
  ):!blocked&&!r.loading&&!options.length&&(
   <div className="alert warning"><div><p>暂无可选采购负责人</p><p>{user.role==='superadmin'?<Link className="text-button" to="/people">查看同步名单</Link>:'请在尚达 PCM 核对采购员角色和账号状态。'}</p></div></div>
  )}
 </>;
}

export function ManagementForm({
 path,
 done,
 children,
 transform,
 submitLabel='保存更改',
 onBusyChange
}:{
 path:string;
 done:()=>void;
 children:ReactNode;
 transform?:(v:any)=>any;
 submitLabel?:string;
 onBusyChange:(busy:boolean)=>void;
}){
 const [error,setError]=useState(''),[reqId,setReqId]=useState(''),[busy,setBusy]=useState(false);
 const idemKey=useRef<string>(makeKey());

 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  const missing=e.currentTarget.querySelector<HTMLElement>('[data-required=true][data-value=""]');
  if(missing){setError('请先选择必填项，再保存资料。');setReqId('');missing.focus();return;}
  const values=Object.fromEntries(new FormData(e.currentTarget));
  setBusy(true);onBusyChange(true);setError('');setReqId('');
  try{
   await api(path,'POST',transform?transform(values):values,{idempotencyKey:idemKey.current});
   idemKey.current=makeKey();
   done();
  }catch(err){
   setError((err as Error).message);
   setReqId(err instanceof ApiError?err.requestId:'');
   // Definitive validation/business rejection means the attempt did not commit; rotate key for modified retries.
   if(err instanceof ApiError&&[400,403,404,409].includes(err.status))idemKey.current=makeKey();
  }finally{
   setBusy(false);onBusyChange(false);
  }
 }
 return <form className="form-stack" onSubmit={submit}>{children}<Feedback error={error} requestId={reqId}/><button className="button primary full" disabled={busy}>{busy?'正在保存…':submitLabel}</button></form>;
}
