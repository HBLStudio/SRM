import {useSyncExternalStore} from 'react';
import {useAuth} from './auth-context';
import type {OrderHorizontalScrollbarPosition,OrderScrollMode} from './OrderWorkbenchControls';

type Display={scrollMode:OrderScrollMode;horizontalScrollbarPosition:OrderHorizontalScrollbarPosition;rowHeight:'auto'|56|80|104};
const defaults:Display={scrollMode:'page',horizontalScrollbarPosition:'top',rowHeight:'auto'};
const listeners=new Set<()=>void>();
const cache=new Map<string,{raw:string|null;value:Display}>();

function subscribe(listener:()=>void){
 listeners.add(listener);
 window.addEventListener('storage',listener);
 return()=>{listeners.delete(listener);window.removeEventListener('storage',listener);};
}

function readDisplay(key:string){
 try{
  const raw=localStorage.getItem(key);
  const existing=cache.get(key);
  if(existing&&existing.raw===raw)return existing.value;
  const saved=JSON.parse(raw??'null');
  const value:Display={scrollMode:saved?.scrollMode==='list'?'list':'page',horizontalScrollbarPosition:saved?.horizontalScrollbarPosition==='bottom'?'bottom':'top',rowHeight:[56,80,104].includes(saved?.rowHeight)?saved.rowHeight:'auto'};
  cache.set(key,{raw,value});
  return value;
 }catch{return cache.get(key)?.value??defaults;}
}

export function useWorkbenchDisplay(){
 const {user}=useAuth();
 const key=`srm-order-display-settings:${user.role}:${user.id}`;
 const display=useSyncExternalStore(subscribe,()=>readDisplay(key));
 function update(patch:Partial<Display>){
  const value={...readDisplay(key),...patch};
  const raw=JSON.stringify(value);
  try{localStorage.setItem(key,raw);}catch{}
  cache.set(key,{raw,value});
  listeners.forEach(listener=>listener());
 }
 return {display,update};
}
