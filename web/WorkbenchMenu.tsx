import {createContext,Fragment,useContext,useEffect,useLayoutEffect,useRef,useState,type KeyboardEvent,type MouseEvent,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Link,useLocation} from 'react-router-dom';
import {Ellipsis,Eye} from 'lucide-react';
import {useWorkbenchReturn} from './useWorkbenchReturn';

export type WorkbenchMenuTone='default'|'accent'|'warning'|'danger';
type MenuItemBase={
 label:string;
 icon?:ReactNode;
 hint?:string;
 badge?:string;
 tone?:WorkbenchMenuTone;
 group?:string;
 scope?:'batch'|'list';
 hideInBatchRow?:boolean;
 dividerBefore?:boolean;
 disabled?:boolean;
};
export type WorkbenchMenuItem=MenuItemBase&({href:string}|{run:()=>void});
export type WorkbenchMenuSelection={label:string;onClear:()=>void};
type MenuAnchor={
 left:number;
 top:number;
 anchorRect?:DOMRect;
 align?:'start'|'end';
 focus:HTMLElement;
 row?:HTMLTableRowElement|null;
 rowSelected?:boolean;
 target?:{label:string;items:WorkbenchMenuItem[]};
};
type OpenMenu=(anchor:MenuAnchor)=>void;
const MenuContext=createContext<OpenMenu|null>(null);
const textControl='input:not([type="checkbox"]),textarea,select,[contenteditable="true"]';

function isRowChecked(row:HTMLTableRowElement|null|undefined){
 if(!row)return false;
 if(row.hasAttribute('data-row-checked'))return true;
 return Boolean(row.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked);
}

export function workbenchOrderLink(href:string,label='定位采购订单',options?:Pick<MenuItemBase,'tone'|'badge'|'hint'>):WorkbenchMenuItem{
 return {href,label,icon:<Eye size={16}/>,...options};
}

export function useWorkbenchMenu(){return useContext(MenuContext);}

function focusFor(target:Element,fallback:HTMLElement){
 return target.closest<HTMLElement>('td[tabindex],th[tabindex],button,input,a')??fallback;
}

function keyboardAnchor(focus:HTMLElement,align:'start'|'end'='start'){
 const rect=focus.getBoundingClientRect();
 return {left:align==='end'?rect.right:rect.left,top:rect.bottom+4,anchorRect:rect,align,focus};
}

export function workbenchRowMenu(open:OpenMenu|null,label:string,items:(sharedCell:boolean)=>WorkbenchMenuItem[],sharedLabel?:string){
 function show(event:MouseEvent<HTMLTableRowElement>|KeyboardEvent<HTMLTableRowElement>,keyboard=false){
  if(!open||event.defaultPrevented||!(event.target instanceof Element)||event.target.closest(textControl))return;
  if(!event.currentTarget.contains(event.target))return;
  const cell=event.target.closest<HTMLTableCellElement>('td');
  const shared=Boolean(cell&&cell.rowSpan>1);
  const entries=items(shared);
  if(!entries.length)return;
  const focus=focusFor(event.target,cell??event.currentTarget);
  const row=event.currentTarget;
  const position=keyboard||!('clientX' in event)?keyboardAnchor(focus):{left:event.clientX,top:event.clientY,focus};
  event.preventDefault();event.stopPropagation();
  open({...position,row,rowSelected:isRowChecked(row),target:{label:shared?sharedLabel??label:label,items:entries}});
 }
 return {
  onContextMenu:(event:MouseEvent<HTMLTableRowElement>)=>show(event),
  onKeyDown:(event:KeyboardEvent<HTMLTableRowElement>)=>{
   if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey)show(event,true);
  },
 };
}

export function WorkbenchRowMenuButton({open,label,items,enabled=true,children}:{open:OpenMenu|null;label:string;items:WorkbenchMenuItem[]|(()=>WorkbenchMenuItem[]);enabled?:boolean;children:ReactNode}){
 if(!open||!enabled||(Array.isArray(items)&&!items.length))return children;
 return <><span className="workbench-row-number">{children}</span><button type="button" className="workbench-touch-menu" aria-haspopup="menu" aria-label={`打开${label}的菜单`} onClick={event=>{
  const entries=typeof items==='function'?items():items;
  if(entries.length){
   const row=event.currentTarget.closest<HTMLTableRowElement>('tr');
   open({...keyboardAnchor(event.currentTarget),row,rowSelected:isRowChecked(row),target:{label,items:entries}});
  }
 }}>{children}</button></>;
}

export function WorkbenchMenu({items=[],selection,children}:{items?:WorkbenchMenuItem[];selection?:WorkbenchMenuSelection;children:(controls:{trigger:ReactNode;onContextMenu:(event:MouseEvent<HTMLElement>)=>void})=>ReactNode}){
 const [anchor,setAnchor]=useState<MenuAnchor|null>(null);
 const panel=useRef<HTMLDivElement>(null);
 const trigger=useRef<HTMLButtonElement>(null);
 const location=useLocation();
 const {remember}=useWorkbenchReturn();
 const close=(restore=false)=>{
  setAnchor(null);
  if(restore&&anchor?.focus.isConnected)anchor.focus.focus({preventScroll:true});
 };
 useLayoutEffect(()=>{setAnchor(null);},[location.key]);
 useLayoutEffect(()=>{
  const row=anchor?.row;
  if(!row||!row.isConnected)return;
  row.dataset.contextTarget='true';
  return()=>{delete row.dataset.contextTarget;};
 },[anchor]);
 useLayoutEffect(()=>{
  const menu=panel.current;
  if(!anchor||!menu)return;
  const place=()=>{
   const pad=8;
   const width=menu.offsetWidth;
   const height=menu.offsetHeight;
   const vw=window.innerWidth;
   const vh=window.innerHeight;
   let left:number;
   let top:number;
   let originX:'left'|'right'='left';
   let originY:'top'|'bottom'='top';
   if(anchor.anchorRect){
    const rect=anchor.anchorRect;
    if(anchor.align==='end'){
     left=rect.right-width;
     originX='right';
    }else{
     left=rect.left;
     originX='left';
    }
    if(left+width+pad>vw){left=vw-width-pad;originX='right';}
    if(left<pad){left=pad;originX='left';}
    const below=rect.bottom+4;
    const above=rect.top-height-4;
    if(below+height+pad<=vh||above<pad){
     top=Math.max(pad,Math.min(below,vh-height-pad));
     originY='top';
    }else{
     top=above;
     originY='bottom';
    }
   }else{
    if(anchor.left+width+pad<=vw){
     left=Math.max(pad,anchor.left);
     originX='left';
    }else if(anchor.left-width>=pad){
     left=anchor.left-width;
     originX='right';
    }else{
     left=Math.max(pad,vw-width-pad);
     originX='right';
    }
    if(anchor.top+height+pad<=vh){
     top=Math.max(pad,anchor.top);
     originY='top';
    }else if(anchor.top-height>=pad){
     top=anchor.top-height;
     originY='bottom';
    }else{
     top=Math.max(pad,vh-height-pad);
     originY='bottom';
    }
   }
   menu.style.left=`${Math.round(left)}px`;
   menu.style.top=`${Math.round(top)}px`;
   menu.style.transformOrigin=`${originY} ${originX}`;
  };
  place();
  (menu.querySelector<HTMLElement>('[role="menuitem"]')??menu).focus({preventScroll:true});
  const resizeObserver=typeof ResizeObserver!=='undefined'?new ResizeObserver(place):null;
  resizeObserver?.observe(menu);
  window.addEventListener('resize',place);
  return()=>{resizeObserver?.disconnect();window.removeEventListener('resize',place);};
 },[anchor]);
 useEffect(()=>{
  if(!anchor)return;
  const dismiss=(event:Event)=>{
   if(event.target instanceof Node&&panel.current?.contains(event.target))return;
   if(event.type==='pointerdown'&&trigger.current?.contains(event.target as Node))return;
   setAnchor(null);
  };
  window.addEventListener('pointerdown',dismiss,true);
  window.addEventListener('contextmenu',dismiss,true);
  window.addEventListener('wheel',dismiss,true);
  window.addEventListener('touchmove',dismiss,true);
  return()=>{
   window.removeEventListener('pointerdown',dismiss,true);
   window.removeEventListener('contextmenu',dismiss,true);
   window.removeEventListener('wheel',dismiss,true);
   window.removeEventListener('touchmove',dismiss,true);
  };
 },[anchor]);
 const target=anchor?.target;
 const openList=(event:MouseEvent<HTMLElement>)=>{
  if(!items.length||event.defaultPrevented||!(event.target instanceof Element)||!event.currentTarget.contains(event.target)||event.target.closest(textControl))return;
  event.preventDefault();
  setAnchor({left:event.clientX,top:event.clientY,focus:focusFor(event.target,trigger.current??event.currentTarget)});
 };
 function navigate(event:KeyboardEvent<HTMLDivElement>){
  if(event.key==='Escape'||event.key==='Tab'){
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();}
   close(true);return;
  }
  if(event.key===' '&&document.activeElement instanceof HTMLAnchorElement&&panel.current?.contains(document.activeElement)){
   event.preventDefault();
   document.activeElement.click();
   return;
  }
  if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  event.preventDefault();event.stopPropagation();
  const entries=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  if(!entries.length)return;
  const current=entries.indexOf(document.activeElement as HTMLElement);
  const next=event.key==='Home'?0:event.key==='End'?entries.length-1:(current<0?0:(current+(event.key==='ArrowDown'?1:-1)+entries.length)%entries.length);
  entries[next]?.focus({preventScroll:true});
  entries[next]?.scrollIntoView({block:'nearest'});
 }
 function renderGroup(entries:WorkbenchMenuItem[],sectionKey:string,defaultGroup?:string){
  let lastGroup:string|undefined=undefined;
  return entries.map((item,index)=>{
   const group=item.group??(index===0?defaultGroup:undefined);
   const showGroupHeading=Boolean(group&&group!==lastGroup);
   if(group)lastGroup=group;
   const showDivider=index>0&&(item.dividerBefore||showGroupHeading);
   const contents=<>
    {item.icon&&<span className="workbench-menu-icon" aria-hidden="true">{item.icon}</span>}
    <span className="workbench-menu-label">{item.label}</span>
    {item.badge&&<span className="workbench-menu-badge" aria-hidden="true">{item.badge}</span>}
   </>;
   const shared={
    role:'menuitem' as const,
    tabIndex:-1,
    title:item.hint,
    'aria-label':item.label,
    'aria-disabled':item.disabled||undefined,
    'data-tone':item.disabled?undefined:item.tone&&item.tone!=='default'?item.tone:undefined,
    onMouseEnter:(event:MouseEvent<HTMLElement>)=>{
     if(document.activeElement!==event.currentTarget)event.currentTarget.focus({preventScroll:true});
    },
   };
   const node='href' in item&&!item.disabled
    ?<Link to={item.href} {...shared} onClick={event=>{
     if(anchor?.row&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey)remember(anchor.focus,anchor.row);
     close();
    }}>{contents}</Link>
    :<button type="button" {...shared} onClick={()=>{
      if(item.disabled||!('run' in item))return;
      close(true);item.run();
     }}>{contents}</button>;
   return <Fragment key={`${sectionKey}:${item.label}:${index}`}>
    {showDivider&&<div className="workbench-menu-separator" role="separator"/>}
    {showGroupHeading&&<div className="workbench-menu-group" aria-hidden="true">{group}</div>}
    {node}
   </Fragment>;
  });
 }
 const mode=target?(anchor?.rowSelected?'row-batch':'row-single'):'list';
 const rowItems=target?(mode==='row-batch'?target.items.filter(item=>!item.hideInBatchRow):target.items):[];
 const batchItems=items.filter(item=>item.scope==='batch');
 const listItems=items.filter(item=>item.scope!=='batch');
 const showSelection=mode==='row-batch'||mode==='list'?Boolean(selection):false;
 const showListSection=mode==='list'&&listItems.length>0;
 const showBatchSection=(mode==='row-batch'||mode==='list')&&batchItems.length>0;
 return <MenuContext.Provider value={setAnchor}>
  {children({trigger:items.length>0&&<button ref={trigger} className="button workbench-trigger workbench-menu-trigger" type="button" aria-haspopup="menu" aria-expanded={!!anchor&&!target} data-active={!!anchor&&!target||undefined} title="也可在列表中点击鼠标右键" onClick={event=>anchor&&!target?close(true):setAnchor(keyboardAnchor(event.currentTarget,'start'))}><Ellipsis size={16} aria-hidden="true"/>菜单</button>,onContextMenu:openList})}
  {anchor&&createPortal(<div ref={panel} className="workbench-context-menu" data-menu-mode={mode} role="menu" aria-label={target?`${target.label}的菜单`:'列表菜单'} tabIndex={-1} onKeyDown={navigate} onContextMenu={event=>{event.preventDefault();event.stopPropagation();}}>
   {target&&<div className="workbench-menu-heading" aria-hidden="true" title={target.label}><span>{target.label}</span></div>}
   {target&&renderGroup(rowItems,'row')}
   {target&&(showSelection||showBatchSection)&&<div className="workbench-menu-separator" role="separator"/>}
   {showListSection&&renderGroup(listItems,'list',showBatchSection?'列表操作':undefined)}
   {showListSection&&(showSelection||showBatchSection)&&<div className="workbench-menu-separator" role="separator"/>}
   {showSelection&&selection&&<div className="workbench-menu-selection" data-workbench-selection-summary>
    <span className="workbench-menu-selection-text">{selection.label}</span>
    <button type="button" role="menuitem" tabIndex={-1} aria-label="取消选择" className="workbench-menu-selection-clear" onMouseEnter={event=>{if(document.activeElement!==event.currentTarget)event.currentTarget.focus({preventScroll:true});}} onClick={()=>{close(true);selection.onClear();}}>取消选择</button>
   </div>}
   {showBatchSection&&renderGroup(batchItems,'batch')}
  </div>,document.body)}
 </MenuContext.Provider>;
}
