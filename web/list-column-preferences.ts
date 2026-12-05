import {useEffect,useState} from 'react';

export type ListColumnDefinition={id:string;label:string;type?:'select'|'image'|'number'|'date'|'person'|'text'|'progress'};
export type ListColumnPreference={order:string[];visible:string[]};

function validIds(value:unknown,ids:Set<string>){
 return Array.isArray(value)?[...new Set(value.filter((id):id is string=>typeof id==='string'&&ids.has(id)))]:[];
}

export function normalizeListColumnPreference(value:unknown,fields:readonly ListColumnDefinition[]):ListColumnPreference{
 const defaults=fields.map(field=>field.id),ids=new Set(defaults);
 if(!value||typeof value!=='object'||Array.isArray(value))return {order:defaults,visible:defaults};
 const saved=value as {order?:unknown;visible?:unknown};
 const storedOrder=validIds(saved.order,ids);
 const order=[...storedOrder,...defaults.filter(id=>!storedOrder.includes(id))];
 if(!Array.isArray(saved.visible))return {order,visible:defaults};
 const storedVisible=new Set(validIds(saved.visible,ids));
 const storedIds=new Set(storedOrder);
 return {order,visible:order.filter(id=>storedVisible.has(id)||!storedIds.has(id))};
}

export function loadListColumnPreference(key:string,fields:readonly ListColumnDefinition[],migrate?:(value:unknown)=>unknown):ListColumnPreference{
 try{
  const saved:unknown=JSON.parse(localStorage.getItem(key)??'null');
  return normalizeListColumnPreference(migrate?migrate(saved):saved,fields);
 }
 catch{return normalizeListColumnPreference(null,fields);}
}

export function reorderListColumn(order:string[],id:string,direction:-1|1){
 const from=order.indexOf(id),to=from+direction;
 if(from<0||to<0||to>=order.length)return order;
 const next=[...order];
 [next[from],next[to]]=[next[to]!,next[from]!];
 return next;
}

export function useListColumnPreferences(table:string,userScope:string,fields:readonly ListColumnDefinition[],migrate?:(value:unknown)=>unknown){
 const key=`supplier-collaboration:list-columns:v1:${table}:${userScope}`;
 const [preference,setPreference]=useState(()=>loadListColumnPreference(key,fields,migrate));
 useEffect(()=>{
  try{localStorage.setItem(key,JSON.stringify(preference));}catch{}
 },[key,preference]);
 return {
  ...preference,
  setOrder:(order:string[])=>setPreference(current=>normalizeListColumnPreference({...current,order},fields)),
  setVisible:(visible:string[])=>setPreference(current=>normalizeListColumnPreference({...current,visible},fields)),
  reset:()=>setPreference(normalizeListColumnPreference(null,fields)),
 };
}
