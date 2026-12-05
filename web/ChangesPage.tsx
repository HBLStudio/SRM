import {Link} from 'react-router-dom';
import {ArrowClockwise,WarningCircle} from '@phosphor-icons/react';
import {changeStatusLabel,qty,time,type ChangeRecord} from './api';
import {Badge,Empty,ErrorBox,Loading,PageHead,useResource} from './common';
import {useAuth} from './App';
import {listPath,normalizePage,Pagination,type ListResponse,useListQuery,usePagedResource} from './pagination';
import {WorkbenchSearch} from './ListWorkbench';
import {RecordWorkbenchConditions,recordFilter,recordTimeSort} from './RecordWorkbenchConditions';
import {RecordWorkbench,type RecordColumn} from './RecordWorkbench';
import {workbenchOrderLink} from './WorkbenchMenu';

const FILTERS=['全部','待处理','暂停生产中','待恢复生产','已生效','未达成一致'] as const;

export function ChangesPage(){
 const {user}=useAuth();
 const supplier=user.role==='supplier';
 const list=useListQuery();
 const {params,setParams,q:search,page,update}=list;
 const filter=params.get('status')??'全部';
 const sort=params.get('sort')??'';
 const path=listPath('/changes',page,search,{status:filter==='全部'?'':filter,sort});
 const r=usePagedResource<ChangeRecord>(path,page,list.setPage);
 const pending=useResource<ListResponse<ChangeRecord>>(listPath('/changes',1,'',{status:'待处理'},1));
 const paused=useResource<ListResponse<ChangeRecord>>(listPath('/changes',1,'',{status:'暂停生产中'},1));
 const pendingCount=pending.data?normalizePage(pending.data).total:null;
 const pauseCount=paused.data?normalizePage(paused.data).total:null;
 const visible=r.items;
 const reload=()=>{r.reload();pending.reload();paused.reload();};
 const hasConditions=!!search||filter!=='全部';
 const statusText=r.data?`共 ${r.total} 条${hasConditions?'符合条件的记录':''} · 待处理 ${pendingCount??'—'} 条${pauseCount?` · 暂停生产 ${pauseCount} 条`:''}`:'共 — 条';
 const fields:RecordColumn<ChangeRecord>[]=[
  {id:'sku',label:'SKU',width:120,render:record=>record.sku||'待核对产品'},
  {id:'kind',label:'协商类型',type:'select',width:112,render:record=><Badge tone={record.kind==='cancel'?'amber':'accent'}>{record.kind==='cancel'?'取消协商':'订单变更'}</Badge>},
  {id:'status',label:'协商状态',type:'select',width:150,render:record=><Badge tone={record.status==='pending'&&record.kind==='cancel'?'danger':record.status==='pending'||record.status==='resuming'?'amber':record.status==='rejected'?'neutral':'green'}>{changeStatusLabel(record)}</Badge>},
  ...(!supplier?[{id:'supplier',label:'供应商',type:'text' as const,render:(record:ChangeRecord)=>record.supplierName}]:[]),
  {id:'buyer',label:'采购负责人',type:'person',width:120,render:record=>record.buyerName},
  {id:'reason',label:'协商原因',width:230,render:record=>record.reason},
  {id:'proposal',label:'变更内容',width:290,render:record=>record.kind==='cancel'?(record.proposed?.cancelQuantity!==undefined?`最终取消 ${qty(record.proposed.cancelQuantity)} ${record.unit} · 继续待交 ${qty(record.proposed.continueQuantity)} ${record.unit}`:`最终取消数量尚未填写，应交总量 ${qty(record.effectiveQuantity)} ${record.unit} 保持不变`):<><span>应交总量 {qty(record.before?.quantity)} → {qty(record.proposed?.quantity)} {record.unit}</span><small className="table-sub">最晚交期 {record.before?.dueDate||'未填写'} → {record.proposed?.dueDate||'未填写'}</small></>},
  {id:'actor',label:'提出人',type:'person',width:116,render:record=>record.actorName},
  {id:'createdAt',label:'提出时间',type:'date',width:128,render:record=>time(record.createdAt)},
  {id:'progress',label:'协商进度',type:'progress',width:230,render:record=><><div>采购通知 {time(record.notifiedAt)}</div><div>供应商收悉 {time(record.receivedAt)}</div>{record.resolvedAt&&<div>协商结论 {time(record.resolvedAt)}</div>}{(record.status==='resuming'||record.status==='resumed')&&<><div>恢复通知 {time(record.resumeNotifiedAt)}</div><div>确认恢复 {time(record.resumeReceivedAt)}</div></>}</>},
 ];
 return <>
  <PageHead title="变更记录" status={<span className="page-status">{r.error?'读取失败 · 已保留内容 · ':''}{statusText}</span>} action={<button className="button" onClick={reload}><ArrowClockwise/>刷新</button>}/>
  {pauseCount!==null&&pauseCount>0&&<div className="alert warning"><WarningCircle size={22}/><span>当前有 {pauseCount} 笔取消协商正处于暂停生产阶段，请及时跟进通知确认与最终数量核对。</span></div>}
  {r.error&&r.data&&<div className="list-error"><ErrorBox message={`${r.error}；下方保留了上次成功读取的变更记录。`} requestId={r.errorRequestId} retry={r.reload}/></div>}
  <RecordWorkbench name="changes" caption="变更记录明细表" rows={visible} rowKey={record=>record.id} rowLabel={record=>record.orderNumber||record.sku} offset={(r.page-1)*r.pageSize} queryKey={path}
   fixed={{id:'orderNumber',label:'采购单号',width:146,render:record=><Link className="inline-link" to={`/orders/${record.orderId}`}>{record.orderNumber||'未填写'}</Link>}} fields={fields}
   rowMenu={record=>{const urgent=record.status==='pending'||record.status==='resuming';return [workbenchOrderLink(`/orders/${record.orderId}${supplier&&urgent?'#supplier-replies':''}`,urgent?'前往处理':'查看订单')];}}
   overview={<div className="filters" role="group" aria-label="变更状态筛选">{FILTERS.map(status=><button key={status} aria-label={status} aria-pressed={filter===status} className={filter===status?'selected':''} onClick={()=>update({status:status==='全部'?'':status})}>{status}{(status==='待处理'||status==='暂停生产中')&&<strong className="filter-count">{(status==='待处理'?pendingCount:pauseCount)??'—'}</strong>}</button>)}</div>}
   filters={<RecordWorkbenchConditions search={search} onSearch={q=>update({q})}
    filter={{fields:[{field:'status',label:'协商状态',type:'select',operators:['equals'],staticOptions:FILTERS.slice(1),singleValue:true}],rows:[recordFilter('status',filter==='全部'?'':filter)],onChange:rows=>update({status:rows[0]?.values[0]??''}),onClear:()=>update({q:'',status:''})}}
    sort={{fields:[recordTimeSort('createdAt','提出时间','created_asc','created_desc')],value:sort,onChange:value=>update({sort:value}),hint:'默认待处理记录优先，同组按提出时间从新到旧。'}}/>}
   search={<WorkbenchSearch input={{'aria-label':'搜索变更记录',...list.inputProps,placeholder:supplier?'搜索订单号、SKU、原因':'搜索订单号、SKU、供应商、原因'}} clear={list.search?list.clearSearch:undefined}/>}
   empty={r.loading&&!r.data?<Loading/>:r.error&&!r.data?<ErrorBox message={r.error} requestId={r.errorRequestId} retry={r.reload}/>:<Empty>{hasConditions?<><span>没有符合条件的变更或取消记录</span><span className="empty-action"><button className="button" onClick={()=>setParams({})}>清空筛选条件</button></span></>:'暂无订单变更或取消记录。'}</Empty>}
   footer={r.data&&<Pagination total={r.total} page={r.page} pageSize={r.pageSize} pageCount={r.pageCount} count={visible.length} label="变更记录分页" onPage={list.setPage} loading={r.loading}/>}/>
 </>;
}
