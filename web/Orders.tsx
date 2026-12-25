import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {CalendarCheck, MessageSquareText as ChatText, CheckCheck as Checks, Package, Send as PaperPlaneTilt, Plus, Download as DownloadSimple, LayoutGrid as SquaresFour, Table, Upload as UploadSimple} from 'lucide-react';
import {SupplierDispatchBatchesPage} from './SupplierDispatchBatchesPage';
import {isQtyPositive,type Order,type ShipmentRecord} from './api';
import {useResource,invalidateResource,ErrorBox,Loading,Empty} from './common';
import {useAuth} from './App';
import {listPath,Pagination,useListQuery,usePagedResource} from './pagination';
import {ORDER_EXPORT_FIELDS,SUPPLIER_ORDER_EXPORT_FIELDS,SHIPMENT_EXPORT_FIELDS} from '../shared/order-fields';
import {
 ORDER_FILTER_FIELD_BY_ID,ORDER_FILTER_OPERATOR_LABELS,
 normalizeOrderSearchScope,orderSearchScopeOptions,parseOrderFilters,serializeOrderFilters,
 type OrderFilterLogic,
} from '../shared/order-workbench';
import {OrderTable,ORDER_TABLE_COLUMNS,migrateOrderQuantityColumns,orderColumnAccess} from './OrderTable';
import {ShipmentTable} from './ShipmentTable';
import {OrderCreateModal} from './OrderCreateModal';
import {PurchaseNoBackfillModal,type BackfillCompletedResult} from './PurchaseNoBackfillModal';
import {BatchShipmentModal} from './BatchShipmentModal';
import {DeliveryProgressModal} from './DeliveryProgressModal';
import {WeChatSummaryModal} from './WeChatSummaryModal';
import {OrderMobileCards} from './OrderMobileCards';
import {ExportModal} from './ExportModal';
import {useListColumnPreferences} from './list-column-preferences';
import {OrderFieldConfiguration} from './OrderFieldConfiguration';
import {useWorkbenchColumnNavigation} from './useWorkbenchColumnNavigation';
import {
 OrderDisplayControls,OrderFilterSort,OrderHeaderMenu,OrderSearchScopePicker,
 type OrderListControls,
} from './OrderWorkbenchControls';
import {OrderFilterPresets} from './OrderFilterPresets';
import {clampOrderColumnWidth,clampOrderRowHeight} from './order-grid-sizing';
import {ListWorkbench,WorkbenchChoices,WorkbenchSearch} from './ListWorkbench';
import {orderMatchFields} from './useWorkbenchMatches';
import {ExpandedOrderBatches,useWorkbenchReturn} from './useWorkbenchReturn';
import {RecordWorkbenchConditions,recordFilter,recordTimeSort} from './RecordWorkbenchConditions';
import type {OrderColumnFilter} from '../shared/order-workbench';
import {WorkbenchMenu,type WorkbenchMenuItem} from './WorkbenchMenu';
import {useWorkbenchDisplay} from './useWorkbenchDisplay';
import {OrderBatchActions,type OrderBatchKind,type WorkflowOrder} from './OrderBatchActions';

const orderPageSizes=[10,50,100,500] as const;

type OrderSummary={
 metrics:{total?:number;review:number;pendingShip:number;replies:number;overdue:number;complete:number};
 attention:Order[];
 attentionTotal:number;
 supplierNames:string[];
 filterOptions?:{
  materials:string[];
  styles:string[];
  units:string[];
  followers:{name:string;avatarUrl:string|null}[];
 };
};

export function OrdersPage(){
 const {user}=useAuth();
 return user.role==='supplier'?<SupplierDispatchBatchesPage/>:<OrdersListWorkbench/>;
}

function OrdersListWorkbench(){
 const {user}=useAuth();
 const list=useListQuery('orders');
 const {params,q:search,page,update}=list;
 const pageSize=orderPageSizes.find(size=>String(size)===params.get('pageSize'))??orderPageSizes[0];
 const supplier=user.role==='supplier';
 const canEditOrders=['superadmin','admin','buyer'].includes(user.role);
 const userScope=`${user.role}:${user.id}:${user.supplierId??''}`;
 const workbench=useRef<HTMLElement>(null);
 const columnPreferences=useListColumnPreferences('orders',`${user.role}:${user.id}`,ORDER_TABLE_COLUMNS,migrateOrderQuantityColumns);
 const locateColumn=useWorkbenchColumnNavigation(workbench,columnPreferences.visible);
 const columnWidthKey=`srm-order-column-widths:${user.role}:${user.id}`;
 const [columnWidths,setColumnWidths]=useState<Record<string,number>>(()=>{
  try{const saved=JSON.parse(localStorage.getItem(columnWidthKey)??'{}');if(!saved||typeof saved!=='object'||Array.isArray(saved))return {};return Object.fromEntries(Object.entries(saved).filter((entry):entry is [string,number]=>(['number','sourceBatchNo'].includes(entry[0])||ORDER_TABLE_COLUMNS.some(column=>column.id===entry[0]))&&typeof entry[1]==='number'&&Number.isFinite(entry[1])).map(([id,width])=>[id,clampOrderColumnWidth(width)]));}catch{return {};}
 });
 const {display:{scrollMode,horizontalScrollbarPosition},update:updateDisplay}=useWorkbenchDisplay();
 const [createOpen,setCreateOpen]=useState(false);
 const [backfillOpen,setBackfillOpen]=useState(false);
 const [exportOpen,setExportOpen]=useState(false);
 const [wechatOrders,setWechatOrders]=useState<Order[]|null>(null);
 const [progressOrders,setProgressOrders]=useState<Order[]|null>(null);
 const [batchShipIds,setBatchShipIds]=useState<string[]|null>(null);
 const [isNarrow,setIsNarrow]=useState(()=>typeof window!=='undefined'&&window.innerWidth<768);
 const mobileViewKey=`srm-supplier-mobile-view:${user.id}`;
 const [mobileViewPref,setMobileViewPref]=useState<'cards'|'table'>(()=>{
  try{const v=localStorage.getItem(mobileViewKey);return v==='table'?'table':'cards';}catch{return 'cards';}
 });
 useEffect(()=>{
  if(typeof window==='undefined')return;
  const mq=window.matchMedia('(max-width: 767px)');
  const onChange=()=>setIsNarrow(mq.matches);
  onChange();
  mq.addEventListener?.('change',onChange);
  return()=>mq.removeEventListener?.('change',onChange);
 },[]);
 const useMobileCards=supplier&&isNarrow&&mobileViewPref==='cards';
 const toggleMobileView=()=>{
  const next=mobileViewPref==='cards'?'table':'cards';
  setMobileViewPref(next);
  try{localStorage.setItem(mobileViewKey,next);}catch{}
 };
 const [selectedIds,setSelectedIds]=useState<string[]>([]);
 const [batchAction,setBatchAction]=useState<{kind:OrderBatchKind;orders:WorkflowOrder[]}|null>(null);
 const {saved}=useWorkbenchReturn();
 const [expandedBatches,setExpandedBatches]=useState<ReadonlySet<string>>(()=>new Set(saved?.batches));
 const restoredVisit=useRef<typeof saved>(null);
 const [importCount,setImportCount]=useState<number|null>(null);
 const [backfillResult,setBackfillResult]=useState<BackfillCompletedResult|null>(null);
 const rowHeightKey=`srm-order-row-heights:${user.role}:${user.id}`;
 const [rowHeights,setRowHeights]=useState<Record<string,number>>(()=>{
  try{const saved=JSON.parse(localStorage.getItem(rowHeightKey)??'{}');return saved&&typeof saved==='object'&&!Array.isArray(saved)?Object.fromEntries(Object.entries(saved).filter((entry):entry is [string,number]=>typeof entry[1]==='number'&&Number.isFinite(entry[1])).map(([id,height])=>[id,clampOrderRowHeight(height)])):{};}catch{return {};}
 });
 const locatedOrder=params.get('order')??'';
 const rawFilter=params.get('status')??'全部';
 const filter=rawFilter==='待核对'?'待下发':rawFilter;
 const supplierFilter=params.get('supplier')??'';
 const categoryFilter=params.get('category')??'';
 const orderTypeFilter=params.get('orderType')??'';
 const contractTypeFilter=params.get('contractType')??'';
 const searchScope=normalizeOrderSearchScope(params.get('searchScope'),supplier);
 const rawFilters=params.get('filters')??'';
 const advancedFilters=useMemo(()=>parseOrderFilters(rawFilters),[rawFilters]);
 const filterLogic:OrderFilterLogic=params.get('filterLogic')==='or'?'or':'and';
 const sort=params.get('sort')??'';
 const serializedFilters=serializeOrderFilters(advancedFilters);
 const queryExtra={
  order:locatedOrder,
  status:filter==='全部'?'':filter,
  supplier:supplierFilter,
  category:categoryFilter,
  orderType:orderTypeFilter,
  contractType:contractTypeFilter,
  searchScope:searchScope==='all'?'':searchScope,
  filters:serializedFilters,
  filterLogic:advancedFilters.length>1&&filterLogic==='or'?'or':'',
  sort:sort||'updated'
 };
 const groupByBatch=!supplier;
 const orderPath=listPath('/orders',page,search,{...queryExtra,groupByBatch:groupByBatch?'1':''},pageSize);
 const r=usePagedResource<WorkflowOrder>(orderPath,page,list.setPage,pageSize);
 const summary=useResource<OrderSummary>('/orders/summary');
 const availableFilters=supplier
  ?['全部','待发货','已逾期','已发齐','需关注']
  :['全部','待下发','待发货','已逾期','已发齐'];
 const scopeOptions=useMemo(()=>orderSearchScopeOptions(supplier),[supplier]);
 const [settledList,setSettledList]=useState<{scope:string;items:WorkflowOrder[];total:number;page:number;pageSize:number;pageCount:number}|null>(null);
 useEffect(()=>{
  if(r.data)setSettledList({scope:userScope,items:r.items,total:r.total,page:r.page,pageSize:r.pageSize,pageCount:r.pageCount});
 },[r.data,r.items,r.total,r.page,r.pageSize,r.pageCount,userScope]);
 const keepTable=Boolean(!r.data&&r.loading&&settledList?.scope===userScope);
 const visible=r.data?r.items:(keepTable?settledList!.items:[]);
 useLayoutEffect(()=>{
  if(!saved||restoredVisit.current===saved||!r.data||!groupByBatch)return;
  const index=r.items.findIndex(order=>order.id===saved.row);
  if(index<0)return;
  restoredVisit.current=saved;
  const batch=r.items[index]?.sourceBatchNo;
  if(!batch||expandedBatches.has(batch)||!r.items.slice(0,index).some(order=>order.sourceBatchNo===batch))return;
  setExpandedBatches(current=>new Set(current).add(batch));
 },[saved,r.data,r.items,groupByBatch,expandedBatches]);
 const displayTotal=r.data?r.total:(keepTable?settledList!.total:r.total);
 const displayPage=r.data?r.page:(keepTable?settledList!.page:r.page);
 const displayPageSize=r.data?r.pageSize:(keepTable?settledList!.pageSize:r.pageSize);
 const displayPageCount=r.data?r.pageCount:(keepTable?settledList!.pageCount:r.pageCount);
 const dynamicOptions=useMemo(()=>{
  const fromSummary=summary.data?.filterOptions;
  const suppliers=summary.data?.supplierNames?.length?summary.data.supplierNames:[...new Set(visible.map(item=>item.supplierName).filter(Boolean))];
  const materials=fromSummary?.materials??[...new Set(visible.map(item=>item.material?.trim()).filter((v):v is string=>Boolean(v)))];
  const styles=fromSummary?.styles??[...new Set(visible.map(item=>item.style?.trim()).filter((v):v is string=>Boolean(v)))];
  const units=fromSummary?.units??[...new Set(visible.map(item=>item.unit?.trim()||'件'))];
  const followers=fromSummary?.followers??[...new Map(visible.filter(item=>item.follower?.trim()).map(item=>[item.follower!.trim(),{name:item.follower!.trim(),avatarUrl:item.followerAvatarUrl??null}])).values()];
  return {suppliers,materials,styles,units,followers};
 },[summary.data,visible]);
 const listControls:OrderListControls={
  status:filter,
  search,
  filters:advancedFilters,
  filterLogic,
  legacyFilters:{supplier:supplierFilter,category:categoryFilter,orderType:orderTypeFilter,contractType:contractTypeFilter},
  sort,
  supplier,
  options:dynamicOptions,
  update,
 };
 const selectionPage=groupByBatch?page:null;
 const reload=()=>{invalidateResource('/orders','/dispatch-batches');r.reload();summary.reload();};
 const title='采购订单';
 const hasConditions=!!locatedOrder||!!search||filter!=='全部'||!!supplierFilter||!!categoryFilter||!!orderTypeFilter||!!contractTypeFilter||advancedFilters.length>0;
 const scopeLabel=scopeOptions.find(item=>item.value===searchScope)?.label??'全部';
 const conditions=[
  {key:'order',label:'定位范围',value:locatedOrder?'本款':''},
  {key:'status',label:'状态',value:filter==='全部'?'':filter},
  {key:'q',label:searchScope==='all'?'搜索':`搜索（${scopeLabel}）`,value:search},
  {key:'supplier',label:'供应商',value:supplierFilter},
  {key:'category',label:'品类',value:categoryFilter},
  {key:'orderType',label:'订单类型',value:orderTypeFilter},
  {key:'contractType',label:'合同类型',value:contractTypeFilter},
  ...advancedFilters.map((item,index)=>({
   key:`filter:${index}`,
   label:ORDER_FILTER_FIELD_BY_ID.get(item.field)?.label??item.field,
   value:`${ORDER_FILTER_OPERATOR_LABELS[item.operator]}${item.values.length?` ${item.values.join('、')}`:''}`,
  })),
 ].filter(condition=>condition.value);
 const applyConditions=(values:Record<string,string>)=>update({order:'',status:'',deliveryAlert:'',q:'',searchScope:'',supplier:'',category:'',orderType:'',contractType:'',filters:'',filterLogic:'',...values});
 const removeCondition=(key:string)=>{
  if(key.startsWith('filter:')){
   const index=Number(key.slice(7));
   const next=advancedFilters.filter((_,idx)=>idx!==index);
   update({filters:serializeOrderFilters(next),filterLogic:next.length>1&&filterLogic==='or'?'or':''});
   return;
  }
  update({[key]:''});
 };
 const setBatchExpanded=(batchNo:string,expanded:boolean)=>setExpandedBatches(current=>{
  const next=new Set(current);if(expanded)next.add(batchNo);else next.delete(batchNo);return next;
 });
 useEffect(()=>{setSelectedIds([]);},[search,searchScope,filter,supplierFilter,categoryFilter,orderTypeFilter,contractTypeFilter,rawFilters,filterLogic,sort,selectionPage,pageSize]);
 useEffect(()=>{try{localStorage.setItem(rowHeightKey,JSON.stringify(rowHeights));}catch{}},[rowHeightKey,rowHeights]);
 useEffect(()=>{try{localStorage.setItem(columnWidthKey,JSON.stringify(columnWidths));}catch{}},[columnWidthKey,columnWidths]);
 const emptyContent=hasConditions?<><span>没有符合条件的订单</span><span className="empty-action"><button className="button" onClick={()=>applyConditions({})}>清空筛选条件</button></span></>:'暂无采购订单';
 const statusCounts:Record<string,number|undefined>={
  '全部':summary.data?.metrics.total,
  '待下发':summary.data?.metrics.review,
  '待发货':summary.data?.metrics.pendingShip,
  '已逾期':summary.data?.metrics.overdue,
  '已发齐':summary.data?.metrics.complete,
  '需关注':summary.data?.attentionTotal
 };
 const toggleSelected=(id:string)=>setSelectedIds(current=>current.includes(id)?current.filter(value=>value!==id):current.length<1000?[...current,id]:current);
 const removeSelection=(ids:string[])=>{const removed=new Set(ids);setSelectedIds(current=>current.filter(id=>!removed.has(id)));};
 const toggleVisible=(checked:boolean,ids:string[])=>{
  if(checked)setSelectedIds(current=>[...new Set([...current,...ids])].slice(0,1000));
  else removeSelection(ids);
 };
 const openExport=()=>setExportOpen(true);
 const closeExport=()=>setExportOpen(false);
 const exportQuery={q:search,...queryExtra,...(selectedIds.length?{ids:selectedIds.join(',')}:{})};
 const readFailures=[{label:'状态汇总',resource:summary},{label:'订单明细',resource:r}]
  .filter(({resource})=>resource.error);
 const failureReasons=new Map<string,string[]>();
 for(const {label,resource} of readFailures){
  failureReasons.set(resource.error,[...(failureReasons.get(resource.error)??[]),label]);
 }
 const failureMessage=[...failureReasons].map(([reason,labels])=>`${labels.join('和')}读取失败：${reason}`).join('。');
 const retainedLabels=readFailures.filter(({resource})=>resource.data).map(({label})=>label);
 const retryableFailures=readFailures.filter(({resource})=>resource.errorStatus!==403);
 const menuItems:WorkbenchMenuItem[]=[];
 {
  if(canEditOrders&&selectedIds.length&&r.data&&!r.loading&&!r.error){
   const selected=new Set(selectedIds);
   const orders=visible.filter(order=>selected.has(order.id));
   if(orders.length){
    const reviewCount=orders.filter(order=>order.status==='review').length;
    const adoptCount=orders.filter(order=>Boolean(order.sourceAdoption)).length;
    menuItems.push({
     label:`批量下发给供应商（${orders.length}）`,
     icon:<PaperPlaneTilt/>,
     group:'批量办理',
     scope:'batch',
     tone:reviewCount?'accent':'default',
     disabled:reviewCount===0,
     badge:reviewCount?`${reviewCount} 笔待发`:'均已下发',
     hint:reviewCount?'批量确认并下发所选待下发订单':'所选订单均已下发给供应商',
     run:()=>setBatchAction({kind:'publish',orders}),
    });
    if(adoptCount>0)menuItems.push({
     label:`批量采用来源资料（${orders.length}）`,
     icon:<Checks/>,
     group:'批量办理',
     scope:'batch',
     tone:'warning',
     badge:`${adoptCount} 笔新版`,
     hint:'批量采用已下发订单的新版本来源资料',
     run:()=>setBatchAction({kind:'adopt',orders}),
    });
    menuItems.push({
     label:`生成微信提醒文案（${orders.length}）`,
     icon:<ChatText/>,
     group:'批量办理',
     scope:'batch',
     hint:'按供应商自动分组生成新单/催货/变更微信汇总文案',
     run:()=>setWechatOrders(orders),
    });
   }
  }
  if(supplier&&r.data&&!r.loading&&!r.error){
   const selected=new Set(selectedIds);
   const openSelected=visible.filter(o=>selected.has(o.id)&&o.status==='published'&&isQtyPositive(o.remainingQuantity));
   menuItems.push({
    label:openSelected.length?`批量合并发货（已选 ${openSelected.length} 款）`:'批量合并发货（统一送货单）',
    icon:<Package/>,
    group:'发货与交期',
    scope:selectedIds.length?'batch':'list',
    tone:'accent',
    run:()=>setBatchShipIds(openSelected.map(o=>o.id)),
   });
   if(openSelected.length>0)menuItems.push({
    label:`批量回复预计出货日（${openSelected.length}）`,
    icon:<CalendarCheck/>,
    group:'发货与交期',
    scope:'batch',
    run:()=>setProgressOrders(openSelected),
   });
  }
  if(!supplier&&user.role!=='follower')menuItems.push(
   {label:'新建采购订单',icon:<Plus/>,group:'列表操作',scope:'list',tone:'accent',run:()=>{setImportCount(null);setCreateOpen(true);}},
   {label:'上传回填采购单号',icon:<UploadSimple/>,group:'列表操作',scope:'list',run:()=>{setBackfillResult(null);setBackfillOpen(true);}},
  );
  menuItems.push({
   label:selectedIds.length?`批量导出 Excel（${selectedIds.length}）`:'导出 Excel',
   icon:<DownloadSimple/>,
   group:selectedIds.length?'批量办理':'列表操作',
   scope:selectedIds.length?'batch':'list',
   badge:selectedIds.length?'已选':'当前筛选',
   run:openExport,
  });
 }
 return <>
  <h1 className="visually-hidden">{title}</h1>
  {readFailures.length>0&&<ErrorBox
   message={retainedLabels.length?`${failureMessage}。仍显示上次成功读取的${retainedLabels.join('和')}。`:failureMessage}
   requestDetails={readFailures.filter(({resource})=>resource.errorRequestId).map(({label,resource})=>({label,requestId:resource.errorRequestId}))}
   retry={retryableFailures.length?()=>retryableFailures.forEach(({resource})=>resource.reload()):undefined}
  />}
  <ExpandedOrderBatches value={expandedBatches}>
  <ListWorkbench sectionRef={workbench} scrollMode={scrollMode} fitViewport menuItems={menuItems}
   selection={selectedIds.length>0?{label:`已选择 ${selectedIds.length} 笔`,onClear:()=>setSelectedIds([])}:undefined}
   overview={<div style={{display:'flex',flexDirection:'column',gap:4,width:'100%'}}>
    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
     <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
      <WorkbenchChoices label="订单筛选" value={filter} options={availableFilters.map(label=>({value:label,label,count:statusCounts[label]}))} onChange={next=>update({status:next==='全部'?'':next})}/>
      {locatedOrder&&<button type="button" className="text-button" onClick={()=>update({order:''})}>定位本款 · 查看全部订单</button>}
     </div>
     {supplier&&isNarrow&&<button type="button" className="button" style={{padding:'4px 10px',fontSize:12}} onClick={toggleMobileView}>{useMobileCards?<><Table size={14}/>表格视图</>:<><SquaresFour size={14}/>卡片视图</>}</button>}
    </div>
   </div>}
   filters={<OrderFilterSort controls={listControls}/>}
   search={<WorkbenchSearch applied={keepTable?'':search} matchFields={orderMatchFields(searchScope)} multiple scope={<OrderSearchScopePicker value={searchScope} options={scopeOptions} onChange={nextScope=>update({searchScope:nextScope==='all'?'':nextScope})}/>} input={{'aria-label':'搜索订单',...list.inputProps,placeholder:supplier?'搜索采购单号、SKU、材质款式；多关键词用空格分隔':'搜索采购单号、SKU、供应商、跟单员；多关键词用空格分隔'}} clear={list.search?list.clearSearch:undefined}/>}
   fieldConfiguration={<OrderFieldConfiguration fields={ORDER_TABLE_COLUMNS} fieldAccess={id=>orderColumnAccess(id,canEditOrders)} order={columnPreferences.order} visible={columnPreferences.visible} onOrderChange={columnPreferences.setOrder} onVisibleChange={columnPreferences.setVisible} onReset={()=>{columnPreferences.reset();setColumnWidths({});}} onLocate={locateColumn}/>}
   settings={<OrderDisplayControls scrollMode={scrollMode} onScrollModeChange={scrollMode=>updateDisplay({scrollMode})} horizontalScrollbarPosition={horizontalScrollbarPosition} onHorizontalScrollbarPositionChange={horizontalScrollbarPosition=>updateDisplay({horizontalScrollbarPosition})} hasCustomRowHeights={Object.keys(rowHeights).length>0} onResetRowHeights={()=>setRowHeights({})}/>}
   conditions={<OrderFilterPresets key={userScope} scope={`${userScope}:orders`} conditions={conditions} rawValues={{q:search,searchScope:searchScope==='all'?'':searchScope,status:filter==='全部'?'':filter,supplier:supplierFilter,category:categoryFilter,orderType:orderTypeFilter,contractType:contractTypeFilter,filters:serializedFilters,filterLogic:advancedFilters.length>1&&filterLogic==='or'?'or':''}} onRemove={removeCondition} onApply={applyConditions}/>}>
   {importCount!==null&&<div className="alert success" role="status">已新增 {importCount} 笔待下发订单。</div>}
   {backfillResult!==null&&<div className="alert success" role="status">已成功回填 {backfillResult.updatedCount} 笔订单的采购单号{backfillResult.publishedCount>0?`，并已立即下发其中 ${backfillResult.publishedCount} 笔给供应商`:''}{backfillResult.skippedPublishCount>0?`（另有 ${backfillResult.skippedPublishCount} 笔暂留在待下发）`:''}。</div>}
   {r.loading&&!r.data&&!keepTable?<Loading/>:r.error&&!r.data?null:<>
    {useMobileCards
     ?<OrderMobileCards orders={visible} selectedIds={selectedIds} onToggleSelected={toggleSelected} onOpenProgress={setProgressOrders} onOpenBatchShipment={setBatchShipIds}/>
     :<OrderTable queryKey={orderPath} orders={visible} groupByBatch={groupByBatch} batchExpansion={{expanded:expandedBatches,onChange:setBatchExpanded}} columnOrder={columnPreferences.order} visibleColumnIds={columnPreferences.visible} columnWidths={columnWidths} onColumnWidthChange={(column,width)=>setColumnWidths(current=>({...current,[column]:width}))} onColumnWidthReset={column=>setColumnWidths(current=>{const next={...current};delete next[column];return next;})} selectedIds={selectedIds} onToggleSelected={toggleSelected} onToggleVisible={toggleVisible} rowHeights={rowHeights} onRowHeightChange={(id,height)=>setRowHeights(current=>{const next={...current};if(height===undefined)delete next[id];else next[id]=height;return next;})} scrollMode={scrollMode} horizontalScrollbarPosition={horizontalScrollbarPosition} renderHeaderMenu={column=><OrderHeaderMenu id={column.id} label={column.label} controls={listControls}/>} page={displayPage} pageSize={displayPageSize} canPaste={canEditOrders} isSupplier={supplier} onDataChanged={reload}/>}
    {!visible.length&&<Empty>{emptyContent}</Empty>}
    <Pagination total={displayTotal} page={displayPage} pageSize={displayPageSize} pageCount={displayPageCount} count={visible.length} label="订单分页" onPage={list.setPage} loading={r.loading} unit="笔" summary={groupByBatch?(displayTotal?`显示 ${(displayPage-1)*displayPageSize+1}–${Math.min(displayPage*displayPageSize,displayTotal)} 笔，共 ${displayTotal} 笔订单。同批订单同页。`:'当前没有符合条件的记录'):undefined} sizeControl={{value:pageSize,options:orderPageSizes,onChange:size=>update({pageSize:String(size)})}}/>
   </>}
  </ListWorkbench>
  </ExpandedOrderBatches>
  {createOpen&&<OrderCreateModal onClose={()=>setCreateOpen(false)} onCreated={count=>{setCreateOpen(false);setImportCount(count??null);if(count)applyConditions({status:'待下发',sort:''});reload();}}/>}
  {backfillOpen&&<PurchaseNoBackfillModal onClose={()=>setBackfillOpen(false)} onCompleted={res=>{setBackfillOpen(false);setBackfillResult(res);reload();}}/>}
  {batchAction&&<OrderBatchActions {...batchAction} onClose={()=>setBatchAction(null)} onCompleted={ids=>{removeSelection(ids);reload();}}/>}
  {wechatOrders&&<WeChatSummaryModal orders={wechatOrders} onClose={()=>setWechatOrders(null)} onNotified={reload}/>}
  {progressOrders&&<DeliveryProgressModal orders={progressOrders} onClose={()=>setProgressOrders(null)} onUpdated={()=>{setProgressOrders(null);setSelectedIds([]);reload();}}/>}
  {batchShipIds&&<BatchShipmentModal initialOrderIds={batchShipIds} onClose={()=>setBatchShipIds(null)} onCreated={()=>{setSelectedIds([]);reload();}}/>}
  {exportOpen&&<ExportModal title="导出采购订单" fields={supplier?SUPPLIER_ORDER_EXPORT_FIELDS:ORDER_EXPORT_FIELDS} exportPath="/orders/export" userScope={userScope} queryParams={exportQuery} onClose={closeExport}
   scope={{total:r.total,loading:r.loading||list.search.trim()!==search,error:r.error,reload:r.reload,selectedCount:selectedIds.length||undefined,
    conditions:conditions.map(condition=>`${condition.label}：${condition.value}${condition.key.startsWith('filter:')&&queryExtra.filterLogic==='or'?'（满足其一）':''}`)}}/>}
 </>;
}

export function OrderRows({orders}:{orders:Order[]}){
 return <WorkbenchMenu>{()=><OrderTable orders={orders}/>}</WorkbenchMenu>;
}

export function ShipmentsPage(){
 const {user}=useAuth();
 const supplier=user.role==='supplier';
 const list=useListQuery();
 const {params,setParams,q:search,page,update}=list;
 const supplierFilter=params.get('supplier')??'',shippedFrom=params.get('shippedFrom')??'',shippedTo=params.get('shippedTo')??'',sort=params.get('sort')??'shipped_desc';
 const dateFilter:OrderColumnFilter|null=shippedFrom&&shippedTo?{field:'shippedDate',operator:'between',values:[shippedFrom,shippedTo]}:shippedFrom?recordFilter('shippedDate',shippedFrom,'onOrAfter'):recordFilter('shippedDate',shippedTo,'onOrBefore');
 const summary=useResource<OrderSummary>(supplier?null:'/orders/summary');
 const supplierNames=summary.data?.supplierNames??[];
 const [exportOpen,setExportOpen]=useState(false);
 const locatedOrder=params.get('order')??'';
 const queryExtra={order:locatedOrder,supplier:supplierFilter,shippedFrom,shippedTo,sort};
 const hasConditions=!!locatedOrder||!!search||!!supplierFilter||!!shippedFrom||!!shippedTo;
 const path=listPath('/shipments',page,search,queryExtra,list.pageSize);
 const r=usePagedResource<ShipmentRecord>(path,page,list.setPage);
 const rows=r.items;
 const menuItems:WorkbenchMenuItem[]=[
  {label:'导出 Excel',icon:<DownloadSimple/>,badge:'当前筛选',run:()=>setExportOpen(true)},
 ];
 return <>
  <h1 className="visually-hidden">发货记录</h1>
   {r.error&&r.data&&<div className="list-error"><ErrorBox message={`${r.error}；下方保留了上次成功读取的发货记录。`} requestId={r.errorRequestId} retry={r.reload}/></div>}
   <ShipmentTable rows={rows} offset={(r.page-1)*r.pageSize} queryKey={path}
    overview={<><WorkbenchChoices label="发货明细范围" value={locatedOrder?'order':'all'} options={[{value:locatedOrder?'order':'all',label:locatedOrder?'本款':'全部',count:r.data?r.total:null}]} onChange={()=>update({q:'',supplier:'',shippedFrom:'',shippedTo:''})}/>{locatedOrder&&<button type="button" className="text-button" onClick={()=>update({order:''})}>查看全部款式</button>}</>}
    filters={<RecordWorkbenchConditions search={search} onSearch={q=>update({q})}
     filter={{fields:[{field:'shippedDate',label:'发货日期',type:'date',operators:['between','onOrAfter','onOrBefore']},...(!supplier?[{field:'supplier',label:'供应商',type:'select' as const,operators:['equals' as const],staticOptions:supplierNames,singleValue:true}]:[])],
      rows:[dateFilter,supplier?null:recordFilter('supplier',supplierFilter)],onClear:()=>update({order:'',q:'',supplier:'',shippedFrom:'',shippedTo:''}),onChange:rows=>{
       const date=rows.find(row=>row.field==='shippedDate');
       const lower=date?.operator==='onOrBefore'?'':date?.values[0]??'';
       const upper=date?.operator==='between'?date.values[1]??'':date?.operator==='onOrBefore'?date.values[0]??'':'';
       update({supplier:rows.find(row=>row.field==='supplier')?.values[0]??'',shippedFrom:lower,shippedTo:upper});
      }}}
     sort={{fields:[recordTimeSort('shippedDate','发货日期','shipped_asc','shipped_desc'),{field:'confirmed',label:'确认时间',type:'date',descending:'confirmed_desc',descLabel:'从晚到早',defaultDirection:'descending'}],value:params.get('sort')??'',onChange:value=>update({sort:value}),hint:'默认按发货日期从新到旧。排序应用于全部符合条件的发货明细。'}}/>}
    search={<WorkbenchSearch applied={search} matchFields={['shipmentNo','orderNumber','sku','supplier','actorName','note','shippedOn']} input={{'aria-label':'搜索发货批次',...list.inputProps,placeholder:'搜索出货单号、采购单号、SKU、供应商'}} clear={list.search?list.clearSearch:undefined}/>}
    menuItems={menuItems}
    empty={r.loading&&!r.data?<Loading/>:r.error&&!r.data?<ErrorBox message={r.error} requestId={r.errorRequestId} retry={r.reload}/>:<Empty>{hasConditions?<><span>没有符合条件的发货明细</span><span className="empty-action"><button className="button" onClick={()=>setParams({})}>清空筛选条件</button></span></>:'暂无发货记录'}</Empty>}
    footer={r.data&&<Pagination total={r.total} page={r.page} pageSize={r.pageSize} pageCount={r.pageCount} count={rows.length} label="发货记录分页" onPage={list.setPage} loading={r.loading} unit="条" sizeControl={{value:list.pageSize,options:[...orderPageSizes],onChange:list.setPageSize}}/>}
   />
   {exportOpen&&<ExportModal title="导出出货单" fields={SHIPMENT_EXPORT_FIELDS} exportPath="/shipments/export" userScope={`${user.role}:${user.id}:${user.supplierId??''}`} queryParams={{q:search,...queryExtra}} onClose={()=>setExportOpen(false)}
    scope={{total:r.total,loading:r.loading||list.search.trim()!==search,error:r.error,reload:r.reload,conditions:[locatedOrder&&'本款',search&&`搜索：${search}`,supplierFilter&&`供应商：${supplierFilter}`,shippedFrom&&`发货日期自 ${shippedFrom}`,shippedTo&&`发货日期至 ${shippedTo}`].filter(Boolean)}}/>}
 </>;
}
