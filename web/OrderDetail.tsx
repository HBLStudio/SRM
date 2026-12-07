import {useEffect,useMemo,useRef,useState,type ChangeEvent,type FormEvent} from 'react';
import {Link,useLocation,useParams} from 'react-router-dom';
import {ArrowLeft,ClipboardText,WarningCircle,PaperPlaneTilt,ArrowsLeftRight,CheckCircle,UploadSimple,DownloadSimple,MagnifyingGlassPlus} from '@phosphor-icons/react';
import {api,ApiError,qty,time,today,orderStatus,isValidDate,type Detail} from './api';
import {useResource,invalidateResource,PageHead,Loading,ErrorBox,Badge,Empty,Modal,Feedback} from './common';
import {useAuth} from './App';
import {DateField} from './components/DateField';
import {SelectField} from './components/SelectField';
import {ShipmentForm} from './ShipmentForm';
import {ChangePanel} from './ChangePanel';
import {PersonBadge} from './PersonBadge';
import {SelectTag} from './SelectTag';
import {useOrderImagePreview,type PreviewImage} from './OrderImagePreview';
import {useBeforeUnloadGuard,useDetailSaveShortcut} from './useDetailShortcuts';
import {categoryFromContractType,computeDueDate} from '../shared/order-fields';
import './order-workbench.css';

function makeKey(){
 try{if(typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function')return crypto.randomUUID();}catch{}
 return `idem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}`;
}

function formatBytes(bytes:number):string{
 if(bytes<1024)return `${bytes} B`;
 if(bytes<1024*1024)return `${(bytes/1024).toFixed(1)} KB`;
 return `${(bytes/(1024*1024)).toFixed(2)} MB`;
}

function templateProductionFields(o:Detail):Array<[string,string]>{
 const t=o.contractType;
 if(t==='供应商合同-银'){
  return [['订单类型',o.orderType||'未填写'],['跟单员',o.follower||'未填写'],['石头重量',o.stoneWeight||'未填写'],['单个银重',o.singleSilverWeight||'未填写'],['总银重',o.totalSilverWeight||'未填写']];
 }
 if(t==='供应商合同-非银'){
  return [['订单类型',o.orderType||'未填写'],['跟单员',o.follower||'未填写'],['石头重量',o.stoneWeight||'未填写']];
 }
 if(t==='易发配件'){
  return [['订单类型',o.orderType||'未填写'],['跟单员',o.follower||'未填写']];
 }
 if(t==='金货'){
  return [['订单类型',o.orderType||'未填写'],['跟单员',o.follower||'未填写'],['金重',o.goldWeight||'未填写'],['总金重',o.totalGoldWeight||'未填写'],['成色',o.fineness||'未填写']];
 }
 return [['订单类型',o.orderType||'未填写'],['跟单员',o.follower||'未填写'],['石头重量',o.stoneWeight||'未填写'],['单个银重',o.singleSilverWeight||'未填写'],['总银重',o.totalSilverWeight||'未填写']];
}

function templatePricingFields(o:Detail):Array<[string,string]>{
 const t=o.contractType;
 if(t==='供应商合同-银'||t==='供应商合同-非银'){
  return [['银价',o.silverPrice||'未填写'],['工费',o.laborFee||'未填写'],['版费',o.versionFee||'未填写'],['合计',o.totalAmount||'未填写']];
 }
 if(t==='易发配件'){
  return [['银价',o.silverPrice||'未填写'],['工费',o.laborFee||'未填写'],['版费',o.versionFee||'未填写'],['合计',o.totalAmount||'未填写']];
 }
 if(t==='金货'){
  return [['工费',o.laborFee||'未填写'],['版费',o.versionFee||'未填写'],['金价',o.goldPrice||'未填写'],['连耗折足',o.chainLossToGold||'未填写'],['补口费',o.supplementFee||'未填写'],['单款总价',o.singleTotalPrice||'未填写'],['合计',o.totalAmount||'未填写']];
 }
 return [['银价',o.silverPrice||'未填写'],['工费',o.laborFee||'未填写'],['版费',o.versionFee||'未填写'],['合计',o.totalAmount||'未填写']];
}

export function OrderDetail(){
 const {id}=useParams();
 const {hash}=useLocation();
 const r=useResource<Detail>('/orders/'+id);
 const {user}=useAuth();
 const imagePreview=useOrderImagePreview();
 const [modal,setModal]=useState<'amend'|'cancel'|'link'|null>(null);
 const [purchaseNo,setPurchaseNo]=useState('');
 const [noCheck,setNoCheck]=useState<'idle'|'ok'|'taken'>('idle');
 const numberCheckVersion=useRef(0);
 const numberAction=useRef(false);
 const [error,setError]=useState(''),[reqId,setReqId]=useState(''),[notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false),[modalBusy,setModalBusy]=useState(false);
 const o=r.data;
 const canManagePurchaseNo=Boolean(o&&user.role!=='supplier'&&user.role!=='follower'&&o.canManage!==false&&o.status==='review');
 const purchaseNoDirty=canManagePurchaseNo&&purchaseNo.trim()!==(o?.purchaseNo??'').trim();
 const detailGallery=useMemo<PreviewImage[]>(()=>{
  if(!o)return [];
  const label=o.sku||o.number||'订单';
  const items:PreviewImage[]=[];
  if(o.productImageUrl)items.push({url:o.productImageUrl,name:`${label} · 产品图片`});
  if(o.finalConfirmImageUrl)items.push({url:o.finalConfirmImageUrl,name:`${label} · 最终确认图片`});
  return items;
 },[o]);
 const openGalleryImage=(url:string,title:string)=>{
  imagePreview?.open({url,name:title},detailGallery.length>1?{images:detailGallery,index:Math.max(0,detailGallery.findIndex(item=>item.url===url))}:undefined);
 };
 useBeforeUnloadGuard(purchaseNoDirty);
 useDetailSaveShortcut({
  canInvoke:canManagePurchaseNo&&purchaseNoDirty&&!busy&&Boolean(purchaseNo.trim()),
  onSave:()=>{void savePurchaseNo();},
 });
 const replyId=user.role==='supplier'?o?.changes?.find(change=>change.status==='pending'||(change.status==='resuming'&&change.resumeNotifiedAt))?.id:undefined;
 const loadedOrderId=o?.id;
 useEffect(()=>{
  if(!loadedOrderId||loadedOrderId!==id)return;
  const targetId=hash.slice(1);
  if(targetId==='supplier-replies'?!replyId:!['order-changes','order-shipments','order-source','order-source-adoption','order-details'].includes(targetId))return;
  const target=document.getElementById(targetId);
  target?.focus({preventScroll:true});target?.scrollIntoView({block:'start'});
 },[hash,id,loadedOrderId,replyId]);

 useEffect(()=>{
  numberCheckVersion.current++;
  if(o){setPurchaseNo(o.purchaseNo??'');setNoCheck('idle');}
 },[o?.id,o?.purchaseNo,o?.number]);

 async function checkPurchaseNo(val:string){
  const version=++numberCheckVersion.current;
  const trimmed=val.trim();
  if(!trimmed||!id){setNoCheck('idle');return;}
  try{
   const res=await api<{available:boolean}>(`/orders/check-number?number=${encodeURIComponent(trimmed)}&excludeId=${encodeURIComponent(id)}&batchNo=${encodeURIComponent(o?.sourceBatchNo??'')}`);
   if(version===numberCheckVersion.current)setNoCheck(res.available?'ok':'taken');
  }catch{
   if(version===numberCheckVersion.current)setNoCheck('idle');
  }
 }

 async function savePurchaseNo(){
  if(numberAction.current)return;
  const trimmed=purchaseNo.trim();
  if(!trimmed){setError('请填写采购单号');return;}
  numberAction.current=true;
  setBusy(true);setError('');setReqId('');setNotice('');
  try{
   await api(`/orders/${id}`,'PATCH',{number:trimmed});
   setNotice(`采购单号已保存为「${trimmed}」`);
   setNoCheck('ok');
   invalidateResource('/orders');r.reload();
  }catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{numberAction.current=false;setBusy(false);}
 }

 async function publish(){
  if(numberAction.current)return;
  const trimmed=purchaseNo.trim();
  if(!trimmed){setError('请先填写采购单号，再确认下发给供应商');return;}
  numberAction.current=true;
  setBusy(true);setError('');setReqId('');setNotice('');
  try{
   await api(`/orders/${id}/publish`,'POST',{purchaseNo:trimmed,expectedSourceSequence:o?.sourceSequence});
   setNotice('订单已确认并下发给供应商');
   invalidateResource('/orders');r.reload();
  }catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{numberAction.current=false;setBusy(false);}
 }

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
   invalidateResource('/orders');r.reload();
  }catch(err){setError((err as Error).message);setReqId(err instanceof ApiError?err.requestId:'');}
  finally{setBusy(false);}
 }

 async function resolve(){
  setBusy(true);setError('');setReqId('');setNotice('');
  try{await api(`/orders/${id}/resolve-supplier`,'POST',{});invalidateResource('/orders');r.reload();}
  catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{setBusy(false);}
 }

 async function reconcileSource(){
  setBusy(true);setError('');setReqId('');setNotice('');
  try{
   const res=await api<{fetchedSequence:number;updated:boolean}>(`/orders/${id}/reconcile-source`,'POST',{});
   setNotice(res.updated?`已向尚达 PCM 补查并留档第 ${res.fetchedSequence} 版来源快照`:`已向尚达 PCM 核对最新来源（当前第 ${res.fetchedSequence} 版）`);
   invalidateResource('/orders');r.reload();
  }catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{setBusy(false);}
 }

 async function adoptSourceDetails(sequence:number,scope:'all'|'type-only'='all'){
  setBusy(true);setError('');setReqId('');setNotice('');
  try{
   await api(`/orders/${id}/adopt-source-details`,'POST',{sequence,scope});
   setNotice(scope==='type-only'?`已采纳第 ${sequence} 版订单类型，图片未改动`:`已核对第 ${sequence} 版订单类型与图片`);
   invalidateResource('/orders');r.reload();
  }catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{setBusy(false);}
 }

 async function confirmSourceDifferences(){
  if(!o?.sourceSequence)return;
  setBusy(true);setError('');setReqId('');setNotice('');
  try{
   await api(`/orders/${id}/confirm-source-differences`,'POST',{sequence:o.sourceSequence});
   setNotice('已确认来源差异，保留当前执行安排');
   invalidateResource('/orders');r.reload();
  }catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{setBusy(false);}
 }

 async function syncAttachments(){
  setBusy(true);setError('');setReqId('');setNotice('');
  try{
   const res=await api<{total:number;verified:number;failed:number}>(`/orders/${id}/sync-attachments`,'POST',{});
   setNotice(res.failed===0?`已完成全部 ${res.verified}/${res.total} 个附件拉取与摘要校验`:`已校验 ${res.verified}/${res.total} 个附件，仍有 ${res.failed} 个未通过，请查看下方失败原因`);
   invalidateResource('/orders');r.reload();
  }catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{setBusy(false);}
 }

 if(r.loading&&!o)return <Loading/>;
 if(r.error&&!o)return <ErrorBox message={r.error} requestId={r.errorRequestId} retry={r.reload}/>;
 if(!o)return null;

 const supplier=user.role==='supplier';
 const canManage=!supplier&&user.role!=='follower'&&o.canManage!==false;
 const isManual=o.orderSource==='manual';
 const pending=o.changes.some(c=>['pending','resuming'].includes(c.status));
 const needsSupplierReply=Boolean(replyId);
 const productionFields=templateProductionFields(o);
 const pricingFields=templatePricingFields(o);
 const attachments=o.attachments??[];
 const sourceReview=o.sourceReview;
 const hasPendingAttachments=sourceReview?.pendingAttachments||attachments.some(a=>a.status!=='verified');
 const hasSeqGap=Boolean(o.warnings?.includes('来源同步序号存在缺口'));
 const hasAttachmentBlock=Boolean(o.warnings?.includes('附件待拉取核验，暂不可发布'));
 const category=o.category||categoryFromContractType(o.contractType);
 const unit=o.unit||'件';
 const autoDuePreview=o.supplierLeadDays!==null&&o.supplierLeadDays!==undefined?computeDueDate(today(),o.supplierLeadDays):'';
 const currentChange=o.changes.find(change=>change.status==='pending'||change.status==='resuming');
 const nextStep=o.status==='review'?'采购核对并下发订单':currentChange?.status==='resuming'?(currentChange.resumeNotifiedAt?'供应商确认恢复生产':'采购登记恢复生产通知'):currentChange?.kind==='cancel'&&currentChange.proposed.cancelQuantity===undefined?(currentChange.receivedAt?'采购填写最终协商数量':'供应商确认收到暂停通知，采购填写最终协商数量'):currentChange?'供应商核对并回复协商方案':o.sourceConflict?'采购核对来源差异':o.remainingQuantity===null?'采购核对交付数量':Number(o.remainingQuantity)===0?'订单已发齐':'供应商登记实际发货';

 return <>
  <Link to="/orders" className="back-link"><ArrowLeft/>返回订单</Link>
  <PageHead
   title={o.sku||'待核对产品'}
   status={<div className="detail-heading-meta"><span>{o.purchaseNo||'采购单号待填写'} · {o.supplierName} · 采购负责人：</span><PersonBadge name={o.buyerName} avatarUrl={o.buyerAvatarUrl} size="xs" fallback="待分配"/>{category&&<SelectTag value={category}/>}{o.orderSource==='manual'&&<Badge tone="accent">采购自建</Badge>}<Badge tone={o.productionState!=='normal'||o.status==='review'||o.remainingQuantity===null?'amber':'green'}>{orderStatus(o)}</Badge></div>}
   action={needsSupplierReply?<a className="button" href="#supplier-replies">查看待回复事项</a>:undefined}
  />
  {r.error&&<ErrorBox message={`${r.error}；保留已载入订单和未提交内容。`} requestId={r.errorRequestId} retry={r.reload}/>}
  <Feedback error={error} requestId={reqId} success={notice}/>
  <section className="panel order-detail-overview" aria-label="当前执行安排">
   <div className="section-head"><h2>当前执行安排</h2><span className="page-status">下一步 · {nextStep}</span></div>
   <dl className="inset order-execution-summary">
    <div><dt>最晚交期</dt><dd>{o.dueDate||'待确认'}</dd></div>
    <div><dt>当前应交总量</dt><dd>{qty(o.effectiveQuantity)} {unit}</dd></div>
    <div><dt>已正式发货</dt><dd>{qty(o.shippedQuantity)} {unit}</dd></div>
    <div><dt>剩余应发</dt><dd>{qty(o.remainingQuantity)} {unit}</dd></div>
   </dl>
   <nav className="inset order-detail-nav" aria-label="订单详情分区">
    <a href="#order-details">订单资料</a>{!supplier&&!isManual&&<a href="#order-source">来源资料</a>}<a href="#order-changes">变更记录</a><a href="#order-shipments">正式发货记录</a>
   </nav>
  </section>
  {o.productionState!=='normal'&&<div className="alert warning"><WarningCircle size={24}/><span>{o.productionState==='pause_requested'?'采购要求暂停生产。确认收到与同意最终取消是两件事，请分别回复。':'正在协商恢复生产。请采购通知，再由供应商确认恢复。'}<small>已实际发出的货物仍可如实补录，最终数量按最新已发记录核对。</small></span></div>}
  {o.sourceConflict&&<div className="alert warning"><ArrowsLeftRight size={24}/><span>来源有待核对的版本，当前执行安排已保留。<small>来源第{o.sourceSequence}版数量 {qty(o.sourceQuantity)} {o.sourceUnit||'单位待核对'}；当前应交 {qty(o.effectiveQuantity)} {unit}。</small></span></div>}
  {!supplier&&!isManual&&<section className="panel order-detail-section" id="order-source" aria-label="来源资料"><div className="section-head"><h2>来源资料</h2>{Boolean(o.sourceSequence)&&<Badge>第 {o.sourceSequence} 版</Badge>}</div><dl className="inset order-execution-summary"><div><dt>采购批次号</dt><dd>{o.sourceBatchNo||'待核对'}</dd></div><div><dt>来源下单数量</dt><dd>{qty(o.sourceQuantity)} {o.sourceUnit||''}</dd></div><div><dt>来源状态</dt><dd>{o.sourceState||'待核对'}</dd></div></dl></section>}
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
  {!supplier&&sourceReview&&<section className="panel order-detail-section" id="order-source-adoption" tabIndex={-1} aria-label="核对来源订单类型与图片">
   <div className="section-head"><h2>核对第 {sourceReview.sequence} 版订单类型与图片</h2><Badge tone="amber">待采纳</Badge></div>
   <div className="inset source-differences">
    <div><strong>订单类型</strong><span>当前：{o.orderType||'未填写'}</span><span>来源：{sourceReview.orderType||sourceReview.orderTypeState}</span></div>
    {sourceReview.groups.map(group=>{
     const url=group.label==='产品图'?o.productImageUrl:o.finalConfirmImageUrl;
     return <div key={group.label}><strong>{group.label==='产品图'?'产品图片':group.label}</strong>
      <span>当前：{url?<button type="button" className="text-button" onClick={()=>openGalleryImage(url,`当前${group.label}`)}>查看图片</button>:'无图片'}</span>
      <span>来源：{group.state==='有值'?`${group.files.length} 张`:group.state}</span>
      {!!group.files.length&&<ul>{group.files.map(file=><li key={JSON.stringify([file.attachmentId,file.version,file.category])}>
       {file.downloadUrl?<a className="inline-link" href={file.downloadUrl} target="_blank" rel="noreferrer">{file.fileName}</a>:file.fileName}{' '}
       <Badge tone={file.status==='verified'?'green':file.status==='failed'?'danger':'amber'}>{file.status==='verified'?'已校验':file.status==='failed'?'校验失败':'待校验'}</Badge>
       {file.lastError&&<small> · {file.lastError}</small>}
      </li>)}</ul>}
     </div>;
    })}
   </div>
   <div className="panel-actions"><button className="button primary" disabled={busy||!sourceReview.canAdopt} onClick={()=>adoptSourceDetails(sourceReview.sequence)}><CheckCircle/>确认采纳订单类型与图片</button>
    {!sourceReview.canAdopt&&sourceReview.canAdoptTypeOnly&&<button className="button" disabled={busy} onClick={()=>adoptSourceDetails(sourceReview.sequence,'type-only')}><CheckCircle/>仅采纳订单类型</button>}
    {!sourceReview.canAdopt&&<span className="hint">{o.sourceAdoption?.all.join('。')||'当前账号没有采纳权限'}</span>}</div>
  </section>}
  <div className="detail-grid">
   <div className="detail-main">
    <section className="panel order-detail-section" id="order-details">
     <div className="section-head">
      <h2>订单资料</h2>
      <div className="button-group">
       {canManage&&!isManual&&(hasSeqGap||o.sourceConflict||hasAttachmentBlock)&&<button className="button" disabled={busy} onClick={reconcileSource}>向尚达 PCM 补查来源</button>}
       {canManage&&!isManual&&hasPendingAttachments&&<button className="button" disabled={busy} onClick={syncAttachments}>拉取并校验附件</button>}
       {(user.role==='admin'||user.role==='superadmin')&&o.status==='review'&&!isManual&&<button className="button" disabled={busy} onClick={resolve}>重新核对档案关联</button>}
       {canManage&&o.status==='review'&&<button className="button primary" onClick={publish} disabled={busy||!!o.publishBlockers?.length}>核对并发布<PaperPlaneTilt/></button>}
      </div>
     </div>
     {canManage&&o.status==='review'&&<div className="purchase-no-bar">
      {!!o.publishBlockers?.length&&<p className="field-err">暂不能下发。{o.publishBlockers.join('。')}</p>}
      <div className="purchase-no-row">
       <label className="purchase-no-field">
        <span>{o.sourceBatchNo?'采购单号（本批可共用，跨批次唯一）':'采购单号（唯一校验，确认后下发给供应商）'}</span>
        <div className="purchase-no-input-group">
         <input value={purchaseNo} readOnly={busy} onChange={e=>{numberCheckVersion.current++;setPurchaseNo(e.target.value);setNoCheck('idle');}} onBlur={()=>void checkPurchaseNo(purchaseNo)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&purchaseNo.trim()&&!busy){e.preventDefault();void savePurchaseNo();}}} placeholder={o.sourceBatchNo?'填写本批采购单号':'请填写采购单号'} maxLength={100}/>
         <button type="button" className="button" disabled={busy||!purchaseNo.trim()} onClick={savePurchaseNo}>{busy?'保存中…':'保存单号'}</button>
         {purchaseNoDirty&&<span className="save-dirty-badge" role="status">未保存修改 · Ctrl+S 保存</span>}
        </div>
       </label>
       {noCheck==='ok'&&<small className="field-ok"><CheckCircle size={14}/> 采购单号可用</small>}
       {noCheck==='taken'&&<small className="field-err"><WarningCircle size={14}/> 其他批次或采购员自建订单已使用该采购单号，请修改后再发布</small>}
      </div>
      <p className="hint">点击「核对并发布」后，采购日期将记录为今日（{today()}）{autoDuePreview?`，最晚交期按供应商货期 ${o.supplierLeadDays} 天自动计算为 ${autoDuePreview}`:''}。</p>
     </div>}
     <dl className="details">
      <div><dt>采购单号</dt><dd className="mono">{o.purchaseNo||'待填写'}</dd></div>
      <div><dt>品类 / 合同类型</dt><dd>{category?<SelectTag value={category}/>:'未分类'}{o.contractType&&o.contractType!==category?`（${o.contractType}）`:''}</dd></div>
      <div><dt>采购日期</dt><dd>{o.purchaseDate||'待下发后生成'}</dd></div>
      <div><dt>最晚交期</dt><dd>{o.dueDate||((o.contractType==='易发配件'||o.contractType==='金货')?'跳过工费确认模板留空':'待确认')}</dd></div>
      <div><dt>材质 / 款式</dt><dd>{o.material?<SelectTag value={o.material}/>:'未填写'} {' / '} {o.style?<SelectTag value={o.style}/>:'未填写'}</dd></div>
      <div><dt>采购单位</dt><dd><SelectTag value={unit}/></dd></div>
      <div><dt>规格</dt><dd>{o.specification||'未填写'}</dd></div>
      <div><dt>品质要求</dt><dd>{o.quality||'未填写'}</dd></div>
      {productionFields.map(([label,val])=><div key={label}><dt>{label}</dt><dd>{label==='订单类型'&&o.orderType?<SelectTag value={o.orderType}/>:label==='跟单员'?<PersonBadge name={o.follower} avatarUrl={o.followerAvatarUrl} size="xs" fallback="未填写"/>:val}</dd></div>)}
      <div className="wide"><dt>生产要求</dt><dd>{o.requirements||'未填写'}</dd></div>
      <div className="wide"><dt>供应商备注</dt><dd>{o.notes||'无'}</dd></div>
     </dl>
     <div className="inset order-images-strip">
      <div className="order-image-box">
       <div className="order-image-head">
        <h3>产品图片</h3>
        <div className="order-image-head-actions">
         {o.productImageUrl&&<a className="text-button" href={o.productImageUrl} download={`${o.sku||o.number||'订单'}-产品图片`}><DownloadSimple size={15}/>下载原图</a>}
         {canManage&&(o.status==='review'||isManual)&&<label className="text-button upload-trigger"><UploadSimple size={15}/>上传图片<input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={e=>void uploadImage(e,'产品')}/></label>}
        </div>
       </div>
       {o.productImageUrl?<button type="button" className="detail-thumb-button" title="悬停预览，点击缩放查看" onMouseEnter={event=>imagePreview?.showHover({url:o.productImageUrl!,name:`${o.sku||o.number} · 产品图片`},event.currentTarget.getBoundingClientRect())} onMouseLeave={()=>imagePreview?.hideHover()} onClick={()=>openGalleryImage(o.productImageUrl!,`${o.sku||o.number} · 产品图片`)}><img src={o.productImageUrl} alt="产品图片"/><span className="detail-thumb-zoom" aria-hidden="true"><MagnifyingGlassPlus size={16}/></span></button>:<p className="hint">暂无产品图片</p>}
      </div>
      <div className="order-image-box">
       <div className="order-image-head">
        <h3>最终确认图片</h3>
        <div className="order-image-head-actions">
         {o.finalConfirmImageUrl&&<a className="text-button" href={o.finalConfirmImageUrl} download={`${o.sku||o.number||'订单'}-最终确认图片`}><DownloadSimple size={15}/>下载原图</a>}
         {canManage&&(o.status==='review'||isManual)&&<label className="text-button upload-trigger"><UploadSimple size={15}/>上传图片<input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={e=>void uploadImage(e,'最终确认')}/></label>}
        </div>
       </div>
       {o.finalConfirmImageUrl?<button type="button" className="detail-thumb-button" title="悬停预览，点击缩放查看" onMouseEnter={event=>imagePreview?.showHover({url:o.finalConfirmImageUrl!,name:`${o.sku||o.number} · 最终确认图片`},event.currentTarget.getBoundingClientRect())} onMouseLeave={()=>imagePreview?.hideHover()} onClick={()=>openGalleryImage(o.finalConfirmImageUrl!,`${o.sku||o.number} · 最终确认图片`)}><img src={o.finalConfirmImageUrl} alt="最终确认图片"/><span className="detail-thumb-zoom" aria-hidden="true"><MagnifyingGlassPlus size={16}/></span></button>:<p className="hint">暂无最终确认图片</p>}
      </div>
     </div>
     {pricingFields.length>0&&<div className="inset"><h3>合同计价与结算</h3><dl className="details">{pricingFields.map(([label,val])=><div key={label}><dt>{label}</dt><dd>{val}</dd></div>)}</dl></div>}
     {o.warnings&&o.warnings.length>0&&<div className="inset"><h3>发布前待核对</h3><ul>{o.warnings.map(w=><li key={w}>{w}</li>)}</ul></div>}
     {!supplier&&o.sourceNotices&&o.sourceNotices.length>0&&<div className="inset"><h3>来源提示（不阻断发布）</h3><ul>{o.sourceNotices.map(w=><li key={w}>{w}</li>)}</ul></div>}
     {canManage&&o.status==='published'&&<div className="panel-actions"><button className="button" disabled={pending} onClick={()=>setModal('amend')}>提出订单变更</button><button className="button caution" disabled={pending} onClick={()=>setModal('cancel')}>申请取消明细</button><button className="text-button" onClick={()=>setModal('link')}>关联换供应商原单</button></div>}
    </section>
    {attachments.length>0&&<section className="panel">
     <div className="section-head">
      <h2>合同附件与图片</h2>
      <div className="button-group">
       <Badge>{attachments.filter(a=>a.status==='verified').length} / {attachments.length} 已校验</Badge>
       {canManage&&!isManual&&<button className="button" disabled={busy} onClick={syncAttachments}>刷新拉取附件</button>}
      </div>
     </div>
     <div className="inset">
      <ul>
       {attachments.map(a=><li key={JSON.stringify([a.attachmentId,a.version,a.category])}>
        <strong>[{a.category}] {a.fileName}</strong>（{formatBytes(a.byteSize)}）{' '}
        <Badge tone={a.status==='verified'?'green':a.status==='failed'?'danger':'amber'}>{a.status==='verified'?'已校验':a.status==='failed'?'拉取失败':'待拉取'}</Badge>{' '}
        {a.downloadUrl&&<a className="inline-link" href={a.downloadUrl} target="_blank" rel="noreferrer">查看 / 下载</a>}
        {!supplier&&a.lastError&&<small className="muted"> · {a.lastError}</small>}
       </li>)}
      </ul>
     </div>
    </section>}
    <section id="order-changes" className="order-detail-section" aria-labelledby="order-changes-title" tabIndex={-1}>
     <h2 id="order-changes-title" className="standalone-title">变更记录</h2>
     {o.changes.length===0?<div className="panel"><Empty>这笔订单暂无变更记录。</Empty></div>:[...o.changes].sort((first,second)=>Number(second.id===currentChange?.id)-Number(first.id===currentChange?.id)).map(c=><ChangePanel key={c.id} change={c} order={o} reload={r.reload} replyTarget={c.id===replyId}/>)}
    </section>
    <section className="panel order-detail-section" id="order-shipments" aria-labelledby="order-shipments-title" tabIndex={-1}>
     <div className="section-head"><h2 id="order-shipments-title">正式发货记录</h2><Badge>{o.shipments.length} 批</Badge></div>
     {!o.shipments.length?<Empty>尚无正式发货。保存的草稿不显示在这里。</Empty>:<div className="shipment-history">{o.shipments.map((s,i)=><article key={s.id}><div className="timeline-dot"/><div><strong>{qty(s.quantity)} {unit}</strong>{s.shipmentNo&&<span className="mono muted"> · {s.shipmentNo}</span>}<span className="muted"> · {s.shippedOn} 发货</span>{(s.singleSilverWeight||s.totalSilverWeight||s.stoneWeight)&&<p className="muted">单个银重：{s.singleSilverWeight||'—'} · 总银重：{s.totalSilverWeight||'—'} · 石头重量：{s.stoneWeight||'—'}</p>}<p>{s.note||'无补充说明'}</p><small>{s.actorName} · {time(s.createdAt)} 确认</small></div><Badge>第{o.shipments.length-i}批</Badge></article>)}</div>}
     <p className="panel-note">正式记录保存实际发货事实。更正、作废及删除规则尚待确认，初版暂不提供入口。</p>
    </section>
   </div>
   <aside className="detail-aside">
    {supplier?<ShipmentForm order={o} reload={r.reload}/>:canManage&&<section className="panel guide"><ClipboardText size={27}/><h2>协作操作提示</h2><ol><li>核对来源资料和批次采购单号后发布订单。</li><li>下发后自动记录采购日期并按供应商货期计算最晚交期。</li><li>数量、规格、交期变化，由采购提出，供应商确认后生效。</li><li>取消时先要求暂停生产，再协商最终取消数量。</li></ol><p className="hint">复制提醒文案不会记为“已通知”，请在实际发送微信后单独登记。</p></section>}
   </aside>
  </div>
  {modal&&<Modal title={modal==='amend'?'提出订单变更':modal==='cancel'?'申请取消产品明细':'关联换供应商的原单'} onClose={()=>setModal(null)} busy={modalBusy}><ProposalForm kind={modal} order={o} onBusyChange={setModalBusy} done={()=>{setModal(null);invalidateResource('/orders','/changes');r.reload();}}/></Modal>}
 </>;
}

function ProposalForm({kind,order,done,onBusyChange}:{kind:'amend'|'cancel'|'link';order:Detail;done:()=>void;onBusyChange:(busy:boolean)=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[reqId,setReqId]=useState('');
 const idemKey=useRef<string>(makeKey());
 const candidates=useResource<Detail[]>(kind==='link'?'/orders':null);

 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  const f=new FormData(e.currentTarget),dueDate=String(f.get('dueDate')??'');
  if(kind==='amend'&&!isValidDate(dueDate)){setError('请按 YYYY-MM-DD 填写有效的最晚交期');setReqId('');return;}
  setBusy(true);onBusyChange(true);setError('');setReqId('');
  const body=kind==='amend'
   ?{kind,reason:f.get('reason'),quantity:f.get('quantity'),dueDate,requirements:f.get('requirements'),specification:f.get('specification')}
   :kind==='cancel'
    ?{kind,reason:f.get('reason')}
    :{previousOrderId:f.get('previousOrderId'),reason:f.get('reason')};
  try{
   await api(`/orders/${order.id}/${kind==='link'?'link':'changes'}`,'POST',body,{idempotencyKey:idemKey.current});
   idemKey.current=makeKey();
   done();
  }catch(err){
   setError((err as Error).message);
   setReqId(err instanceof ApiError?err.requestId:'');
   if(err instanceof ApiError&&[400,403,404,409].includes(err.status))idemKey.current=makeKey();
  }finally{
   setBusy(false);onBusyChange(false);
  }
 }

 return <form className="form-stack" onSubmit={submit}>
  {kind==='amend'&&<>
   <label>变更后的应交总量（{order.unit||'件'}）<input name="quantity" inputMode="decimal" defaultValue={qty(order.effectiveQuantity)} required/></label>
   <p className="hint">这里填订单应交总量，包含已经发出的部分。</p>
   <DateField label="变更后的最晚交期" name="dueDate" defaultValue={order.dueDate} required/>
   <label>规格<textarea name="specification" defaultValue={order.specification} maxLength={10000}/></label>
   <label>生产要求<textarea name="requirements" defaultValue={order.requirements} maxLength={10000}/></label>
  </>}
  {kind==='cancel'&&<div className="alert warning">提交后立即记录暂停生产要求；原应交量和已发记录保留，最终取消数量由双方另行确认。</div>}
  {kind==='link'&&<>
   <p className="hint">重新下单仍在尚达 PCM 完成或自建采购单。此处只关联已经推送的新旧订单，需先核实原单最终取消量和新单转交数量。</p>
   <SelectField label="选择已确认取消的原单" name="previousOrderId" required options={(candidates.data??[]).filter(candidate=>candidate.id!==order.id&&candidate.supplierName!==order.supplierName).map(candidate=>({value:candidate.id,label:`${candidate.number} · ${candidate.supplierName} · ${candidate.sku}`}))} unavailable={candidates.loading?'正在读取原单…':candidates.error?'读取订单失败，请稍后重试。':undefined}/>
  </>}
  <label>{kind==='link'?'核实转交数量与关联说明':'原因与协商说明'}<textarea name="reason" placeholder={kind==='link'?'请说明原单取消结果、核实转交的数量':'请写清此次调整的原因'} required maxLength={1000}/></label>
  <Feedback error={error} requestId={reqId}/>
  <button className="button primary full" disabled={busy}>{busy?'正在保存…':kind==='cancel'?'提交暂停生产与取消申请':kind==='link'?'确认已核实并关联':'提交，等待供应商确认'}</button>
 </form>;
}
