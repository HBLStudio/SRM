import {useEffect,useRef,useState} from 'react';
import {Columns3,Eye,EyeOff,GripVertical,Pin,PinOff,RotateCcw,Search} from 'lucide-react';
import {OrderWorkbenchPopover} from './OrderWorkbenchPopover';
import {FieldTypeBadge} from './OrderWorkbenchControls';
import type {ListColumnDefinition} from './list-column-preferences';

const orderFixedFields=[{id:'number',label:'采购单号'},{id:'sourceBatchNo',label:'采购批次号'}];
const fieldGroups:Record<string,readonly string[]>={
 订单:['number','sourceBatchNo','sku','supplier','category','orderType','material','style','follower','status'],
 日期:['purchaseDate','dueDate','downloadedAt'],
 数量:['effectiveQuantity','shippedQuantity','remainingQuantity','unit','stoneWeight','singleSilverWeight','totalSilverWeight'],
 图文:['productImage','finalImage','requirements','notes'],
 费用:['silverPrice','laborFee','versionFee','sampleFee','totalAmount'],
};
type ConfigurationProps={fields:readonly ListColumnDefinition[];fixedFields?:readonly ListColumnDefinition[];fieldAccess?:(id:string)=>'editable'|'readonly';order:string[];visible:string[];onOrderChange:(order:string[])=>void;onVisibleChange:(visible:string[])=>void;onReset:()=>void;onLocate:(id:string)=>void};

export function OrderFieldConfiguration(props:ConfigurationProps){
 const [query,setQuery]=useState('');
 return <OrderWorkbenchPopover label="字段配置" icon={<Columns3 size={15} aria-hidden="true"/>} fieldConfiguration>{close=><FieldsPanel {...props} query={query} onQueryChange={setQuery} onLocate={id=>{props.onLocate(id);close();}}/>}</OrderWorkbenchPopover>;
}

function FieldsPanel({fields,fixedFields=orderFixedFields,fieldAccess,order,visible,onOrderChange,onVisibleChange,onReset,onLocate,query,onQueryChange}:ConfigurationProps&{query:string;onQueryChange:(query:string)=>void}){
 const [group,setGroup]=useState('全部');
 const [target,setTarget]=useState<{id:string;after:boolean}|null>(null);
 const dragging=useRef<{id:string;pointerId:number}|null>(null);
 const list=useRef<HTMLOListElement>(null);
 const scrollFrame=useRef<number|undefined>(undefined);
 const stopScroll=()=>{
  if(scrollFrame.current!==undefined)cancelAnimationFrame(scrollFrame.current);
  scrollFrame.current=undefined;
 };
 useEffect(()=>stopScroll,[]);
 const byId=new Map([...fixedFields,...fields].map(field=>[field.id,field]));
 const fixedIds=new Set(fixedFields.map(field=>field.id));
 const visibleIds=new Set(visible);
 const search=query.trim().toLocaleLowerCase();
 const filtered=[...fixedIds,...order].filter(id=>(group==='全部'||fieldGroups[group]?.includes(id))&&byId.get(id)?.label.toLocaleLowerCase().includes(search));
 const movable=filtered.filter(id=>!fixedIds.has(id));
 const move=(id:string,other:string,after:boolean)=>{
  if(id===other)return;
  const next=order.filter(value=>value!==id);
  next.splice(next.indexOf(other)+Number(after),0,id);onOrderChange(next);
 };
 const locateDrop=(clientX:number,clientY:number)=>{
  const row=document.elementFromPoint(clientX,clientY)?.closest<HTMLElement>('[data-column-id]:not(.workbench-fixed-field)');
  if(!row?.dataset.columnId||!list.current?.contains(row)||row.dataset.columnId===dragging.current?.id)return null;
  const rect=row.getBoundingClientRect();return {id:row.dataset.columnId,after:clientY>rect.top+rect.height/2};
 };
 const trackPointer=(clientX:number,clientY:number)=>{
  stopScroll();
  const container=list.current;
  if(!container||!dragging.current)return;
  const bounds=container.getBoundingClientRect();
  const inside=clientX>=bounds.left&&clientX<=bounds.right&&clientY>=bounds.top&&clientY<=bounds.bottom;
  const step=clientY<bounds.top+32?-7:clientY>bounds.bottom-32?7:0;
  if(inside&&step){
   const start=container.scrollTop;
   container.scrollTop+=step;
   if(start!==container.scrollTop)scrollFrame.current=requestAnimationFrame(()=>trackPointer(clientX,clientY));
  }
  setTarget(locateDrop(clientX,clientY));
 };
 const finish=()=>{stopScroll();dragging.current=null;setTarget(null);};
 const show=(id:string)=>onVisibleChange(order.filter(value=>visibleIds.has(value)||value===id));
 return <div className="workbench-field-panel">
  <label className="workbench-field-search"><Search size={15} aria-hidden="true"/><input type="search" aria-label="搜索字段" placeholder="搜索全部字段" value={query} onChange={event=>{setGroup('全部');onQueryChange(event.target.value);}}/></label>
  {fixedFields===orderFixedFields&&<div className="order-field-groups" role="group" aria-label="按业务查找字段">
   {['全部',...Object.keys(fieldGroups)].map(name=><button type="button" key={name} aria-pressed={name===group} onClick={()=>{setGroup(name);onQueryChange('');list.current?.scrollTo(0,0);}}>{name}</button>)}
  </div>}
  <ol ref={list} className="workbench-field-list" aria-label="字段排列顺序">
   {filtered.map(id=>{
    const {label,type}=byId.get(id)!;
    const locked=fixedIds.has(id),checked=locked||visibleIds.has(id),onlyVisible=checked&&visible.length<=1;
    return <li key={id} className={locked?'workbench-fixed-field':undefined} data-column-id={id} data-column-access={fieldAccess?.(id)??'readonly'} data-drop={target?.id===id?(target.after?'after':'before'):undefined}>
     <button type="button" disabled={locked} className="workbench-icon-button workbench-field-grip" aria-label={`拖动${label}排序`} title={locked?'固定显示':'拖拽调整顺序，或按上下方向键'}
      onPointerDown={event=>{if(event.button!==0)return;event.preventDefault();dragging.current={id,pointerId:event.pointerId};event.currentTarget.setPointerCapture(event.pointerId);}}
      onPointerMove={event=>{if(dragging.current?.pointerId===event.pointerId)trackPointer(event.clientX,event.clientY);}}
      onPointerUp={event=>{if(dragging.current?.pointerId!==event.pointerId)return;const drop=locateDrop(event.clientX,event.clientY);if(drop)move(id,drop.id,drop.after);finish();}}
      onPointerCancel={finish} onLostPointerCapture={finish}
      onKeyDown={event=>{
       if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
       event.preventDefault();
       const down=event.key==='ArrowDown'||event.key==='End';
       const other=event.key==='Home'?movable[0]:event.key==='End'?movable.at(-1):movable[movable.indexOf(id)+(down?1:-1)];
       if(!other||other===id)return;
       const button=event.currentTarget;
       move(id,other,down);
       requestAnimationFrame(()=>{button.focus({preventScroll:true});button.closest('li')?.scrollIntoView({block:'nearest'});});
      }}><GripVertical size={16}/></button>
     <FieldTypeBadge field={id} type={type}/>
     <button type="button" className="workbench-field-name" aria-label={`定位${label}列`} title={`显示并定位${label}列`} onClick={()=>{if(!checked)show(id);onLocate(id);}}>{label}</button>
     {locked?<span className="workbench-fixed-label"><Pin size={15} aria-hidden="true"/>固定显示</span>:<span className="workbench-field-pin" aria-hidden="true"><PinOff size={15}/></span>}
     <button type="button" className="workbench-icon-button workbench-field-eye" aria-label={`${checked?'隐藏':'显示'}${label}`} aria-pressed={checked} disabled={locked||onlyVisible} title={locked?'固定显示':onlyVisible?'至少保留一列可见':checked?`隐藏${label}`:`显示${label}`} onClick={()=>checked?onVisibleChange(visible.filter(value=>value!==id)):show(id)}>{checked?<Eye size={15}/>:<EyeOff size={15}/>}</button>
    </li>;
   })}
  </ol>
  {!filtered.length&&<p className="workbench-hint workbench-field-empty">未找到匹配字段</p>}
  <div className="workbench-field-footer">
   <button type="button" className="workbench-add workbench-field-reset" onClick={onReset}><RotateCcw size={14}/>恢复默认</button>
   <span>当前列表 · 点字段名定位</span>
  </div>
 </div>;
}
