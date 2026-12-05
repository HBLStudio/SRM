import {useLayoutEffect,useRef,useState,type ReactNode,type RefObject,type UIEvent} from 'react';
import type {OrderHorizontalScrollbarPosition} from './OrderWorkbenchControls';

export function tableOverflowsX(scrollWidth:number,clientWidth:number){
 return scrollWidth>clientWidth+1;
}

function wheelDeltaY(event:WheelEvent){
 if(event.deltaMode===1)return event.deltaY*16;
 if(event.deltaMode===2)return event.deltaY*window.innerHeight;
 return event.deltaY;
}

function attachPageVerticalWheel(node:HTMLElement){
 const onWheel=(event:WheelEvent)=>{
  if(event.ctrlKey||event.defaultPrevented||event.shiftKey)return;
  if(Math.abs(event.deltaY)<=Math.abs(event.deltaX))return;
  event.preventDefault();
  window.scrollBy(0,wheelDeltaY(event));
 };
 node.addEventListener('wheel',onWheel,{passive:false});
 return()=>node.removeEventListener('wheel',onWheel);
}

/** In page-scroll mode, sticky <thead> inside overflow-x:auto cannot stick to the viewport; translate it cleanly under .topbar. */
export function useOrderPageTableHeader(headRef:RefObject<HTMLTableSectionElement|null>,pageVerticalScroll:boolean){
 useLayoutEffect(()=>{
  const head=headRef.current;
  const table=head?.closest('table');
  if(!pageVerticalScroll||!head||!table||!head.closest('[data-page-vertical-scroll="true"]'))return;
  const appHeader=document.querySelector<HTMLElement>('.topbar');
  let frame=0;
  const update=()=>{
   frame=0;
   const tableBox=table.getBoundingClientRect();
   const headBox=head.getBoundingClientRect();
   const top=Math.max(0,appHeader?.getBoundingClientRect().bottom??0);
   const offset=Math.min(Math.max(0,top-headBox.top),Math.max(0,tableBox.bottom-headBox.bottom));
   head.style.setProperty('--wb-page-header-offset',`${offset}px`);
  };
  const schedule=()=>{if(!frame)frame=requestAnimationFrame(update);};
  update();
  const observer=new ResizeObserver(schedule);
  observer.observe(head);
  observer.observe(table);
  const workbench=table.closest('.order-workbench');
  if(workbench)observer.observe(workbench);
  if(appHeader)observer.observe(appHeader);
  window.addEventListener('scroll',schedule,{passive:true});
  window.addEventListener('resize',schedule);
  return()=>{
   cancelAnimationFrame(frame);
   observer.disconnect();
   window.removeEventListener('scroll',schedule);
   window.removeEventListener('resize',schedule);
   head.style.removeProperty('--wb-page-header-offset');
  };
 },[headRef,pageVerticalScroll]);
}

export function OrderTableScroller({
 scrollerRef,
 pageVerticalScroll=true,
 horizontalScrollbarPosition='top',
 onScroll,
 children,
}:{
 scrollerRef:RefObject<HTMLDivElement|null>;
 pageVerticalScroll?:boolean;
 horizontalScrollbarPosition?:OrderHorizontalScrollbarPosition;
 onScroll?:(event:UIEvent<HTMLDivElement>)=>void;
 children:ReactNode;
}){
 const showReplica=pageVerticalScroll;
 const replicaPosition=showReplica?horizontalScrollbarPosition:'none';
 const hScrollRef=useRef<HTMLDivElement>(null);
 const spacerRef=useRef<HTMLDivElement>(null);
 const syncingRef=useRef(false);
 const [overflowing,setOverflowing]=useState(false);

 useLayoutEffect(()=>{
  const body=scrollerRef.current;
  if(!body)return;
  const syncMetrics=()=>{
   const spacer=spacerRef.current;
   const replica=hScrollRef.current;
   if(spacer)spacer.style.width=`${Math.max(body.scrollWidth,body.clientWidth)}px`;
   const nextOverflowing=tableOverflowsX(body.scrollWidth,body.clientWidth);
   setOverflowing(current=>current===nextOverflowing?current:nextOverflowing);
   if(replica&&replica.scrollLeft!==body.scrollLeft){
    syncingRef.current=true;
    replica.scrollLeft=body.scrollLeft;
    syncingRef.current=false;
   }
  };
  syncMetrics();
  const observer=new ResizeObserver(syncMetrics);
  observer.observe(body);
  const table=body.querySelector('table');
  if(table)observer.observe(table);
  window.addEventListener('resize',syncMetrics);
  const detachBodyWheel=pageVerticalScroll?attachPageVerticalWheel(body):undefined;
  const detachReplicaWheel=pageVerticalScroll&&hScrollRef.current?attachPageVerticalWheel(hScrollRef.current):undefined;
  return()=>{
   observer.disconnect();
   window.removeEventListener('resize',syncMetrics);
   detachBodyWheel?.();
   detachReplicaWheel?.();
  };
 },[pageVerticalScroll,replicaPosition,scrollerRef]);

 const handleBodyScroll=(event:UIEvent<HTMLDivElement>)=>{
  if(!syncingRef.current){
   const replica=hScrollRef.current;
   if(replica&&replica.scrollLeft!==event.currentTarget.scrollLeft){
    syncingRef.current=true;
    replica.scrollLeft=event.currentTarget.scrollLeft;
    syncingRef.current=false;
   }
  }
  onScroll?.(event);
 };

 const handleReplicaScroll=(event:UIEvent<HTMLDivElement>)=>{
  if(syncingRef.current)return;
  const body=scrollerRef.current;
  if(!body||body.scrollLeft===event.currentTarget.scrollLeft)return;
  syncingRef.current=true;
  body.scrollLeft=event.currentTarget.scrollLeft;
  syncingRef.current=false;
 };

 const replica=showReplica?(
  <div
   ref={hScrollRef}
   data-order-table-h-scroll
   data-position={horizontalScrollbarPosition}
   data-overflowing={overflowing?'true':'false'}
   aria-label="表格横向滚动"
   className={overflowing?'wb-table-h-scroll':'wb-table-h-scroll is-hidden'}
   onScroll={handleReplicaScroll}
  >
   <div ref={spacerRef} className="wb-table-h-spacer"/>
  </div>
 ):null;

 return (
  <div
   className={pageVerticalScroll?'wb-table-scroller is-page-scroll':'wb-table-scroller is-list-scroll'}
   data-order-table-scroller
   data-page-vertical-scroll={pageVerticalScroll?'true':'false'}
   data-h-scroll-position={replicaPosition}
  >
   {replicaPosition==='top'?replica:null}
   <div
    ref={scrollerRef}
    className={`table-scroll ${pageVerticalScroll?'wb-table-body-scroll':'wb-table-body-scroll-y'}`}
    data-order-table-scroll
    data-page-vertical-scroll={pageVerticalScroll?'true':'false'}
    data-h-scroll-position={replicaPosition}
    onScroll={handleBodyScroll}
   >
    {children}
   </div>
   {replicaPosition==='bottom'?replica:null}
  </div>
 );
}
