import type {OrderColumnFilter,OrderFilterOperator} from '../shared/order-workbench';
import {useState,type ComponentProps} from 'react';
import {WorkbenchConditions,WorkbenchSearchCondition} from './OrderWorkbenchControls';

type Conditions=ComponentProps<typeof WorkbenchConditions>;

export function recordFilter(field:string,value:string,operator:OrderFilterOperator='equals'):OrderColumnFilter|null{
 return value?{field,operator,values:[value]}:null;
}

export function recordTimeSort(field:string,label:string,ascending:string,descending:string):Conditions['sort']['fields'][number]{
 return {field,label,type:'date',ascending,descending,ascLabel:'从早到晚',descLabel:'从晚到早',defaultDirection:'descending'};
}

export function RecordWorkbenchConditions({search,onSearch,filter,sort}:{
 search:string;onSearch:(value:string)=>void;
 filter:Omit<Conditions['filter'],'rows'|'scope'|'scopeCount'>&{rows:(OrderColumnFilter|null)[]};
 sort:Omit<Conditions['sort'],'keys'|'onChange'>&{value:string;onChange:(value:string)=>void};
}){
 const sortActive=sort.fields.some(field=>field.ascending===sort.value||field.descending===sort.value);
 return <WorkbenchConditions filter={{...filter,uniqueFields:true,rows:filter.rows.filter(row=>row!==null),scopeCount:Number(Boolean(search)),scope:search&&<WorkbenchSearchCondition search={search} onChange={onSearch}/>}}
  sort={{...sort,keys:sortActive?[sort.value]:[],maxRules:1,onChange:keys=>sort.onChange(keys[0]??'')}}/>;
}

export function usePeopleWorkbench<Person extends {active:boolean;display_name:string}>(people:Person[]){
 const [search,setSearch]=useState('');
 const [status,setStatus]=useState('');
 const [sort,setSort]=useState('');
 const needle=search.trim().toLocaleLowerCase();
 const rows=people.filter(person=>person.display_name.toLocaleLowerCase().includes(needle)&&(!status||person.active===(status==='已启用')));
 if(sort)rows.sort((first,second)=>first.display_name.localeCompare(second.display_name,'zh-CN')*(sort==='name-desc'?-1:1));
 const conditions=<RecordWorkbenchConditions search={search} onSearch={setSearch}
  filter={{fields:[{field:'status',label:'账号状态',type:'select',operators:['equals'],staticOptions:['已启用','已停用'],singleValue:true}],rows:[recordFilter('status',status)],onChange:filters=>setStatus(filters[0]?.values[0]??''),onClear:()=>{setSearch('');setStatus('');}}}
  sort={{fields:[{field:'person',label:'姓名',type:'person',ascending:'name',descending:'name-desc',ascLabel:'姓名正序',descLabel:'姓名倒序',defaultDirection:'ascending'}],value:sort,onChange:setSort,hint:'按当前分区的人员姓名排序。'}}/>;
 return {rows,conditions,search,setSearch,queryKey:JSON.stringify([search,status,sort]),hasFilter:Boolean(needle||status)};
}
