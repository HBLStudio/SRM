import {useEffect,useLayoutEffect,useRef,useState,type ReactNode,type RefObject,type UIEvent} from 'react';
import type {OrderHorizontalScrollbarPosition} from './OrderWorkbenchControls';

export function tableOverflowsX(scrollWidth:number,clientWidth:number){
 return scrollWidth>clientWidth+1;
}

/** In page-scroll mode, sticky <thead> inside overflow-x:auto cannot stick to the viewport; translate it synchronously under .topbar. */
export function useOrderPageTableHeader(headRef:RefObject<HTMLTableSectionElement|null>,pageVerticalScroll:boolean){
 useLayoutEffect(()=>{
  const head=headRef.current;
  const row=head?.rows[0];
  const table=head?.closest('table');
  if(!pageVerticalScroll||!head||!row||!table||!head.closest('[data-page-vertical-scroll="true"]'))return;
  const appHeader=document.querySelector<HTMLElement>('.topbar');
  let frame=0;
  let previousOffset=-1;
  const update=()=>{
   frame=0;
   const tableBox=table.getBoundingClientRect();
   const headBox=head.getBoundingClientRect();
   const top=Math.max(0,appHeader?.getBoundingClientRect().bottom??0);
   const offset=Math.round(Math.min(Math.max(0,top-headBox.top),Math.max(0,tableBox.bottom-headBox.bottom)));
   if(offset!==previousOffset){
    row.style.transform=offset?`translate3d(0,${offset}px,0)`:'';
    if(offset)row.dataset.stuck='true';
    else delete row.dataset.stuck;
    previousOffset=offset;
   }
  };
  const schedule=()=>{if(!frame)frame=requestAnimationFrame(update);};
  const onScroll=()=>{
   if(frame){cancelAnimationFrame(frame);frame=0;}
   update();
  };
  update();
  const observer=new ResizeObserver(schedule);
  observer.observe(head);
  observer.observe(table);
  const workbench=table.closest('.order-workbench');
  if(workbench)observer.observe(workbench);
  if(appHeader)observer.observe(appHeader);
  window.addEventListener('scroll',onScroll,{passive:true});
  window.addEventListener('resize',schedule);
  return()=>{
   cancelAnimationFrame(frame);
   observer.disconnect();
   window.removeEventListener('scroll',onScroll);
   window.removeEventListener('resize',schedule);
   row.style.removeProperty('transform');
   delete row.dataset.stuck;
  };
 },[headRef,pageVerticalScroll]);
}

type ScrollOwner='body'|'replica'|null;

export function OrderTableScroller({
 scrollerRef,
 label='采购订单明细表格',
 pageVerticalScroll=true,
 horizontalScrollbarPosition='top',
 onScroll,
 children,
}:{
 scrollerRef:RefObject<HTMLDivElement|null>;
 label?:string;
 pageVerticalScroll?:boolean;
 horizontalScrollbarPosition?:OrderHorizontalScrollbarPosition;
 onScroll?:(event:UIEvent<HTMLDivElement>)=>void;
 children:ReactNode;
}){
 const showReplica=pageVerticalScroll;
 const replicaPosition=showReplica?horizontalScrollbarPosition:'none';
 const hScrollRef=useRef<HTMLDivElement>(null);
 const spacerRef=useRef<HTMLDivElement>(null);
 const ownerRef=useRef<ScrollOwner>(null);
 const pointerOnReplicaRef=useRef(false);
 const releaseTimerRef=useRef<number|null>(null);
 const [overflowing,setOverflowing]=useState(false);

 const scheduleOwnerRelease=(source:'body'|'replica')=>{
  if(releaseTimerRef.current!==null)window.clearTimeout(releaseTimerRef.current);
  releaseTimerRef.current=window.setTimeout(()=>{
   releaseTimerRef.current=null;
   if(source==='replica'&&pointerOnReplicaRef.current)return;
   if(ownerRef.current===source)ownerRef.current=null;
  },150);
 };

 const claimOwner=(source:'body'|'replica')=>{
  ownerRef.current=source;
  scheduleOwnerRelease(source);
 };

 useEffect(()=>{
  const releasePointer=()=>{
   if(!pointerOnReplicaRef.current)return;
   pointerOnReplicaRef.current=false;
   if(ownerRef.current==='replica')scheduleOwnerRelease('replica');
  };
  window.addEventListener('pointerup',releasePointer);
  window.addEventListener('pointercancel',releasePointer);
  window.addEventListener('blur',releasePointer);
  return()=>{
   window.removeEventListener('pointerup',releasePointer);
   window.removeEventListener('pointercancel',releasePointer);
   window.removeEventListener('blur',releasePointer);
   if(releaseTimerRef.current!==null)window.clearTimeout(releaseTimerRef.current);
  };
 },[]);

 useLayoutEffect(()=>{
  const body=scrollerRef.current;
  if(!body)return;
  const replica=hScrollRef.current;
  let observedTable:HTMLTableElement|null=null;
  const syncMetrics=()=>{
   const spacer=spacerRef.current;
   const currentReplica=hScrollRef.current;
   if(spacer)spacer.style.width=`${Math.max(body.scrollWidth,body.clientWidth)}px`;
   const nextOverflowing=tableOverflowsX(body.scrollWidth,body.clientWidth);
   setOverflowing(current=>current===nextOverflowing?current:nextOverflowing);
   if(currentReplica&&ownerRef.current!=='replica'&&Math.abs(currentReplica.scrollLeft-body.scrollLeft)>=0.5){
    claimOwner('body');
    currentReplica.scrollLeft=body.scrollLeft;
   }
  };
  const observer=new ResizeObserver(syncMetrics);
  const attachTable=()=>{
   const nextTable=body.querySelector('table');
   if(nextTable===observedTable)return;
   if(observedTable)observer.unobserve(observedTable);
   observedTable=nextTable;
   if(observedTable)observer.observe(observedTable);
   syncMetrics();
  };
  observer.observe(body);
  attachTable();
  syncMetrics();
  const mutation=new MutationObserver(attachTable);
  mutation.observe(body,{childList:true});
  const onBodyScrollEnd=()=>{
   if(ownerRef.current==='body')ownerRef.current=null;
  };
  const onReplicaScrollEnd=()=>{
   if(!pointerOnReplicaRef.current&&ownerRef.current==='replica')ownerRef.current=null;
  };
  const onWheel=(event:WheelEvent)=>{
   if(!event.shiftKey||Math.abs(event.deltaY)<=Math.abs(event.deltaX)||!tableOverflowsX(body.scrollWidth,body.clientWidth))return;
   const delta=event.deltaMode===1?event.deltaY*32:event.deltaMode===2?event.deltaY*body.clientWidth:event.deltaY;
   const maxLeft=Math.max(0,body.scrollWidth-body.clientWidth);
   const nextLeft=Math.max(0,Math.min(maxLeft,body.scrollLeft+delta));
   if(Math.abs(nextLeft-body.scrollLeft)<0.5)return;
   event.preventDefault();
   claimOwner('body');
   body.scrollLeft=nextLeft;
   const currentReplica=hScrollRef.current;
   if(currentReplica)currentReplica.scrollLeft=nextLeft;
  };
  body.addEventListener('scrollend',onBodyScrollEnd);
  replica?.addEventListener('scrollend',onReplicaScrollEnd);
  body.addEventListener('wheel',onWheel,{passive:false});
  window.addEventListener('resize',syncMetrics);
  return()=>{
   observer.disconnect();
   mutation.disconnect();
   body.removeEventListener('scrollend',onBodyScrollEnd);
   replica?.removeEventListener('scrollend',onReplicaScrollEnd);
   body.removeEventListener('wheel',onWheel);
   window.removeEventListener('resize',syncMetrics);
  };
 },[pageVerticalScroll,replicaPosition,scrollerRef]);

 const handleBodyScroll=(event:UIEvent<HTMLDivElement>)=>{
  if(ownerRef.current!=='replica'){
   const replica=hScrollRef.current;
   const left=event.currentTarget.scrollLeft;
   if(replica&&Math.abs(replica.scrollLeft-left)>=0.5){
    claimOwner('body');
    replica.scrollLeft=left;
   }
  }
  onScroll?.(event);
 };

 const handleReplicaScroll=(event:UIEvent<HTMLDivElement>)=>{
  if(ownerRef.current==='body')return;
  const body=scrollerRef.current;
  const left=event.currentTarget.scrollLeft;
  if(!body||Math.abs(body.scrollLeft-left)<0.5)return;
  claimOwner('replica');
  body.scrollLeft=left;
 };

 const handleReplicaPointerDown=()=>{
  pointerOnReplicaRef.current=true;
  claimOwner('replica');
 };

 const replica=showReplica?(
  <div
   ref={hScrollRef}
   data-order-table-h-scroll
   data-position={horizontalScrollbarPosition}
   data-overflowing={overflowing?'true':'false'}
   role="region"
   aria-label={`${label}横向滚动`}
   className={overflowing?'wb-table-h-scroll':'wb-table-h-scroll is-hidden'}
   onPointerDown={handleReplicaPointerDown}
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
    role="region"
    aria-label={`${label}滚动区域`}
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
