import {useCallback,useEffect,useId,useLayoutEffect,useRef,useState,type CSSProperties,type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {Calendar as CalendarBlank, ChevronLeft as CaretLeft, ChevronRight as CaretRight} from 'lucide-react';
import {isValidDate,today} from '../api';

type DateFieldProps={label:string;name?:string;value?:string;defaultValue?:string;onChange?:(value:string)=>void;required?:boolean;readOnly?:boolean;max?:string;compact?:boolean;errorId?:string};
const dateValue=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
const parseDate=(value:string)=>new Date(`${value}T12:00:00`);

/** 基于组件库日期配方，使用 Portal 防裁切、IME 保护与自定义日历，不触发浏览器日期弹层。 */
export function DateField({label,name,value,defaultValue='',onChange,required,readOnly,max,compact=false,errorId}:DateFieldProps){
 const id=useId(),root=useRef<HTMLDivElement>(null),toggle=useRef<HTMLButtonElement>(null),menuRef=useRef<HTMLDivElement>(null);
 const [local,setLocal]=useState(defaultValue),[open,setOpen]=useState(false),[month,setMonth]=useState(()=>parseDate(today())),[focused,setFocused]=useState(today());
 const [menuStyle,setMenuStyle]=useState<CSSProperties>({});
 const current=value??local,valid=!current||isValidDate(current);
 function change(next:string){setLocal(next);onChange?.(next);}
 function close(){setOpen(false);toggle.current?.focus();}
 function show(){if(readOnly)return;const next=isValidDate(current)?current:today();setMonth(parseDate(next));setFocused(next);setOpen(true);}
 function choose(next:string){if(max&&next>max)return;change(next);close();}

 const updatePosition=useCallback(()=>{
  const rect=root.current?.querySelector('.date-input-group')?.getBoundingClientRect();
  if(!rect)return;
  const margin=8;
  const width=Math.min(312,window.innerWidth-16);
  const spaceBelow=window.innerHeight-rect.bottom-margin;
  const spaceAbove=rect.top-margin;
  const gap=4;
  const menuHeight=menuRef.current?.scrollHeight??340;
  const flipUp=spaceBelow<menuHeight+gap&&spaceAbove>spaceBelow;
  const left=Math.max(8,Math.min(rect.left,window.innerWidth-width-8));
  setMenuStyle({
   position:'fixed',
   left,
   width,
   maxHeight:Math.max(0,(flipUp?spaceAbove:spaceBelow)-gap),
   overflow:'auto',
   ...(flipUp?{top:'auto',bottom:window.innerHeight-rect.top+gap}:{top:rect.bottom+gap}),
   zIndex:2200
  });
 },[]);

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

 useEffect(()=>{
  if(!open)return;
  const closeOutside=(event:PointerEvent)=>{
   const target=event.target as Node;
   if(!root.current?.contains(target)&&!menuRef.current?.contains(target))setOpen(false);
  };
  document.addEventListener('pointerdown',closeOutside);
  return()=>document.removeEventListener('pointerdown',closeOutside);
 },[open]);

 useEffect(()=>{if(open)menuRef.current?.querySelector<HTMLButtonElement>(`[data-date="${focused}"]`)?.focus();},[open,focused,month]);
 const first=new Date(month.getFullYear(),month.getMonth(),1),offset=(first.getDay()+6)%7;
 const days=Array.from({length:42},(_,index)=>new Date(first.getFullYear(),first.getMonth(),index-offset+1));

 function calendarKey(event:KeyboardEvent){
  if(event.nativeEvent.isComposing)return;
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();return;}
  const delta:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};
  if(delta[event.key]){
   event.preventDefault();
   const next=parseDate(focused);next.setDate(next.getDate()+delta[event.key]);
   if(max&&dateValue(next)>max)return;
   setFocused(dateValue(next));
   if(next.getMonth()!==month.getMonth())setMonth(next);
  }
 }

 const portalTarget=root.current?.closest('dialog')??document.body;
 const calendar=open?createPortal(
  <div ref={menuRef} className="calendar-menu menu" style={menuStyle} role="dialog" aria-label={`选择${label}`} onKeyDown={calendarKey}>
   <div className="calendar-head"><button type="button" className="icon-button" aria-label="上个月" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()-1,1))}><CaretLeft size={18}/></button><strong aria-live="polite">{month.getFullYear()} 年 {month.getMonth()+1} 月</strong><button type="button" className="icon-button" aria-label="下个月" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()+1,1))}><CaretRight size={18}/></button></div>
   <div className="calendar-grid">{['一','二','三','四','五','六','日'].map(day=><span className="calendar-weekday" key={day}>{day}</span>)}{days.map(date=>{const next=dateValue(date),blocked=!!max&&next>max;return <button type="button" key={next} className="calendar-day" data-outside={date.getMonth()!==month.getMonth()} data-date={next} tabIndex={next===focused?0:-1} aria-label={next} aria-pressed={next===current} aria-current={next===today()?'date':undefined} aria-disabled={blocked} onFocus={()=>setFocused(next)} onClick={()=>choose(next)}>{date.getDate()}</button>;})}</div>
   <div className="calendar-foot"><button className="text-button" type="button" onClick={()=>choose('')}>清除日期</button><button className="text-button" type="button" onClick={()=>choose(today())}>今天</button></div>
  </div>,
  portalTarget
 ):null;

 if(compact){
  return <div className="date-field is-compact" ref={root} onKeyDown={event=>{if(!event.nativeEvent.isComposing&&event.key==='Escape'&&open){event.preventDefault();event.stopPropagation();close();}}}>
   <div className="date-input-group"><input id={id} name={name} type="text" inputMode="numeric" placeholder="YYYY-MM-DD" autoComplete="off" aria-label={label} value={current} onChange={event=>change(event.target.value)} readOnly={readOnly} required={required} aria-describedby={errorId} aria-invalid={!!errorId||!valid||!!(max&&current>max)}/><button ref={toggle} type="button" className="icon-button date-field-trigger" aria-label={`选择${label}`} aria-expanded={open} aria-disabled={readOnly} onClick={()=>open?close():show()}><CalendarBlank size={16}/></button></div>
   {calendar}
  </div>;
 }

 return <div className="date-field field" ref={root} onKeyDown={event=>{if(!event.nativeEvent.isComposing&&event.key==='Escape'&&open){event.preventDefault();event.stopPropagation();close();}}}>
  <label className="label" htmlFor={id}>{label}{required&&<span className="required-mark" aria-hidden="true"> *</span>}</label>
  <div className="date-input-group"><input id={id} name={name} type="text" inputMode="numeric" placeholder="YYYY-MM-DD" autoComplete="off" value={current} onChange={event=>change(event.target.value)} readOnly={readOnly} required={required} aria-invalid={!valid||!!(max&&current>max)} aria-describedby={`${id}-help`}/><button ref={toggle} type="button" className="icon-button" aria-label={`选择${label}`} aria-expanded={open} aria-disabled={readOnly} onClick={()=>open?close():show()}><CalendarBlank size={20}/></button></div>
  <p className="hint" id={`${id}-help`}>{!valid?'请输入有效日期，格式为 YYYY-MM-DD。':max?'格式：YYYY-MM-DD，不能晚于今天。':'格式：YYYY-MM-DD，可直接输入或打开日历。'}</p>
  {calendar}
 </div>;
}
