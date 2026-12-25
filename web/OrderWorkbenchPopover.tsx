import {createContext,useContext,useEffect,useId,useLayoutEffect,useRef,useState,type CSSProperties,type KeyboardEvent as ReactKeyboardEvent,type ReactNode,type RefObject} from 'react';
import {createPortal} from 'react-dom';

export const WorkbenchPopoverOwner=createContext<string|null>(null);

export function isWorkbenchPopoverOwnedTarget(target:EventTarget|null,owner:string){
 return target instanceof Element&&target.closest('[data-workbench-popover-owner]')?.getAttribute('data-workbench-popover-owner')===owner;
}

export function OrderWorkbenchPopover({label,triggerLabel,icon,active=false,badge,align='left',width=320,children,variant='toolbar',fieldConfiguration=false}:{
 label:string;triggerLabel?:string;icon:ReactNode;active?:boolean;badge?:number;align?:'left'|'right';width?:number;children:ReactNode|((close:()=>void)=>ReactNode);variant?:'toolbar'|'header';fieldConfiguration?:boolean;
}){
 const [open,setOpen]=useState(false);
 const [position,setPosition]=useState({left:0,top:0,width,maxHeight:0});
 const trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLElement>(null);
 const panelId=useId();
 const ownerId=useId();
 const closeAndFocus=()=>{setOpen(false);trigger.current?.focus({preventScroll:true});};
 useLayoutEffect(()=>{
  if(!open)return;
  const place=()=>{
   const anchor=trigger.current?.getBoundingClientRect();if(!anchor)return;
   const inset=12,gap=fieldConfiguration?8:6;
   const panelWidth=Math.min(width,window.innerWidth-inset*2);
   const below=window.innerHeight-anchor.bottom-inset-gap,above=anchor.top-inset-gap;
   const flip=below<240&&above>below;
   const maxHeight=Math.max(80,Math.min(fieldConfiguration?590:540,flip?above:below));
   const left=Math.max(inset,Math.min(align==='right'?anchor.right-panelWidth:anchor.left,window.innerWidth-inset-panelWidth));
   const height=Math.min(maxHeight,panel.current?.scrollHeight??0);
   setPosition({left,top:flip?anchor.top-gap-height:anchor.bottom+gap,width:panelWidth,maxHeight});
  };
  const outside=(event:PointerEvent)=>{
   const target=event.target as Node;
   if(trigger.current?.contains(target)||panel.current?.contains(target))return;
   if(isWorkbenchPopoverOwnedTarget(target,ownerId))return;
   setOpen(false);
  };
  const escape=(event:KeyboardEvent)=>{
   if(event.key==='Escape'&&!event.isComposing&&!event.defaultPrevented){
    event.stopPropagation();event.preventDefault();setOpen(false);trigger.current?.focus({preventScroll:true});
   }
  };
  place();panel.current?.focus({preventScroll:true});
  const observer=new ResizeObserver(place);if(panel.current)observer.observe(panel.current);
  window.addEventListener('resize',place);window.addEventListener('scroll',place,true);
  document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',escape);
  return()=>{observer.disconnect();window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',escape);};
 },[open,align,width,ownerId,fieldConfiguration]);
 return <>
  <button ref={trigger} type="button" className={variant==='header'?'workbench-header-menu':'button workbench-trigger'} title={triggerLabel??label} aria-label={triggerLabel??label} aria-haspopup="dialog" aria-expanded={open} aria-controls={open?panelId:undefined} data-active={active||open||undefined} data-field-configuration={fieldConfiguration||undefined} onClick={event=>{event.stopPropagation();setOpen(!open);}}>{icon}{!triggerLabel&&<span className="workbench-trigger-label">{label}</span>}{!!badge&&<span className="workbench-count">{badge}</span>}</button>
  {open&&createPortal(
   <WorkbenchPopoverOwner.Provider value={ownerId}>
    <section id={panelId} ref={panel} role="dialog" aria-label={label} tabIndex={-1} data-workbench-popover-owner={ownerId} className={fieldConfiguration?'workbench-popover workbench-field-popover':'workbench-popover'} style={position} onPointerDown={event=>event.stopPropagation()} onKeyDown={event=>{
     event.stopPropagation();
     if(event.key==='Escape'&&!event.nativeEvent.isComposing&&!event.defaultPrevented){event.preventDefault();closeAndFocus();return;}
     if(event.key!=='Tab')return;
     const controls=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],[tabindex]')).filter(control=>control.tabIndex>=0&&!control.matches(':disabled')&&control.getClientRects().length>0);
     const activeEl=document.activeElement;
     if(!controls.length||(event.shiftKey?(activeEl===event.currentTarget||activeEl===controls[0]):activeEl===controls.at(-1))){
      event.preventDefault();
      closeAndFocus();
     }
    }}>{typeof children==='function'?children(closeAndFocus):children}</section>
   </WorkbenchPopoverOwner.Provider>,
   document.body
  )}
 </>;
}

export function WorkbenchSubPopover({anchorRef,label,width=224,maxHeight=280,onClose,children}:{
 anchorRef:RefObject<HTMLElement|null>;label:string;width?:number;maxHeight?:number;onClose:()=>void;children:ReactNode;
}){
 const owner=useContext(WorkbenchPopoverOwner);
 const menuRef=useRef<HTMLDivElement>(null);
 const [style,setStyle]=useState<CSSProperties>();
 const positioned=style!==undefined;

 useLayoutEffect(()=>{
  if(!positioned)return;
  const focusTarget=menuRef.current?.querySelector<HTMLInputElement>('input')
   ??menuRef.current?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]')
   ??menuRef.current?.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)');
  focusTarget?.focus({preventScroll:true});
 },[positioned]);

 useLayoutEffect(()=>{
  const place=()=>{
   const rect=anchorRef.current?.getBoundingClientRect();
   if(!rect)return;
   const inset=12,gap=4;
   const actualWidth=Math.min(width,window.innerWidth-inset*2);
   const below=window.innerHeight-rect.bottom-inset-gap;
   const above=rect.top-inset-gap;
   const flip=below<Math.min(maxHeight,180)&&above>below;
   const left=Math.max(inset,Math.min(rect.left,window.innerWidth-actualWidth-inset));
   const computedMax=Math.max(100,Math.min(maxHeight,flip?above:below));
   setStyle({left,width:actualWidth,maxHeight:computedMax,...(flip?{bottom:window.innerHeight-rect.top+gap}:{top:rect.bottom+gap})});
  };
  const onScroll=(event:Event)=>{if(!menuRef.current?.contains(event.target as Node))place();};
  place();
  const observer=new ResizeObserver(place);
  if(anchorRef.current)observer.observe(anchorRef.current);
  window.addEventListener('resize',place);
  window.addEventListener('scroll',onScroll,true);
  return()=>{observer.disconnect();window.removeEventListener('resize',place);window.removeEventListener('scroll',onScroll,true);};
 },[anchorRef,maxHeight,width]);

 useEffect(()=>{
  const outside=(event:PointerEvent)=>{
   const target=event.target as Node;
   if(!anchorRef.current?.contains(target)&&!menuRef.current?.contains(target))onClose();
  };
  const escape=(event:KeyboardEvent)=>{
   if(event.key!=='Escape'||event.isComposing)return;
   event.preventDefault();
   event.stopImmediatePropagation();
   onClose();
   anchorRef.current?.focus({preventScroll:true});
  };
  document.addEventListener('pointerdown',outside,true);
  document.addEventListener('keydown',escape,true);
  return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',escape,true);};
 },[anchorRef,onClose]);

 const onKeyDown=(event:ReactKeyboardEvent<HTMLDivElement>)=>{
  if(event.nativeEvent.isComposing)return;
  if(event.key==='Tab'){onClose();return;}
  const options=[...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)')??[])];
  if(!options.length)return;
  const inInput=event.target instanceof HTMLInputElement;
  if(event.key==='Enter'&&inInput){event.preventDefault();options[0]!.click();return;}
  if(!['ArrowDown','ArrowUp',...(!inInput?['Home','End']:[])].includes(event.key))return;
  event.preventDefault();
  const current=options.indexOf(document.activeElement as HTMLButtonElement);
  const index=event.key==='Home'?0:event.key==='End'?options.length-1:event.key==='ArrowDown'?(current+1)%options.length:(current<0?options.length-1:(current-1+options.length)%options.length);
  options[index]?.focus({preventScroll:true});
  options[index]?.scrollIntoView({block:'nearest'});
 };

 return createPortal(
  <div ref={menuRef} role="listbox" aria-label={label} data-workbench-popover-owner={owner??undefined} className="workbench-subpopover" style={{...style,visibility:style?undefined:'hidden'}} onPointerDown={event=>event.stopPropagation()} onKeyDown={onKeyDown}>{children}</div>,
  document.body
 );
}
