import {useState,useRef,type ChangeEvent} from 'react';
import {CircleCheck as CheckCircle, Upload} from 'lucide-react';
import {api,ApiError,qty,type Detail,type Order} from './api';
import {Badge,ErrorBox,Feedback,Loading,Modal,useResource,invalidateResource} from './common';
import {useAuth} from './auth-context';
import {useOrderImagePreview} from './OrderImagePreview';
import {ChangePanel} from './ChangePanel';

export type OrderTask='source'|'attachments'|'history';

export function OrderTaskModal({order,task,onClose,onChanged}:{order:Order;task:OrderTask;onClose:()=>void;onChanged?:()=>void}){
 const {user}=useAuth();
 const id=encodeURIComponent(order.id);
 const r=useResource<Detail>(`/orders/${id}`,{cache:false});
 const imagePreview=useOrderImagePreview();
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [reqId,setReqId]=useState('');
 const [notice,setNotice]=useState('');
 const o=r.data;
 const title=task==='source'?'核对来源资料':task==='attachments'?'合同附件与图片':'历史协商记录';
 const canManage=user.role!=='supplier'&&user.role!=='follower'&&o?.canManage!==false;
 const isManual=o?.orderSource==='manual';
 const sourceReview=o?.sourceReview;
 const files=o?.attachments??[];
 const uploadInput=useRef<HTMLInputElement>(null);
 const [uploadCategory,setUploadCategory]=useState<'产品'|'最终确认'>('产品');

 async function uploadImage(e:ChangeEvent<HTMLInputElement>,category:'产品'|'最终确认'){
  const file=e.target.files?.[0];
  e.target.value='';
  if(!file)return;
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)){setError('仅支持 JPG、PNG、WEBP 格式图片');return;}
  if(file.size>5*1024*1024){setError('单张图片大小不能超过 5MB');return;}
  setBusy(true);setError('');setReqId('');setNotice('');
  try{
   const dataBase64=await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>{const s=String(reader.result??'');const idx=s.indexOf(',');idx>=0?resolve(s.slice(idx+1)):reject(new Error('图片读取失败'));};
    reader.onerror=()=>reject(new Error('图片读取失败'));
    reader.readAsDataURL(file);
   });
   await api(`/orders/${id}/images`,'POST',{category,fileName:file.name.slice(0,200),contentType:file.type,dataBase64});
   setNotice(`已上传${category}图片：${file.name}`);
   invalidateResource('/orders');r.reload();onChanged?.();
  }catch(err){setError((err as Error).message);setReqId(err instanceof ApiError?err.requestId:'');}
  finally{setBusy(false);}
 }

 async function resolve(){
  setBusy(true);setError('');setReqId('');setNotice('');
  try{await api(`/orders/${id}/resolve-supplier`,'POST',{});invalidateResource('/orders');r.reload();onChanged?.();}
  catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{setBusy(false);}
 }

 async function reconcileSource(){
  setBusy(true);setError('');setReqId('');setNotice('');
  try{
   const res=await api<{fetchedSequence:number;updated:boolean}>(`/orders/${id}/reconcile-source`,'POST',{});
   setNotice(res.updated?`已向尚达 PCM 补查并留档第 ${res.fetchedSequence} 版来源快照`:`已向尚达 PCM 核对最新来源（当前第 ${res.fetchedSequence} 版）`);
   invalidateResource('/orders');r.reload();onChanged?.();
  }catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{setBusy(false);}
 }

 async function adoptSourceDetails(sequence:number,scope:'all'|'type-only'='all'){
  setBusy(true);setError('');setReqId('');setNotice('');
  try{
   await api(`/orders/${id}/adopt-source-details`,'POST',{sequence,scope});
   setNotice(scope==='type-only'?`已采用第 ${sequence} 版订单类型，图片未改动`:`已采用第 ${sequence} 版来源资料`);
   invalidateResource('/orders');r.reload();onChanged?.();
  }catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{setBusy(false);}
 }

 async function confirmSourceDifferences(){
  if(!o?.sourceSequence)return;
  setBusy(true);setError('');setReqId('');setNotice('');
  try{
   await api(`/orders/${id}/confirm-source-differences`,'POST',{sequence:o.sourceSequence});
   setNotice('已确认来源差异，保留当前执行安排');
   invalidateResource('/orders');r.reload();onChanged?.();
  }catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{setBusy(false);}
 }

 async function syncAttachments(){
  setBusy(true);setError('');setReqId('');setNotice('');
  try{
   const res=await api<{total:number;verified:number;failed:number}>(`/orders/${id}/sync-attachments`,'POST',{});
   setNotice(res.failed===0?`已完成全部 ${res.verified}/${res.total} 个附件拉取与摘要校验`:`已校验 ${res.verified}/${res.total} 个附件，仍有 ${res.failed} 个未通过，请查看下方失败原因`);
   invalidateResource('/orders');r.reload();onChanged?.();
  }catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{setBusy(false);}
 }

 return <Modal title={title} busy={busy} onClose={onClose}>
  <p className="hint">{order.purchaseNo||'采购单号待填写'} · {order.sku||'SKU 待填写'}</p>
  {r.error&&<ErrorBox message={r.error} requestId={r.errorRequestId} retry={r.reload}/>}
  <Feedback error={error} requestId={reqId} success={notice}/>
  {!o&&!r.error&&<Loading/>}
  {o&&task==='source'&&<div className="form-stack">
   <p>采购批次号 {o.sourceBatchNo||'待核对'} · 来源数量 {qty(o.sourceQuantity)} {o.sourceUnit||''} · {o.sourceSequence?`第 ${o.sourceSequence} 版`:'版本待核对'}</p>
   {o.warnings?.map(message=><p key={message} className="field-err">{message}</p>)}
   {o.sourceNotices?.map(message=><p key={message} className="hint">{message}</p>)}
   {canManage&&!isManual&&<div className="button-group">
    {(o.sourceConflict||o.warnings?.includes('来源同步序号存在缺口')||o.warnings?.includes('附件待拉取核验，暂不可发布'))&&<button type="button" className="button" disabled={busy} onClick={reconcileSource}>向尚达 PCM 补查来源</button>}
    {(sourceReview?.pendingAttachments||files.some(file=>file.status!=='verified'))&&<button type="button" className="button" disabled={busy} onClick={syncAttachments}>拉取并校验附件</button>}
    {(user.role==='admin'||user.role==='superadmin')&&o.status==='review'&&<button type="button" className="button" disabled={busy} onClick={resolve}>重新核对档案关联</button>}
   </div>}
  {o.sourceConflict&&<section className="panel" aria-label={`来源第${o.sourceSequence}版需要核对的变化`}>
   <div className="section-head"><h2>来源第{o.sourceSequence}版需要核对的变化</h2><Badge>{o.sourceState}</Badge></div>
   <div className="inset source-differences">
    <div className="source-difference-group">
     <h3>来源版本间实际变化</h3>
     {o.sourceConflictDifferences?.length?o.sourceConflictDifferences.map(d=><div key={`change-${d.label}`}><strong>{d.label}</strong><span>原来源：{d.previous}</span><span>最新来源：{d.latest}</span></div>):<p className="hint">系统未找到可展示的来源内容变化，请向尚达 PCM 补查来源。</p>}
    </div>
    <div className="source-difference-group">
     <h3>最新来源与当前执行</h3>
     {o.sourceDifferences?.length?o.sourceDifferences.map(d=><div key={`current-${d.label}`}><strong>{d.label}</strong><span>当前协作：{d.current}</span><span>最新来源：{d.source}</span></div>):<p className="hint">最新来源与当前执行安排一致；本次提示来自来源版本间的实际变化。</p>}
    </div>
   </div>
   {canManage&&o.status==='review'&&!sourceReview&&!o.warnings?.includes('来源同步序号存在缺口')&&<div className="panel-actions">
    <button className="button primary" disabled={busy} onClick={confirmSourceDifferences}><CheckCircle/>确认已核对，保留当前执行安排</button>
    <span className="hint">只确认差异已核对，不会自动修改数量、交期或价格。</span>
   </div>}
  </section>}
  {sourceReview&&<section className="panel" aria-label="采用来源资料">
   <div className="section-head"><h2>采用第 {sourceReview.sequence} 版来源资料</h2><Badge tone="amber">待采用</Badge></div>
   <div className="inset source-differences">
    <div><strong>订单类型</strong><span>当前：{o.orderType||'未填写'}</span><span>来源：{sourceReview.orderType||sourceReview.orderTypeState}</span></div>
    {sourceReview.groups.map(group=>{
     const url=group.label==='产品图'?o.productImageUrl:o.finalConfirmImageUrl;
     return <div key={group.label}><strong>{group.label==='产品图'?'产品图片':group.label}</strong>
      <span>当前：{url?<button type="button" className="text-button" onClick={()=>imagePreview?.open({url,name:`当前${group.label}`})}>查看图片</button>:'无图片'}</span>
      <span>来源：{group.state==='有值'?`${group.files.length} 张`:group.state}</span>
      {!!group.files.length&&<ul>{group.files.map(file=><li key={JSON.stringify([file.attachmentId,file.version,file.category])}>
       {file.downloadUrl?<a className="inline-link" href={file.downloadUrl} target="_blank" rel="noreferrer">{file.fileName}</a>:file.fileName}{' '}
       <Badge tone={file.status==='verified'?'green':file.status==='failed'?'danger':'amber'}>{file.status==='verified'?'已校验':file.status==='failed'?'校验失败':'待校验'}</Badge>
       {file.lastError&&<small> · {file.lastError}</small>}
      </li>)}</ul>}
     </div>;
    })}
   </div>
   <div className="panel-actions"><button className="button primary" disabled={busy||!sourceReview.canAdopt} onClick={()=>adoptSourceDetails(sourceReview.sequence)}><CheckCircle/>确认采用本版来源资料</button>
    {!sourceReview.canAdopt&&sourceReview.canAdoptTypeOnly&&<button className="button" disabled={busy} onClick={()=>adoptSourceDetails(sourceReview.sequence,'type-only')}><CheckCircle/>仅采用订单类型</button>}
    {!sourceReview.canAdopt&&<span className="hint">{o.sourceAdoption?.all.join('。')||'当前账号没有采用权限'}</span>}</div>
  </section>}
  </div>}
  {o&&task==='attachments'&&<div className="form-stack">
   {files.length>0?<ul>{files.map(file=><li key={JSON.stringify([file.attachmentId,file.version,file.category])}>
    {file.downloadUrl?<a className="inline-link" href={file.downloadUrl} target="_blank" rel="noreferrer">{file.fileName}</a>:file.fileName}
    {' '}<Badge tone={file.status==='verified'?'green':file.status==='failed'?'danger':'amber'}>{file.status==='verified'?'已校验':file.status==='failed'?'校验失败':'待校验'}</Badge>
    {file.lastError&&<small> · {file.lastError}</small>}
   </li>)}</ul>:<p className="hint">暂无合同附件</p>}
   {canManage&&!isManual&&files.length>0&&<div><button type="button" className="button" disabled={busy} onClick={syncAttachments}>拉取并校验附件</button></div>}
   <input ref={uploadInput} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={event=>void uploadImage(event,uploadCategory)}/>
   {([{category:'产品',url:o.productImageUrl},{category:'最终确认',url:o.finalConfirmImageUrl}] as const).map(({category,url})=><div key={category} className="button-group">
    <strong>{category}图片</strong>
    {url?<><button type="button" className="text-button" onClick={()=>imagePreview?.open({url,name:`${o.sku} · ${category}图片`})}>查看原图</button><a className="text-button" href={url} download={`${o.sku||o.number}-${category}图片`}>下载原图</a></>:<span className="hint">暂无图片</span>}
    {canManage&&(o.status==='review'||isManual)&&<button type="button" className="button" disabled={busy} onClick={()=>{setUploadCategory(category);uploadInput.current?.click();}}><Upload size={16}/>上传{category}图片</button>}
   </div>)}
  </div>}
  {o&&task==='history'&&(o.changes.length?o.changes.map(change=><ChangePanel key={change.id} change={change} order={o} reload={()=>{r.reload();onChanged?.();}}/>):<p>暂无历史协商记录。</p>)}
 </Modal>;
}
