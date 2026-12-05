import {useCallback,useEffect,useId,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {WarningCircle,ArrowClockwise,X,CheckCircle,Package,Copy} from '@phosphor-icons/react';
import {api,ApiError} from './api';

const resourceCache=new Map<string,unknown>();
let cacheEpoch=0;
let identityScope='anonymous';
const subscribers=new Set<()=>void>();
const invalidationListeners=new Map<string,Set<()=>void>>();
const subscribe=(listener:()=>void)=>{subscribers.add(listener);return()=>{subscribers.delete(listener);};};
const matchesPrefix=(pathname:string,prefix:string)=>pathname===prefix||pathname.startsWith(prefix+'/')||pathname.startsWith(prefix+'?');
function clearStored(){cacheEpoch++;resourceCache.clear();for(const fn of subscribers)fn();}
export function setResourceIdentity(user:{id:string;role:string;supplierId:string|null}|null){
 const next=user?`${user.id}:${user.role}:${user.supplierId??''}`:'anonymous';
 if(next!==identityScope){identityScope=next;clearStored();}
}
export function clearResourceCache(){clearStored();}
export function invalidateResource(...prefixes:string[]){
 for(const key of resourceCache.keys()){
  const pathname=key.slice(key.indexOf('|')+1);
  if(prefixes.some(prefix=>matchesPrefix(pathname,prefix)))resourceCache.delete(key);
 }
 for(const [pathname,listeners] of invalidationListeners){
  if(prefixes.some(prefix=>matchesPrefix(pathname,prefix)))for(const listener of listeners)listener();
 }
}
if(typeof window!=='undefined')window.addEventListener('access-denied',clearStored);

export function useResource<T>(path:string|null,options?:{cache?:boolean;refreshOnInvalidation?:boolean;background?:boolean}){
 const useCache=options?.cache!==false;
 const refreshOnInvalidation=options?.refreshOnInvalidation===true;
 const background=options?.background===true;
 const epoch=useSyncExternalStore(subscribe,()=>cacheEpoch);
 const [stored,setStored]=useState<{path:string;data:T;epoch:number}|null>(null);
 const [failure,setFailure]=useState<{path:string;scope:string;message:string;requestId:string;status?:number}|null>(null);
 const [loading,setLoading]=useState(!!path),[resourcePath,setResourcePath]=useState<string|null>(path),[version,setVersion]=useState(0);
 const reload=useCallback(()=>setVersion(value=>value+1),[]);
 const scope=identityScope;
 useEffect(()=>{
  if(!path||!refreshOnInvalidation)return;
  const listeners=invalidationListeners.get(path)??new Set<()=>void>();
  invalidationListeners.set(path,listeners);
  listeners.add(reload);
  return()=>{listeners.delete(reload);if(!listeners.size)invalidationListeners.delete(path);};
 },[path,refreshOnInvalidation,reload]);
 useEffect(()=>{setLoading(false);},[epoch]);
 useEffect(()=>{
  if(!path){setResourcePath(null);setLoading(false);setFailure(null);return;}
  const requestEpoch=cacheEpoch,key=`${identityScope}|${path}`;
  let alive=true;
  setResourcePath(path);setLoading(true);setFailure(null);
  if(useCache&&resourceCache.has(key))setStored({path,data:resourceCache.get(key) as T,epoch:requestEpoch});
  // Cache provides immediate content; always revalidate to detect role/record changes.
  api<T>(path,'GET',undefined,{background}).then(d=>{
   if(!alive||requestEpoch!==cacheEpoch)return;
   if(useCache)resourceCache.set(key,d);
   setStored({path,data:d,epoch:requestEpoch});
  }).catch(e=>{
   if(!alive)return;
   const status=e instanceof ApiError?e.status:undefined;
   if(background||status===401||status===403||status===404){resourceCache.delete(key);setStored(null);setLoading(false);}
   else if(requestEpoch!==cacheEpoch)return;
   setFailure({path,scope,status,message:(e as Error).message,requestId:e instanceof ApiError?e.requestId:''});
  }).finally(()=>{if(alive&&requestEpoch===cacheEpoch)setLoading(false);});
  return()=>{alive=false;};
 },[path,version,useCache,scope,background]);
 const data=path&&stored?.path===path&&stored.epoch===epoch?stored.data:null;
 const currentFailure=failure?.path===path&&failure.scope===scope?failure:null;
 return {data,error:currentFailure?.message??'',errorRequestId:currentFailure?.requestId??'',errorStatus:currentFailure?.status,loading:!!path&&(loading||resourcePath!==path),reload};
}

export function ErrorBox({message,requestId,requestDetails,retry}:{message:string;requestId?:string;requestDetails?:{label:string;requestId:string}[];retry?:()=>void}){
 const requestLines=requestDetails?.map(detail=>`${detail.label}请求编号：${detail.requestId}`)??(requestId?[`请求编号：${requestId}`]:[]);
 const copyText=[`错误：${message}`,...requestLines].join('\n');
 const [copiedText,setCopiedText]=useState('');
 async function copyInfo(){
  try{await navigator.clipboard.writeText(`页面：${window.location.pathname}\n${copyText}`);setCopiedText(copyText);}catch{}
 }
 return <div className="alert danger" role="alert">
  <WarningCircle size={22}/>
  <div className="alert-body">
   <span>{message}</span>
   {requestLines.length>0&&<div className="error-meta">
    {requestLines.map(line=><small className="mono" key={line}>{line}</small>)}
    <button type="button" className="text-button" onClick={copyInfo}><Copy size={14}/>{copiedText===copyText?'已复制排障信息':'复制排障信息'}</button>
   </div>}
  </div>
  {retry&&<button type="button" className="text-button" onClick={retry}><ArrowClockwise/>重试</button>}
 </div>;
}
export function ReadStatusBanner({items,hasStaleData}:{items:{label:string;message:string;requestId?:string;retry:()=>void}[];hasStaleData:boolean}){
 const [copied,setCopied]=useState('');
 async function copyInfo(item:{label:string;message:string;requestId?:string}){
  if(!item.requestId)return;
  try{await navigator.clipboard.writeText(`页面：${window.location.pathname}\n内容：${item.label}\n错误：${item.message}\n请求编号：${item.requestId}`);setCopied(item.requestId);}catch{}
 }
 if(!items.length)return null;
 const reasons=new Map<string,string[]>();
 for(const item of items)reasons.set(item.message,[...(reasons.get(item.message)??[]),item.label]);
 return <div className="read-status-banner" role="alert">
  <WarningCircle size={20}/>
  <div className="read-status-content">
   <strong>{hasStaleData?'部分内容未能更新，仍保留已读取的数据':'部分内容暂时无法读取'}</strong>
   <div className="read-status-reasons">{[...reasons].map(([message,labels])=><div key={message}><b>{labels.join('、')}</b>：{message}</div>)}</div>
   {items.map(item=><div className="read-status-item" key={item.label}>
    <span><b>{item.label}</b></span>
    {item.requestId&&<button type="button" className="text-button" onClick={()=>copyInfo(item)}><Copy size={14}/>{copied===item.requestId?'已复制':'复制编号'}</button>}
    <button type="button" className="text-button" onClick={item.retry}><ArrowClockwise size={15}/>重试</button>
   </div>)}
  </div>
 </div>;
}
export function Loading(){return <div className="loading" role="status" aria-label="正在加载" aria-busy="true"><div className="skeleton-lines" aria-hidden="true"><span/><span/><span/></div><span className="loading-message">正在加载资料…</span></div>;}
export function Empty({children}:{children:ReactNode}){return <div className="empty"><Package size={36} weight="light"/><p>{children}</p></div>;}
export function Badge({children,tone='neutral'}:{children:ReactNode;tone?:string}){return <span className={'badge '+tone}>{children}</span>;}
export function Modal({title,onClose,children,position='center',busy=false,footer,className=''}:{title:string;onClose:()=>void;children:ReactNode;position?:'center'|'right';busy?:boolean;footer?:ReactNode;className?:string}){
 const ref=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLElement|null>(null),backdropDown=useRef(false),titleId=useId();
 useEffect(()=>{
  trigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;ref.current?.showModal();
  const safe=ref.current?.querySelector<HTMLElement>('[data-dialog-safe-focus]');
  (safe??ref.current?.querySelector<HTMLElement>('.modal-head button'))?.focus({preventScroll:true});
  return()=>{ref.current?.close();trigger.current?.focus();};
 },[]);
 return <dialog className={`modal ${position==='right'?'modal-right':''} ${className}`} ref={ref} onCancel={event=>{event.preventDefault();if(!busy)onClose();}} onPointerDown={event=>{backdropDown.current=event.target===event.currentTarget;}} onClick={event=>{if(!busy&&backdropDown.current&&event.target===event.currentTarget)onClose();backdropDown.current=false;}} aria-label={title} aria-labelledby={titleId}><div className="modal-head"><h2 id={titleId}>{title}</h2><button type="button" className="icon-button" aria-label="关闭弹窗" disabled={busy} onClick={()=>{if(!busy)onClose();}}><X size={22}/></button></div><div className="modal-body">{children}</div>{footer&&<div className="modal-footer">{footer}</div>}</dialog>;
}
export function Feedback({error,requestId,success}:{error?:string;requestId?:string;success?:string}){return <>{error&&<ErrorBox message={error} requestId={requestId}/>}<div aria-live="polite">{success&&<div className="alert success"><CheckCircle size={20}/>{success}</div>}</div></>;}
export function PageHead({eyebrow:_eyebrow,title,description:_description,action,status}:{eyebrow?:string;title:string;description?:string;action?:ReactNode;status?:ReactNode}){return <div className="page-head"><div className="page-head-copy"><div className="page-title-row"><h1>{title}</h1>{status}</div></div>{action&&<div className="page-head-actions">{action}</div>}</div>;}
