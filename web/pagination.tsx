import {useCallback,useEffect,useState,type ChangeEvent,type CompositionEvent} from 'react';
import {useSearchParams} from 'react-router-dom';
import {useResource} from './common';

export type Paged<T>={items:T[];total:number;totalGroups?:number;page:number;pageSize:number};
export type ListResponse<T>=Paged<T>|T[];

export function normalizePage<T>(data:ListResponse<T>|null,page=1,pageSize=20):Paged<T>{
 return Array.isArray(data)?{items:data,total:data.length,page:1,pageSize:Math.max(pageSize,data.length)}:data??{items:[],total:0,page,pageSize};
}

export function useListQuery(scope=''){
 const [params,setParams]=useSearchParams();
 const q=params.get('q')??'',tab=params.get('tab');
 const [search,setSearch]=useState(q),[composing,setComposing]=useState(false);
 const page=Math.max(1,Math.min(10000,Number.parseInt(params.get('page')??'1',10)||1));
 const update=useCallback((next:Record<string,string>)=>{
  if(Object.hasOwn(next,'q')){
   setSearch(next.q??'');
   setComposing(false);
  }
  setParams(previous=>{
   const value=new URLSearchParams(previous);
   for(const [key,entry] of Object.entries(next)){if(entry)value.set(key,entry);else value.delete(key);}
   value.delete('page');
   return value;
  });
 },[setParams]);
 useEffect(()=>{setSearch(q);setComposing(false);},[q,scope,tab]);
 useEffect(()=>{
  if(composing||search.trim()===q)return;
  const timer=window.setTimeout(()=>update({q:search.trim()}),300);
  return()=>window.clearTimeout(timer);
 },[search,q,composing,scope,update]);
 const clearSearch=()=>update({q:''});
 const inputProps={value:search,maxLength:120,onChange:(event:ChangeEvent<HTMLInputElement>)=>setSearch(event.target.value),onCompositionStart:()=>setComposing(true),onCompositionEnd:(event:CompositionEvent<HTMLInputElement>)=>{setSearch(event.currentTarget.value);setComposing(false);}};
 const setPage=useCallback((next:number)=>setParams(previous=>{const value=new URLSearchParams(previous);if(next>1)value.set('page',String(next));else value.delete('page');return value;}),[setParams]);
 return {params,setParams,q,search,page,update,clearSearch,inputProps,setPage};
}

export function listPath(path:string,page:number,q:string,filters:Record<string,string>={},pageSize=20){
 const query=new URLSearchParams({paged:'1',page:String(page),pageSize:String(pageSize)});
 if(q.trim())query.set('q',q.trim());
 for(const [key,value] of Object.entries(filters)){if(value)query.set(key,value);}
 return `${path}?${query}`;
}

export function usePagedResource<T>(path:string|null,page:number,setPage:(page:number)=>void,pageSize=20){
 const resource=useResource<ListResponse<T>>(path);
 const result=normalizePage(resource.data,page,pageSize);
 const pageCount=Math.max(1,Math.ceil((result.totalGroups??result.total)/result.pageSize));
 useEffect(()=>{
  if(path&&resource.data&&!resource.loading&&!resource.error&&!Array.isArray(resource.data)&&page>pageCount)setPage(pageCount);
 },[path,resource.data,resource.loading,resource.error,page,pageCount,setPage]);
 return {...resource,...result,pageCount};
}

type PageSizeControl={value:number;options:readonly number[];onChange:(size:number)=>void};

export function Pagination({total,page,pageSize,pageCount,count,label,onPage,loading=false,unit='条',summary,sizeControl}:{total:number;page:number;pageSize:number;pageCount:number;count:number;label:string;onPage:(page:number)=>void;loading?:boolean;unit?:string;summary?:string;sizeControl?:PageSizeControl}){
 return <div className="table-foot" aria-live="polite">
  <span>{summary??`${count?`当前显示第 ${(page-1)*pageSize+1}–${(page-1)*pageSize+count} ${unit}，`:''}共 ${total} ${unit}`}</span>
  {(sizeControl||pageCount>1)&&<nav className="pagination" aria-label={label}>
   {sizeControl&&<label className="pagination-size">每页 <select className="button" aria-label="每页数量" value={sizeControl.value} onChange={event=>sizeControl.onChange(Number(event.currentTarget.value))}>
    {sizeControl.options.map(size=><option key={size} value={size}>{size}</option>)}
   </select></label>}
   <div className="pagination-pages">
    <button className="button" type="button" disabled={loading||page<=1} onClick={()=>onPage(page-1)}>上一页</button>
    <span>第 {page} / {pageCount} 页</span>
    <button className="button" type="button" disabled={loading||page>=pageCount} onClick={()=>onPage(page+1)}>下一页</button>
   </div>
  </nav>}
 </div>;
}
