import {createContext,useContext,useEffect,useLayoutEffect,useRef,useState,type KeyboardEvent,type MouseEvent,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Link,useLocation} from 'react-router-dom';
import {Ellipsis,Eye} from 'lucide-react';

type MenuItemBase={label:string;icon?:ReactNode;hint?:string;disabled?:boolean};
export type WorkbenchMenuItem=MenuItemBase&({href:string}|{run:()=>void});
type MenuAnchor={left:number;top:number;focus:HTMLElement;target?:{label:string;items:WorkbenchMenuItem[]}};
type OpenMenu=(anchor:MenuAnchor)=>void;
const MenuContext=createContext<OpenMenu|null>(null);
const textControl='input:not([type="checkbox"]),textarea,select,[contenteditable="true"]';

export function workbenchOrderLink(href:string,label='查看订单'):WorkbenchMenuItem{
 return {href,label,icon:<Eye size={16}/>};
}

export function useWorkbenchMenu(){return useContext(MenuContext);}

function focusFor(target:Element,fallback:HTMLElement){
 return target.closest<HTMLElement>('td[tabindex],th[tabindex],button,input,a')??fallback;
}

function keyboardAnchor(focus:HTMLElement){
 const rect=focus.getBoundingClientRect();
 return {left:rect.left+8,top:Math.min(rect.bottom,rect.top+32),focus};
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
  const position=keyboard||!('clientX' in event)?keyboardAnchor(focus):{left:event.clientX,top:event.clientY,focus};
  event.preventDefault();event.stopPropagation();
  open({...position,target:{label:shared?sharedLabel??label:label,items:entries}});
 }
 return {
  onContextMenu:(event:MouseEvent<HTMLTableRowElement>)=>show(event),
  onKeyDown:(event:KeyboardEvent<HTMLTableRowElement>)=>{
   if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey)show(event,true);
  },
 };
}

export function WorkbenchRowMenuButton({open,label,items,children}:{open:OpenMenu|null;label:string;items:WorkbenchMenuItem[];children:ReactNode}){
 if(!open||!items.length)return children;
 return <><span className="workbench-row-number">{children}</span><button type="button" className="workbench-touch-menu" aria-haspopup="menu" aria-label={`打开${label}的菜单`} onClick={event=>open({...keyboardAnchor(event.currentTarget),target:{label,items}})}>{children}</button></>;
}

export function WorkbenchMenu({items=[],children}:{items?:WorkbenchMenuItem[];children:(controls:{trigger:ReactNode;onContextMenu:(event:MouseEvent<HTMLElement>)=>void})=>ReactNode}){
 const [anchor,setAnchor]=useState<MenuAnchor|null>(null);
 const panel=useRef<HTMLDivElement>(null);
 const trigger=useRef<HTMLButtonElement>(null);
 const location=useLocation();
 const close=(restore=false)=>{
  setAnchor(null);
  if(restore&&anchor?.focus.isConnected)anchor.focus.focus({preventScroll:true});
 };
 useLayoutEffect(()=>{setAnchor(null);},[location.key]);
 useLayoutEffect(()=>{
  const menu=panel.current;
  if(!anchor||!menu)return;
  menu.style.left=`${Math.max(8,Math.min(anchor.left,window.innerWidth-menu.offsetWidth-8))}px`;
  menu.style.top=`${Math.max(8,Math.min(anchor.top,window.innerHeight-menu.offsetHeight-8))}px`;
  (menu.querySelector<HTMLElement>('[role="menuitem"]')??menu).focus({preventScroll:true});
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
  window.addEventListener('resize',dismiss);
  return()=>{
   window.removeEventListener('pointerdown',dismiss,true);
   window.removeEventListener('contextmenu',dismiss,true);
   window.removeEventListener('wheel',dismiss,true);
   window.removeEventListener('touchmove',dismiss,true);
   window.removeEventListener('resize',dismiss);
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
  if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  event.preventDefault();event.stopPropagation();
  const entries=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  const current=entries.indexOf(document.activeElement as HTMLElement);
  const next=event.key==='Home'?0:event.key==='End'?entries.length-1:(current+(event.key==='ArrowDown'?1:-1)+entries.length)%entries.length;
  entries[next]?.focus({preventScroll:true});
  entries[next]?.scrollIntoView({block:'nearest'});
 }
 function renderItem(item:WorkbenchMenuItem){
  const contents=<>{item.icon&&<span className="workbench-menu-icon" aria-hidden="true">{item.icon}</span>}<span>{item.label}</span></>;
  const shared={role:'menuitem',tabIndex:-1,title:item.hint,'aria-disabled':item.disabled||undefined};
  return 'href' in item&&!item.disabled?<Link key={item.label} to={item.href} {...shared} onClick={()=>close()}>{contents}</Link>:<button key={item.label} type="button" {...shared} onClick={()=>{
   if(item.disabled||!('run' in item))return;
   close(true);item.run();
  }}>{contents}</button>;
 }
 return <MenuContext.Provider value={setAnchor}>
  {children({trigger:items.length>0&&<button ref={trigger} className="button workbench-menu-trigger" type="button" aria-haspopup="menu" aria-expanded={!!anchor&&!target} title="也可在列表中点击鼠标右键" onClick={event=>anchor&&!target?close(true):setAnchor(keyboardAnchor(event.currentTarget))}><Ellipsis size={16} aria-hidden="true"/>菜单</button>,onContextMenu:openList})}
  {anchor&&createPortal(<div ref={panel} className="workbench-context-menu" role="menu" aria-label={target?`${target.label}的菜单`:'列表菜单'} tabIndex={-1} onKeyDown={navigate} onContextMenu={event=>{event.preventDefault();event.stopPropagation();}}>
   {target&&<><div className="workbench-menu-heading" aria-hidden="true">{target.label}</div>{target.items.map(renderItem)}</>}
   {target&&items.length>0&&<div className="workbench-menu-separator" role="separator"/>}
   {items.map(renderItem)}
  </div>,document.body)}
 </MenuContext.Provider>;
}
