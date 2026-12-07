import {Link} from 'react-router-dom';
import {ArrowClockwise} from '@phosphor-icons/react';
import {auditSummary,time,type AuditEntry} from './api';
import {PageHead,Loading,ErrorBox,Empty,Badge} from './common';
import {listPath,Pagination,useListQuery,usePagedResource} from './pagination';
import {WorkbenchSearch} from './ListWorkbench';
import {RecordWorkbench,type RecordColumn} from './RecordWorkbench';
import {RecordWorkbenchConditions,recordFilter,recordTimeSort} from './RecordWorkbenchConditions';
import {workbenchOrderLink} from './WorkbenchMenu';

type Receipt={event_id:string;order_id:string|null;display_no:string|null;seq:number;result:string;receipt_id:string;received_at:string;business_status:string};
const receiptFields:RecordColumn<Receipt>[]=[
 {id:'status',label:'接收时状态',type:'select',width:172,render:event=><Badge tone={event.business_status==='待业务核对'?'amber':'green'}>{event.business_status}（接收时）</Badge>},
 {id:'seq',label:'同步次数',type:'number',width:108,render:event=>`第 ${event.seq} 次同步`},
 {id:'result',label:'接收结果',type:'select',width:142,render:event=>event.result},
 {id:'receipt',label:'接收凭证',width:306,render:event=><span className="mono">{event.receipt_id}</span>},
 {id:'received',label:'接收时间',type:'date',width:146,render:event=>time(event.received_at)},
];
const auditFields:RecordColumn<AuditEntry>[]=[
 {id:'actor',label:'操作人',type:'person',width:132,render:entry=>entry.actor_name??'系统接收'},
 {id:'orderNumber',label:'采购单号',width:150,render:entry=>entry.order_id?<Link className="inline-link" to={`/orders/${entry.order_id}`}>{entry.order_number||'查看订单'}</Link>:entry.order_number||'—'},
 {id:'supplier',label:'供应商',width:154,render:entry=>entry.supplier_name||'—'},
 {id:'detail',label:'操作说明',width:290,render:entry=>auditSummary(entry)||'—'},
 {id:'created',label:'操作时间',type:'date',width:146,render:entry=>time(entry.created_at)},
];

export function RecordsPage({defaultTab='integration'}:{defaultTab?:'integration'|'audit'}){
 const list=useListQuery(defaultTab);
 const {params,setParams,q:search,page,update}=list;
 const tabParam=params.get('tab');
 const tab=tabParam==='audit'||tabParam==='integration'?tabParam:defaultTab;
 const status=params.get('status')??'',action=params.get('action')??'',sort=params.get('sort')??'';
 const integrationPath=tab==='integration'?listPath('/integration-events',page,search,{status,sort}):null;
 const auditPath=tab==='audit'?listPath('/admin/audit',page,search,{action,sort}):null;
 const integration=usePagedResource<Receipt>(integrationPath,page,list.setPage);
 const audit=usePagedResource<AuditEntry>(auditPath,page,list.setPage);
 const active=tab==='integration'?integration:audit;
 const label=tab==='integration'?'尚达 PCM 推送接入':'操作日志';
 const count=active.data?`共 ${active.total} 条 · 当前载入 ${active.items.length} 条`:undefined;
 const switchTab=(next:'integration'|'audit')=>setParams({tab:next});
 const overview=<div className="filters" role="tablist" aria-label="系统记录类型">
  <button role="tab" aria-selected={tab==='integration'} className={tab==='integration'?'selected':''} onClick={()=>switchTab('integration')}>尚达 PCM 推送接入</button>
  <button role="tab" aria-selected={tab==='audit'} className={tab==='audit'?'selected':''} onClick={()=>switchTab('audit')}>操作日志</button>
 </div>;
 const searchBox=<WorkbenchSearch input={{'aria-label':tab==='integration'?'搜索接入记录':'搜索操作日志',...list.inputProps,placeholder:tab==='integration'?'搜索单号、凭证、状态':'搜索动作、操作人、订单号、供应商'}} clear={list.search?list.clearSearch:undefined}/>;
 const hasConditions=Boolean(search||(tab==='integration'?status:action));
 const empty=active.loading&&!active.data?<Loading/>:active.error&&!active.data?<ErrorBox message={active.error} requestId={active.errorRequestId} retry={active.reload}/>:<Empty>{tab==='integration'?(hasConditions?'没有符合条件的推送记录。':'暂无推送记录。'):(hasConditions?'没有符合条件的操作记录。':'暂无操作记录。')}</Empty>;
 const filters=<RecordWorkbenchConditions search={search} onSearch={q=>update({q})}
  filter={tab==='integration'?{fields:[{field:'status',label:'接收时状态',type:'select',operators:['equals'],staticOptions:['待业务核对','已接收'],singleValue:true}],rows:[recordFilter('status',status)],onChange:rows=>update({status:rows[0]?.values[0]??''}),onClear:()=>update({q:'',status:''})}
   :{fields:[{field:'action',label:'操作事项',type:'text',operators:['contains']}],rows:[recordFilter('action',action,'contains')],onChange:rows=>update({action:rows[0]?.values[0]??''}),onClear:()=>update({q:'',action:''})}}
  sort={{fields:tab==='integration'?[recordTimeSort('received','接收时间','received_asc','received_desc')]:[recordTimeSort('created','操作时间','created_asc','created_desc')],value:sort,onChange:value=>update({sort:value}),hint:tab==='integration'?'默认按接收时间从新到旧。':'默认最新写入的记录在前。'}}/>;
 const common={label,tabPanel:true,overview,filters,search:searchBox,empty,offset:(active.page-1)*active.pageSize,queryKey:integrationPath??auditPath??'',footer:active.data&&<Pagination total={active.total} page={active.page} pageSize={active.pageSize} pageCount={active.pageCount} count={active.items.length} label="系统记录分页" onPage={list.setPage} loading={active.loading}/>};

 return <>
  <PageHead title="系统记录" status={count?<span className="page-status">{active.error?'读取失败 · 已保留内容 · ':active.loading?'正在刷新 · ':''}{count}</span>:undefined} action={<button className="button" onClick={active.reload}><ArrowClockwise/>刷新</button>}/>
  {active.error&&active.data&&<div className="list-error"><ErrorBox message={`${active.error}，已保留上次成功读取的记录。`} requestId={active.errorRequestId} retry={active.reload}/></div>}
  {tab==='integration'?<RecordWorkbench key="integration" {...common} name="integration" caption="采购推送接入回执" rows={integration.items} rowKey={event=>event.event_id} rowLabel={event=>event.display_no??'接入记录'}
   fixed={{id:'number',label:'来源单号',type:'text',width:174,render:event=><h2>{event.order_id?<Link className="inline-link" to={`/orders/${event.order_id}`}>{event.display_no??'待建立订单'}</Link>:(event.display_no??'待建立订单')}</h2>}} fields={receiptFields}
   rowMenu={event=>event.order_id?[workbenchOrderLink(`/orders/${event.order_id}`)]:[]}/>:<RecordWorkbench key="audit" {...common} name="audit" caption="系统操作日志" rows={audit.items} rowKey={entry=>String(entry.id)} rowLabel={entry=>entry.action} rowClass={()=>'audit-entry'}
   fixed={{id:'action',label:'操作事项',width:178,render:entry=>entry.action}} fields={auditFields} rowMenu={entry=>entry.order_id?[workbenchOrderLink(`/orders/${entry.order_id}`)]:[]}/>}
 </>;
}
