import {useEffect,useRef,useState,type ClipboardEvent,type DragEvent} from 'react';
import {DownloadSimple,FileXls,Trash,UploadSimple} from '@phosphor-icons/react';
import {api,ApiError,type Supplier} from './api';
import {Feedback,Modal,useResource} from './common';
import {SelectField} from './components/SelectField';
import {
 isOrderImportImageField,
 ORDER_IMPORT_BYTES,
 ORDER_IMPORT_FIELDS,
 ORDER_IMPORT_LIMIT,
 type OrderImportCommitImage,
 type OrderImportCommitImages,
 type OrderImportCommitRow,
 type OrderImportImage,
 type OrderImportPreview
} from '../shared/order-import';

type NormalizedPreviewRow={
 row:number;
 values:string[];
 images?:OrderImportCommitImages;
 errors:string[];
};

type NormalizedPreview={
 rows:NormalizedPreviewRow[];
 validCount:number;
 imageCount:number;
};

function formatFileSize(bytes:number){
 if(bytes<1024)return `${bytes} B`;
 if(bytes<1024*1024)return `${(bytes/1024).toFixed(1)} KB`;
 return `${(bytes/(1024*1024)).toFixed(2)} MB`;
}

function validateExcelFile(file:File){
 if(!/\.xlsx$/i.test(file.name)||file.size>ORDER_IMPORT_BYTES||file.size===0)throw new Error('请选择 30 MB 以内的 .xlsx 文件');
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

function imageDataUrl(image:OrderImportCommitImage){
 return `data:${image.contentType};base64,${image.dataBase64}`;
}

async function cropImportImageIfNeeded(image:OrderImportImage):Promise<OrderImportCommitImage>{
 if(!image.crop)return {fileName:image.fileName,contentType:image.contentType,dataBase64:image.dataBase64};
 const {l,t,r,b}=image.crop;
 const dataUrl=`data:${image.contentType};base64,${image.dataBase64}`;
 if(typeof createImageBitmap==='undefined'||typeof OffscreenCanvas==='undefined'){
  return {fileName:image.fileName,contentType:image.contentType,dataBase64:image.dataBase64};
 }
 let bitmap:ImageBitmap|undefined;
 try{
  const response=await fetch(dataUrl);
  if(!response.ok)throw new Error('image unavailable');
  bitmap=await createImageBitmap(await response.blob());
  const x=bitmap.width*l/100000;
  const y=bitmap.height*t/100000;
  const width=bitmap.width*(100000-l-r)/100000;
  const height=bitmap.height*(100000-t-b)/100000;
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)throw new Error('invalid crop');
  const canvas=new OffscreenCanvas(Math.max(1,Math.round(width)),Math.max(1,Math.round(height)));
  const context=canvas.getContext('2d');
  if(!context)throw new Error('canvas unavailable');
  const scaleX=canvas.width/width;
  const scaleY=canvas.height/height;
  context.drawImage(bitmap,-x*scaleX,-y*scaleY,bitmap.width*scaleX,bitmap.height*scaleY);
  const blob=await canvas.convertToBlob({type:'image/png'});
  const bytes=new Uint8Array(await blob.arrayBuffer());
  let binary='';
  for(let start=0;start<bytes.length;start+=0x8000){
   binary+=String.fromCharCode(...bytes.subarray(start,start+0x8000));
  }
  const pngName=image.fileName.replace(/\.[^.]+$/,'.png');
  return {fileName:pngName,contentType:'image/png',dataBase64:btoa(binary)};
 }catch{
  throw new Error('Excel 图片裁剪失败，请检查图片后重试，避免导入错误图片');
 }finally{
  bitmap?.close();
 }
}

async function normalizePreview(raw:OrderImportPreview):Promise<NormalizedPreview>{
 const rows:NormalizedPreviewRow[]=[];
 let imageCount=0;
 for(const entry of raw.rows){
  const errors=[...entry.errors];
  const images:OrderImportCommitImages={};
  for(const [slot,label] of [['productImage','产品图片'],['finalConfirmImage','最终确认图片']] as const){
   const candidate=entry.images?.[slot];
   if(!candidate)continue;
   try{
    images[slot]=await cropImportImageIfNeeded(candidate);
    imageCount+=1;
   }catch(reason){
    errors.push(`${label}：${reason instanceof Error?reason.message:'图片裁剪失败，请检查图片后重试'}`);
   }
  }
  const hasImages=Boolean(images.productImage||images.finalConfirmImage);
  rows.push({row:entry.row,values:entry.values,errors,...(hasImages?{images}:{})});
 }
 const validCount=rows.filter(entry=>entry.errors.length===0).length;
 return {rows,validCount,imageCount};
}

export function OrderImportDrawer({onClose,onCreated}:{onClose:()=>void;onCreated:(count:number)=>void}){
 const suppliers=useResource<Supplier[]>('/suppliers');
 const available=(suppliers.data??[]).filter(entry=>entry.active).map(({id,name})=>({value:id,label:name}));
 const [supplierId,setSupplierId]=useState('');
 const [selectedFile,setSelectedFile]=useState<File|null>(null);
 const [dragging,setDragging]=useState(false);
 const [preview,setPreview]=useState<NormalizedPreview|null>(null);
 const [lightbox,setLightbox]=useState<{url:string;title:string}|null>(null);
 const [busy,setBusy]=useState<'preview'|'submit'|null>(null);
 const [retrying,setRetrying]=useState(false);
 const [downloading,setDownloading]=useState(false);
 const [downloadError,setDownloadError]=useState('');
 const [error,setError]=useState('');
 const [requestId,setRequestId]=useState('');
 const submission=useRef<{supplierId:string;rows:OrderImportCommitRow[];key:string}|null>(null);
 const working=useRef(false);
 const dragDepth=useRef(0);
 const fileInput=useRef<HTMLInputElement>(null);
 const canConfirm=Boolean(supplierId&&preview&&preview.validCount===preview.rows.length);
 const locked=Boolean(busy||retrying);

 async function downloadTemplate(){
  setDownloading(true);setDownloadError('');
  try{
   const response=await fetch('/api/orders/import/template',{credentials:'same-origin',signal:AbortSignal.timeout(15000)});
   if(!response.ok)throw new Error(response.status===401?'请重新登录后下载模板':'模板下载失败，请重试');
   const url=URL.createObjectURL(await response.blob());
   const link=document.createElement('a');
   link.href=url;link.download='采购订单新增模板.xlsx';
   document.body.appendChild(link);link.click();link.remove();
   setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(reason){
   setDownloadError(reason instanceof Error&&reason.name==='Error'?reason.message:'模板下载未完成，请重试');
  }finally{setDownloading(false);}
 }

 async function runPreview(file:File,targetSupplierId:string){
  if(working.current||!targetSupplierId)return;
  working.current=true;
  setBusy('preview');setError('');setRequestId('');setPreview(null);submission.current=null;
  try{
   const encoded=await readExcelFile(file);
   const rawResult=await api<OrderImportPreview>('/orders/import/preview','POST',{supplierId:targetSupplierId,file:encoded},{timeoutMs:60_000});
   const normalized=await normalizePreview(rawResult);
   const rows:OrderImportCommitRow[]=normalized.rows.map(({row,values,images})=>({
    row,
    cells:values,
    ...(images&&(images.productImage||images.finalConfirmImage)?{images}:{}),
   }));
   submission.current={supplierId:targetSupplierId,rows,key:globalThis.crypto?.randomUUID?.()??`import-${Date.now()}-${Math.random().toString(36).slice(2)}`};
   setPreview(normalized);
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
   setError(reason instanceof Error?reason.message:'请选择 30 MB 以内的 .xlsx 文件');
   return;
  }
  setSelectedFile(file);
  if(supplierId)void runPreview(file,supplierId);
 }

 function clearFile(){
  if(locked)return;
  setSelectedFile(null);setPreview(null);setError('');setRequestId('');submission.current=null;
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
  const {key,...payload}=submission.current;
  setBusy('submit');setError('');setRequestId('');
  try{
   const result=await api<{createdCount:number}>('/orders/import','POST',payload,{idempotencyKey:key,timeoutMs:60_000});
   onCreated(result.createdCount);
  }catch(reason){
   const uncertain=reason instanceof ApiError&&['network','timeout','server'].includes(reason.kind);
   setRetrying(uncertain);
   if(!uncertain)setPreview(null);
   setError(uncertain?'提交结果待确认，请重试本次提交。系统会保留原提交编号。':reason instanceof Error?reason.message:'未能新增订单，请重新上传');
   setRequestId(reason instanceof ApiError?reason.requestId:'');
  }finally{working.current=false;setBusy(null);}
 }

 const footer=<div className="order-create-actions">
  <button type="button" className="button" disabled={!!busy} onClick={onClose}>关闭</button>
  <button type="button" className="button primary" disabled={!canConfirm||!!busy} onClick={()=>void confirm()}>{busy==='submit'?'正在保存…':retrying?'重试本次提交':canConfirm?`确认新增 ${preview!.validCount} 笔`:'确认新增'}</button>
 </div>;

 return <>
  <Modal title="新建采购订单" onClose={onClose} busy={Boolean(busy)} position="center" className="order-import-modal" footer={footer}>
   <div className="order-import-card">
    <FileXls className="order-import-file-icon" size={28} aria-hidden="true"/>
    <div><strong>采购订单新增模板</strong><p>每行一笔，支持嵌入产品图片和最终确认图片，每份文件最多 {ORDER_IMPORT_LIMIT} 笔。</p></div>
    <button type="button" className="button" onClick={()=>void downloadTemplate()} disabled={downloading}><DownloadSimple size={16}/>{downloading?'正在下载…':'下载 Excel 模板'}</button>
   </div>
   {downloadError&&<Feedback error={downloadError}/>}
   <div className="order-import-upload">
    <SelectField label="本次新增的供应商" value={supplierId} onChange={value=>{
     setSupplierId(value);setPreview(null);setError('');setRequestId('');submission.current=null;
     if(value&&selectedFile)void runPreview(selectedFile,value);
    }}
     options={available} placeholder="请选择供应商" unavailable={locked?'正在处理本次文件':suppliers.loading?'正在加载供应商…':undefined}/>
    {suppliers.error&&<Feedback error={suppliers.error} requestId={suppliers.errorRequestId}/>}
    <p className="hint">同一文件内的订单集中新增至所选供应商。</p>
    <input ref={fileInput} className="visually-hidden" type="file" aria-label="上传 Excel 文件" tabIndex={-1} disabled={locked} accept=".xlsx" onChange={event=>{
     const file=event.currentTarget.files?.[0]??null;event.currentTarget.value='';acceptFile(file);
    }}/>
    <div
     className={`order-import-dropzone${dragging?' is-dragging':''}${selectedFile?' has-file':''}${locked?' is-locked':''}`}
     role="region"
     aria-label="Excel 文件上传区"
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
        <span>{formatFileSize(selectedFile.size)}{!supplierId?' · 请先选择上方供应商以开始校验':busy==='preview'?' · 正在校验…':preview?` · ${preview.validCount}/${preview.rows.length} 笔通过${preview.imageCount?` · 含 ${preview.imageCount} 张图片`:''}`:''}</span>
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
       <small>支持 .xlsx 格式 · 30 MB 以内 · 支持产品图片和最终确认图片 · 也可先上传再选择供应商</small>
      </button>
     )}
    </div>
   </div>
   {busy==='preview'&&<p role="status">正在读取并核对 Excel…</p>}
   {error&&<Feedback error={error} requestId={requestId}/>}
   {preview&&<section className="order-import-preview" aria-label="订单预览">
    <div className="order-import-preview-head"><strong>订单预览</strong><span>{preview.rows.length} 笔 · {preview.validCount} 笔通过{preview.imageCount?` · 含 ${preview.imageCount} 张图片`:''}</span></div>
    {!canConfirm&&<p role="alert">请按 Excel 行号修正后重新上传。全部通过后才能确认新增。</p>}
    <ol aria-label="Excel 订单行">
     {preview.rows.map(entry=>{
      const productImg=entry.images?.productImage;
      const finalImg=entry.images?.finalConfirmImage;
      return <li key={entry.row}>
       <div className="order-import-preview-row"><span>第 {entry.row} 行</span><strong>{entry.values[0]||'采购单号未填'}</strong><span>{entry.values[1]||'SKU 未填'}</span><span>{entry.values[4]?`${entry.values[4]} ${entry.values[5]||'件'}`:'数量未填'}</span></div>
       {(productImg||finalImg)&&<div className="order-import-preview-images">
        {productImg&&<button type="button" className="order-import-thumb-chip" onClick={()=>setLightbox({url:imageDataUrl(productImg),title:`第 ${entry.row} 行 · 产品图片`})}>
         <img src={imageDataUrl(productImg)} alt={`第 ${entry.row} 行产品图片`}/>
         <span>产品图片</span>
        </button>}
        {finalImg&&<button type="button" className="order-import-thumb-chip" onClick={()=>setLightbox({url:imageDataUrl(finalImg),title:`第 ${entry.row} 行 · 最终确认图片`})}>
         <img src={imageDataUrl(finalImg)} alt={`第 ${entry.row} 行最终确认图片`}/>
         <span>最终确认图片</span>
        </button>}
       </div>}
       {entry.errors.length>0&&<p>{entry.errors.join('、')}</p>}
       <details><summary>查看该行字段</summary><dl>{ORDER_IMPORT_FIELDS.slice(2).map(([key,label],index)=>{
        if(isOrderImportImageField(key)){
         const img=entry.images?.[key];
         return <div key={label}><dt>{label}</dt><dd>{img?<button type="button" className="order-import-thumb-inline" onClick={()=>setLightbox({url:imageDataUrl(img),title:`第 ${entry.row} 行 · ${label}`})}><img src={imageDataUrl(img)} alt={`第 ${entry.row} 行${label}`}/><span>查看大图</span></button>:(entry.values[index+2]||'—')}</dd></div>;
        }
        return <div key={label}><dt>{label}</dt><dd>{entry.values[index+2]||(key==='unit'?'件（默认）':'—')}</dd></div>;
       })}</dl></details>
      </li>;
     })}
    </ol>
   </section>}
   <p className="hint">确认后统一保存为「待核对下发」。</p>
  </Modal>
  {lightbox&&<Modal title={lightbox.title} onClose={()=>setLightbox(null)} position="center" className="order-import-lightbox">
   <div className="order-import-lightbox-body"><img src={lightbox.url} alt={lightbox.title}/></div>
  </Modal>}
 </>;
}
