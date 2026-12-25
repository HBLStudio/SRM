import {createContext,useContext,useEffect,useMemo,useRef,type RefObject} from 'react';
import {useLocation} from 'react-router-dom';

export type WorkbenchVisit={key:string;path:string;row:string;column:string;top:number;left:number;batches:string[]};
export const WorkbenchMemory=createContext<RefObject<WorkbenchVisit|null>|null>(null);
export const ExpandedOrderBatches=createContext<ReadonlySet<string>|null>(null);

export function useWorkbenchReturn(){
 const memory=useContext(WorkbenchMemory);
 const expanded=useContext(ExpandedOrderBatches);
 const location=useLocation();
 const visit=useMemo(()=>memory?.current,[memory,location.key]);
 const saved=visit&&visit.path===location.pathname&&(visit.key===location.key||visit.key===location.state?.restoreOrderKey)?visit:null;
 function remember(target:Element|undefined,source?:HTMLTableRowElement|null){
  if(!memory)return;
  const cell=target?.closest<HTMLElement>('td[data-workbench-column]')??source?.querySelector<HTMLElement>('td[data-workbench-column]');
  const scroller=cell?.closest<HTMLElement>('[data-order-table-scroll]');
  const row=cell?.dataset.rowId??cell?.dataset.recordRow;
  const column=cell?.dataset.workbenchColumn;
  if(!cell||!scroller||!row||!column)return;
  const batches=expanded?Array.from(expanded):[];
  memory.current={key:location.key,path:location.pathname,row,column,top:cell.getBoundingClientRect().top,left:scroller.scrollLeft,batches};
 }
 return {saved,remember};
}

export function revealWorkbenchCell(cell:HTMLElement,scroller:HTMLElement){
 const header=scroller.querySelector('thead tr');
 const viewport=scroller.getBoundingClientRect();
 const rect=cell.getBoundingClientRect();
 const page=scroller.dataset.pageVerticalScroll==='true';
 const frozen=Array.from(header?.children??[]).filter(element=>{
  const style=getComputedStyle(element);
  return style.position==='sticky'&&style.left!=='auto';
 });
 const left=Math.max(viewport.left,...frozen.map(element=>element.getBoundingClientRect().right));
 const right=viewport.left+scroller.clientWidth;
 if(getComputedStyle(cell).position!=='sticky'){
  if(rect.left<left||rect.width>right-left)scroller.scrollLeft+=rect.left-left;
  else if(rect.right>right)scroller.scrollLeft+=rect.right-right;
 }
 const top=(page?document.querySelector('.topbar')?.getBoundingClientRect().bottom??0:viewport.top)+(header?.getBoundingClientRect().height??0);
 const bottom=page?window.innerHeight:viewport.top+scroller.clientHeight;
 const delta=rect.top<top||rect.height>bottom-top?rect.top-top:rect.bottom>bottom?rect.bottom-bottom:0;
 if(delta){if(page)window.scrollBy(0,delta);else scroller.scrollTop+=delta;}
}

export function useRestoreWorkbenchCell(scroller:RefObject<HTMLDivElement|null>,ready:boolean,syncViewport?:RefObject<(()=>void)|null>){
 const {saved}=useWorkbenchReturn();
 const restored=useRef<WorkbenchVisit|null>(null);
 useEffect(()=>{
  if(!saved||!ready||restored.current===saved)return;
  const frame=requestAnimationFrame(()=>{
   const box=scroller.current;
   if(!box||document.querySelector('dialog[open]'))return;
   const row=CSS.escape(saved.row);
   const cell=box.querySelector<HTMLElement>(`td:is([data-row-id="${row}"],[data-record-row="${row}"])[data-workbench-column="${CSS.escape(saved.column)}"]`);
   if(!cell)return;
   restored.current=saved;
   box.scrollLeft=saved.left;
   const delta=cell.getBoundingClientRect().top-saved.top;
   if(box.dataset.pageVerticalScroll==='true')window.scrollBy(0,delta);
   else box.scrollTop+=delta;
   revealWorkbenchCell(cell,box);
   cell.focus({preventScroll:true});
   syncViewport?.current?.();
  });
  return()=>cancelAnimationFrame(frame);
 },[ready,saved,scroller,syncViewport]);
 return restored.current===saved?null:saved?.row;
}
