import {useLayoutEffect,useMemo,useRef,useState,type RefObject} from 'react';

export function useOrderVisibleRows(heights:readonly number[],enabled:boolean,scrollMode:'page'|'list',scrollRef:RefObject<HTMLDivElement|null>){
 const bodyRef=useRef<HTMLTableSectionElement>(null);
 const syncViewport=useRef<(()=>void)|null>(null);
 const [range,setRange]=useState({start:0,end:0});
 const offsets=useMemo(()=>{
  const positions=[0];
  for(const height of heights)positions.push(positions[positions.length-1]!+height);
  return positions;
 },[heights]);

 useLayoutEffect(()=>{
  const body=bodyRef.current,scroller=scrollRef.current;
  if(!enabled||!body||!scroller)return;
  let frame=0;
  const update=()=>{
   frame=0;
   const bodyTop=body.getBoundingClientRect().top;
   const viewport=scroller.getBoundingClientRect();
   const top=scrollMode==='page'?0:viewport.top;
   const bottom=scrollMode==='page'?window.innerHeight:viewport.top+scroller.clientHeight;
   const buffer=640;
   const first=offsets.findIndex(offset=>offset>Math.max(0,top-bodyTop-buffer));
   const last=offsets.findIndex(offset=>offset>=Math.max(0,bottom-bodyTop)+buffer);
   const start=first===-1?Math.max(0,heights.length-8):Math.max(0,first-1);
   const end=last===-1?heights.length:Math.max(start+1,last);
   setRange(current=>current.start===start&&current.end===end?current:{start,end});
  };
  const schedule=()=>{if(!frame)frame=requestAnimationFrame(update);};
  syncViewport.current=()=>{cancelAnimationFrame(frame);update();};
  const viewport=scrollMode==='page'?window:scroller;
  const observer=new ResizeObserver(schedule);
  observer.observe(scroller);
  if(body.previousElementSibling)observer.observe(body.previousElementSibling);
  viewport.addEventListener('scroll',schedule,{passive:true});
  window.addEventListener('resize',schedule);
  update();
  return()=>{
   syncViewport.current=null;
   cancelAnimationFrame(frame);
   observer.disconnect();
   viewport.removeEventListener('scroll',schedule);
   window.removeEventListener('resize',schedule);
  };
 },[enabled,heights.length,offsets,scrollMode,scrollRef]);

 return {bodyRef,offsets,syncViewport,start:enabled?range.start:0,end:enabled?(range.end||Math.min(32,heights.length)):heights.length};
}
