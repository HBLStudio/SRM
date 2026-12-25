import {orderListLink} from './order-list-links';
import {Link} from 'react-router-dom';
import {useEffect,useRef,useState,type ClipboardEvent} from 'react';
import {Download,ImagePlus,X} from 'lucide-react';
import {ExportModal} from './ExportModal';
import {noticeWorkbook,type Notice} from './notice-export';
import {api,type DispatchBatchDetail,type Order} from './api';
import {BusinessTime,formatDateTime as time} from './BusinessTime';
import {RecordOrderNumber} from './OrderNumberText';
import {Empty,ErrorBox,Feedback,Loading,Modal,invalidateResource} from './common';
import {useAuth} from './auth-context';
import {listPath,Pagination,useListQuery,usePagedResource,type Paged} from './pagination';
import {WorkbenchSearch} from './ListWorkbench';
import {NoticeChoices,useNoticeSummary} from './NoticeChoices';
import {RecordWorkbenchConditions,recordFilter,recordTimeSort} from './RecordWorkbenchConditions';
import {RecordWorkbench,type RecordColumn} from './RecordWorkbench';
import {workbenchOrderLink} from './WorkbenchMenu';
import {OrderImageCell,useOrderImagePreview} from './OrderImagePreview';

function useNotices(list:ReturnType<typeof useListQuery>,status:string,sort:string){
 const file=list.params.get('file'),order=list.params.get('order');
 const scoped=file!==null||order!==null;
 const path=listPath('/contract-notices',list.page,list.q,{status,sort},list.pageSize);
 const ordinary=usePagedResource<Notice>(scoped?null:path,list.page,list.setPage);
 const counts=useNoticeSummary(list.q,!scoped&&!!status);
 const scopeKey=JSON.stringify([file,order,list.q,sort]);
 const [result,setResult]=useState<{key:string;items:Notice[];error:string}|null>(null);
 const [version,setVersion]=useState(0);
 const query=list.q;
 useEffect(()=>{
  if(!scoped)return;
  let active=true;
  setResult(null);
  async function read(){
   const target=file??order??'';
   if(!/^[a-zA-Z0-9_-]+$/.test(target)||file!==null&&order!==null)throw new Error('无法识别当前变更范围，请从订单重新打开。');
   const orders=file?(await api<DispatchBatchDetail>(`/dispatch-batches/${target}`)).orders:[await api<Order>(`/orders/${target}`)];
   const ids=new Set(orders.map(row=>row.id));
   const numbers=new Set(orders.map(row=>row.purchaseNo));
   const search=query||(numbers.size===1?orders[0]?.purchaseNo:'')||'';
   const found=new Map<string,Notice>();
   for(let page=1;active&&ids.size;page++){
    const response=await api<Paged<Notice>>(listPath('/contract-notices',page,search,{sort},200));
    if(response.page!==page||response.pageSize<1)throw new Error('变更记录页码异常，请重试。');
    for(const item of response.items)if(ids.has(item.orderId))found.set(item.id,item);
    if(page*response.pageSize>=response.total)break;
   }
   if(active)setResult({key:scopeKey,items:[...found.values()],error:''});
  }
  read().catch(reason=>{if(active)setResult({key:scopeKey,items:[],error:(reason as Error).message});});
  return()=>{active=false;};
 },[scoped,scopeKey,file,order,query,sort,version]);
 const current=result?.key===scopeKey?result:null;
 const matched=current?.items.filter(item=>!status||Boolean(item.confirmedAt)===(status==='已确认'))??[];
 const pageSize=list.pageSize,total=matched.length,pageCount=Math.max(1,Math.ceil(total/pageSize));
 const page=Math.min(list.page,pageCount);
 useEffect(()=>{
  if(scoped&&current&&!current.error&&page!==list.page)list.setPage(page);
 },[scoped,current,page,list.page,list.setPage]);
 if(!scoped)return {...ordinary,key:path,scope:'',scopedRows:undefined,noticeCounts:status?counts.data:ordinary.data&&Array.isArray(ordinary.data)?{total:ordinary.total,items:ordinary.items}:ordinary.data,
  reload:()=>{ordinary.reload();if(status)counts.reload();}};
 const items=matched.slice((page-1)*pageSize,page*pageSize);
 const data=current&&!current.error?{items,total,page,pageSize}:null;
 const summary=current&&!current.error?{items:current.items,total:current.items.length}:null;
 return {items,total,page,pageSize,pageCount,data,scopedRows:matched,noticeCounts:summary,key:scopeKey+':'+status+':'+page,scope:file?'本文件':'本款',loading:!current,error:current?.error??'',reload:()=>setVersion(value=>value+1)};
}

function duration(row:Notice){
 if(!row.confirmedAt)return '待确认';
 if(row.seconds==null||!String(row.seconds).trim())return '未记录';
 const seconds=Number(row.seconds);
 if(!Number.isFinite(seconds)||seconds<0)return '时间待核对';
 const parts=[Math.floor(seconds/86400),Math.floor(seconds/3600)%24,Math.floor(seconds/60)%60,seconds%60];
 return parts.map((part,index)=>part?`${part}${['天','小时','分','秒'][index]}`:'').filter(Boolean).join(' ')||'0秒';
}

function ChangeValues({record}:{record:Notice}){
 return <div className="change-values">{record.changes.map((change,index)=><div key={index} className="change-line">
  <span>{change.label}</span>{' '}<span>{change.before||'空'}</span>{' → '}<strong>{change.after||'空'}</strong>
 </div>)}</div>;
}

const pendingPurchase='待采购确认并通知';
const proofLimit=10;
type ProofImage={file:File;url:string;status:'loading'|'ready'|'invalid'};
type ReviewAction='purchase-confirm'|'supplier-confirm'|'proxy-confirm';
const actionLabels:Record<ReviewAction,string>={
 'purchase-confirm':'确认并通知供应商',
 'supplier-confirm':'确认变更',
 'proxy-confirm':'代供应商确认变更',
};

function confirmationMethod(row:Notice){
 if(row.confirmedAt)return row.confirmationMethod==='buyer_proxy'?'采购代确认':'供应商自行确认';
 return row.notifiedAt?'待供应商确认':pendingPurchase;
}

function EvidenceThumbnails({record}:{record:Notice}){
 const preview=useOrderImagePreview();
 if(!record.evidence?.length)return <span className="hint">—</span>;
 const images=record.evidence.map(item=>({
  url:`/api/contract-notices/${encodeURIComponent(record.id)}/evidence/${encodeURIComponent(item.id)}`,
  name:item.fileName,
 }));
 const open=(index:number)=>preview?.open(images[index]!,{images,index});
 return <div className="change-evidence-thumbnails">
  {images.slice(0,2).map((image,index)=><OrderImageCell key={image.url} url={image.url} alt={`聊天截图 ${index+1} · ${image.name}`} download={false} onView={()=>open(index)}/>)}
  <button type="button" className="text-button" aria-label={`查看全部 ${images.length} 张聊天截图`} onClick={()=>open(0)}>{images.length} 张</button>
 </div>;
}

export function ChangesPage(){
 const {user}=useAuth();
 const imagePreview=useOrderImagePreview();
 const supplier=user.role==='supplier';
 const [exportOpen,setExportOpen]=useState(false);
 const list=useListQuery('contract-notices');
 const requested=list.params.get('status');
 const status=requested==='待确认'||requested==='已确认'?requested:'';
 const sort=list.params.get('sort')??'';
 const records=useNotices(list,status,sort);
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [review,setReview]=useState<Notice|null>(null);
 const [reviewAction,setReviewAction]=useState<ReviewAction>('purchase-confirm');
 const [proofs,setProofs]=useState<ProofImage[]>([]);
 const [draggingProofs,setDraggingProofs]=useState(false);
 const proofUrls=useRef(new Set<string>());
 const upload=useRef<HTMLInputElement>(null);
 const pastedCount=useRef(0);
 const [result,setResult]=useState('');
 useEffect(()=>{
  const urls=proofUrls.current;
  return()=>{urls.forEach(url=>URL.revokeObjectURL(url));urls.clear();};
 },[]);

 function closeReview(){
  setReview(null);
  proofUrls.current.forEach(url=>URL.revokeObjectURL(url));
  proofUrls.current.clear();
  setProofs([]);
  setDraggingProofs(false);
 }
 function openReview(record:Notice,next:ReviewAction){
  pastedCount.current=0;
  setError('');setReviewAction(next);setReview(record);
 }
 function addProofFiles(picked:File[]){
  if(busy||!picked.length)return;
  if(proofs.length+picked.length>proofLimit){setError(`最多上传 ${proofLimit} 张聊天截图`);return;}
  if(picked.some(file=>!['image/jpeg','image/png','image/webp'].includes(file.type))){setError('请选择 JPG、PNG 或 WEBP 图片');return;}
  if(picked.some(file=>file.size===0||file.size>5*1024*1024)){setError('请选择非空且不超过 5 MB 的图片');return;}
  const totalBytes=[...proofs.map(proof=>proof.file),...picked].reduce((total,file)=>total+file.size,0);
  if(totalBytes>25*1024*1024){setError('聊天截图合计不能超过 25 MB');return;}

  const additions=picked.map((file):ProofImage=>{
   const url=URL.createObjectURL(file);
   proofUrls.current.add(url);
   return {file,url,status:'loading'};
  });
  setError('');
  setProofs(current=>[...current,...additions]);
 }
 function setProofStatus(url:string,status:ProofImage['status']){
  setProofs(current=>current.map(proof=>proof.url===url?{...proof,status}:proof));
 }
 function removeProof(url:string){
  URL.revokeObjectURL(url);
  proofUrls.current.delete(url);
  setProofs(current=>current.filter(proof=>proof.url!==url));
  setError('');
 }
 function openProof(url:string,trigger:HTMLButtonElement){
  const images=proofs.filter(proof=>proof.status==='ready').map(proof=>({url:proof.url,name:proof.file.name}));
  const index=images.findIndex(image=>image.url===url);
  if(index<0)return;
  trigger.focus({preventScroll:true});
  imagePreview?.open(images[index]!,{images,index});
 }
 function pasteProof(event:ClipboardEvent<HTMLDialogElement>){
  const directFiles=Array.from(event.clipboardData.files);
  const files=directFiles.length?directFiles:Array.from(event.clipboardData.items).flatMap(item=>{
   if(item.kind!=='file')return [];
   const file=item.getAsFile();
   return file?[file]:[];
  }).filter(file=>file.type.startsWith('image/'));
  if(!files.length)return;
  event.preventDefault();
  addProofFiles(files.map(file=>{
   const suffix=file.type==='image/jpeg'?'jpg':file.type.split('/')[1];
   return new File([file],`粘贴截图-${++pastedCount.current}.${suffix}`,{type:file.type});
  }));
 }
 const proofsReady=proofs.length>0&&proofs.every(proof=>proof.status==='ready');
 async function submit(record:Notice){
  if(busy||reviewAction==='proxy-confirm'&&!proofsReady)return;
  setBusy(true);setError('');
  try{
   const action=reviewAction;
   if(action==='proxy-confirm'){
    const evidence=await Promise.all(proofs.map(async ({file})=>{
     const reader=new FileReader();
     const dataUrl=await new Promise<string>((resolve,reject)=>{
      reader.onload=()=>typeof reader.result==='string'?resolve(reader.result):reject(new Error('图片读取失败，请重新选择'));
      reader.onerror=()=>reject(new Error('图片读取失败，请重新选择'));
      reader.readAsDataURL(file);
     });
     return {fileName:file.name,contentType:file.type,dataBase64:dataUrl.slice(dataUrl.indexOf(',')+1)};
    }));
    await api(`/contract-notices/${record.id}/proxy-confirm`,'POST',{evidence});
   }else{
    const endpoint=action==='supplier-confirm'?'confirm':'purchase-confirm';
    await api(`/contract-notices/${record.id}/${endpoint}`,'POST');
   }
   const message=action==='purchase-confirm'?'采购已确认，已加入供应商站内待办':action==='supplier-confirm'?'供应商已确认知悉':`已代供应商确认，已保存 ${proofs.length} 张聊天截图`;
   setResult(`${record.purchaseNo} · ${record.sku} ${message}`);
   closeReview();
   invalidateResource('/orders','/contract-notices','/dispatch-batches');
   records.reload();
  }catch(reason){setError(`${record.purchaseNo} · ${record.sku} · ${time(record.issuedAt)}：${(reason as Error).message}`);}finally{setBusy(false);}
 }
 const timeColumn={type:'date',width:176,minWidth:176} as const;
 const purchaseTime=(row:Notice)=>row.notifiedAt?time(row.notifiedAt):row.confirmedAt?'历史未记录':pendingPurchase;
 const fields:RecordColumn<Notice>[]=[
  {id:'sku',label:'SKU',width:116,render:row=><strong>{row.sku}</strong>},
  {id:'supplier',label:'供应商',width:126,mobileWidth:150,type:'select',render:row=>row.supplier},
  {id:'changes',label:'变更前 → 变更后',width:308,mobileWidth:280,render:row=><ChangeValues record={row}/>},
  {id:'evidence',label:'聊天截图',width:148,copyValue:(row:Notice)=>row.evidence?.length?`${row.evidence.length} 张`:'',render:(row:Notice)=><EvidenceThumbnails record={row}/>},
  {id:'issued',label:'变更下发时间',...timeColumn,copyValue:row=>time(row.issuedAt),render:row=><BusinessTime value={row.issuedAt}/>},
  {id:'notified',label:'采购确认并通知时间',...timeColumn,copyValue:purchaseTime,render:row=>row.notifiedAt?<span title={row.notifiedBy?`办理人 ${row.notifiedBy}`:undefined}><BusinessTime value={row.notifiedAt}/></span>:row.confirmedAt?<span className="hint">历史未记录</span>:<span className="badge amber">{pendingPurchase}</span>},
  {id:'confirmed',label:'变更确认时间',...timeColumn,copyValue:row=>row.confirmedAt?time(row.confirmedAt):'待确认',render:row=>row.confirmedAt?<span title={`确认人：${row.confirmedBy||'未记录'}；方式：${row.confirmationMethod==='buyer_proxy'?'采购代确认':'供应商自行确认'}`}><BusinessTime value={row.confirmedAt}/></span>:<span className="badge amber">待确认</span>},
  {id:'confirmationMethod',label:'确认方式',width:176,copyValue:confirmationMethod,render:confirmationMethod},
 ];
 if(!supplier)fields.push({id:'duration',label:'供应商确认周期',width:164,render:row=>row.confirmedAt?<span className="notice-duration" title={`变更下发：${time(row.issuedAt)}\n变更确认：${time(row.confirmedAt)}\n供应商确认周期：${duration(row)}`}>{duration(row)}</span>:'待确认'});
 const exportFields=[{id:'purchaseNo',label:'采购单号'},...fields.filter(field=>field.id!=='evidence')].map(({id,label})=>({key:id,label,defaultSelected:true}));
 const reviewTitle=reviewAction==='supplier-confirm'?'核对合同变更':actionLabels[reviewAction];
 return <>
  <h1 className="visually-hidden">变更记录</h1>
  {exportOpen&&<ExportModal title="导出变更记录" fields={exportFields} exportPath="/contract-notices" unit="条变更记录"
   userScope={`${user.role}:${user.id}:${user.supplierId??''}`} queryParams={{}} onClose={()=>setExportOpen(false)}
   scope={{total:records.total,loading:records.loading||list.search.trim()!==list.q,error:records.error,reload:records.reload,
    conditions:[records.scope,status,list.q&&`搜索：${list.q}`,sort==='issued_asc'?'下发时间从早到晚':sort==='issued_desc'?'下发时间从晚到早':''].filter(Boolean)}}
   createWorkbook={(selected,limit)=>noticeWorkbook({total:records.total,scopedRows:records.scopedRows,query:list.q,status,sort},exportFields,selected,limit,row=>({
    purchaseNo:row.purchaseNo,sku:row.sku,supplier:row.supplier,
    changes:row.changes.map(change=>`${change.label} ${change.before||'空'} → ${change.after||'空'}`).join('\n'),
    issued:time(row.issuedAt),notified:purchaseTime(row),
    confirmed:row.confirmedAt?time(row.confirmedAt):'待确认',
    confirmationMethod:confirmationMethod(row),duration:supplier?'':duration(row),
   }))}/>}
  {result&&!review&&<Feedback success={result}/>}
  {review&&<Modal title={reviewTitle} className={`change-review${reviewAction==='proxy-confirm'?' change-proxy-review':''}`} busy={busy} onClose={closeReview} onPaste={reviewAction==='proxy-confirm'?pasteProof:undefined} footer={<div className="panel-actions">
   <button type="button" className="button" data-dialog-safe-focus disabled={busy} onClick={closeReview}>取消</button>
   <button type="button" className="button primary" disabled={busy||reviewAction==='proxy-confirm'&&!proofsReady} onClick={()=>void submit(review)}>{busy?'正在提交…':reviewAction==='supplier-confirm'?'确认已知悉':actionLabels[reviewAction]}</button>
  </div>}>
   <div className="change-review-content">
    <section className="change-review-summary" aria-label="本次合同变更">
     <strong>{review.purchaseNo} · {review.sku}</strong>
     <div className="change-review-meta hint"><span>{review.supplier}</span><span>下发于 <BusinessTime value={review.issuedAt}/></span></div>
     <ChangeValues record={review}/>
    </section>
    {reviewAction==='proxy-confirm'?<section className="change-proof-section" aria-labelledby="change-proof-heading">
     <div className="change-proof-heading">
      <h3 id="change-proof-heading">聊天截图</h3>
      <span className="hint" role="status">{proofs.length} / {proofLimit} 张</span>
     </div>
     <p className="hint">请添加至少一张能证明供应商已确认本次变更的聊天截图。</p>
     <input ref={upload} hidden aria-label="选择聊天截图文件" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={event=>{addProofFiles(Array.from(event.target.files??[]));event.target.value='';}}/>
     <div className="change-proof-drop" data-dragging={draggingProofs||undefined}
      onDragOver={event=>{if(!event.dataTransfer.types.includes('Files'))return;event.preventDefault();event.dataTransfer.dropEffect=busy||proofs.length>=proofLimit?'none':'copy';setDraggingProofs(!busy&&proofs.length<proofLimit);}}
      onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setDraggingProofs(false);}}
      onDrop={event=>{if(!event.dataTransfer.files.length)return;event.preventDefault();setDraggingProofs(false);addProofFiles(Array.from(event.dataTransfer.files));}}>
      <button type="button" className="change-proof-select" disabled={busy||proofs.length>=proofLimit} onClick={()=>upload.current?.click()}>
       <ImagePlus size={22} aria-hidden="true"/>
       <span><strong>选择聊天截图</strong><span className="change-proof-shortcut">也可拖入图片，或按 Ctrl+V 粘贴</span></span>
      </button>
     </div>
     <p className="hint change-proof-limits">JPG、PNG、WEBP · 单张最多 5 MB · 合计最多 25 MB</p>
     {proofs.length>0&&<ul className="change-proof-grid" aria-label="待提交聊天截图">
      {proofs.map(({file,url,status})=><li className="change-proof-card" key={url}>
       <button type="button" className="change-proof-preview" disabled={busy||status!=='ready'} aria-label={`查看 ${file.name}`} onClick={event=>openProof(url,event.currentTarget)}>
        {status==='invalid'?<span>无法读取此图片</span>:<img src={url} alt={file.name} onLoad={()=>setProofStatus(url,'ready')} onError={()=>setProofStatus(url,'invalid')}/>}
       </button>
       <button type="button" className="change-proof-remove" disabled={busy} aria-label={`移除 ${file.name}`} title="移除截图" onClick={()=>removeProof(url)}><X size={16} aria-hidden="true"/></button>
       <span className="change-proof-name" title={file.name}>{file.name}</span>
      </li>)}
     </ul>}
     {proofs.some(proof=>proof.status==='invalid')&&<p className="change-review-error" role="alert">请移除无法读取的图片，再提交确认。</p>}
    </section>:<p className="hint">合同变更已生效。{reviewAction==='purchase-confirm'?'确认后，供应商将在站内通知中收到待办。':'本次确认仅记录供应商已知悉变更。'}</p>}
    {error&&<p className="change-review-error" role="alert">{error}</p>}
   </div>
  </Modal>}
  <RecordWorkbench fitViewport name="contract-notices" tableClass="contract-notice-table" caption="合同变更记录" rows={records.items} offset={(records.page-1)*records.pageSize} rowKey={row=>row.id} rowLabel={row=>`${row.purchaseNo} · ${row.sku} · ${time(row.issuedAt)}`} queryKey={records.key}
   fixed={{id:'purchaseNo',label:'采购单号',width:150,mobileWidth:140,copyValue:row=>row.purchaseNo,render:row=><><RecordOrderNumber value={row.purchaseNo} orderId={supplier?undefined:row.orderId}/><span className="record-mobile-identity" aria-hidden="true" data-value={row.sku}/></>}}
   fields={fields} rowMenu={row=>[
    ...(row.canManageConfirmation&&!row.notifiedAt&&!row.confirmedAt?[{label:actionLabels['purchase-confirm'],disabled:busy,run:()=>openReview(row,'purchase-confirm')}]:[]),
    ...(supplier&&row.notifiedAt&&!row.confirmedAt?[{label:actionLabels['supplier-confirm'],disabled:busy,run:()=>openReview(row,'supplier-confirm')}]:[]),
    ...(row.canManageConfirmation&&row.notifiedAt&&!row.confirmedAt?[{label:actionLabels['proxy-confirm'],disabled:busy,run:()=>openReview(row,'proxy-confirm')}]:[]),
    ...(supplier?[]:[workbenchOrderLink(orderListLink(row.orderId))])
   ]}
   overview={<>
    <NoticeChoices status={status} summary={records.noticeCounts} onChange={value=>list.update({status:value})}/>
    {records.scope&&<span className="workbench-scope-status">{records.scope}合同变更</span>}
    {records.scope&&<Link className="inline-link" to="/changes">全部变更</Link>}
   </>}
   menuItems={[{label:'导出 Excel',icon:<Download/>,badge:'当前筛选',run:()=>setExportOpen(true)}]}
   filters={<RecordWorkbenchConditions search={list.q} onSearch={q=>list.update({q})}
    filter={{fields:[{field:'status',label:'确认状态',type:'select',operators:['equals'],staticOptions:['待确认','已确认'],singleValue:true}],rows:[recordFilter('status',status)],onChange:rows=>list.update({status:rows[0]?.values[0]??''}),onClear:()=>list.update({q:'',status:''})}}
    sort={{fields:[recordTimeSort('issued','变更下发时间','issued_asc','issued_desc')],value:sort,onChange:sort=>list.update({sort}),hint:'默认待确认在前，按下发时间从新到旧。'}}/>}
   search={<WorkbenchSearch applied={list.q} matchFields={['purchaseNo','sku']} input={{'aria-label':'搜索变更记录',...list.inputProps,placeholder:'搜索采购单号、SKU'}} clear={list.search?list.clearSearch:undefined}/>}
   empty={records.error?<ErrorBox message={records.error} retry={records.reload}/>:records.data?<Empty>暂无合同变更</Empty>:records.loading?<Loading/>:<Empty>暂无合同变更</Empty>}
   footer={records.data&&<Pagination total={records.total} page={records.page} pageSize={records.pageSize} pageCount={records.pageCount} loading={records.loading} label="合同变更分页" count={records.items.length} onPage={list.setPage} sizeControl={{value:list.pageSize,options:[10,50,100,500],onChange:list.setPageSize}}/>}/>
 </>;
}
