import {orderListLink} from './order-list-links';
import {useEffect,useState} from 'react';
import {CheckCircle2,Eye,XCircle} from 'lucide-react';
import {api,qty,type ShipmentExceptionRecord as Approval} from './api';
import {useAuth} from './auth-context';
import {BusinessTime,formatDateTime} from './BusinessTime';
import {Badge,Empty,ErrorBox,Feedback,Loading,Modal} from './common';
import {WorkbenchChoices,WorkbenchSearch} from './ListWorkbench';
import {OrderImageCell,useOrderImagePreview} from './OrderImagePreview';
import {RecordOrderNumber} from './OrderNumberText';
import {listPath,Pagination,pageSizeOptions,useListQuery,type Paged} from './pagination';
import {PersonBadge} from './PersonBadge';
import {RecordWorkbench,type RecordColumn} from './RecordWorkbench';
import {RecordWorkbenchConditions,recordFilter,recordTimeSort} from './RecordWorkbenchConditions';
import {exceptionKindLabel,exceptionStatusMeta,ReviewExceptionModal} from './ShipmentExceptionsPanel';
import {workbenchOrderLink,type WorkbenchMenuItem} from './WorkbenchMenu';

const statuses={pending:'待审批',approved:'已批准',rejected:'已驳回'};
const kinds={over_shipment:exceptionKindLabel('over_shipment'),shortage_close:exceptionKindLabel('shortage_close')};
const statusKeys=Object.keys(statuses) as Approval['status'][];
const kindKeys=Object.keys(kinds) as Approval['kind'][];
type Counts=Record<Approval['status'],number>;
type ApprovalPage={items:Approval[];total:number;counts:Counts};

async function readApprovals(query:string,status:string,kind:string,sort:string,page:number,pageSize:number,active:()=>boolean):Promise<ApprovalPage>{
 const read=(number:number,size:number,filter=status)=>api<Paged<Approval>>(listPath('/shipment-exceptions',number,query,{kind,status:filter},size));
 const start=(page-1)*pageSize;
 const chunk=sort?200:Math.min(pageSize,200);
 const firstPage=sort?1:Math.floor(start/chunk)+1;
 const first=await read(firstPage,chunk);
 const {total}=first;
 const rows=[...first.items];
 const offset=(firstPage-1)*chunk;
 const end=sort?total:Math.min(total,start+pageSize);
 for(let number=firstPage+1;active()&&offset+rows.length<end;number++){
  const next=await read(number,chunk);
  if(next.page!==number||!next.items.length||next.total!==total)throw new Error('审批记录已变化，请重新读取。');
  rows.push(...next.items);
 }
 if(sort){
  const direction=sort==='created_asc'?1:-1;
  rows.sort((left,right)=>direction*(Date.parse(left.createdAt)-Date.parse(right.createdAt)));
 }
 const counts:Counts={pending:0,approved:0,rejected:0};
 if(!status&&rows.length===total){
  for(const row of rows)counts[row.status]++;
 }else if(active()){
  await Promise.all(statusKeys.map(async key=>{counts[key]=key===status?total:(await read(1,1,key)).total;}));
 }
 return {items:rows.slice(start-offset,start-offset+pageSize),total,counts};
}

function amount(value:string|null,unit:string){
 return value==null||value===''?'—':`${qty(value)} ${unit}`;
}

function ApprovalStatus({row}:{row:Approval}){
 const status=exceptionStatusMeta(row.status);
 return <Badge tone={status.tone}>{status.label}</Badge>;
}

function ApprovalDetails({row,onClose}:{row:Approval;onClose:()=>void}){
 return <Modal title="申请详情" position="center" className="se-action-dialog" onClose={onClose} footer={<div className="panel-actions"><button type="button" className="button" onClick={onClose}>关闭</button></div>}>
  <div className="form-stack se-review-summary">
   <div className="se-review-identity"><strong>{exceptionKindLabel(row.kind)}</strong><ApprovalStatus row={row}/></div>
   <div>采购单号：{row.orderNumber||'—'} · SKU：{row.sku||'—'}</div>
   <div>供应商：{row.supplierName} · 采购员：{row.buyerName||'—'}</div>
   <div>采购数量：{amount(row.orderEffectiveQuantity,row.unit)} · 已发数量：{amount(row.orderShippedQuantity,row.unit)}</div>
   {row.kind==='over_shipment'?<>
    <div>申请出货数量：{amount(row.requestedQuantity,row.unit)} · 超发数量：{amount(row.overQuantity,row.unit)}</div>
    <div>发货日期：{row.shippedOn||'—'}</div>
   </>:<div>短缺数量：{amount(row.shortageQuantity,row.unit)}</div>}
   <div>申请人：{row.actorName} · <BusinessTime value={row.createdAt}/></div>
   <div>申请原因：{row.reason}</div>
   {row.note&&<div>明细备注：{row.note}</div>}
   {row.reviewedAt&&<div>审批人：{row.reviewerName||'—'} · <BusinessTime value={row.reviewedAt}/></div>}
   {row.reviewNote&&<div>审批意见：{row.reviewNote}</div>}
   {row.shipmentNo&&<div>出货单号：{row.shipmentNo}</div>}
  </div>
 </Modal>;
}

export function ShipmentExceptionsPage(){
 const supplier=useAuth().user.role==='supplier';
 const preview=useOrderImagePreview();
 const list=useListQuery('shipment-exceptions');
 const {page,pageSize,q,params,update,setPage}=list;
 const status=statusKeys.find(key=>key===params.get('status'));
 const kind=kindKeys.find(key=>key===params.get('kind'));
 const sort=['created_asc','created_desc'].find(key=>key===params.get('sort'))??'';
 const [version,setVersion]=useState(0);
 const queryKey=JSON.stringify([q,status,kind,sort,page,pageSize,version]);
 const [result,setResult]=useState<{key:string;data?:ApprovalPage;error?:string} | null>(null);
 const [review,setReview]=useState<{item:Approval;decision:'approve'|'reject'}|null>(null);
 const [details,setDetails]=useState<Approval|null>(null);
 const [notice,setNotice]=useState('');
 const reload=()=>setVersion(value=>value+1);
 useEffect(()=>{
  let active=true;
  readApprovals(q,status??'',kind??'',sort,page,pageSize,()=>active).then(data=>{
   if(!active)return;
   const last=Math.max(1,Math.ceil(data.total/pageSize));
   if(page>last)setPage(last);
   else setResult({key:queryKey,data});
  }).catch(error=>{if(active)setResult({key:queryKey,error:error.message});});
  return()=>{active=false;};
 },[queryKey,q,status,kind,sort,page,pageSize,setPage]);
 const current=result?.key===queryKey?result:null;
 const data=current?.data;
 const rows=data?.items??[];
 const counts=data?.counts;
 function openImage(row:Approval){
  const pictures=rows.filter(item=>item.productImageUrl);
  const images=pictures.map(item=>({url:item.productImageUrl!,name:`${item.sku}产品图片`}));
  const index=pictures.indexOf(row);
  if(images[index])preview?.open(images[index],{images,index});
 }
 function rowMenu(item:Approval){
  const actions:WorkbenchMenuItem[]=[{label:'查看申请详情',icon:<Eye/>,run:()=>setDetails(item)}];
  if(!supplier&&item.canReview&&item.status==='pending')actions.push(
   {label:'批准',icon:<CheckCircle2/>,tone:'accent',run:()=>{setNotice('');setReview({item,decision:'approve'});}},
   {label:'驳回',icon:<XCircle/>,tone:'danger',run:()=>{setNotice('');setReview({item,decision:'reject'});}}
  );
  if(!supplier)actions.push(workbenchOrderLink(orderListLink(item.orderId)));
  return actions;
 }
 const timeColumn={type:'date',width:176,minWidth:176} as const;
 const fields:RecordColumn<Approval>[]=[
  {id:'sku',label:'SKU',width:118,mobileWidth:108,render:row=><strong>{row.sku}</strong>},
  {id:'kind',label:'申请类型',type:'select',width:114,render:row=><Badge tone={row.kind==='over_shipment'?'amber':'accent'}>{kinds[row.kind]}</Badge>},
  {id:'status',label:'审批状态',type:'select',width:122,render:row=><ApprovalStatus row={row}/>},
  {id:'productImage',label:'产品图片',type:'image',width:108,hasImage:row=>!!row.productImageUrl,copyValue:()=>'',render:row=><OrderImageCell url={row.productImageUrl} alt={`${row.sku}产品图片`} onView={()=>openImage(row)} download={false}/>},
  {id:'overQuantity',label:'超发数量',type:'number',width:110,render:row=>row.kind==='over_shipment'?<strong className="se-over-text">{amount(row.overQuantity,row.unit)}</strong>:'—'},
  {id:'shortageQuantity',label:'短缺数量',type:'number',width:110,render:row=>row.kind==='shortage_close'?<strong className="se-short-text">{amount(row.shortageQuantity,row.unit)}</strong>:'—'},
  {id:'reason',label:'申请原因',width:230,render:row=>row.reason},
  {id:'reviewNote',label:'审批意见',width:196,render:row=>row.reviewNote||'—'},
  {id:'supplierName',label:'供应商',type:'select',width:156,render:row=>row.supplierName},
  {id:'requestedQuantity',label:'申请出货数量',type:'number',width:138,render:row=>row.kind==='over_shipment'?amount(row.requestedQuantity,row.unit):'—'},
  {id:'orderEffectiveQuantity',label:'采购数量',type:'number',width:112,render:row=>amount(row.orderEffectiveQuantity,row.unit)},
  {id:'orderShippedQuantity',label:'已发数量',type:'number',width:112,render:row=>amount(row.orderShippedQuantity,row.unit)},
  {id:'shippedOn',label:'发货日期',type:'date',width:120,render:row=>row.shippedOn||'—'},
  {id:'actorName',label:'申请人',type:'person',width:120,render:row=><PersonBadge name={row.actorName} size="xs"/>},
  {id:'createdAt',label:'申请时间',...timeColumn,copyValue:row=>formatDateTime(row.createdAt),render:row=><BusinessTime value={row.createdAt}/>},
  {id:'buyerName',label:'采购员',type:'person',width:120,render:row=><PersonBadge name={row.buyerName} size="xs"/>},
  {id:'reviewerName',label:'审批人',type:'person',width:120,render:row=>row.reviewerName?<PersonBadge name={row.reviewerName} size="xs"/>:'—'},
  {id:'reviewedAt',label:'审批时间',...timeColumn,copyValue:row=>formatDateTime(row.reviewedAt),render:row=>row.reviewedAt?<BusinessTime value={row.reviewedAt}/>:'—'},
  {id:'note',label:'明细备注',width:200,render:row=>row.note||'—'},
  {id:'shipmentNo',label:'出货单号',width:174,render:row=>row.shipmentNo||'—'}
 ];
 return <>
  <h1 className="visually-hidden">超发与短缺审批</h1>
  {notice&&<Feedback success={notice}/>}
  <RecordWorkbench fitViewport name="shipment-exceptions" label="超发与短缺审批" caption="超发与短缺审批明细" tableClass="approval-table" rows={rows} rowKey={row=>row.id} rowLabel={row=>`${row.orderNumber} · ${row.sku} · ${kinds[row.kind]}`} queryKey={queryKey} offset={(page-1)*pageSize}
   fixed={{id:'orderNumber',label:'采购单号',width:150,mobileWidth:136,copyValue:row=>row.orderNumber,render:row=><><RecordOrderNumber value={row.orderNumber||'未填写'} orderId={supplier?undefined:row.orderId}/><span className="record-mobile-identity" aria-hidden="true" data-value={row.sku}/><span className="approval-mobile-status" aria-hidden="true" data-value={`${kinds[row.kind]} · ${statuses[row.status]}`}/></>}}
   fields={fields} rowMenu={rowMenu}
   overview={<WorkbenchChoices className="approval-choices" label="审批状态" value={status??''} onChange={value=>update({status:value})} options={[
    {value:'',label:'全部',count:counts?counts.pending+counts.approved+counts.rejected:null},
    ...statusKeys.map(key=>({value:key,label:statuses[key],count:counts?.[key]}))
   ]}/>}
   menuItems={[{label:'全部类型',run:()=>update({kind:''})},...kindKeys.map(key=>({label:kinds[key],run:()=>update({kind:key})}))]}
   filters={<RecordWorkbenchConditions search={q} onSearch={value=>update({q:value})}
    filter={{fields:[
     {field:'kind',label:'申请类型',type:'select',operators:['equals'],staticOptions:Object.values(kinds),singleValue:true},
     {field:'status',label:'审批状态',type:'select',operators:['equals'],staticOptions:Object.values(statuses),singleValue:true}
    ],rows:[recordFilter('kind',kind?kinds[kind]:''),recordFilter('status',status?statuses[status]:'')],onClear:()=>update({kind:'',status:'',q:''}),onChange:filters=>update({
     kind:kindKeys.find(key=>kinds[key]===filters.find(row=>row.field==='kind')?.values[0])??'',
     status:statusKeys.find(key=>statuses[key]===filters.find(row=>row.field==='status')?.values[0])??''
    })}}
    sort={{fields:[recordTimeSort('createdAt','申请时间','created_asc','created_desc')],value:sort,onChange:value=>update({sort:value}),hint:'默认待审批在前，按申请时间从新到旧。选择排序后按申请时间排列全部符合条件的记录。'}}/>}
   search={<WorkbenchSearch applied={q} matchFields={['orderNumber','sku','supplierName','reason','reviewNote','actorName']} input={{'aria-label':'搜索超发与短缺审批',...list.inputProps,placeholder:'搜索采购单号、SKU、供应商、原因'}} clear={list.search?list.clearSearch:undefined}/>}
   empty={current?.error?<ErrorBox message={current.error} retry={reload}/>:data?<Empty>{status||kind||q?'没有符合条件的申请':'暂无超发或短缺结单申请'}</Empty>:<Loading/>}
   footer={data&&<Pagination total={data.total} page={page} pageSize={pageSize} pageCount={Math.max(1,Math.ceil(data.total/pageSize))} count={rows.length} label="超发与短缺审批分页" onPage={setPage} sizeControl={{value:pageSize,options:pageSizeOptions,onChange:list.setPageSize}}/>}
  />
  {details&&<ApprovalDetails row={details} onClose={()=>setDetails(null)}/>}
  {review&&<ReviewExceptionModal item={review.item} initialDecision={review.decision} onClose={()=>setReview(null)} onDone={message=>{setReview(null);setNotice(message);reload();}}/>}
 </>;
}
