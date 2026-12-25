import {useEffect,useMemo,useRef,useState,type ClipboardEvent,type DragEvent} from 'react';
import {FileSpreadsheet as FileXls, Trash2 as Trash, Upload as UploadSimple} from 'lucide-react';
import {api,ApiError} from './api';
import {Feedback,Modal} from './common';
import {useWorkbenchTabs} from './ListWorkbench';
import {
 PURCHASE_NO_BACKFILL_BYTES,
 PURCHASE_NO_BACKFILL_LIMIT,
 type PurchaseNoBackfillCommitItem,
 type PurchaseNoBackfillPreview,
 type PurchaseNoBackfillRowStatus,
} from '../shared/purchase-no-backfill';

function formatFileSize(bytes:number){
 if(bytes<1024)return `${bytes} B`;
 if(bytes<1024*1024)return `${(bytes/1024).toFixed(1)} KB`;
 return `${(bytes/(1024*1024)).toFixed(2)} MB`;
}

function validateExcelFile(file:File){
 if(!/\.xlsx$/i.test(file.name)||file.size>PURCHASE_NO_BACKFILL_BYTES||file.size===0){
  throw new Error('请选择 20 MB 以内的 .xlsx 文件');
 }
}

async function readExcelFile(file:File):Promise<string>{
 validateExcelFile(file);
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(String(reader.result).split(',',2)[1]??'');
  reader.onerror=()=>reject(new Error('无法读取文件，请重新上传'));
  reader.readAsDataURL(file);
 });
}

function extractClipboardFile(data:DataTransfer|null):File|null{
 if(!data)return null;
 if(data.files?.length)return data.files[0]??null;
 for(const item of Array.from(data.items??[])){
  if(item.kind==='file'){
   const file=item.getAsFile();
   if(file)return file;
  }
 }
 return null;
}

const STATUS_LABELS:Record<PurchaseNoBackfillRowStatus,string>={
 update:'待回填',
 skip:'跳过',
 error:'异常',
};

export type BackfillCompletedResult={
 updatedCount:number;
 publishedCount:number;
 skippedPublishCount:number;
};

export function PurchaseNoBackfillModal({onClose,onCompleted}:{onClose:()=>void;onCompleted:(result:BackfillCompletedResult)=>void}){
 const [selectedFile,setSelectedFile]=useState<File|null>(null);
 const [dragging,setDragging]=useState(false);
 const [preview,setPreview]=useState<PurchaseNoBackfillPreview|null>(null);
 const [rowFilter,setRowFilter]=useState<'all'|PurchaseNoBackfillRowStatus>('all');
 const tabControls=useWorkbenchTabs(rowFilter);
 const [busy,setBusy]=useState<'preview'|'submit'|'publish'|null>(null);
 const [confirmPublishOpen,setConfirmPublishOpen]=useState(false);
 const [retry,setRetry]=useState<'save'|'publish'|null>(null);
 const [error,setError]=useState('');
 const [requestId,setRequestId]=useState('');
 const submission=useRef<{items:PurchaseNoBackfillCommitItem[];key:string;publishKey:string}|null>(null);
 const working=useRef(false);
 const dragDepth=useRef(0);
 const fileInput=useRef<HTMLInputElement>(null);

 const canConfirm=Boolean(preview&&preview.errorCount===0&&preview.updateCount>0&&submission.current?.items.length);
 const locked=Boolean(busy||retry||confirmPublishOpen);

 const visibleRows=useMemo(()=>{
  if(!preview)return [];
  const filtered=rowFilter==='all'?preview.rows:preview.rows.filter(row=>row.status===rowFilter);
  if(rowFilter!=='all')return filtered;
  const rank:Record<PurchaseNoBackfillRowStatus,number>={error:0,update:1,skip:2};
  return [...filtered].sort((left,right)=>rank[left.status]-rank[right.status]);
 },[preview,rowFilter]);

 async function runPreview(file:File){
  if(working.current)return;
  working.current=true;
  setBusy('preview');setError('');setRequestId('');setPreview(null);setRowFilter('all');submission.current=null;
  try{
   const encoded=await readExcelFile(file);
   const result=await api<PurchaseNoBackfillPreview>('/orders/purchase-number/import/preview','POST',{file:encoded});
   const items:PurchaseNoBackfillCommitItem[]=result.errorCount===0
    ?result.rows.filter(row=>row.status==='update'&&row.orderId).map(row=>({
     orderId:row.orderId!,
     matchCode:row.matchCode,
     purchaseNo:row.purchaseNo,
     previousNumber:row.previousNumber,
    }))
    :[];
   submission.current={
    items,
    key:globalThis.crypto?.randomUUID?.()??`backfill-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    publishKey:globalThis.crypto?.randomUUID?.()??`backfill-pub-${Date.now()}-${Math.random().toString(36).slice(2)}`,
   };
   setPreview(result);
   if(result.errorCount>0)setRowFilter('error');
  }catch(reason){
   setError(reason instanceof Error?reason.message:'无法读取文件，请重新上传');
   setRequestId(reason instanceof ApiError?reason.requestId:'');
  }finally{working.current=false;setBusy(null);}
 }

 function acceptFile(file:File|null){
  if(!file||locked)return;
  setError('');setRequestId('');setPreview(null);submission.current=null;
  try{
   validateExcelFile(file);
  }catch(reason){
   setSelectedFile(null);
   setError(reason instanceof Error?reason.message:'请选择 20 MB 以内的 .xlsx 文件');
   return;
  }
  setSelectedFile(file);
  void runPreview(file);
 }

 function clearFile(){
  if(locked)return;
  setSelectedFile(null);setPreview(null);setRowFilter('all');setError('');setRequestId('');submission.current=null;
 }

 useEffect(()=>{
  const onPaste=(event:globalThis.ClipboardEvent)=>{
   if(locked)return;
   const file=extractClipboardFile(event.clipboardData);
   if(!file)return;
   event.preventDefault();
   acceptFile(file);
  };
  document.addEventListener('paste',onPaste);
  return()=>document.removeEventListener('paste',onPaste);
 });

 function handleDragEnter(event:DragEvent<HTMLDivElement>){
  if(locked)return;
  event.preventDefault();event.stopPropagation();
  dragDepth.current+=1;
  setDragging(true);
 }

 function handleDragOver(event:DragEvent<HTMLDivElement>){
  if(locked)return;
  event.preventDefault();event.stopPropagation();
  event.dataTransfer.dropEffect='copy';
  if(!dragging)setDragging(true);
 }

 function handleDragLeave(event:DragEvent<HTMLDivElement>){
  if(locked)return;
  event.preventDefault();event.stopPropagation();
  dragDepth.current=Math.max(0,dragDepth.current-1);
  if(dragDepth.current===0)setDragging(false);
 }

 function handleDrop(event:DragEvent<HTMLDivElement>){
  event.preventDefault();event.stopPropagation();
  dragDepth.current=0;setDragging(false);
  if(locked)return;
  const file=event.dataTransfer.files?.[0]??null;
  acceptFile(file);
 }

 function handleZonePaste(event:ClipboardEvent<HTMLDivElement>){
  if(locked)return;
  const file=extractClipboardFile(event.clipboardData);
  if(!file)return;
  event.preventDefault();event.stopPropagation();
  acceptFile(file);
 }

 async function confirm(publishAfterSave=false){
  if(!submission.current||!canConfirm||working.current||retry&&publishAfterSave!==(retry==='publish'))return;
  working.current=true;
  const {key,publishKey,items}=submission.current;
  setBusy(publishAfterSave?'publish':'submit');setConfirmPublishOpen(false);setError('');setRequestId('');
  try{
   const result=await api<{updatedCount:number;publishedCount?:number;skippedPublish?:Array<unknown>}>(
    '/orders/purchase-number/import',
    'POST',
    {items,...(publishAfterSave?{publishAfterSave:true}:{})},
    {idempotencyKey:publishAfterSave?publishKey:key}
   );
   onCompleted({
    updatedCount:result.updatedCount,
    publishedCount:result.publishedCount??0,
    skippedPublishCount:result.skippedPublish?.length??0
   });
  }catch(reason){
   const uncertain=reason instanceof ApiError&&['network','timeout','server'].includes(reason.kind);
   setRetry(uncertain?(publishAfterSave?'publish':'save'):null);
   if(!uncertain)setPreview(null);
   setError(uncertain?'回填结果待确认，请重试本次提交。系统会保留原提交编号。':reason instanceof Error?reason.message:'未能完成采购单号回填，请重新上传核对');
   setRequestId(reason instanceof ApiError?reason.requestId:'');
  }finally{working.current=false;setBusy(null);}
 }

 const publishEligibleCount=preview?.publishEligibleCount??0;
 const footer=<div className="order-create-actions backfill-actions">
  <button type="button" className="button" disabled={!!busy} onClick={onClose}>关闭</button>
  {retry!=='publish'&&<button type="button" className="button primary" disabled={!canConfirm||!!busy} onClick={()=>void confirm(false)}>
   {busy==='submit'?'正在保存…':retry==='save'?'重试仅保存':canConfirm?`仅保存采购单号（${preview!.updateCount} 笔）`:'仅保存采购单号'}
  </button>}
  {canConfirm&&publishEligibleCount>0&&retry!=='save'&&<button type="button" className="button backfill-publish" disabled={!!busy} onClick={()=>setConfirmPublishOpen(true)}>
   {busy==='publish'?'正在保存并下发…':retry==='publish'?'重试保存并下发':`保存并下发（${publishEligibleCount} 笔）…`}
  </button>}
 </div>;

 return <><Modal title="上传 Excel 回填采购单号" onClose={onClose} busy={Boolean(busy)} position="center" className="order-import-modal" footer={footer}>
  <div className="order-import-card backfill-info-card">
   <FileXls className="order-import-file-icon" size={28} aria-hidden="true"/>
   <div>
     <strong>回填已有订单，不新增订单</strong>
     <p>请在尚达 PCM 导出的合同里填写采购单号，保留隐藏的「匹配码」列。可包含多家供应商和多个工作表。</p>
   </div>
  </div>
  <div className="order-import-upload">
   <input ref={fileInput} className="visually-hidden" type="file" aria-label="上传合同 Excel 文件" tabIndex={-1} disabled={locked} accept=".xlsx" onChange={event=>{
    const file=event.currentTarget.files?.[0]??null;event.currentTarget.value='';acceptFile(file);
   }}/>
   <div
    className={`order-import-dropzone${dragging?' is-dragging':''}${selectedFile?' has-file':''}${locked?' is-locked':''}`}
    role="region"
    aria-label="合同 Excel 文件上传区"
    onDragEnter={handleDragEnter}
    onDragOver={handleDragOver}
    onDragLeave={handleDragLeave}
    onDrop={handleDrop}
    onPaste={handleZonePaste}
   >
    {selectedFile?(
     <div className="order-import-file-row">
      <span className="order-import-file-badge" aria-hidden="true"><FileXls size={22}/></span>
      <div className="order-import-file-meta">
       <strong title={selectedFile.name}>{selectedFile.name}</strong>
       <span>
        {formatFileSize(selectedFile.size)}
        {busy==='preview'?' · 正在识别并校验…':preview?` · 共 ${preview.totalRows} 行，待回填 ${preview.updateCount} 笔${preview.errorCount?`，异常 ${preview.errorCount} 笔`:''}`:''}
       </span>
      </div>
      <div className="order-import-file-actions">
       <button type="button" className="button" disabled={locked} onClick={()=>fileInput.current?.click()}><UploadSimple size={15}/>更换文件</button>
       <button type="button" className="icon-button" disabled={locked} aria-label="移除已选文件" title="移除已选文件" onClick={clearFile}><Trash size={16}/></button>
      </div>
     </div>
    ):(
     <button type="button" className="order-import-dropzone-trigger" disabled={locked} onClick={()=>fileInput.current?.click()}>
      <span className="order-import-dropzone-icon" aria-hidden="true"><UploadSimple size={22}/></span>
      <strong>{dragging?'松开鼠标即可上传 Excel 文件':'选择 Excel 文件'}</strong>
      {!dragging&&<span className="order-upload-shortcuts">也可拖入文件或按 Ctrl+V 粘贴</span>}
      <small>.xlsx 格式 · 20 MB 以内 · 最多 {PURCHASE_NO_BACKFILL_LIMIT} 行</small>
     </button>
    )}
   </div>
  </div>
  {busy==='preview'&&<p role="status">正在读取并核对合同匹配码与采购单号…</p>}
  {error&&<Feedback error={error} requestId={requestId}/>}
  {preview&&<section className="order-import-preview" aria-label="回填预览">
   <div className="order-import-preview-head">
    <strong>回填预览（{preview.sheetNames.length} 个工作表）</strong>
    <div className="backfill-filter-tabs" role="tablist" aria-label="按状态筛选预览行" {...tabControls}>
     {([
      ['all',`全部 ${preview.totalRows}`],
      ['update',`待回填 ${preview.updateCount}`],
      ['skip',`跳过 ${preview.skipCount}`],
      ['error',`异常 ${preview.errorCount}`],
     ] as const).map(([key,label])=><button key={key} type="button" role="tab" aria-selected={rowFilter===key} tabIndex={rowFilter===key?0:-1} className={`backfill-tab${rowFilter===key?' active':''}${key==='error'&&preview.errorCount>0?' has-error':''}`} onClick={()=>setRowFilter(key)}>{label}</button>)}
    </div>
   </div>
   {preview.errorCount>0&&<p role="alert">存在 {preview.errorCount} 笔异常，请修正 Excel 后重新上传。全部异常清除后才能确认回填。</p>}
   {preview.errorCount===0&&preview.updateCount===0&&<p className="backfill-neutral-note" role="status">文件中没有需要更新的采购单号（所有识别行均未填写或与系统现值一致）。</p>}
   <ol aria-label="Excel 回填明细">
    {visibleRows.map(entry=><li key={`${entry.sheetName}:${entry.row}:${entry.matchCode}`} className={entry.status==='error'?'backfill-item-error':undefined}>
     <div className="backfill-preview-row">
      <span className="backfill-row-loc">{entry.sheetName} · 第 {entry.row} 行</span>
      <span className="backfill-row-main">
       <strong>{entry.sku||'SKU 未填'}</strong>
       {entry.supplierName&&<small>{entry.supplierName}{entry.batchNo?` · 批次 ${entry.batchNo}`:''}</small>}
      </span>
      <span className="backfill-row-number">
       {entry.status==='update'
        ?`${entry.previousNumber||'待填写'} → ${entry.purchaseNo}`
        :entry.purchaseNo||(entry.previousNumber?`现值：${entry.previousNumber}`:'未填写')}
      </span>
      <span className={`backfill-status is-${entry.status}`}>{STATUS_LABELS[entry.status]}</span>
     </div>
     <div className="backfill-row-meta">
      匹配码：{entry.matchCode||'缺失'}{entry.reason?` · ${entry.reason}`:''}
      {entry.status==='update'&&(entry.publishEligible
       ?<span style={{color:'var(--success)',marginLeft:8}}>可下发</span>
       :entry.publishBlockers?.length?<span style={{color:'var(--warning)',marginLeft:8}}>暂留在待下发：{entry.publishBlockers.join('；')}</span>:null)}
     </div>
     {entry.errors.length>0&&<p>{entry.errors.join('；')}</p>}
    </li>)}
   </ol>
  </section>}
  <p className="hint">仅回填「待下发」状态的尚达 PCM 订单，不修改已下发订单；未填写采购单号的行会自动跳过。</p>
 </Modal>
 {confirmPublishOpen&&preview&&<BackfillPublishReview preview={preview} onCancel={()=>setConfirmPublishOpen(false)} onConfirm={()=>void confirm(true)}/>}
 </>;
}

function BackfillPublishReview({preview,onCancel,onConfirm}:{preview:PurchaseNoBackfillPreview;onCancel:()=>void;onConfirm:()=>void}){
 const groups=new Map<string,{eligible:number;blocked:string[]}>();
 for(const row of preview.rows){
  if(row.status!=='update')continue;
  const supplier=row.supplierName||'供应商名称暂未取得';
  const entry=groups.get(supplier)??{eligible:0,blocked:[]};
  if(row.publishEligible)entry.eligible++;
  else entry.blocked.push(`${row.purchaseNo} · ${row.sku||`第 ${row.row} 行`}：${row.publishBlockers?.join('；')||'暂未取得下发条件'}`);
  groups.set(supplier,entry);
 }
 const eligible=preview.publishEligibleCount??0;
 return <Modal title="确认保存并下发" className="order-import-modal backfill-review" onClose={onCancel} footer={<div className="order-create-actions">
  <button type="button" className="button" data-dialog-safe-focus onClick={onCancel}>返回核对</button>
  <button type="button" className="button primary" onClick={onConfirm}>确认保存并立即下发</button>
 </div>}>
  <strong>回填 {preview.updateCount} 笔，立即下发 {eligible} 笔</strong>
  <p className="hint">下发后供应商即可看到订单。下发时记录采购日期，供应商首次下载后计算最晚交期。</p>
  <ul>{[...groups].map(([name,group])=><li key={name}>
   <strong>{name}</strong><span>可下发 {group.eligible} 笔{group.blocked.length>0&&` · 仅保存 ${group.blocked.length} 笔`}</span>
   {group.blocked.length>0&&<ul aria-label={`${name}暂不下发原因`}>{group.blocked.map((reason,index)=><li key={index}>{reason}</li>)}</ul>}
  </li>)}</ul>
  {preview.skipCount>0&&<p className="hint">另有 {preview.skipCount} 行跳过，不回填、不下发。</p>}
 </Modal>;
}
