import {useCallback,useEffect,useRef,useState,type ChangeEvent,type CompositionEvent} from 'react';
import {useSearchParams} from 'react-router-dom';
import {useResource} from './common';

export type Paged<T>={items:T[];total:number;totalGroups?:number;page:number;pageSize:number};
export type ListResponse<T>=Paged<T>|T[];
export const pageSizeOptions=[10,50,100,500] as const;

export function normalizePage<T>(data:ListResponse<T>|null,page=1,pageSize=20):Paged<T>{
 return Array.isArray(data)?{items:data,total:data.length,page:1,pageSize:Math.max(pageSize,data.length)}:data??{items:[],total:0,page,pageSize};
}

export function useListQuery(scope=''){
 const [params,setParams]=useSearchParams();
 const q=params.get('q')??'',tab=params.get('tab');
 const pageSize=pageSizeOptions.find(size=>String(size)===params.get('pageSize'))??pageSizeOptions[0];
 const [search,setSearch]=useState(q),[composing,setComposing]=useState(false);
 const pendingInput=useRef(false);
 const typeSearch=(value:string)=>{pendingInput.current=true;setSearch(value);};
 const page=Math.max(1,Math.min(10000,Number.parseInt(params.get('page')??'1',10)||1));
 const update=useCallback((next:Record<string,string>)=>{
  if(Object.hasOwn(next,'q')){
   pendingInput.current=false;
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
 useEffect(()=>{pendingInput.current=false;setSearch(q);setComposing(false);},[q,scope,tab]);
 useEffect(()=>{
  if(!pendingInput.current||composing||search.trim()===q)return;
  const timer=window.setTimeout(()=>{if(pendingInput.current)update({q:search.trim()});},300);
  return()=>window.clearTimeout(timer);
 },[search,q,composing,scope,update]);
 const clearSearch=()=>{
  if(q){update({q:''});return;}
  pendingInput.current=false;setSearch('');setComposing(false);
 };
 const inputProps={value:search,maxLength:120,onChange:(event:ChangeEvent<HTMLInputElement>)=>typeSearch(event.target.value),onCompositionStart:()=>setComposing(true),onCompositionEnd:(event:CompositionEvent<HTMLInputElement>)=>{typeSearch(event.currentTarget.value);setComposing(false);}};
 const setPage=useCallback((next:number)=>setParams(previous=>{const value=new URLSearchParams(previous);if(next>1)value.set('page',String(next));else value.delete('page');return value;}),[setParams]);
 const setPageSize=(size:number)=>update({pageSize:String(pageSizeOptions.find(option=>option===size)??pageSizeOptions[0])});
 return {params,setParams,q,search,page,pageSize,update,clearSearch,inputProps,setPage,setPageSize};
}

export function listPath(path:string,page:number,q:string,filters:Record<string,string>={},pageSize:number=pageSizeOptions[0]){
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
 const currentPage=Math.max(1,Math.min(page,pageCount));
 const [draft,setDraft]=useState(String(currentPage));
 useEffect(()=>setDraft(String(currentPage)),[currentPage]);
 function commitPage(){
  const raw=draft.trim();
  if(!/^\d+$/.test(raw)){setDraft(String(currentPage));return;}
  const next=Number(raw);
  if(!Number.isSafeInteger(next)||next<1){setDraft(String(currentPage));return;}
  const bounded=Math.min(next,pageCount);
  setDraft(String(bounded));
  if(bounded!==currentPage)onPage(bounded);
 }
 const first=total?(currentPage-1)*pageSize+1:0;
 const last=total?Math.min(currentPage*pageSize,total):0;
 return <div className="table-foot" aria-live="polite">
  <span className="pagination-summary">{summary??(total?`显示 ${first}–${last} ${unit}，共 ${total} ${unit}`:`当前没有符合条件的记录`)}</span>
  <nav className="pagination" aria-label={label}>
   <div className="pagination-pages">
    <button className="button pagination-arrow" type="button" aria-label="上一页" disabled={loading||currentPage<=1} onClick={()=>onPage(currentPage-1)}>上一页</button>
    <label className="pagination-current">第 <input aria-label="页码" inputMode="numeric" autoComplete="off" value={draft} disabled={loading} onChange={event=>setDraft(event.currentTarget.value)} onFocus={event=>event.currentTarget.select()} onBlur={commitPage} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();commitPage();event.currentTarget.blur();}}}/> / {pageCount} 页<span className="visually-hidden" aria-hidden="true">第 {currentPage} / {pageCount} 页</span></label>
    <button className="button pagination-arrow" type="button" aria-label="下一页" disabled={loading||currentPage>=pageCount} onClick={()=>onPage(currentPage+1)}>下一页</button>
   </div>
   {sizeControl&&<label className="pagination-size">每页 <select className="button" aria-label="每页数量" value={sizeControl.value} onChange={event=>sizeControl.onChange(Number(event.currentTarget.value))}>
    {sizeControl.options.map(size=><option key={size} value={size}>{size}</option>)}
   </select> {unit}</label>}
  </nav>
 </div>;
}
