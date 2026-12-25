import {useLayoutEffect,useRef,useSyncExternalStore,type ComponentProps,type KeyboardEvent,type ReactNode,type Ref} from 'react';
import {ArrowDownWideNarrow, Filter, Search as MagnifyingGlass, X} from 'lucide-react';
import {OrderWorkbenchPopover} from './OrderWorkbenchPopover';
import type {OrderScrollMode} from './OrderWorkbenchControls';
import {WorkbenchMenu,type WorkbenchMenuItem,type WorkbenchMenuSelection} from './WorkbenchMenu';
import {handleSearchInputEscape,useFocusSearchOnFind} from './useFocusSearchShortcut';
import {useWorkbenchMatches} from './useWorkbenchMatches';
import './order-workbench.css';

export type WorkbenchChoice<Value extends string=string>={value:Value;label:string;count?:number|null;unit?:string;extra?:ReactNode};

export function WorkbenchChoices<Value extends string>({label,options,value,onChange,groupRef,className='',tabs,hideCountFromName=false}:{
 label:string;options:WorkbenchChoice<Value>[];value:string;onChange:(value:Value)=>void;groupRef?:Ref<HTMLDivElement>;className?:string;tabs?:ReturnType<typeof useWorkbenchTabs>;hideCountFromName?:boolean;
}){
 return <div className={`filters workbench-choices ${className}`} aria-label={label} role={tabs?'tablist':'group'} ref={tabs?.ref??groupRef} onKeyDown={tabs?.onKeyDown}>
  {options.map(option=>{
   const selected=value===option.value;
   return <button type="button" key={option.value} className={selected?'selected':''} onClick={()=>onChange(option.value)}
    {...(tabs?{role:'tab','aria-selected':selected,tabIndex:selected?0:-1}:{'aria-pressed':selected})}>
    <span>{option.label}</span>{'count' in option&&<strong className="filter-count" aria-hidden={Boolean(tabs)||hideCountFromName||undefined}>{option.count==null?'—':`${option.count}${option.unit??''}`}</strong>}{option.extra}
   </button>;
  })}
 </div>;
}

export function useWorkbenchTabs(activeTab:string){
 const group=useRef<HTMLDivElement>(null);
 const moveFocus=useRef(false);
 useLayoutEffect(()=>{
  if(!moveFocus.current)return;
  moveFocus.current=false;
  group.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus();
 },[activeTab]);
 function onKeyDown(event:KeyboardEvent<HTMLDivElement>){
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  const tabs=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role=tab]:not(:disabled)'));
  const current=tabs.findIndex(button=>button===event.target);
  if(current<0)return;
  event.preventDefault();
  const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(current+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
  if(next===current)return;
  moveFocus.current=true;
  tabs[next]?.click();
 }
 return {ref:group,onKeyDown};
}

export function ListWorkbench({sectionRef,scrollMode,fitViewport,overview,filters,fieldConfiguration,search,settings,conditions,actions,primary,children,label,tabPanel=false,menuItems,selection}:{
 fieldConfiguration:ReactNode;
 sectionRef?:Ref<HTMLElement>;scrollMode:OrderScrollMode;fitViewport?:boolean;overview?:ReactNode;filters?:ReactNode;search?:ReactNode;settings?:ReactNode;conditions?:ReactNode;actions?:ReactNode;primary?:ReactNode;children:ReactNode;label?:string;tabPanel?:boolean;menuItems?:WorkbenchMenuItem[];selection?:WorkbenchMenuSelection;
}){
 return <WorkbenchMenu items={menuItems} selection={selection}>{({trigger,onContextMenu})=><section ref={sectionRef} className="panel order-workbench" data-scroll-mode={scrollMode} data-fit-viewport={fitViewport||undefined} aria-label={label} role={tabPanel?'tabpanel':undefined} onContextMenu={onContextMenu}>
  <div className="toolbar order-toolbar">
   {overview&&<div className="filter-row">{overview}</div>}
   <div className="order-control-row">
    <div className="order-left-controls">{filters}{fieldConfiguration}{trigger}</div>
    {search}
    {settings&&<div className="order-list-settings">{settings}</div>}
   </div>
   {conditions}
   {(actions||primary)&&<div className="list-actions">{actions}<span className="list-actions-spacer"/>{primary}</div>}
  </div>
  {children}
 </section>}</WorkbenchMenu>;
}

const narrowSearch=()=>window.matchMedia('(max-width:540px)');
function subscribeSearchWidth(update:()=>void){
 const media=narrowSearch();
 media.addEventListener('change',update);
 return()=>media.removeEventListener('change',update);
}

export function useNarrowWorkbench(){
 return useSyncExternalStore(subscribeSearchWidth,()=>narrowSearch().matches,()=>false);
}

export function WorkbenchSearch({input,scope,clear,matchFields=[],applied,multiple=false}:{input:ComponentProps<'input'>;scope?:ReactNode;clear?:()=>void;matchFields?:readonly string[];applied?:string;multiple?:boolean}){
 const narrow=useNarrowWorkbench();
 const inputRef=useRef<HTMLInputElement>(null);
 const returnFocus=useFocusSearchOnFind(inputRef);
 const currentValue=typeof input.value==='string'?input.value:'';
 const query=currentValue.trim();
 useWorkbenchMatches(inputRef,applied===undefined||applied===query?query:'',matchFields.join(' '),multiple);
 const onKeyDown=(event:KeyboardEvent<HTMLInputElement>)=>{
  input.onKeyDown?.(event);
  if(event.defaultPrevented)return;
  handleSearchInputEscape(event.nativeEvent,currentValue,{
   onClear:()=>{
    if(clear)clear();
    else inputRef.current?.blur();
   },
   onBlur:returnFocus,
  });
 };
 return <div className="search order-search order-search-group">
  {scope&&<>{scope}<span className="order-search-divider" aria-hidden="true"/></>}
  <MagnifyingGlass size={16} aria-hidden="true" className="order-search-icon"/>
  <input ref={inputRef} type="search" title={input.title??'快捷键 Ctrl+F 定位搜索，Esc 清空或退出'} {...input} placeholder={narrow?(scope?'搜索订单':input['aria-label']??'搜索'):input.placeholder} onKeyDown={onKeyDown}/>
  {!clear&&<kbd className="wb-search-kbd" aria-hidden="true">Ctrl+F</kbd>}
  {clear&&<button className="clear-search" type="button" aria-label="清空搜索" onClick={()=>{clear();inputRef.current?.focus({preventScroll:true});}}><X size={16}/></button>}
 </div>;
}

export function WorkbenchFilterSort({filter,sort,filterCount=0,sortCount=0,filterWidth=340,sortWidth=320}:{filter?:ReactNode;sort?:ReactNode;filterCount?:number;sortCount?:number;filterWidth?:number;sortWidth?:number}){
 if(!filter&&!sort)return null;
 return <div className="order-filter-sort">
  {filter&&<OrderWorkbenchPopover label="筛选" width={filterWidth} badge={filterCount} active={filterCount>0} icon={<Filter size={14} aria-hidden="true"/>}>{filter}</OrderWorkbenchPopover>}
  {sort&&<OrderWorkbenchPopover label="排序" width={sortWidth} badge={sortCount} active={sortCount>0} icon={<ArrowDownWideNarrow size={14} aria-hidden="true"/>}>{sort}</OrderWorkbenchPopover>}
 </div>;
}

