import {useCallback,useLayoutEffect,useRef,useState,type RefObject} from 'react';

const scrollerSelector='[data-order-table-scroll]';
const flashClass='workbench-column-flash';
const overlayClass='workbench-column-flash-overlay';

function alignColumn(scroller:HTMLElement,header:HTMLTableCellElement){
 const style=getComputedStyle(header);
 if(style.position==='sticky'&&(style.left!=='auto'||style.right!=='auto'))return;
 const viewport=scroller.getBoundingClientRect();
 const siblings=Array.from(header.parentElement?.children??[]).filter(cell=>cell!==header&&getComputedStyle(cell).position==='sticky');
 const leftEdge=viewport.left+scroller.clientLeft;
 const rightEdge=leftEdge+scroller.clientWidth;
 const left=Math.max(leftEdge,...siblings.filter(cell=>getComputedStyle(cell).left!=='auto').map(cell=>cell.getBoundingClientRect().right))+4;
 const right=Math.min(rightEdge,...siblings.filter(cell=>getComputedStyle(cell).right!=='auto').map(cell=>cell.getBoundingClientRect().left))-4;
 const rect=header.getBoundingClientRect();
 const delta=rect.width>right-left||rect.left<left?rect.left-left:rect.right>right?rect.right-right:0;
 scroller.scrollLeft+=delta;
}

export function useWorkbenchColumnNavigation(root:RefObject<HTMLElement|null>,visibleFields:readonly string[]){
 const [request,setRequest]=useState<{id:string}|null>(null);
 const flashing=useRef<HTMLElement[]>([]);
 const timeout=useRef<number|undefined>(undefined);
 const clearFlash=useCallback(()=>{
  window.clearTimeout(timeout.current);
  timeout.current=undefined;
  flashing.current.forEach(cell=>cell.classList.remove(flashClass,overlayClass));
  flashing.current=[];
 },[]);

 useLayoutEffect(()=>()=>clearFlash(),[clearFlash]);
 useLayoutEffect(()=>{
  if(!request)return;
  const container=root.current;
  const scroller=container?.matches(scrollerSelector)?container:container?.querySelector<HTMLElement>(scrollerSelector);
  if(!scroller)return;
  const column=`[data-workbench-column="${CSS.escape(request.id)}"]`;
  const header=scroller.querySelector<HTMLTableCellElement>(`thead th${column}`);
  if(!header)return;
  alignColumn(scroller,header);
  header.focus({preventScroll:true});
  clearFlash();
  void header.offsetWidth;
  flashing.current=[header,...scroller.querySelectorAll<HTMLElement>(`tbody td${column}`)];
  flashing.current.forEach(cell=>{
   if(cell.tagName==='TH'||getComputedStyle(cell).position==='sticky')cell.classList.add(overlayClass);
   cell.classList.add(flashClass);
  });
  timeout.current=window.setTimeout(clearFlash,2050);
  setRequest(null);
 },[clearFlash,request,root,visibleFields]);

 return (id:string)=>setRequest({id});
}
