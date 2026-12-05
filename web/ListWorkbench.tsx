import {useRef,type ComponentProps,type KeyboardEvent,type ReactNode,type Ref} from 'react';
import {ArrowDownWideNarrow,Filter} from 'lucide-react';
import {MagnifyingGlass,X} from '@phosphor-icons/react';
import {OrderWorkbenchPopover} from './OrderWorkbenchPopover';
import type {OrderScrollMode} from './OrderWorkbenchControls';
import {WorkbenchMenu,type WorkbenchMenuItem} from './WorkbenchMenu';
import {handleSearchInputEscape,useFocusSearchOnFind} from './useFocusSearchShortcut';
import './order-workbench.css';

export function ListWorkbench({sectionRef,scrollMode,fitViewport,overview,filters,search,settings,conditions,actions,primary,children,label,tabPanel=false,menuItems}:{
 sectionRef?:Ref<HTMLElement>;scrollMode:OrderScrollMode;fitViewport?:boolean;overview?:ReactNode;filters?:ReactNode;search?:ReactNode;settings?:ReactNode;conditions?:ReactNode;actions?:ReactNode;primary?:ReactNode;children:ReactNode;label?:string;tabPanel?:boolean;menuItems?:WorkbenchMenuItem[];
}){
 return <WorkbenchMenu items={menuItems}>{({trigger,onContextMenu})=><section ref={sectionRef} className="panel order-workbench" data-scroll-mode={scrollMode} data-fit-viewport={fitViewport||undefined} aria-label={label} role={tabPanel?'tabpanel':undefined} onContextMenu={onContextMenu}>
  <div className="toolbar order-toolbar">
   {overview&&<div className="filter-row">{overview}</div>}
   <div className="order-control-row">
    {filters}
    {search}
    {(settings||trigger)&&<div className="order-list-settings">{settings}{trigger}</div>}
   </div>
   {conditions}
   {(actions||primary)&&<div className="list-actions">{actions}<span className="list-actions-spacer"/>{primary}</div>}
  </div>
  {children}
 </section>}</WorkbenchMenu>;
}

export function WorkbenchSearch({input,scope,clear}:{input:ComponentProps<'input'>;scope?:ReactNode;clear?:()=>void}){
 const inputRef=useRef<HTMLInputElement>(null);
 useFocusSearchOnFind(inputRef);
 const currentValue=typeof input.value==='string'?input.value:'';
 const onKeyDown=(event:KeyboardEvent<HTMLInputElement>)=>{
  input.onKeyDown?.(event);
  if(event.defaultPrevented)return;
  handleSearchInputEscape(event.nativeEvent,currentValue,{
   onClear:()=>{
    if(clear)clear();
    else inputRef.current?.blur();
   },
   onBlur:()=>inputRef.current?.blur(),
  });
 };
 return <div className="search order-search order-search-group">
  {scope&&<>{scope}<span className="order-search-divider" aria-hidden="true"/></>}
  <MagnifyingGlass size={16} aria-hidden="true" className="order-search-icon"/>
  <input ref={inputRef} type="search" title={input.title??'快捷键 Ctrl+F 定位搜索，Esc 清空或退出'} {...input} onKeyDown={onKeyDown}/>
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

