import {useEffect,useRef,type PointerEvent as ReactPointerEvent} from 'react';

type OrderRow={order:{id:string};group:{id:string}[];childIndex:number};

export function useOrderCheckboxDrag(rows:OrderRow[],selected:Set<string>,toggle:((checked:boolean,ids:string[])=>void)|undefined,clearCells:()=>void){
 const stop=useRef<(()=>void)|null>(null);
 const scope=JSON.stringify(rows.map(row=>row.childIndex?[row.order.id]:row.group.map(order=>order.id)));
 useEffect(()=>()=>stop.current?.(),[scope]);

 return (start:number)=>({
  'data-check-index':start,
  onPointerDown(event:ReactPointerEvent<HTMLTableCellElement>){
   if(!toggle||!event.isPrimary||event.button!==0)return;
   const cell=event.currentTarget;
   const input=cell.querySelector('input');
   const table=cell.closest('table');
   const viewport=cell.closest<HTMLElement>('[data-order-table-scroll]');
   if(!table||!viewport||!input||input.disabled)return;
   stop.current?.();
   const checking=!input.checked;
   const {pointerId,clientY:origin}=event;
   const bounds=cell.getBoundingClientRect();
   const column=bounds.left+bounds.width/2;
   const controller=new AbortController();
   const options={capture:true,signal:controller.signal};
   let position=origin,last=start,dragging=false,frame=0;
   let previous=selected;
   const apply=(next:Set<string>)=>{
    const remove=[...previous].filter(id=>!next.has(id));
    const add=[...next].filter(id=>!previous.has(id));
    if(remove.length)toggle(false,remove);
    if(add.length)toggle(true,add);
    previous=next;
   };
   const finish=()=>{
    controller.abort();
    cancelAnimationFrame(frame);
    stop.current=null;
   };
   const paint=()=>{
    frame=0;
    if(!table.isConnected)return finish();
    const area=viewport.getBoundingClientRect();
    const header=table.tHead?.querySelector('th')?.getBoundingClientRect();
    const top=Math.max(0,area.top,header?.bottom??0);
    const bottom=Math.min(innerHeight,area.top+viewport.clientHeight);
    if(bottom<=top)return;
    const point=Math.max(top+2,Math.min(bottom-2,position));
    const hit=document.elementFromPoint(column,point)?.closest<HTMLElement>('[data-check-index]');
    if(hit&&table.contains(hit)){
     const end=Number(hit.dataset.checkIndex);
     if(end!==last){
      last=end;
      const next=new Set(selected);
      for(let index=Math.min(start,end);index<=Math.max(start,end);index++){
       const row=rows[index];
       if(!row)continue;
       for(const order of row.childIndex?[row.order]:row.group){
        if(!checking)next.delete(order.id);
        else if(next.size<1000)next.add(order.id);
       }
      }
      apply(next);
     }
    }
    const step=position<top+24?-12:position>bottom-24?12:0;
    if(step){
     const scroll=viewport.dataset.pageVerticalScroll==='true'?document.scrollingElement:viewport;
     if(!scroll)return;
     const before=scroll.scrollTop;
     scroll.scrollTop+=step;
     if(scroll.scrollTop!==before)frame=requestAnimationFrame(paint);
    }
   };
   stop.current=finish;
   window.addEventListener('pointermove',move=>{
    if(move.pointerId!==pointerId)return;
    if(!(move.buttons&1))return finish();
    position=move.clientY;
    if(!dragging){
     if(position>=bounds.top&&position<bounds.bottom)return;
     dragging=true;
     clearCells();
     table.setPointerCapture(pointerId);
    }
    if(!frame)paint();
   },options);
   window.addEventListener('pointerup',up=>{
    if(up.pointerId!==pointerId)return;
    if(dragging){cancelAnimationFrame(frame);position=up.clientY;paint();}
    finish();
   },options);
   window.addEventListener('pointercancel',cancel=>{if(cancel.pointerId===pointerId)finish();},options);
   window.addEventListener('blur',finish,{signal:controller.signal});
   window.addEventListener('keydown',key=>{
    if(key.key!=='Escape')return;
    if(dragging)apply(selected);
    finish();
   },options);
  }
 });
}
