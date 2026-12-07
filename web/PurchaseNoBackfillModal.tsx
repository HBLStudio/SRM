import {useEffect,useMemo,useRef,useState,type ClipboardEvent,type DragEvent} from 'react';
import {FileXls,Trash,UploadSimple} from '@phosphor-icons/react';
import {api,ApiError} from './api';
import {Feedback,Modal} from './common';
import {
 PURCHASE_NO_BACKFILL_BYTES,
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

export function PurchaseNoBackfillModal({onClose,onCompleted}:{onClose:()=>void;onCompleted:(count:number)=>void}){
 const [selectedFile,setSelectedFile]=useState<File|null>(null);
 const [dragging,setDragging]=useState(false);
 const [preview,setPreview]=useState<PurchaseNoBackfillPreview|null>(null);
 const [rowFilter,setRowFilter]=useState<'all'|PurchaseNoBackfillRowStatus>('all');
 const [busy,setBusy]=useState<'preview'|'submit'|null>(null);
 const [retrying,setRetrying]=useState(false);
 const [error,setError]=useState('');
 const [requestId,setRequestId]=useState('');
 const submission=useRef<{items:PurchaseNoBackfillCommitItem[];key:string}|null>(null);
 const working=useRef(false);
 const dragDepth=useRef(0);
 const fileInput=useRef<HTMLInputElement>(null);

 const canConfirm=Boolean(preview&&preview.errorCount===0&&preview.updateCount>0&&submission.current?.items.length);
 const locked=Boolean(busy||retrying);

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

 async function confirm(){
  if(!submission.current||!canConfirm||working.current)return;
  working.current=true;
  const {key,items}=submission.current;
  setBusy('submit');setError('');setRequestId('');
  try{
   const result=await api<{updatedCount:number}>('/orders/purchase-number/import','POST',{items},{idempotencyKey:key});
   onCompleted(result.updatedCount);
  }catch(reason){
   const uncertain=reason instanceof ApiError&&['network','timeout','server'].includes(reason.kind);
   setRetrying(uncertain);
   if(!uncertain)setPreview(null);
   setError(uncertain?'回填结果待确认，请重试本次提交。系统会保留原提交编号。':reason instanceof Error?reason.message:'未能完成采购单号回填，请重新上传核对');
   setRequestId(reason instanceof ApiError?reason.requestId:'');
  }finally{working.current=false;setBusy(null);}
 }

 const footer=<div className="order-create-actions">
  <button type="button" className="button" disabled={!!busy} onClick={onClose}>关闭</button>
  <button type="button" className="button primary" disabled={!canConfirm||!!busy} onClick={()=>void confirm()}>
   {busy==='submit'?'正在回填…':retrying?'重试本次回填':canConfirm?`确认回填 ${preview!.updateCount} 笔`:'确认回填'}
  </button>
 </div>;

 return <Modal title="上传 Excel 回填采购单号" onClose={onClose} busy={Boolean(busy)} position="center" className="order-import-modal" footer={footer}>
  <div className="order-import-card backfill-info-card">
   <FileXls className="order-import-file-icon" size={28} aria-hidden="true"/>
   <div>
    <strong>直接上传从尚达 PCM 导出并填好采购单号的合同 Excel</strong>
    <p>系统按表内隐藏的「匹配码」列逐行精准匹配 SRM 中的尚达 PCM 订单，支持一次解析多供应商、多工作表文件。</p>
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
      <strong>{dragging?'松开鼠标即可上传 Excel 文件':'点击选择文件，或拖拽 / Ctrl+V 粘贴到此处'}</strong>
      <small>支持 .xlsx 格式 · 20 MB 以内 · 保留尚达 PCM 导出的隐藏「匹配码」列</small>
     </button>
    )}
   </div>
  </div>
  {busy==='preview'&&<p role="status">正在读取并核对合同匹配码与采购单号…</p>}
  {error&&<Feedback error={error} requestId={requestId}/>}
  {preview&&<section className="order-import-preview" aria-label="回填预览">
   <div className="order-import-preview-head">
    <strong>回填预览（{preview.sheetNames.length} 个工作表）</strong>
    <div className="backfill-filter-tabs" role="tablist" aria-label="按状态筛选预览行">
     {([
      ['all',`全部 ${preview.totalRows}`],
      ['update',`待回填 ${preview.updateCount}`],
      ['skip',`跳过 ${preview.skipCount}`],
      ['error',`异常 ${preview.errorCount}`],
     ] as const).map(([key,label])=><button key={key} type="button" role="tab" aria-selected={rowFilter===key} className={`backfill-tab${rowFilter===key?' active':''}${key==='error'&&preview.errorCount>0?' has-error':''}`} onClick={()=>setRowFilter(key)}>{label}</button>)}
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
     <div className="backfill-row-meta">匹配码：{entry.matchCode||'缺失'}{entry.reason?` · ${entry.reason}`:''}</div>
     {entry.errors.length>0&&<p>{entry.errors.join('；')}</p>}
    </li>)}
   </ol>
  </section>}
  <p className="hint">仅回填「待核对」状态的尚达 PCM 订单，不修改已下发订单；未填写采购单号的行会自动跳过。</p>
 </Modal>;
}
