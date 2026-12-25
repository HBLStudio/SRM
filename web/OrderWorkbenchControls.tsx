import {useMemo,useRef,useState,type ReactNode} from 'react';
import {useWorkbenchDisplay} from './useWorkbenchDisplay';
import {
 AlignLeft,ArrowDown,ArrowUp,CalendarDays,Check,ChevronDown,CircleDot,CircleHelp,
 Filter,GitBranch,Hash,Image as ImageIcon,MoveDown,MoveUp,Plus,Search,SlidersHorizontal,
 ArrowDownWideNarrow,UserRound,X,
} from 'lucide-react';
import {
 ORDER_FILTER_FIELDS,ORDER_FILTER_FIELD_BY_ID,ORDER_FILTER_OPERATORS_BY_TYPE,
 ORDER_FILTER_OPERATOR_LABELS,defaultOrderFilterOperator,isOrderFilterEmptyOperator,
 orderFilterFieldsForRole,orderFilterHasValue,serializeOrderFilters,
 type OrderColumnFilter,type OrderFilterFieldDef,type OrderFilterFieldType,
 type OrderFilterLogic,type OrderFilterOperator,type OrderSearchScope,type OrderSearchScopeOption,
} from '../shared/order-workbench';
import {orderSortByField,orderSortField,orderSortsForRole,type OrderSortRuleDef} from '../shared/order-list-sort';
import {OrderWorkbenchPopover,WorkbenchSubPopover} from './OrderWorkbenchPopover';
import {PersonBadge} from './PersonBadge';
import {SelectTag} from './SelectTag';
import {WorkbenchFilterSort} from './ListWorkbench';

export type OrderFilterDynamicOptions={
 suppliers:string[];
 materials:string[];
 styles:string[];
 units:string[];
 followers:{name:string;avatarUrl:string|null}[];
};

export type OrderListControls={
 status:string;
 search:string;
 filters:OrderColumnFilter[];
 filterLogic:OrderFilterLogic;
 legacyFilters:{supplier:string;category:string;orderType:string;contractType:string};
 sort:string;
 supplier:boolean;
 options:OrderFilterDynamicOptions;
 update:(next:Record<string,string>)=>void;
};

export type OrderScrollMode='page'|'list';
export type OrderHorizontalScrollbarPosition='top'|'bottom';

type WorkbenchFilterField=OrderFilterFieldDef&{
 operators?:readonly OrderFilterOperator[];
 singleValue?:boolean;
};

type WorkbenchFilterConfig={
 fields:readonly WorkbenchFilterField[];
 rows:OrderColumnFilter[];
 onChange:(rows:OrderColumnFilter[],logic:OrderFilterLogic)=>void;
 onClear:()=>void;
 logic?:OrderFilterLogic;
 allowOr?:boolean;
 uniqueFields?:boolean;
 scope?:ReactNode;
 scopeCount?:number;
 includesSearch?:boolean;
 options?:OrderFilterDynamicOptions;
};

type WorkbenchSortRule=Omit<OrderSortRuleDef,'ascending'|'ascLabel'>&{
 ascending?:string;
 ascLabel?:string;
 type?:OrderFilterFieldType;
};

type WorkbenchSortConfig={
 fields:readonly WorkbenchSortRule[];
 keys:string[];
 onChange:(keys:string[])=>void;
 hint:string;
 maxRules?:number;
};

const VISUAL_MAP:Record<OrderFilterFieldType|'progress',{Icon:typeof AlignLeft;tone:string}>={
 select:{Icon:CircleDot,tone:'select'},
 image:{Icon:ImageIcon,tone:'image'},
 number:{Icon:Hash,tone:'number'},
 date:{Icon:CalendarDays,tone:'date'},
 person:{Icon:UserRound,tone:'person'},
 text:{Icon:AlignLeft,tone:'text'},
 progress:{Icon:GitBranch,tone:'progress'},
};

export function fieldTypeOf(id:string):OrderFilterFieldType|'progress'{
 if(id==='updated'||id==='purchaseDate'||id==='dueDate')return 'date';
 return ORDER_FILTER_FIELD_BY_ID.get(id)?.type??'text';
}

export function FieldTypeBadge({field,type}:{field:string;type?:ReturnType<typeof fieldTypeOf>}){
 const visual=VISUAL_MAP[type??fieldTypeOf(field)];
 const Icon=visual.Icon;
 return <span className={`wb-field-badge wb-field-badge-${visual.tone}`} aria-hidden="true"><Icon size={12}/></span>;
}

const sortKeys=(sort:string)=>sort.split(',').filter(value=>orderSortField(value));
const writeSort=(controls:OrderListControls,keys:string[])=>controls.update({sort:keys.join(',')});

function mergedFilters(controls:OrderListControls):OrderColumnFilter[]{
 const result:OrderColumnFilter[]=[...controls.filters];
 const hasField=(field:string)=>result.some(item=>item.field===field);
 if(controls.legacyFilters.supplier&&!hasField('supplier'))result.push({field:'supplier',operator:'equals',values:[controls.legacyFilters.supplier]});
 if(controls.legacyFilters.category&&!hasField('category'))result.push({field:'category',operator:'equals',values:[controls.legacyFilters.category]});
 if(controls.legacyFilters.orderType&&!hasField('orderType'))result.push({field:'orderType',operator:'equals',values:[controls.legacyFilters.orderType]});
 return result;
}

function commitFilters(controls:OrderListControls,nextFilters:OrderColumnFilter[],nextLogic:OrderFilterLogic=controls.filterLogic,nextSort?:string){
 const valid=nextFilters.filter(orderFilterHasValue);
 controls.update({
  filters:serializeOrderFilters(valid),
  filterLogic:valid.length>1&&nextLogic==='or'?'or':'',
  supplier:'',
  category:'',
  orderType:'',
  ...(nextSort===undefined?{}:{sort:nextSort}),
 });
}

function optionsForField(field:string,options:OrderFilterDynamicOptions):string[]{
 if(field==='supplier')return options.suppliers;
 if(field==='material')return options.materials;
 if(field==='style')return options.styles;
 if(field==='unit')return options.units.length?options.units:['件'];
 if(field==='follower')return options.followers.map(item=>item.name);
 return [];
}

function FieldPicker({value,fields,onChange,ariaLabel,disabledFields=[]}:{
 value:string;fields:readonly {field:string;label:string;type?:OrderFilterFieldType}[];onChange:(field:string)=>void;ariaLabel:string;disabledFields?:string[];
}){
 const [open,setOpen]=useState(false);
 const [query,setQuery]=useState('');
 const triggerRef=useRef<HTMLButtonElement>(null);
 const disabledSet=useMemo(()=>new Set(disabledFields),[disabledFields]);
 const current=fields.find(item=>item.field===value);
 const needle=query.trim().toLocaleLowerCase();
 const visible=fields.filter(item=>!needle||item.label.toLocaleLowerCase().includes(needle)||item.field.toLocaleLowerCase().includes(needle));
 return <div className="wb-picker-wrap">
  <button ref={triggerRef} type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} className={`wb-picker-trigger${open?' is-open':''}`} onClick={()=>setOpen(currentOpen=>!currentOpen)}>
   <FieldTypeBadge field={value} type={current?.type}/>
   <span className={`wb-picker-label${value?'':' is-placeholder'}`}>{current?.label??'选择字段'}</span>
   <ChevronDown size={13} className={`wb-picker-caret${open?' is-open':''}`} aria-hidden="true"/>
  </button>
  {open&&<WorkbenchSubPopover anchorRef={triggerRef} label={ariaLabel} width={224} maxHeight={320} onClose={()=>{setOpen(false);setQuery('');}}>
   <label className="wb-sub-search"><Search size={13} aria-hidden="true"/><input value={query} onChange={event=>setQuery(event.target.value)} placeholder="搜索字段" aria-label="搜索字段"/></label>
   <div className="wb-sub-list">
    {visible.map(item=>{
     const selected=item.field===value;
     const disabled=disabledSet.has(item.field)&&!selected;
     return <button key={item.field} type="button" role="option" aria-selected={selected} disabled={disabled} className={`wb-sub-option${selected?' is-selected':''}`} onClick={()=>{onChange(item.field);setOpen(false);setQuery('');triggerRef.current?.focus({preventScroll:true});}}>
      <FieldTypeBadge field={item.field} type={item.type}/>
      <span className="wb-sub-option-text">{item.label}</span>
      {selected&&<Check size={14} className="wb-sub-check" aria-hidden="true"/>}
     </button>;
    })}
    {!visible.length&&<div className="wb-sub-empty">没有匹配的字段</div>}
   </div>
  </WorkbenchSubPopover>}
 </div>;
}

function OperatorPicker({value,type,onChange,ariaLabel,operators}:{
 value:OrderFilterOperator;type:OrderFilterFieldType;onChange:(value:OrderFilterOperator)=>void;ariaLabel:string;operators?:readonly OrderFilterOperator[];
}){
 const [open,setOpen]=useState(false);
 const triggerRef=useRef<HTMLButtonElement>(null);
 const options=operators??ORDER_FILTER_OPERATORS_BY_TYPE[type];
 return <div className="wb-picker-wrap">
  <button ref={triggerRef} type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} className={`wb-picker-trigger${open?' is-open':''}`} onClick={()=>setOpen(current=>!current)}>
   <span className="wb-picker-label">{ORDER_FILTER_OPERATOR_LABELS[value]??'等于'}</span>
   <ChevronDown size={13} className={`wb-picker-caret${open?' is-open':''}`} aria-hidden="true"/>
  </button>
  {open&&<WorkbenchSubPopover anchorRef={triggerRef} label={ariaLabel} width={140} maxHeight={260} onClose={()=>setOpen(false)}>
   <div className="wb-sub-list">
    {options.map(op=>{
     const selected=op===value;
     return <button key={op} type="button" role="option" aria-selected={selected} className={`wb-sub-option${selected?' is-selected':''}`} onClick={()=>{onChange(op);setOpen(false);triggerRef.current?.focus({preventScroll:true});}}>
      <span className="wb-sub-option-text">{ORDER_FILTER_OPERATOR_LABELS[op]}</span>
      {selected&&<Check size={13} className="wb-sub-check" aria-hidden="true"/>}
     </button>;
    })}
   </div>
  </WorkbenchSubPopover>}
 </div>;
}

function MultiValuePicker({field,label,values,options,followers,onChange,singleValue=false}:{
 field:string;label:string;values:string[];options:string[];followers:{name:string;avatarUrl:string|null}[];onChange:(values:string[])=>void;singleValue?:boolean;
}){
 const [open,setOpen]=useState(false);
 const [query,setQuery]=useState('');
 const triggerRef=useRef<HTMLButtonElement>(null);
 const allOptions=useMemo(()=>[...new Set([...options,...values])],[options,values]);
 const visible=allOptions.filter(item=>item.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
 const summary=values.length===0?'请选择选项':values.length===1?values[0]!:`${values[0]} 等 ${values.length} 项`;
 const isPerson=field==='follower';
 const isTagField=['category','orderType','unit','material','style'].includes(field);
 const avatarByName=useMemo(()=>new Map(followers.map(item=>[item.name,item.avatarUrl])),[followers]);

 const toggle=(option:string)=>onChange(values.includes(option)?values.filter(item=>item!==option):singleValue?[option]:[...values,option]);

 return <div className="wb-picker-wrap">
  <button ref={triggerRef} type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-label={label} className={`wb-picker-trigger${open?' is-open':''}`} onClick={()=>setOpen(current=>!current)}>
   <span className={`wb-picker-label${values.length?'':' is-placeholder'}`}>{summary}</span>
   {values.length>1&&<span className="wb-multi-badge">{values.length}</span>}
   <ChevronDown size={13} className={`wb-picker-caret${open?' is-open':''}`} aria-hidden="true"/>
  </button>
  {open&&<WorkbenchSubPopover anchorRef={triggerRef} label={label} width={236} maxHeight={260} onClose={()=>{setOpen(false);setQuery('');}}>
   <label className="wb-sub-search"><Search size={12} aria-hidden="true"/><input value={query} onChange={event=>setQuery(event.target.value)} placeholder="搜索选项" aria-label={`搜索${label}`}/></label>
   <div className="wb-sub-list">
    {visible.map(option=>{
     const selected=values.includes(option);
     return <button key={option} type="button" role="option" aria-selected={selected} className={`wb-sub-option${selected?' is-selected':''}`} onClick={()=>toggle(option)}>
      {isPerson
       ?<><PersonBadge name={option} avatarUrl={avatarByName.get(option)} size="xs"/>{selected&&<Check size={14} className="wb-sub-check" aria-hidden="true"/>}</>
       :<><span className={`wb-sub-checkbox${selected?' is-checked':''}`} aria-hidden="true">{selected&&<Check size={11}/>}</span><span className="wb-sub-option-text">{isTagField?<SelectTag value={option}/>:option}</span></>}
     </button>;
    })}
    {!visible.length&&<div className="wb-sub-empty">没有匹配的选项</div>}
   </div>
  </WorkbenchSubPopover>}
 </div>;
}

function FilterValueEditor({def,operator,values,options=[],followers=[],onChange}:{
 def:WorkbenchFilterField;operator:OrderFilterOperator;values:string[];options?:string[];followers?:OrderFilterDynamicOptions['followers'];onChange:(values:string[])=>void;
}){
 if(isOrderFilterEmptyOperator(operator)||def.type==='image')return null;
 if(def.type==='select'||def.type==='person'){
  if(operator==='contains'||operator==='notContains'){
   return <input type="text" className="wb-value-input" aria-label={`按${def.label}筛选内容`} placeholder="请输入关键词" value={values[0]??''} onChange={event=>onChange(event.target.value?[event.target.value]:[])}/>;
  }
  return <MultiValuePicker field={def.field} label={`按${def.label}筛选`} values={values} options={def.staticOptions?[...def.staticOptions]:options} followers={followers} onChange={onChange} singleValue={def.singleValue}/>;
 }
 if(def.type==='number'){
  if(operator==='between'){
   return <div className="wb-between-inputs">
    <input type="number" inputMode="decimal" className="wb-value-input" aria-label={`${def.label}起始数值`} placeholder="最小值" value={values[0]??''} onChange={event=>onChange([event.target.value,values[1]??''])}/>
    <input type="number" inputMode="decimal" className="wb-value-input" aria-label={`${def.label}结束数值`} placeholder="最大值" value={values[1]??''} onChange={event=>onChange([values[0]??'',event.target.value])}/>
   </div>;
  }
  return <input type="number" inputMode="decimal" className="wb-value-input" aria-label={`按${def.label}筛选数值`} placeholder="请输入数值" value={values[0]??''} onChange={event=>onChange(event.target.value?[event.target.value]:[])}/>;
 }
 if(def.type==='date'){
  if(operator==='between'){
   return <div className="wb-between-inputs">
    <input type="date" className="wb-value-input" aria-label={`${def.label}开始日期`} value={values[0]??''} max={values[1]||undefined} onChange={event=>onChange([event.target.value,values[1]??''])}/>
    <input type="date" className="wb-value-input" aria-label={`${def.label}结束日期`} value={values[1]??''} min={values[0]||undefined} onChange={event=>onChange([values[0]??'',event.target.value])}/>
   </div>;
  }
  return <input type="date" className="wb-value-input" aria-label={`按${def.label}筛选日期`} value={values[0]??''} onChange={event=>onChange(event.target.value?[event.target.value]:[])}/>;
 }
 return <input type="text" className="wb-value-input" aria-label={`按${def.label}筛选内容`} placeholder="请输入内容" value={values[0]??''} onChange={event=>onChange(event.target.value?[event.target.value]:[])}/>;
}

function FiltersPanel({config}:{config:WorkbenchFilterConfig}){
 const {fields,scope,uniqueFields}=config;
 const [rows,setRows]=useState(config.rows);
 const [logic,setLogic]=useState<OrderFilterLogic>(config.logic??'and');
 const canClear=config.includesSearch||config.rows.length>0||Boolean(config.scopeCount);
 const nextField=fields.find(item=>!rows.some(row=>row.field===item.field)&&item.type!=='image')??(uniqueFields?undefined:fields[0]);

 const applyRows=(nextRows:OrderColumnFilter[],nextLogic=logic)=>{
  setRows(nextRows);
  setLogic(nextLogic);
  config.onChange(nextRows.filter(row=>orderFilterHasValue(row)),nextLogic);
 };

 const addCondition=()=>{
  if(rows.length>=12||!nextField)return;
  const row={field:nextField.field,operator:nextField.operators?.[0]??defaultOrderFilterOperator(nextField.type),values:[]};
  if(isOrderFilterEmptyOperator(row.operator))applyRows([...rows,row]);
  else setRows([...rows,row]);
 };

 const clearAll=()=>{
  setRows([]);
  setLogic('and');
  config.onClear();
 };

 return <div className="wb-panel-shell">
  <header className="wb-panel-head">
   <strong className="wb-panel-title">设置筛选条件<span className="wb-help-icon" title="筛选条件会实时应用到当前列表"><CircleHelp size={14} aria-hidden="true"/></span></strong>
   {canClear&&<button type="button" className="wb-clear-danger" title={config.includesSearch?'清除搜索和筛选条件':'清除筛选条件'} onClick={clearAll}>清除</button>}
  </header>
  <div className="wb-panel-body">
   {scope&&<div className="wb-scope-block" role="group" aria-label="当前筛选范围">
    <p className="wb-scope-caption">同时满足以下范围{config.includesSearch?'（搜索词不计入筛选数量）':''}</p>
    {scope}
   </div>}
   {rows.length>1&&<div className="wb-logic-row">
    <span>{scope?'并符合以下':'符合以下'}</span>
    {config.allowOr?<button type="button" className="wb-logic-toggle" aria-label="切换筛选条件关系" onClick={()=>applyRows(rows,logic==='and'?'or':'and')}>{logic==='and'?'所有':'任一'}<ChevronDown size={12} aria-hidden="true"/></button>:<span>所有</span>}
    <span>条件</span>
   </div>}
   <div className="wb-condition-list">
    {rows.map((row,index)=>{
     const def=fields.find(item=>item.field===row.field);
     if(!def)return null;
     const needsValue=!isOrderFilterEmptyOperator(row.operator)&&def.type!=='image';
      return <div key={index} className={`wb-filter-row${needsValue?'':' is-unary'}${row.operator==='between'?' is-between':''}`}>
      <FieldPicker value={def.field} fields={fields} disabledFields={uniqueFields?rows.map(item=>item.field):undefined} ariaLabel={`第 ${index+1} 条筛选字段`} onChange={nextField=>{
       const nextDef=fields.find(item=>item.field===nextField);
       if(!nextDef||nextDef===def)return;
       const nextRow:OrderColumnFilter={field:nextDef.field,operator:nextDef.operators?.[0]??defaultOrderFilterOperator(nextDef.type),values:[]};
       applyRows(rows.map((item,idx)=>idx===index?nextRow:item));
      }}/>
      <OperatorPicker value={row.operator} type={def.type} operators={def.operators} ariaLabel={`第 ${index+1} 条筛选操作`} onChange={nextOp=>{
       const nextValues=isOrderFilterEmptyOperator(nextOp)?[]:nextOp==='between'?row.values.slice(0,2):row.operator==='between'?row.values.slice(nextOp==='onOrBefore'?1:0,nextOp==='onOrBefore'?2:1):row.values;
       applyRows(rows.map((item,idx)=>idx===index?{...item,operator:nextOp,values:nextValues}:item));
      }}/>
      {needsValue&&<div className="wb-value-cell"><FilterValueEditor def={def} operator={row.operator} values={row.values} options={config.options?optionsForField(def.field,config.options):undefined} followers={config.options?.followers} onChange={nextValues=>{
       applyRows(rows.map((item,idx)=>idx===index?{...item,values:nextValues}:item));
      }}/></div>}
      <button type="button" className="workbench-icon-button wb-remove-btn" aria-label={`删除第 ${index+1} 条筛选条件`} title="删除条件" onClick={()=>applyRows(rows.filter((_,idx)=>idx!==index))}><X size={14}/></button>
       {needsValue&&!orderFilterHasValue(row)&&<span className="wb-filter-pending">{row.operator==='between'?'请补全起止范围，条件尚未生效':'待填写，条件尚未生效'}</span>}
     </div>;
    })}
   </div>
   <button type="button" className="workbench-add" disabled={rows.length>=12||!nextField} onClick={addCondition}><Plus size={14}/>添加条件</button>
  </div>
 </div>;
}

function SortPanel({config}:{config:WorkbenchSortConfig}){
 const {fields:availableSorts,keys,onChange,hint,maxRules=3}=config;
 const ruleForKey=(key:string)=>availableSorts.find(rule=>rule.ascending===key||rule.descending===key);
 const replace=(index:number,value:string)=>onChange(keys.map((key,position)=>position===index?value:key));
 const move=(index:number,direction:-1|1)=>{
  const target=index+direction;
  if(target<0||target>=keys.length)return;
  const next=[...keys];
  [next[index],next[target]]=[next[target]!,next[index]!];
  onChange(next);
 };
 return <div className="wb-panel-shell">
  <header className="wb-panel-head">
   <strong className="wb-panel-title">设置排序条件<span className="wb-help-icon" title="越靠前的排序条件优先级越高"><CircleHelp size={14} aria-hidden="true"/></span></strong>
   {keys.length>0&&<button type="button" className="wb-clear-danger" onClick={()=>onChange([])}>清除</button>}
  </header>
  <div className="wb-panel-body">
   <p className="workbench-hint">{hint}</p>
   <div className="wb-condition-list">
    {keys.map((key,index)=>{
     const rule=ruleForKey(key);
     if(!rule)return null;
     const isAsc=key===rule.ascending;
     const disabledFields=keys.filter((_,idx)=>idx!==index).map(value=>ruleForKey(value)?.field).filter((value):value is string=>Boolean(value));
     return <div className="wb-sort-row" key={rule.field}>
      <span className="wb-sort-index">{index+1}</span>
      <FieldPicker value={rule.field} fields={availableSorts} disabledFields={disabledFields} ariaLabel={`第 ${index+1} 项排序字段`} onChange={field=>{
       const next=availableSorts.find(item=>item.field===field);
       if(next&&next!==rule)replace(index,next[next.defaultDirection]??next.descending);
      }}/>
      <div className="wb-sort-dir" role="group" aria-label={`第 ${index+1} 项排序方向`}>
       {rule.ascending&&<button type="button" aria-label={`升序（${rule.ascLabel}）`} aria-pressed={isAsc} title={`升序（${rule.ascLabel}）`} className={isAsc?'is-active':''} onClick={()=>replace(index,rule.ascending!)}><ArrowUp size={13} aria-hidden="true"/></button>}
       <button type="button" aria-label={`降序（${rule.descLabel}）`} aria-pressed={!isAsc} title={`降序（${rule.descLabel}）`} className={!isAsc?'is-active':''} onClick={()=>replace(index,rule.descending)}><ArrowDown size={13} aria-hidden="true"/></button>
      </div>
      <div className="wb-sort-actions">
       {maxRules>1&&<><button type="button" className="workbench-icon-button" aria-label={`将${rule.label}排序上移`} title="上移" disabled={index===0} onClick={()=>move(index,-1)}><MoveUp size={13}/></button>
       <button type="button" className="workbench-icon-button" aria-label={`将${rule.label}排序下移`} title="下移" disabled={index===keys.length-1} onClick={()=>move(index,1)}><MoveDown size={13}/></button></>}
       <button type="button" className="workbench-icon-button wb-remove-btn" aria-label={`移除${rule.label}排序`} title="删除排序" onClick={()=>onChange(keys.filter(value=>value!==key))}><X size={14}/></button>
      </div>
     </div>;
    })}
   </div>
   <button type="button" className="workbench-add" disabled={keys.length>=maxRules||keys.length>=availableSorts.length} onClick={()=>{
    const used=new Set(keys.map(value=>ruleForKey(value)?.field));
    const next=availableSorts.find(item=>!used.has(item.field));
    if(next)onChange([...keys,next[next.defaultDirection]??next.descending]);
   }}><Plus size={14}/>添加排序</button>
  </div>
 </div>;
}

export function WorkbenchConditions({filter,sort}:{filter:WorkbenchFilterConfig;sort:WorkbenchSortConfig}){
 const applied=filter.rows.filter(orderFilterHasValue).length+(filter.scopeCount??0);
 return <WorkbenchFilterSort filterCount={applied} sortCount={sort.keys.length} filterWidth={492} sortWidth={412} filter={<FiltersPanel config={filter}/>} sort={<SortPanel config={sort}/>}/>;
}

export function WorkbenchSearchCondition({search,onChange}:{search:string;onChange:(value:string)=>void}){
 return <div className="wb-scope-row">
  <span className="wb-scope-label">搜索</span>
  <span className="wb-scope-op">包含</span>
  <input className="wb-value-input" aria-label="搜索范围关键词" value={search} onChange={event=>onChange(event.target.value)}/>
  <button type="button" className="workbench-icon-button wb-remove-btn" aria-label="删除搜索条件" title="删除搜索条件" onClick={()=>onChange('')}><X size={14}/></button>
 </div>;
}

export function OrderFilterSort({controls}:{controls:OrderListControls}){
 const {search,status,filterLogic,legacyFilters:{contractType},update}=controls;
 const scopeCount=Number(status!=='全部')+Number(Boolean(contractType));
 return <WorkbenchConditions filter={{fields:orderFilterFieldsForRole(controls.supplier),rows:mergedFilters(controls),logic:filterLogic,allowOr:true,options:controls.options,
  onChange:(rows,logic)=>commitFilters(controls,rows,logic),onClear:()=>update({q:'',searchScope:'',status:'',filters:'',filterLogic:'',supplier:'',category:'',orderType:'',contractType:''}),scopeCount,
  includesSearch:Boolean(search),scope:(Boolean(search)||scopeCount>0)&&<>
   {search&&<WorkbenchSearchCondition search={search} onChange={q=>update({q})}/>}
   {status!=='全部'&&<div className="wb-scope-row">
    <span className="wb-scope-label">状态范围</span><span className="wb-scope-op">等于</span><span className="wb-scope-value">{status}</span>
    <button type="button" className="workbench-icon-button wb-remove-btn" aria-label="删除状态范围条件" title="删除状态范围条件" onClick={()=>update({status:''})}><X size={14}/></button>
   </div>}
   {contractType&&<div className="wb-scope-row">
    <span className="wb-scope-label">合同类型</span><span className="wb-scope-op">等于</span><span className="wb-scope-value">{contractType}</span>
    <button type="button" className="workbench-icon-button wb-remove-btn" aria-label="移除合同类型筛选" title="移除合同类型筛选" onClick={()=>update({contractType:''})}><X size={14}/></button>
   </div>}
  </>}} sort={{fields:orderSortsForRole(controls.supplier),keys:sortKeys(controls.sort),onChange:keys=>writeSort(controls,keys),hint:'先按采购批次分组，再依次按下列规则排列；默认按最近更新从新到旧。'}}/>;
}

export function OrderDisplayControls({scrollMode,onScrollModeChange,horizontalScrollbarPosition,onHorizontalScrollbarPositionChange,hasCustomRowHeights,onResetRowHeights}:{
 scrollMode:OrderScrollMode;onScrollModeChange:(value:OrderScrollMode)=>void;horizontalScrollbarPosition:OrderHorizontalScrollbarPosition;onHorizontalScrollbarPositionChange:(value:OrderHorizontalScrollbarPosition)=>void;hasCustomRowHeights:boolean;onResetRowHeights:()=>void;
}){
 const scrollChoices:Array<{value:OrderScrollMode;label:string}>=[{value:'page',label:'整页'},{value:'list',label:'列表'}];
 const {display,update}=useWorkbenchDisplay();
 const heights=[['auto','自动'],[56,'紧凑'],[80,'标准'],[104,'宽松']] as const;
 const hBarChoices:Array<{value:OrderHorizontalScrollbarPosition;label:string}>=[{value:'top',label:'顶部'},{value:'bottom',label:'底部'}];
 return <OrderWorkbenchPopover label="显示设置" align="right" width={276} icon={<SlidersHorizontal size={15} aria-hidden="true"/>}>
  <div className="wb-display-panel">
    <strong className="wb-display-scope">本账号的所有工作台共用</strong>
    <fieldset className="wb-display-group">
     <legend>默认行高</legend>
     <div className="wb-display-options wb-display-heights">
      {heights.map(([value,label])=><button key={value} type="button" aria-pressed={display.rowHeight===value} className={`wb-display-option${display.rowHeight===value?' is-selected':''}`} onClick={()=>update({rowHeight:value})}>{label}</button>)}
     </div>
     {hasCustomRowHeights&&<span className="wb-height-hint">手动调整过的行保留原高度</span>}
    </fieldset>
   <fieldset className="wb-display-group">
    <legend>滚动方式</legend>
    <div className="wb-display-options wb-display-options-2">
     {scrollChoices.map(choice=><button key={choice.value} type="button" aria-pressed={scrollMode===choice.value} className={`wb-display-option${scrollMode===choice.value?' is-selected':''}`} onClick={()=>onScrollModeChange(choice.value)}>{choice.label}</button>)}
    </div>
   </fieldset>
   {scrollMode==='page'&&<fieldset className="wb-display-group">
    <legend>横向滚动条位置</legend>
    <div className="wb-display-options wb-display-options-2">
     {hBarChoices.map(choice=><button key={choice.value} type="button" aria-pressed={horizontalScrollbarPosition===choice.value} className={`wb-display-option${horizontalScrollbarPosition===choice.value?' is-selected':''}`} onClick={()=>onHorizontalScrollbarPositionChange(choice.value)}>{choice.label}</button>)}
    </div>
   </fieldset>}
   {hasCustomRowHeights&&<button type="button" className="workbench-add" onClick={onResetRowHeights} title="只恢复当前列表手动调整的行高">恢复全部行默认高度</button>}
  </div>
 </OrderWorkbenchPopover>;
}

export function OrderHeaderMenu({id,label,controls}:{id:string;label:string;controls:OrderListControls}){
 const field=ORDER_FILTER_FIELD_BY_ID.get(id);
 const sorting=orderSortByField(id);
 const def=controls.supplier&&field?.internalOnly?undefined:field;
 const sortRule=controls.supplier&&sorting?.internalOnly?undefined:sorting;
 if(!def&&!sortRule)return null;

 const activeFilters=mergedFilters(controls);
 const existingFilter=activeFilters.find(item=>item.field===id);
 const keys=sortKeys(controls.sort);
 const activeSortKey=sortRule?keys.find(value=>orderSortField(value)?.field===sortRule.field):undefined;
 const isActive=Boolean(existingFilter||activeSortKey);
 const menuName=`${label}${def?'筛选':'排序'}`;

 const selectSort=(nextKey:string)=>{
  if(!sortRule)return;
  const next=activeSortKey
   ?keys.flatMap(current=>current===activeSortKey?(nextKey?[nextKey]:[]):[current])
   :(nextKey?[...keys.slice(0,2),nextKey]:keys);
  writeSort(controls,next);
 };

 return <OrderWorkbenchPopover label={menuName} triggerLabel={`打开${menuName}`} width={284} variant="header" active={isActive} icon={activeSortKey&&sortRule?(activeSortKey===sortRule.ascending?<ArrowUp size={13}/>:<ArrowDown size={13}/>):def?<Filter size={12}/>:<ArrowDownWideNarrow size={13}/>}>
  <OrderHeaderMenuBody label={label} def={def} controls={controls} existingFilter={existingFilter} activeFilters={activeFilters} sortWithoutColumn={activeSortKey?keys.filter(key=>key!==activeSortKey).join(','):undefined}>
   {sortRule&&<div className="wb-header-sort-group" role="group" aria-label={`${label}排序`}>
    <button type="button" aria-pressed={activeSortKey===sortRule.ascending} className={`wb-header-sort-btn${activeSortKey===sortRule.ascending?' is-active':''}`} onClick={()=>selectSort(activeSortKey===sortRule.ascending?'':sortRule.ascending)}><ArrowUp size={13}/>{sortRule.ascLabel}</button>
    <button type="button" aria-pressed={activeSortKey===sortRule.descending} className={`wb-header-sort-btn${activeSortKey===sortRule.descending?' is-active':''}`} onClick={()=>selectSort(activeSortKey===sortRule.descending?'':sortRule.descending)}><ArrowDown size={13}/>{sortRule.descLabel}</button>
   </div>}
  </OrderHeaderMenuBody>
 </OrderWorkbenchPopover>;
}

function OrderHeaderMenuBody({label,def,controls,existingFilter,activeFilters,sortWithoutColumn,children}:{
 label:string;def?:OrderFilterFieldDef;controls:OrderListControls;existingFilter?:OrderColumnFilter;
 activeFilters:OrderColumnFilter[];sortWithoutColumn?:string;children:ReactNode;
}){
 const defaultOperator=def?defaultOrderFilterOperator(def.type):'contains';
 const [draft,setDraft]=useState(()=>({operator:existingFilter?.operator??defaultOperator,values:existingFilter?.values??[]}));
 const {operator,values}=draft;
 const needsValue=def&&!isOrderFilterEmptyOperator(operator)&&def.type!=='image';

 const updateColumnFilter=(nextOperator:OrderFilterOperator,nextValues:string[])=>{
  if(!def)return;
  const candidate:OrderColumnFilter={field:def.field,operator:nextOperator,values:isOrderFilterEmptyOperator(nextOperator)?[]:nextValues};
  setDraft(candidate);
  const rest=activeFilters.filter(item=>item.field!==def.field);
  if(orderFilterHasValue(candidate))commitFilters(controls,[...rest,candidate]);
  else if(existingFilter)commitFilters(controls,rest);
 };

 return <div className="wb-header-menu-body">
   <div className="workbench-popover-heading">
    <strong>{label}</strong>
    {(existingFilter||sortWithoutColumn!==undefined)&&<button type="button" className="wb-clear-danger" onClick={()=>{
     setDraft({operator:defaultOperator,values:[]});
     if(existingFilter)commitFilters(controls,activeFilters.filter(item=>item.field!==existingFilter.field),controls.filterLogic,sortWithoutColumn);
     else if(sortWithoutColumn!==undefined)controls.update({sort:sortWithoutColumn});
    }}>清除</button>}
   </div>
   {children}
   {def&&<div className="wb-header-filter-stack">
    <OperatorPicker value={operator} type={def.type} ariaLabel={`${label}筛选方式`} onChange={nextOp=>updateColumnFilter(nextOp,values)}/>
    {needsValue&&<FilterValueEditor def={def} operator={operator} values={values} options={optionsForField(def.field,controls.options)} followers={controls.options.followers} onChange={nextValues=>updateColumnFilter(operator,nextValues)}/>}
    {needsValue&&!orderFilterHasValue({field:def.field,operator,values})&&<span className="wb-filter-pending">{operator==='between'?'请补全起止范围，条件尚未生效':'待填写，条件尚未生效'}</span>}
   </div>}
 </div>;
}

export function OrderSearchScopePicker({value,options,onChange}:{
 value:OrderSearchScope;options:readonly OrderSearchScopeOption[];onChange:(value:OrderSearchScope)=>void;
}){
 const [open,setOpen]=useState(false);
 const triggerRef=useRef<HTMLButtonElement>(null);
 const current=options.find(item=>item.value===value)??options[0];
 return <div className="wb-scope-picker">
  <button
   ref={triggerRef}
   type="button"
   role="combobox"
   aria-haspopup="listbox"
   aria-expanded={open}
   aria-label="搜索范围"
   title="选择搜索范围"
   data-value={value}
   className={`wb-scope-trigger${open?' is-open':''}${value!=='all'?' is-filtered':''}`}
   onClick={()=>setOpen(currentOpen=>!currentOpen)}
   onKeyDown={event=>{
    if(event.nativeEvent.isComposing)return;
    if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();setOpen(true);}
   }}
  >
   <span className="wb-scope-trigger-label">{current?.label??'全部'}</span>
   <ChevronDown size={13} className={`wb-picker-caret${open?' is-open':''}`} aria-hidden="true"/>
  </button>
  {open&&<WorkbenchSubPopover anchorRef={triggerRef} label="搜索范围" width={156} maxHeight={300} onClose={()=>setOpen(false)}>
   <div className="wb-sub-list">
    {options.map(option=>{
     const selected=option.value===value;
     return <button
      key={option.value}
      type="button"
      role="option"
      aria-selected={selected}
      className={`wb-sub-option wb-sub-option-brand${selected?' is-selected':''}`}
      onClick={()=>{onChange(option.value);setOpen(false);triggerRef.current?.focus({preventScroll:true});}}
     >
      <span className="wb-sub-option-text">{option.label}</span>
      {selected&&<Check size={14} className="wb-sub-check-brand" aria-hidden="true"/>}
     </button>;
    })}
   </div>
  </WorkbenchSubPopover>}
 </div>;
}

export {ORDER_FILTER_FIELDS};
