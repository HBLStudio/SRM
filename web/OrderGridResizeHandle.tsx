import {useCallback,useEffect,useRef,useState,type PointerEvent} from 'react';

type ResizeProps={axis:'row'|'column';label:string;size:number;min:number;max:number;step:number;largeStep:number;onPreview:(size?:number)=>void;onCommit:(size:number)=>void;onReset?:()=>void};

export function OrderGridResizeHandle({axis,label,size,min,max,step,largeStep,onPreview,onCommit,onReset}:ResizeProps){
 const row=axis==='row',cursor=row?'row-resize':'col-resize';
 const element=useRef<HTMLDivElement>(null);
 const latest=useRef({onPreview,onCommit});latest.current={onPreview,onCommit};
 const drag=useRef<{pointerId:number;origin:number;size:number;next:number;cursor:string;userSelect:string}|null>(null);
 const frame=useRef<number|null>(null);
 const [dragging,setDragging]=useState(false);
 const clamp=(value:number)=>Math.min(max,Math.max(min,Math.round(value)));
 const finish=useCallback((cancel:boolean)=>{
  const current=drag.current;if(!current)return;
  drag.current=null;
  if(frame.current!==null){cancelAnimationFrame(frame.current);frame.current=null;}
  document.body.style.cursor=current.cursor;document.body.style.userSelect=current.userSelect;
  if(element.current?.hasPointerCapture(current.pointerId))element.current.releasePointerCapture(current.pointerId);
  setDragging(false);
  if(!cancel&&current.next!==current.size)latest.current.onCommit(current.next);
  latest.current.onPreview();
 },[]);
 useEffect(()=>{
  if(!dragging)return;
  const cancel=()=>finish(true);
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cancel();}};
  window.addEventListener('keydown',key,true);window.addEventListener('blur',cancel);
  return ()=>{window.removeEventListener('keydown',key,true);window.removeEventListener('blur',cancel);};
 },[dragging,finish]);
 useEffect(()=>()=>{
  if(frame.current!==null)cancelAnimationFrame(frame.current);
  const current=drag.current;if(!current)return;
  drag.current=null;document.body.style.cursor=current.cursor;document.body.style.userSelect=current.userSelect;
  latest.current.onPreview();
 },[]);
 const coordinate=(event:PointerEvent<HTMLDivElement>)=>row?event.clientY:event.clientX;
 const currentSize=()=>{
  const autoRow=row?element.current?.closest('tr.record-auto-height'):null;
  return autoRow?clamp(autoRow.getBoundingClientRect().height):size;
 };
 const start=(event:PointerEvent<HTMLDivElement>)=>{
  if(event.button!==0||drag.current)return;
  event.preventDefault();event.stopPropagation();
  const initial=currentSize();
  drag.current={pointerId:event.pointerId,origin:coordinate(event),size:initial,next:initial,cursor:document.body.style.cursor,userSelect:document.body.style.userSelect};
  event.currentTarget.setPointerCapture(event.pointerId);
  document.body.style.cursor=cursor;document.body.style.userSelect='none';setDragging(true);
 };
 const decrease=row?'ArrowUp':'ArrowLeft',increase=row?'ArrowDown':'ArrowRight';
 const title=row?'拖动调整本行高度；上下方向键微调':'拖动调整列宽；左右方向键微调';
 return <div ref={element} role="separator" aria-label={label} aria-orientation={row?'horizontal':'vertical'} aria-valuenow={size} aria-valuemin={min} aria-valuemax={max} tabIndex={0} className={`order-grid-resize order-${axis}-resize`} data-dragging={dragging||undefined} title={title+(onReset?'；双击恢复默认':'')}
  onPointerDown={start} onPointerMove={event=>{
   const current=drag.current;if(current?.pointerId!==event.pointerId)return;
   current.next=clamp(current.size+coordinate(event)-current.origin);
   if(frame.current===null)frame.current=requestAnimationFrame(()=>{frame.current=null;if(drag.current)latest.current.onPreview(drag.current.next);});
  }} onPointerUp={event=>{
   const current=drag.current;if(current?.pointerId!==event.pointerId)return;
   current.next=clamp(current.size+coordinate(event)-current.origin);finish(false);
  }} onPointerCancel={()=>finish(true)} onLostPointerCapture={()=>finish(true)} onClick={event=>{event.preventDefault();event.stopPropagation();}}
  onDoubleClick={event=>{event.preventDefault();event.stopPropagation();onReset?.();}}
  onKeyDown={event=>{
   if(event.key!==decrease&&event.key!==increase&&(!row||!['Home','End'].includes(event.key)))return;
   event.preventDefault();event.stopPropagation();if(drag.current)return;
   const initial=currentSize();
   const next=event.key==='Home'?min:event.key==='End'?max:clamp(initial+(event.key===increase?1:-1)*(event.shiftKey?largeStep:step));
   if(next!==initial)onCommit(next);
  }}><span aria-hidden="true"/></div>;
}
