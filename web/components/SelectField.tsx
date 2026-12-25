import {useCallback,useEffect,useId,useLayoutEffect,useRef,useState,type CSSProperties,type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {ChevronDown as CaretDown, Check} from 'lucide-react';
import {Avatar} from '../Avatar';

export type SelectOption={value:string;label:string;avatar?:{url?:string|null}};
type SelectFieldProps={
 label:string;name?:string;options:SelectOption[];value?:string;defaultValue?:string;
 onChange?:(value:string)=>void;placeholder?:string;required?:boolean;unavailable?:string;describedBy?:string;
 autoOpen?:boolean;hideLabel?:boolean;onDismiss?:()=>void;workbench?:boolean;
};

function OptionContent({option}:{option:SelectOption}){
 return option.avatar
  ?<span className="select-person"><Avatar name={option.label} url={option.avatar.url}/><span className="select-person-name">{option.label}</span></span>
  :<span>{option.label}</span>;
}

/** 组件库搜索选择器的业务封装：Portal 防裁切、键盘选择、IME 保护、真实标签和表单值。 */
export function SelectField({label,name,options,value,defaultValue='',onChange,placeholder='请选择',required,unavailable,describedBy,autoOpen=false,hideLabel=false,onDismiss,workbench=false}:SelectFieldProps){
 const id=useId(),root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),menuRef=useRef<HTMLUListElement>(null);
 const [local,setLocal]=useState(defaultValue),[open,setOpen]=useState(autoOpen),[active,setActive]=useState(()=>Math.max(0,options.findIndex(option=>option.value===(value??defaultValue))));
 const [menuStyle,setMenuStyle]=useState<CSSProperties>({});
 const selected=value??local,chosen=options.find(option=>option.value===selected);

 const updatePosition=useCallback(()=>{
  const rect=trigger.current?.getBoundingClientRect();
  if(!rect)return;
  const margin=8;
  const spaceBelow=window.innerHeight-rect.bottom-margin;
  const spaceAbove=rect.top-margin;
  const flipUp=spaceBelow<180&&spaceAbove>spaceBelow;
  const maxHeight=Math.max(40,Math.min(260,(flipUp?spaceAbove:spaceBelow)-4));
  const width=Math.min(Math.max(rect.width,200),window.innerWidth-16);
  const left=Math.max(8,Math.min(rect.left,window.innerWidth-width-8));
  setMenuStyle({
   position:'fixed',
   left,
   width,
   maxHeight,
   right:'auto',
   ...(flipUp?{top:'auto',bottom:window.innerHeight-rect.top+4}:{top:rect.bottom+4,bottom:'auto'}),
   zIndex:workbench?1001:100
  });
 },[workbench]);

 useLayoutEffect(()=>{
  if(!open)return;
  updatePosition();
  window.addEventListener('resize',updatePosition);
  window.addEventListener('scroll',updatePosition,true);
  return()=>{
   window.removeEventListener('resize',updatePosition);
   window.removeEventListener('scroll',updatePosition,true);
  };
 },[open,updatePosition]);
 useLayoutEffect(()=>{if(autoOpen)trigger.current?.focus({preventScroll:true});},[autoOpen]);

 useEffect(()=>{
  if(!open)return;
  const close=(event:PointerEvent)=>{
   const target=event.target as Node;
   if(!root.current?.contains(target)&&!menuRef.current?.contains(target)){setOpen(false);onDismiss?.();}
  };
  document.addEventListener('pointerdown',close);
  return()=>document.removeEventListener('pointerdown',close);
 },[open,onDismiss]);

 function choose(index:number){
  const option=options[index];if(!option)return;
  setLocal(option.value);onChange?.(option.value);setOpen(false);trigger.current?.focus();
 }

 function onKeyDown(event:KeyboardEvent<HTMLButtonElement>){
  if(event.nativeEvent.isComposing||unavailable)return;
  if(event.key==='Escape'&&open){event.preventDefault();event.stopPropagation();setOpen(false);onDismiss?.();return;}
  if(event.key==='Tab'){setOpen(false);onDismiss?.();return;}
  if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
   event.preventDefault();setOpen(true);
   setActive(index=>event.key==='Home'?0:event.key==='End'?Math.max(0,options.length-1):Math.max(0,Math.min(options.length-1,index+(event.key==='ArrowUp'?-1:1))));
  }else if(event.key==='Enter'||event.key===' '){
   event.preventDefault();
   if(open)choose(active);
   else{setOpen(true);setActive(Math.max(0,options.findIndex(option=>option.value===selected)));}
  }else if(event.key.length===1){
   const index=options.findIndex(option=>option.label.toLocaleLowerCase().startsWith(event.key.toLocaleLowerCase()));
   if(index>=0){setOpen(true);setActive(index);}
  }
 }

 useEffect(()=>{if(open)document.getElementById(`${id}-option-${active}`)?.scrollIntoView({block:'nearest'});},[active,open,id]);

 const portalTarget=root.current?.closest(workbench?'.workbench-popover':'dialog')??document.body;
 const listbox=open?createPortal(
  <ul ref={menuRef} className={`select-menu menu select-menu-portal${workbench?' workbench-select-menu':''}`} style={menuStyle} role="listbox" id={`${id}-list`} aria-labelledby={`${id}-label`}>
   {options.length?options.map((option,index)=><li id={`${id}-option-${index}`} key={option.value} role="option" aria-label={option.label} aria-selected={selected===option.value} className={'select-option '+(index===active?'is-active':'')} onMouseDown={event=>event.preventDefault()} onMouseEnter={()=>setActive(index)} onClick={()=>choose(index)}><OptionContent option={option}/>{selected===option.value&&<Check size={16} aria-hidden="true"/>}</li>):<li className="select-empty">暂无可选项</li>}
  </ul>,
  portalTarget
 ):null;

 return <div className={`select-field field${workbench?' workbench-select':''}`} ref={root}>
  <label className={hideLabel?'visually-hidden':'label'} id={`${id}-label`} htmlFor={id}>{label}{required&&<span className="required-mark" aria-hidden="true"> *</span>}</label>
  {name&&<input type="hidden" name={name} value={selected}/>}
  <button ref={trigger} id={id} type="button" role="combobox" className="select-trigger input" aria-labelledby={`${id}-label`} aria-expanded={open} aria-controls={`${id}-list`} aria-haspopup="listbox" aria-activedescendant={open&&options[active]?`${id}-option-${active}`:undefined} aria-required={required} data-required={required||undefined} data-value={selected} aria-disabled={!!unavailable} aria-describedby={unavailable?`${id}-unavailable`:describedBy} onKeyDown={onKeyDown} onClick={()=>{if(!unavailable){if(open)onDismiss?.();setOpen(!open);setActive(Math.max(0,options.findIndex(option=>option.value===selected)));}}}>
   {chosen?<OptionContent option={chosen}/>:<span className="muted">{placeholder}</span>}<CaretDown size={16} aria-hidden="true"/>
  </button>
  {unavailable&&<p id={`${id}-unavailable`} className="hint">{unavailable}</p>}
  {listbox}
 </div>;
}
