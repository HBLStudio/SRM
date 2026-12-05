import {useRef,useState} from 'react';
import {ArrowDown,ArrowUp,DotsSixVertical,DownloadSimple,MagnifyingGlass} from '@phosphor-icons/react';
import {Modal,Feedback} from './common';
import type {ExportFieldDef} from '../shared/order-fields';

export function ExportModal({
 title,
 description,
 fields,
 exportPath,
 userScope,
 queryParams,
 onClose
}:{
 title:string;
 description?:string;
 fields:readonly ExportFieldDef[];
 exportPath:string;
 userScope:string;
 queryParams:Record<string,string>;
 onClose:()=>void;
}){
 const preferenceKey=`srm-export-columns:${userScope}:${exportPath}`;
 const defaultFields=()=>fields.filter(field=>field.defaultSelected).map(field=>field.key);
 const [selected,setSelected]=useState<string[]>(()=>{
  try{
   const saved:unknown=JSON.parse(localStorage.getItem(preferenceKey)??'null');
   const allowed=new Set(fields.map(field=>field.key));
   const valid=Array.isArray(saved)?[...new Set(saved.filter((value):value is string=>typeof value==='string'&&allowed.has(value)))]:[];
   return valid.length?valid:defaultFields();
  }catch{return defaultFields();}
 });
 const [query,setQuery]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const dragKey=useRef<string|null>(null);
 const exporting=useRef(false);
 const [dropTarget,setDropTarget]=useState<{key:string;after:boolean}|null>(null);
 const matchingFields=fields.filter(field=>field.label.toLowerCase().includes(query.trim().toLowerCase()));
 const byKey=new Map(fields.map(field=>[field.key,field.label]));

 function toggle(key:string){
  setError('');
  setSelected(prev=>prev.includes(key)?prev.filter(k=>k!==key):[...prev,key]);
 }

 function selectAll(){setError('');setSelected(prev=>[...new Set([...prev,...fields.map(f=>f.key)])]);}
 function clearAll(){setError('');setSelected([]);}
 function resetDefault(){setError('');setSelected(defaultFields());}

 function moveField(key:string,target:string,after:boolean){
  if(key===target)return;
  setSelected(prev=>{
   const next=prev.filter(value=>value!==key);
   next.splice(next.indexOf(target)+Number(after),0,key);
   return next;
  });
 }

 function endDrag(){dragKey.current=null;setDropTarget(null);}

 async function runExport(){
  if(exporting.current)return;
  if(!selected.length){setError('请至少选择一个需要导出的字段');return;}
  exporting.current=true;
  setBusy(true);setError('');
  try{
   const params=new URLSearchParams();
   for(const [key,value] of Object.entries(queryParams)){
    if(value)params.set(key,value);
   }
   params.set('fields',selected.join(','));
   const res=await fetch(`/api${exportPath}?${params.toString()}`,{credentials:'same-origin'});
   if(!res.ok){
    let msg='导出失败，请稍后重试';
    try{const data=await res.json();if(data?.message)msg=data.message;}catch{}
    setError(msg);
    return;
   }
   const blob=await res.blob();
   try{localStorage.setItem(preferenceKey,JSON.stringify(selected));}catch{}
   const cd=res.headers.get('content-disposition')??'';
   const match=cd.match(/filename\*=UTF-8''([^;]+)/i);
   const filename=match?decodeURIComponent(match[1]):`${title}.xlsx`;
   const url=URL.createObjectURL(blob);
   const a=document.createElement('a');
   a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();
   setTimeout(()=>URL.revokeObjectURL(url),1000);
   onClose();
  }catch{
   setError('网络连接中断，导出未完成，请重试');
  }finally{
   exporting.current=false;
   setBusy(false);
  }
 }

 return <Modal title={title} onClose={onClose} busy={busy} className="export-modal" footer={<>
  <Feedback error={error}/>
  <div className="export-footer">
   <span role="status">已选 {selected.length} / {fields.length} 列</span>
   <div className="button-group">
    <button type="button" className="button" disabled={busy} onClick={onClose} data-dialog-safe-focus>取消</button>
    <button type="button" className="button primary" disabled={busy||!selected.length} onClick={runExport}><DownloadSimple aria-hidden="true"/>{busy?'正在导出…':'确认导出 Excel'}</button>
   </div>
  </div>
 </>}>
  <p className="export-scope">{description??'本次导出当前筛选条件下的出货记录。'}</p>
  <div className="export-columns">
   <section className="export-pane" aria-label="选择导出字段">
    <div className="export-pane-head">
     <h3>可选字段</h3>
     <button type="button" className="text-button" onClick={selectAll} disabled={busy||selected.length===fields.length}>全选</button>
    </div>
    <label className="export-search"><MagnifyingGlass size={16} aria-hidden="true"/><input type="search" aria-label="搜索导出字段" placeholder="搜索字段" value={query} onChange={event=>setQuery(event.target.value)}/></label>
    <div className="export-list">
     {matchingFields.map(field=><label key={field.key} className="export-choice">
      <input type="checkbox" checked={selected.includes(field.key)} disabled={busy} onChange={()=>toggle(field.key)}/>
      <span>{field.label}</span>
     </label>)}
     {!matchingFields.length&&<p className="export-empty">没有匹配的字段</p>}
    </div>
   </section>
   <section className="export-pane export-order-pane" aria-label="Excel 列顺序">
    <div className="export-pane-head">
     <h3>Excel 列顺序</h3>
     <div className="export-pane-actions">
      <button type="button" className="text-button" onClick={resetDefault} disabled={busy}>恢复默认</button>
      <button type="button" className="text-button" onClick={clearAll} disabled={busy||!selected.length}>清空</button>
     </div>
    </div>
    <ol className="export-list export-order-list" aria-label="已选字段顺序" onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setDropTarget(null);}}>
     {selected.map((key,index)=>{
      const label=byKey.get(key);
      const previous=selected[index-1],next=selected[index+1];
      return <li key={key} className="export-order-row" data-drop={dropTarget?.key===key?(dropTarget.after?'after':'before'):undefined}
       onDragOver={event=>{
        if(busy||!dragKey.current||dragKey.current===key){setDropTarget(null);return;}
        event.preventDefault();event.dataTransfer.dropEffect='move';
        const bounds=event.currentTarget.getBoundingClientRect();
        setDropTarget({key,after:event.clientY>=bounds.top+bounds.height/2});
       }} onDrop={event=>{
        if(!dragKey.current||busy)return;
        event.preventDefault();
        const bounds=event.currentTarget.getBoundingClientRect();
        moveField(dragKey.current,key,event.clientY>=bounds.top+bounds.height/2);endDrag();
       }}>
       <span className="export-grip" draggable={!busy} title={`拖动${label}调整顺序`} aria-hidden="true" onDragStart={event=>{dragKey.current=key;event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',key);}} onDragEnd={endDrag}><DotsSixVertical size={17}/></span>
       <span className="export-position" aria-hidden="true">{index+1}</span>
       <span className="export-column-label">{label}</span>
       <button type="button" className="export-move" aria-label={`上移${label}`} title={`上移${label}`} disabled={busy} aria-disabled={!previous} onClick={()=>{if(previous)moveField(key,previous,false);}}><ArrowUp size={15}/></button>
       <button type="button" className="export-move" aria-label={`下移${label}`} title={`下移${label}`} disabled={busy} aria-disabled={!next} onClick={()=>{if(next)moveField(key,next,true);}}><ArrowDown size={15}/></button>
      </li>;
     })}
    </ol>
    {!selected.length&&<p className="export-empty">尚未选择导出字段</p>}
   </section>
  </div>
 </Modal>;
}
