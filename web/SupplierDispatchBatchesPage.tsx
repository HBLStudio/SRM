import {useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {DeliveryProgressModal} from './DeliveryProgressModal';
import {ChangePanel} from './ChangePanel';
import {Download, Eye, FileSpreadsheet, ShieldAlert} from 'lucide-react';
import {api,qty,type DispatchBatch,type DispatchBatchDetail,type Order,type Detail} from './api';
import {dispatchDay,needsDispatchName,resolveDispatchNames} from '../shared/dispatch-file';
import {useAuth} from './App';
import {Empty,ErrorBox,Feedback,Loading,Modal,invalidateResource,useResource} from './common';
import {WorkbenchChoices,WorkbenchSearch} from './ListWorkbench';
import {Pagination,listPath,useListQuery,usePagedResource} from './pagination';
import {PersonBadge} from './PersonBadge';
import {RecordWorkbench,type RecordColumn} from './RecordWorkbench';
import {RecordWorkbenchConditions,recordFilter,recordTimeSort} from './RecordWorkbenchConditions';
import {SelectTag} from './SelectTag';
import {BusinessTime,formatDateTime} from './BusinessTime';
import type {OrderColumnFilter} from '../shared/order-workbench';
import {ShortageCloseModal} from './ShipmentExceptionsPanel';

const PAGE_SIZES=[10,50,100,500] as const;

async function downloadName(row:DispatchBatch){
 if(!needsDispatchName(row))return row.fileName;
 const day=dispatchDay(row.dispatchedAt);
 const daily:DispatchBatch[]=[];
 for(let page=1;;page++){
  const result=await api<{items:DispatchBatch[];total:number}>(listPath('/dispatch-batches',page,'',{dispatchedFrom:day,dispatchedTo:day},200));
  daily.push(...result.items);
  if(!result.items.length||daily.length>=result.total)break;
 }
 const name=resolveDispatchNames(daily).get(row.id);
 if(!name)throw new Error('无法核对附件编号');
 return name;
}


export function SupplierDispatchBatchesPage(){
 const {user}=useAuth();
 const list=useListQuery('dispatch-batches');
 const {params,setParams,q:search,page,update}=list;
 const reply=params.get('reply');
 const locatedOrder=params.get('order')??'';
 const pageSize=PAGE_SIZES.find(s=>String(s)===params.get('pageSize'))??PAGE_SIZES[0];
 const orderStatus=params.get('orderStatus')??'';
 const supplierFilter=params.get('supplier')??'';
 const requestedDownload=params.get('download');
 const download=requestedDownload==='已下载'||requestedDownload==='未下载'?requestedDownload:'';
 const dispatchedFrom=params.get('dispatchedFrom')??'';
 const dispatchedTo=params.get('dispatchedTo')??'';
 const sort=params.get('sort')??'dispatched_desc';
 const [detailBatchId,setDetailBatchId]=useState<string|null>(null);
 const [shortageBatch,setShortageBatch]=useState<DispatchBatch|null>(null);
 const shortageAction=(batch:DispatchBatch)=>({label:'申请短缺结单',icon:<ShieldAlert size={16}/>,run:()=>{setNotice('');setShortageBatch(batch);}});
 const [notice,setNotice]=useState('');

 const queryExtra={
  order:locatedOrder,
  orderStatus,
  supplier:supplierFilter,
  download,
  dispatchedFrom,
  dispatchedTo,
  sort
 };
 const hasConditions=!!locatedOrder||!!search||!!orderStatus||!!supplierFilter||!!download||!!dispatchedFrom||!!dispatchedTo;
 const path=listPath('/dispatch-batches',page,search,queryExtra,pageSize);
 const r=usePagedResource<DispatchBatch>(path,page,list.setPage,pageSize);
 const filterOptions=(r.data as {filterOptions?:{suppliers:string[];categories:string[]}}|null)?.filterOptions;
 const supplierNames=filterOptions?.suppliers??[];
 const rows=r.items;
 const completeList=!download&&r.data&&rows.length===r.total;
 const countPath=completeList||!r.data?null:listPath('/dispatch-batches',1,search,{order:locatedOrder,orderStatus,supplier:supplierFilter,dispatchedFrom,dispatchedTo,download:download?'':'已下载'},1);
 const counts=useResource<{total:number}>(countPath,{cache:false});
 const otherTotal=counts.error||counts.loading?undefined:counts.data?.total;
 const currentTotal=r.data?r.total:undefined;
 const all=download?otherTotal:currentTotal;
 const known=completeList?rows.filter(row=>row.downloadedAt).length:download?currentTotal:otherTotal;
 const remaining=all!=null&&known!=null&&known<=all?all-known:undefined;
 function refresh(){
  r.reload();
  counts.reload();
 }
 const activeDownloads=useRef(new Set<string>());
 const [downloads,setDownloads]=useState<Record<string,'busy'|'failed'|'done'>>({});
 async function saveFile(row:DispatchBatch){
  if(activeDownloads.current.has(row.id))return;
  activeDownloads.current.add(row.id);
  setDownloads(current=>({...current,[row.id]:'busy'}));
  try{
   const name=await downloadName(row);
   const response=await fetch(row.downloadUrl,{cache:'no-store'});
   if(!response.ok||!response.headers.get('Content-Type')?.includes('spreadsheetml'))throw new Error();
   const link=document.createElement('a');
   link.href=URL.createObjectURL(await response.blob());
   link.download=name;
   link.click();
   setTimeout(()=>URL.revokeObjectURL(link.href),60000);
   setDownloads(current=>({...current,[row.id]:'done'}));
   refresh();
  }catch{setDownloads(current=>({...current,[row.id]:'failed'}));}
  finally{activeDownloads.current.delete(row.id);}
 }

 const dateFilter:OrderColumnFilter|null=dispatchedFrom&&dispatchedTo
  ?{field:'dispatchedAt',operator:'between',values:[dispatchedFrom,dispatchedTo]}
  :dispatchedFrom?recordFilter('dispatchedAt',dispatchedFrom,'onOrAfter')
  :recordFilter('dispatchedAt',dispatchedTo,'onOrBefore');

 const fields:RecordColumn<DispatchBatch>[]=[
  {
   id:'supplierName',
   label:'供应商',
   width:184,
   type:'select',
   render:row=><span title={row.supplierName}>{row.supplierName}</span>
  },
  {
   id:'dispatchedAt',
   label:'下发时间',
   type:'date',
   width:176,
   minWidth:176,
   copyValue:row=>formatDateTime(row.dispatchedAt),
   render:row=><BusinessTime value={row.dispatchedAt}/>
  },
  {
   id:'attachment',
   label:'附件',
   width:80,
   render:row=>(
    <a
     href={row.downloadUrl}
     download={needsDispatchName(row)?true:row.fileName}
     className="dispatch-excel-attachment"
     aria-busy={downloads[row.id]==='busy'}
     aria-disabled={downloads[row.id]==='busy'}
     title={needsDispatchName(row)?'下载附件 Excel':row.fileName}
     aria-label={`下载 ${needsDispatchName(row)?row.purchaseNos.join('、'):row.fileName}`}
     onClick={event=>{event.preventDefault();event.stopPropagation();void saveFile(row);}}
    >
     {downloads[row.id]==='busy'?<span role="status">下载中</span>:<FileSpreadsheet size={18} className="dispatch-excel-icon" aria-hidden="true"/>}
    </a>
   )
  },
  {id:'download',label:'下载状态',type:'select',width:146,render:row=><span title={row.downloadedAt?`首次下载时间：${formatDateTime(row.downloadedAt)}`:undefined}><SelectTag value={row.downloadedAt?'已下载':'未下载'}/></span>},
  {
   id:'actorName',
   label:'下发人',
   type:'person',
   width:126,
   render:row=><PersonBadge name={row.actorName} avatarUrl={row.actorAvatarUrl} size="xs" fallback="—"/>
  }
 ];

 return <>
  <h1 className="visually-hidden">我的订单</h1>
  {!detailBatchId&&rows.filter(row=>downloads[row.id]==='failed').map(row=><div key={row.id} className="alert warning" role="alert">
   <span>{row.purchaseNos.join('、')} · {formatDateTime(row.dispatchedAt)} 附件下载失败。</span>
   <button type="button" className="text-button" onClick={()=>void saveFile(row)}>重试下载</button>
  </div>)}
  {notice&&<Feedback success={notice}/>}
  {r.error&&r.data&&<div className="list-error"><ErrorBox message={`${r.error}；下方保留了上次成功读取的订单。`} requestId={r.errorRequestId} retry={refresh}/></div>}
  {!r.error&&counts.error&&<div className="list-error"><ErrorBox message="部分下载状态数量暂未取得" requestId={counts.errorRequestId} retry={refresh}/></div>}
  <RecordWorkbench
   fitViewport
   name="supplier-dispatch-batches"
   caption="供应商采购订单"
   tableClass="dispatch-batch-table"
   rows={rows}
   offset={(r.page-1)*r.pageSize}
   queryKey={path}
   rowKey={row=>row.id}
   rowLabel={row=>`${row.purchaseNos.join('、')} · ${formatDateTime(row.dispatchedAt)} · ${row.supplierName}`}
   fixed={{
    id:'purchaseNo',
    label:'采购单号',
    width:176,
    copyValue:row=>row.purchaseNos.join('、'),
    render:row=><><button type="button" className="inline-link mono" onClick={()=>setDetailBatchId(row.id)}>{row.purchaseNos.join('、')||'查看订单'}</button>
     <time className="dispatch-mobile-time" dateTime={row.dispatchedAt} data-time={formatDateTime(row.dispatchedAt)} aria-label={`下发时间 ${formatDateTime(row.dispatchedAt)}`}/>
     {!!row.urgentCount&&<strong className="late"> 加急 {row.urgentCount} 款</strong>}
     {!!row.pendingChanges&&<Link className="inline-link table-sub" to={{pathname:'/changes',search:'?'+new URLSearchParams({status:'待确认',file:row.id})}}>有待确认变更</Link>}</>
   }}
   fields={fields}
   rowMenu={row=>[
    {
     label:'下载附件 Excel',
     disabled:downloads[row.id]==='busy',
     icon:<Download size={16}/>,
     tone:'accent',
     run:()=>void saveFile(row)
    },
    {
     label:'查看包含订单',
     icon:<Eye size={16}/>,
     run:()=>setDetailBatchId(row.id)
    },
    shortageAction(row)
   ]}
   overview={<><WorkbenchChoices label="下载状态筛选" value={download} onChange={value=>update({download:value,order:''})} options={[
    {value:'',label:'全部',count:all},
    {value:'未下载',label:'未下载',count:download==='未下载'?known:remaining},
    {value:'已下载',label:'已下载',count:download==='未下载'?remaining:known}
   ]}/>{locatedOrder&&<button type="button" className="text-button" onClick={()=>update({order:''})}>本款关联批次 · 查看全部</button>}</>}
   filters={<RecordWorkbenchConditions
    search={search}
    onSearch={q=>update({q})}
    filter={{
     fields:[
      {field:'orderStatus',label:'订单状态',type:'select',operators:['equals'],staticOptions:['待发货','已完结'],singleValue:true},
      {field:'dispatchedAt',label:'下发日期',type:'date',operators:['between','onOrAfter','onOrBefore']},
      {field:'download',label:'下载状态',type:'select',operators:['equals'],staticOptions:['未下载','已下载'],singleValue:true},
      ...(user.allSuppliers?[{field:'supplier',label:'供应商',type:'select' as const,operators:['equals' as const],staticOptions:supplierNames,singleValue:true}]:[])
     ],
     rows:[
      recordFilter('orderStatus',orderStatus),
      dateFilter,
      recordFilter('download',download),
      user.allSuppliers?recordFilter('supplier',supplierFilter):null
     ],
     onClear:()=>update({q:'',orderStatus:'',supplier:'',download:'',dispatchedFrom:'',dispatchedTo:''}),
     onChange:nextRows=>{
      const date=nextRows.find(row=>row.field==='dispatchedAt');
      const lower=date?.operator==='onOrBefore'?'':date?.values[0]??'';
      const upper=date?.operator==='between'?date.values[1]??'':date?.operator==='onOrBefore'?date.values[0]??'':'';
      update({
       orderStatus:nextRows.find(row=>row.field==='orderStatus')?.values[0]??'',
       supplier:nextRows.find(row=>row.field==='supplier')?.values[0]??'',
       download:nextRows.find(row=>row.field==='download')?.values[0]??'',
       dispatchedFrom:lower,
       dispatchedTo:upper
      });
     }
    }}
    sort={{
     fields:[
      recordTimeSort('dispatchedAt','下发时间','dispatched_asc','dispatched_desc'),
      recordTimeSort('downloadedAt','首次下载时间','download_asc','download_desc'),
      {field:'orderStatus',label:'订单状态',type:'select',ascending:'status_asc',descending:'status_desc',ascLabel:'已完结优先',descLabel:'待发货优先',defaultDirection:'descending'}
     ],
     value:params.get('sort')??'',
     onChange:value=>update({sort:value}),
     hint:'默认按下发时间从新到旧排序。'
    }}
   />}
   search={<WorkbenchSearch applied={list.q} matchFields={['purchaseNo','supplierName','actorName']} input={{'aria-label':'搜索采购订单',...list.inputProps,placeholder:'搜索采购单号、SKU、供应商'}} clear={list.search?list.clearSearch:undefined}/>}
   empty={r.loading&&!r.data?<Loading/>:r.error&&!r.data?<ErrorBox message={r.error} requestId={r.errorRequestId} retry={r.reload}/>:<Empty>{hasConditions?<button type="button" className="button" onClick={()=>setParams({})}>没有符合条件的订单，清空筛选</button>:'暂无采购订单'}</Empty>}
   footer={r.data&&<Pagination total={r.total} page={r.page} pageSize={r.pageSize} pageCount={r.pageCount} count={rows.length} label="订单分页" onPage={list.setPage} loading={r.loading} unit="份" sizeControl={{value:pageSize,options:PAGE_SIZES,onChange:size=>update({pageSize:String(size)})}}/>}
  />
  {detailBatchId&&<DispatchBatchOrdersModal batchId={detailBatchId} batch={rows.find(row=>row.id===detailBatchId)} downloadState={downloads[detailBatchId]} saveFile={saveFile} onClose={()=>setDetailBatchId(null)}/>}
  {shortageBatch&&<ShortageCloseModal batchId={shortageBatch.id} onClose={()=>setShortageBatch(null)} onSubmitted={message=>{setShortageBatch(null);setNotice(message);}}/>}
  {reply&&<PendingReply key={reply} orderId={reply} onClose={()=>setParams(previous=>{const next=new URLSearchParams(previous);next.delete('reply');return next;},{replace:true})}/>}
 </>;
}

function PendingReply({orderId,onClose}:{orderId:string;onClose:()=>void}){
 const valid=/^[a-zA-Z0-9_-]+$/.test(orderId);
 const res=useResource<Detail>(valid?`/orders/${orderId}`:null,{cache:false});
 const order=res.data;
 const pending=order?.changes?.find(change=>change.status==='pending'||(change.status==='resuming'&&change.resumeNotifiedAt));
 return <Modal title={order?`待办回复 · ${order.purchaseNo||order.number} · ${order.sku}`:'待办回复'} onClose={onClose}>
  {!valid?<p role="alert">无法识别待办，请从通知中心重新打开。</p>:res.error?<ErrorBox message={res.error} retry={res.reload}/>:res.loading?<Loading/>:order&&pending?
   <ChangePanel change={pending} order={order} replyTarget reload={onClose}/>:<p>本款暂无需要回复的事项。</p>}
 </Modal>;
}

function DispatchBatchOrdersModal({batchId,batch,onClose,saveFile,downloadState}:{batchId:string;batch?:DispatchBatch;onClose:()=>void;saveFile:(row:DispatchBatch)=>void;downloadState?:string}){
 const res=useResource<DispatchBatchDetail>(`/dispatch-batches/${encodeURIComponent(batchId)}`,{cache:false});
 const detail=res.data;
 const [progressOrder,setProgressOrder]=useState<Order|null>(null);
 const [saved,setSaved]=useState('');
 return <Modal
  title={detail?`订单明细 · ${detail.purchaseNos.join('、')}`:'订单明细'}
  onClose={onClose}
  position="center"
  className="order-import-modal dispatch-detail-modal"
  footer={detail?<>{downloadState==='failed'&&<p className="late" role="alert">附件下载失败，请重试。</p>}<div className="panel-actions">
   <button disabled={downloadState==='busy'} onClick={()=>saveFile(detail)} className="button primary"><Download size={16}/>{downloadState==='busy'?'下载中…':downloadState==='failed'?'重试下载':'下载 Excel'}</button>
   <button type="button" className="button" onClick={onClose}>关闭</button>
  </div></>:<button type="button" className="button" onClick={onClose}>关闭</button>}
 >
  {res.loading?<Loading/>:res.error?<ErrorBox message={res.error} requestId={res.errorRequestId} retry={res.reload}/>:detail&&<div className="form-stack">
   {saved&&<Feedback success={saved}/>}
   <div className="inset" style={{display:'flex',flexWrap:'wrap',gap:'8px 20px',fontSize:13}}>
    <span>供应商：<strong>{detail.supplierName}</strong></span>
    <span>下发时间：<BusinessTime value={detail.dispatchedAt}/></span>
    {batch?.downloadedAt&&<span>首次下载时间：<BusinessTime value={batch.downloadedAt}/></span>}
    {batch?.orderStatus&&<span>订单状态：{batch.orderStatus}</span>}
    <span>共 <strong>{detail.orderCount}</strong> 款</span>
   </div>
   <div style={{overflowX:'auto',border:'1px solid var(--line)',borderRadius:8}}>
    <table className="compact-table" style={{width:'100%',borderCollapse:'collapse',fontSize:13}}>
     <thead>
      <tr>
       <th style={{textAlign:'left',padding:'8px 10px'}}>采购单号</th>
       <th style={{textAlign:'left',padding:'8px 10px'}}>SKU</th>
       <th style={{textAlign:'left',padding:'8px 10px'}}>订单类型</th>
       <th style={{textAlign:'right',padding:'8px 10px'}}>采购数量</th>
       <th style={{textAlign:'right',padding:'8px 10px'}}>已发数量</th>
       <th style={{textAlign:'right',padding:'8px 10px'}}>剩余数量</th>
       <th style={{textAlign:'left',padding:'8px 10px'}}>最晚交期</th>
       <th style={{textAlign:'left',padding:'8px 10px'}}>预计出货日</th>
      </tr>
     </thead>
     <tbody>
      {detail.orders.map(o=><tr key={o.id} style={{borderTop:'1px solid var(--line-soft)'}}>
       <td className="mono" style={{padding:'8px 10px'}}>{o.purchaseNo||o.number||'—'}</td>
       <td style={{padding:'8px 10px'}}><strong>{o.sku||'—'}</strong>{'urgent' in o&&o.urgent===true&&<strong className="late"> 加急</strong>}</td>
       <td style={{padding:'8px 10px'}}>{o.orderType||'—'}</td>
       <td data-label="采购数量" style={{padding:'8px 10px',textAlign:'right'}}>{qty(o.effectiveQuantity)} {o.unit||'件'}</td>
       <td data-label="已发数量" style={{padding:'8px 10px',textAlign:'right'}}>{qty(o.shippedQuantity)} {o.unit||'件'}</td>
       <td data-label="剩余数量" style={{padding:'8px 10px',textAlign:'right'}}>{qty(o.remainingQuantity)} {o.unit||'件'}</td>
       <td data-label="最晚交期" style={{padding:'8px 10px'}}>{o.dueDate||'—'}</td>
       <td data-label="预计出货日" style={{padding:'8px 10px'}}>{o.promisedShipDate||'未回复'}
        {o.status==='published'&&Number(o.remainingQuantity)>0&&<button type="button" className="text-button" aria-label={`更新预计出货日 · ${o.sku}`} onClick={()=>{setSaved('');setProgressOrder(o);}}>更新</button>}
       </td>
      </tr>)}
     </tbody>
    </table>
   </div>
  </div>}
  {progressOrder&&<DeliveryProgressModal orders={[progressOrder]} onClose={()=>setProgressOrder(null)} onUpdated={()=>{
   setSaved(`${progressOrder.sku} · 预计出货日与进度备注已更新`);setProgressOrder(null);invalidateResource('/orders');res.reload();
  }}/>}
 </Modal>;
}
