import {useEffect,useId,useLayoutEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {ArrowDown, ArrowUp, ArrowDownToLine, ArrowUpToLine, Ellipsis, GripVertical as DotsSixVertical, Download as DownloadSimple, Search as MagnifyingGlass} from 'lucide-react';
import {Modal,Feedback} from './common';
import {useNarrowWorkbench,useWorkbenchTabs} from './ListWorkbench';
import type {ExportFieldDef} from '../shared/order-fields';

const maxExportRows=5000;
const maxSelectedOrders=1000;

type ExportScope={
 total:number;
 loading:boolean;
 error:string;
 reload:()=>void;
 selectedCount?:number;
 conditions:string[];
};

export function ExportModal({
 title,
 scope,
 fields,
 exportPath,
 userScope,
 queryParams,
 createWorkbook,
 unit=exportPath==='/orders/export'?'笔订单':'条发货明细',
 onClose
}:{
 title:string;
 scope:ExportScope;
 fields:readonly ExportFieldDef[];
 exportPath:string;
 userScope:string;
 queryParams:Record<string,string>;
 createWorkbook?:(columns:string[],limit:number)=>Promise<Blob>;
 unit?:string;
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
 const narrow=useNarrowWorkbench();
 const [pane,setPane]=useState('fields');
 const tabControls=useWorkbenchTabs(pane);
 const paneId=useId();
 const [expanded,setExpanded]=useState<string|null>(null);
 const [moved,setMoved]=useState('');
 const orderList=useRef<HTMLOListElement>(null);
 const moveFocus=useRef<HTMLButtonElement|null>(null);
 const selection=!!scope.selectedCount;
 const total=scope.selectedCount??scope.total;
 const unavailable=!selection&&(!!scope.error||!Number.isSafeInteger(total)||total<0);
 const pending=!selection&&scope.loading;
 const tooManySelected=selection&&total>maxSelectedOrders;
 const canExport=!busy&&selected.length>0&&!unavailable&&!pending&&!tooManySelected;
 const dragging=useRef<{key:string;pointerId:number;x:number;y:number}|null>(null);
 const scrollFrame=useRef<number|undefined>(undefined);
 const exporting=useRef(false);
 const [dropTarget,setDropTarget]=useState<{key:string;after:boolean}|null>(null);
 const matchingFields=fields.filter(field=>field.label.toLowerCase().includes(query.trim().toLowerCase()));
 const byKey=new Map(fields.map(field=>[field.key,field.label]));

 useLayoutEffect(()=>{
  const button=moveFocus.current;
  if(!button)return;
  moveFocus.current=null;
  button.focus({preventScroll:true});
  button.closest('li')?.scrollIntoView({block:'nearest'});
 },[selected,expanded]);

 function toggle(key:string){
  setError('');
  setExpanded(null);
  setSelected(prev=>prev.includes(key)?prev.filter(k=>k!==key):[...prev,key]);
 }

 function selectAll(){setError('');setSelected(prev=>[...new Set([...prev,...matchingFields.map(field=>field.key)])]);}
 function clearAll(){setError('');setExpanded(null);setSelected([]);}
 function resetDefault(){setError('');setExpanded(null);setSelected(defaultFields());}

 function moveField(key:string,target:string,after:boolean,button?:HTMLButtonElement){
  if(key===target)return;
  const next=selected.filter(value=>value!==key);
  const position=next.indexOf(target)+Number(after);
  next.splice(position,0,key);
  moveFocus.current=button??null;
  setExpanded(null);
  setMoved(`${byKey.get(key)}已移至第 ${position+1} 列`);
  setSelected(next);
 }

 function stopAutoScroll(){
  if(scrollFrame.current!==undefined)cancelAnimationFrame(scrollFrame.current);
  scrollFrame.current=undefined;
 }

 useEffect(()=>stopAutoScroll,[]);

 function locateDrop(clientX:number,clientY:number){
  const row=document.elementFromPoint(clientX,clientY)?.closest<HTMLElement>('.export-order-row');
  const key=row?.dataset.exportField;
  if(!row||!key||!orderList.current?.contains(row)||key===dragging.current?.key)return null;
  const bounds=row.getBoundingClientRect();
  return {key,after:clientY>=bounds.top+bounds.height/2};
 }

 function updateDropTarget(){
  const current=dragging.current;
  if(current)setDropTarget(locateDrop(current.x,current.y));
 }

 function trackPointer(clientX:number,clientY:number){
  stopAutoScroll();
  const current=dragging.current;
  const list=orderList.current;
  if(!current||!list)return;
  current.x=clientX;
  current.y=clientY;
  const bounds=list.getBoundingClientRect();
  const inside=clientX>=bounds.left&&clientX<=bounds.right&&clientY>=bounds.top&&clientY<=bounds.bottom;
  const step=clientY<bounds.top+32?-7:clientY>bounds.bottom-32?7:0;
  if(inside&&step){
   const before=list.scrollTop;
   list.scrollTop+=step;
   if(before!==list.scrollTop)scrollFrame.current=requestAnimationFrame(()=>trackPointer(clientX,clientY));
  }
  setDropTarget(locateDrop(clientX,clientY));
 }

 function startDrag(event:ReactPointerEvent<HTMLSpanElement>,key:string){
  if(busy||dragging.current||!event.isPrimary||event.button!==0)return;
  event.preventDefault();
  event.currentTarget.setPointerCapture(event.pointerId);
  dragging.current={key,pointerId:event.pointerId,x:event.clientX,y:event.clientY};
  trackPointer(event.clientX,event.clientY);
 }

 function finishDrag(){
  stopAutoScroll();
  dragging.current=null;
  setDropTarget(null);
 }

 function endDrag(event:ReactPointerEvent<HTMLSpanElement>){
  const current=dragging.current;
  if(!current||current.pointerId!==event.pointerId)return;
  const target=locateDrop(event.clientX,event.clientY);
  finishDrag();
  if(target)moveField(current.key,target.key,target.after);
 }

 async function runExport(){
  if(exporting.current||!canExport)return;
  exporting.current=true;
  setBusy(true);setError('');
  try{
   let blob:Blob;
   let filename=`${title}.xlsx`;
   if(createWorkbook){
    blob=await createWorkbook(selected,maxExportRows);
   }else{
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
    blob=await res.blob();
    const match=res.headers.get('content-disposition')?.match(/filename\*=UTF-8''([^;]+)/i);
    if(match)filename=decodeURIComponent(match[1]);
   }
   try{localStorage.setItem(preferenceKey,JSON.stringify(selected));}catch{}
   const url=URL.createObjectURL(blob);
   const a=document.createElement('a');
   a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();
   setTimeout(()=>URL.revokeObjectURL(url),1000);
   onClose();
  }catch(reason){
   setError(createWorkbook&&reason instanceof Error?reason.message:'网络连接中断，导出未完成，请重试');
  }finally{
   exporting.current=false;
   setBusy(false);
  }
 }

 const selectionActions=<div className="export-pane-actions">
  <button type="button" className="text-button" onClick={resetDefault} disabled={busy}>恢复默认</button>
  <button type="button" className="text-button" onClick={clearAll} disabled={busy||!selected.length}>清空</button>
 </div>;
 return <Modal title={title} onClose={onClose} busy={busy} className="export-modal" footer={<>
  <Feedback error={error}/>
  <div className="export-footer">
   <span role="status">已选 <strong>{selected.length}</strong> / {fields.length} 列</span>
   <div className="button-group">
    <button type="button" className="button" disabled={busy} onClick={onClose} data-dialog-safe-focus>取消</button>
    <button type="button" className="button primary" disabled={!canExport} onClick={runExport}><DownloadSimple aria-hidden="true"/>{busy?'正在导出…':!pending&&!unavailable&&total===0?'仅导出表头':'确认导出 Excel'}</button>
   </div>
  </div>
 </>}>
  <div className="export-scope" aria-live="polite">
   {pending?'正在统计导出范围…':unavailable?<>导出范围读取失败 <button type="button" className="text-button" onClick={scope.reload}>重新读取</button></>:<>
    <strong>{selection?'仅导出已选的':scope.conditions.length?'当前筛选共':'全部可见记录共'} {total.toLocaleString('zh-CN')} {unit}</strong>
    {tooManySelected&&<span className="export-limit">一次最多勾选 {maxSelectedOrders.toLocaleString('zh-CN')} 笔，请减少勾选。</span>}
    {!selection&&total>maxExportRows&&<span className="export-limit">按当前排序仅导出前 {maxExportRows.toLocaleString('zh-CN')} {unit}，可缩小筛选范围后分次导出。</span>}
   </>}
   {!selection&&scope.conditions.length>0&&<details><summary aria-label="筛选条件"><span>{scope.conditions.join(' · ')}</span></summary><ul>{scope.conditions.map((condition,index)=><li key={index}>{condition}</li>)}</ul></details>}
  </div>
  {narrow&&<div className="export-tabs" role="tablist" aria-label="导出字段设置" {...tabControls}>
   <button type="button" role="tab" id={`${paneId}-select`} aria-controls={`${paneId}-fields`} aria-selected={pane==='fields'} tabIndex={pane==='fields'?0:-1} onClick={()=>setPane('fields')}>选择字段</button>
   <button type="button" role="tab" id={`${paneId}-sort`} aria-controls={`${paneId}-order`} aria-selected={pane==='order'} tabIndex={pane==='order'?0:-1} onClick={()=>setPane('order')}>排列顺序</button>
  </div>}
  <span className="visually-hidden" aria-live="polite">{moved}</span>
  <div className="export-columns">
   <section id={`${paneId}-fields`} className="export-pane" hidden={narrow&&pane!=='fields'} role={narrow?'tabpanel':undefined} aria-labelledby={narrow?`${paneId}-select`:undefined} aria-label="选择导出字段">
    <div className="export-pane-head">
     {!narrow&&<h3>可选字段</h3>}
     <button type="button" className="text-button" onClick={selectAll} disabled={busy||matchingFields.every(field=>selected.includes(field.key))}>{query.trim()?`选中匹配的 ${matchingFields.length} 列`:`全选 ${fields.length} 列`}</button>
     {narrow&&selectionActions}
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
   <section id={`${paneId}-order`} className="export-pane export-order-pane" hidden={narrow&&pane!=='order'} role={narrow?'tabpanel':undefined} aria-labelledby={narrow?`${paneId}-sort`:undefined} aria-label="Excel 列顺序">
    <div className="export-pane-head">
     <h3>Excel 列顺序</h3>
     {(!narrow||pane==='order')&&selectionActions}
    </div>
    <ol ref={orderList} className="export-list export-order-list" aria-label="已选字段顺序" onScroll={updateDropTarget}>
     {selected.map((key,index)=>{
      const label=byKey.get(key)!;
      const previous=selected[index-1],next=selected[index+1];
      const moreButton=()=>orderList.current?.querySelector<HTMLButtonElement>(`[data-more="${index}"]`)??null;
     return <li key={key} className="export-order-row" data-export-field={key} data-drop={dropTarget?.key===key?(dropTarget.after?'after':'before'):undefined}
       onKeyDown={event=>{
        if(event.key==='Escape'&&expanded===key){event.preventDefault();event.stopPropagation();moveFocus.current=moreButton();setExpanded(null);}
        }}>
       <span className="export-grip" title={`拖动${label}调整顺序`} aria-hidden="true" onPointerDown={event=>startDrag(event,key)} onPointerMove={event=>{if(dragging.current?.pointerId===event.pointerId)trackPointer(event.clientX,event.clientY);}} onPointerUp={endDrag} onPointerCancel={event=>{if(dragging.current?.pointerId===event.pointerId)finishDrag();}} onLostPointerCapture={event=>{if(dragging.current?.pointerId===event.pointerId)finishDrag();}}><DotsSixVertical size={17}/></span>
       <span className="export-position" aria-hidden="true">{index+1}</span>
       <span className="export-column-label">{label}</span>
       <button type="button" className="export-move" aria-label={`上移${label}`} title={`上移${label}`} disabled={busy} aria-disabled={!previous} onClick={event=>{if(previous)moveField(key,previous,false,event.currentTarget);}}><ArrowUp size={16}/></button>
       <button type="button" className="export-move" aria-label={`下移${label}`} title={`下移${label}`} disabled={busy} aria-disabled={!next} onClick={event=>{if(next)moveField(key,next,true,event.currentTarget);}}><ArrowDown size={16}/></button>
       {narrow&&<button type="button" className="export-move" data-more={index} aria-label={`快速移动${label}`} aria-expanded={expanded===key} disabled={busy} onClick={event=>{moveFocus.current=event.currentTarget;setExpanded(expanded===key?null:key);}}><Ellipsis size={18}/></button>}
       {(!narrow||expanded===key)&&<div className="export-jump">
        <button type="button" className="export-move" aria-label={`将${label}移至首列`} title="移至首列" disabled={busy} aria-disabled={!previous} onClick={event=>{if(previous)moveField(key,selected[0]!,false,moreButton()??event.currentTarget);}}><ArrowUpToLine size={16}/>{narrow&&'移至首列'}</button>
        <button type="button" className="export-move" aria-label={`将${label}移至末列`} title="移至末列" disabled={busy} aria-disabled={!next} onClick={event=>{if(next)moveField(key,selected[selected.length-1]!,true,moreButton()??event.currentTarget);}}><ArrowDownToLine size={16}/>{narrow&&'移至末列'}</button>
       </div>}
      </li>;
     })}
    </ol>
    {!selected.length&&<p className="export-empty">请先选择需要导出的字段</p>}
   </section>
  </div>
 </Modal>;
}
