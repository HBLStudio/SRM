import {useEffect,useMemo,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {ArrowRight,ArrowClockwise,Checks,PaperPlaneTilt,Plus,DownloadSimple,UploadSimple} from '@phosphor-icons/react';
import {type Order,type ShipmentRecord} from './api';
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
import {PurchaseNoBackfillModal} from './PurchaseNoBackfillModal';
import {ShipmentCreateModal} from './ShipmentCreateModal';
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
import {ListWorkbench,WorkbenchSearch} from './ListWorkbench';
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

export function OrdersPage({replies=false}:{replies?:boolean}){
 const {user}=useAuth();
 const list=useListQuery(replies?'replies':'orders');
 const {params,q:search,page,update}=list;
 const pageSize=orderPageSizes.find(size=>String(size)===params.get('pageSize'))??orderPageSizes[0];
 const supplier=user.role==='supplier';
 const canEditOrders=['superadmin','admin','buyer'].includes(user.role)&&!replies;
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
 const [selectedIds,setSelectedIds]=useState<string[]>([]);
 const [batchAction,setBatchAction]=useState<{kind:OrderBatchKind;orders:WorkflowOrder[]}|null>(null);
 const [expandedBatches,setExpandedBatches]=useState<ReadonlySet<string>>(()=>new Set());
 const [importCount,setImportCount]=useState<number|null>(null);
 const [backfillCount,setBackfillCount]=useState<number|null>(null);
 const rowHeightKey=`srm-order-row-heights:${user.role}:${user.id}`;
 const [rowHeights,setRowHeights]=useState<Record<string,number>>(()=>{
  try{const saved=JSON.parse(localStorage.getItem(rowHeightKey)??'{}');return saved&&typeof saved==='object'&&!Array.isArray(saved)?Object.fromEntries(Object.entries(saved).filter((entry):entry is [string,number]=>typeof entry[1]==='number'&&Number.isFinite(entry[1])).map(([id,height])=>[id,clampOrderRowHeight(height)])):{};}catch{return {};}
 });
 const filter=params.get('status')??'全部';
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
  status:filter==='全部'?'':filter,
  supplier:supplierFilter,
  category:categoryFilter,
  orderType:orderTypeFilter,
  contractType:contractTypeFilter,
  searchScope:searchScope==='all'?'':searchScope,
  filters:serializedFilters,
  filterLogic:advancedFilters.length>1&&filterLogic==='or'?'or':'',
  sort:sort||'updated',
  replies:replies?'1':''
 };
 const groupByBatch=!supplier&&!replies;
 const orderPath=listPath('/orders',page,search,{...queryExtra,groupByBatch:groupByBatch?'1':''},pageSize);
 const r=usePagedResource<WorkflowOrder>(orderPath,page,list.setPage,pageSize);
 const summary=useResource<OrderSummary>('/orders/summary');
 const availableFilters=supplier
  ?['全部','待发货','已逾期','已发齐','需关注']
  :['全部','待核对','待发货','已逾期','已发齐'];
 const scopeOptions=useMemo(()=>orderSearchScopeOptions(supplier),[supplier]);
 const [settledList,setSettledList]=useState<{scope:string;items:WorkflowOrder[];total:number;page:number;pageSize:number;pageCount:number}|null>(null);
 useEffect(()=>{
  if(r.data)setSettledList({scope:userScope,items:r.items,total:r.total,page:r.page,pageSize:r.pageSize,pageCount:r.pageCount});
 },[r.data,r.items,r.total,r.page,r.pageSize,r.pageCount,userScope]);
 const keepTable=Boolean(!r.data&&r.loading&&settledList?.scope===userScope);
 const visible=r.data?r.items:(keepTable?settledList!.items:[]);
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
 const reload=()=>{invalidateResource('/orders');r.reload();summary.reload();};
 const title=replies?'待我回复':supplier?(user.allSuppliers?'全部供应商订单':'我的订单'):'采购订单';
 const hasConditions=!!search||filter!=='全部'||!!supplierFilter||!!categoryFilter||!!orderTypeFilter||!!contractTypeFilter||advancedFilters.length>0;
 const scopeLabel=scopeOptions.find(item=>item.value===searchScope)?.label??'全部';
 const conditions=[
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
 const applyConditions=(values:Record<string,string>)=>update({status:'',q:'',searchScope:'',supplier:'',category:'',orderType:'',contractType:'',filters:'',filterLogic:'',...values});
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
 const emptyContent=hasConditions?<><span>{replies?'没有符合条件的待回复事项':'没有符合条件的订单'}</span><span className="empty-action"><button className="button" onClick={()=>applyConditions({})}>清空筛选条件</button></span></>:replies?<><span>暂无待回复事项</span><span className="empty-action"><Link className="button" to="/orders">查看我的订单<ArrowRight size={16}/></Link></span></>:supplier?'暂无订单。收到采购发布的订单后，会显示在这里。':'暂无采购订单。可打开「菜单」新建采购订单，或等待尚达 PCM 推送。';
 const statusCounts:Record<string,number|undefined>={
  '全部':summary.data?.metrics.total,
  '待核对':summary.data?.metrics.review,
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
 const menuItems:WorkbenchMenuItem[]=replies?[]:[{label:`导出 Excel${selectedIds.length?`（${selectedIds.length}）`:''}`,icon:<DownloadSimple/>,run:openExport}];
 if(canEditOrders&&selectedIds.length&&r.data&&!r.loading&&!r.error){
  const selected=new Set(selectedIds);
  const orders=visible.filter(order=>selected.has(order.id));
  if(orders.length)menuItems.unshift(
   {label:`批量采纳来源资料（${orders.length}）`,icon:<Checks/>,run:()=>setBatchAction({kind:'adopt',orders})},
   {label:`批量下发给供应商（${orders.length}）`,icon:<PaperPlaneTilt/>,run:()=>setBatchAction({kind:'publish',orders})},
  );
 }
 if(!supplier&&user.role!=='follower'&&!replies)menuItems.push(
  {label:'上传回填采购单号',icon:<UploadSimple/>,run:()=>{setBackfillCount(null);setBackfillOpen(true);}},
  {label:'新建采购订单',icon:<Plus/>,run:()=>{setImportCount(null);setCreateOpen(true);}},
 );
 return <>
  <h1 className="visually-hidden">{title}</h1>
  {readFailures.length>0&&<ErrorBox
   message={retainedLabels.length?`${failureMessage}。仍显示上次成功读取的${retainedLabels.join('和')}。`:failureMessage}
   requestDetails={readFailures.filter(({resource})=>resource.errorRequestId).map(({label,resource})=>({label,requestId:resource.errorRequestId}))}
   retry={retryableFailures.length?()=>retryableFailures.forEach(({resource})=>resource.reload()):undefined}
  />}
  <ListWorkbench sectionRef={workbench} scrollMode={scrollMode} fitViewport menuItems={menuItems}
   overview={<div className="filters" aria-label="订单筛选">{availableFilters.map(f=><button key={f} aria-pressed={filter===f} className={filter===f?'selected':''} onClick={()=>update({status:f==='全部'?'':f})}><span>{f}</span><strong className="filter-count">{statusCounts[f]??'—'}</strong></button>)}</div>}
   filters={<OrderFilterSort controls={listControls}/>}
   search={<WorkbenchSearch scope={<OrderSearchScopePicker value={searchScope} options={scopeOptions} onChange={nextScope=>update({searchScope:nextScope==='all'?'':nextScope})}/>} input={{'aria-label':'搜索订单',...list.inputProps,placeholder:supplier?'搜索采购单号、SKU、材质款式；多关键词用空格分隔':'搜索采购单号、SKU、供应商、跟单员；多关键词用空格分隔'}} clear={list.search?list.clearSearch:undefined}/>}
   settings={<>
      <OrderDisplayControls scrollMode={scrollMode} onScrollModeChange={scrollMode=>updateDisplay({scrollMode})} horizontalScrollbarPosition={horizontalScrollbarPosition} onHorizontalScrollbarPositionChange={horizontalScrollbarPosition=>updateDisplay({horizontalScrollbarPosition})} hasCustomRowHeights={Object.keys(rowHeights).length>0} onResetRowHeights={()=>setRowHeights({})}/>
      {!replies&&<OrderFieldConfiguration fields={ORDER_TABLE_COLUMNS} fieldAccess={id=>orderColumnAccess(id,canEditOrders)} order={columnPreferences.order} visible={columnPreferences.visible} onOrderChange={columnPreferences.setOrder} onVisibleChange={columnPreferences.setVisible} onReset={()=>{columnPreferences.reset();setColumnWidths({});}} onLocate={locateColumn}/>}
   </>}
   conditions={<OrderFilterPresets key={`${userScope}:${replies}`} scope={`${userScope}:${replies?'replies':'orders'}`} conditions={conditions} rawValues={{q:search,searchScope:searchScope==='all'?'':searchScope,status:filter==='全部'?'':filter,supplier:supplierFilter,category:categoryFilter,orderType:orderTypeFilter,contractType:contractTypeFilter,filters:serializedFilters,filterLogic:advancedFilters.length>1&&filterLogic==='or'?'or':''}} onRemove={removeCondition} onApply={applyConditions}/>}
   actions={selectedIds.length>0&&<div className="selection-status"><span>已选择 {selectedIds.length} 笔</span><button type="button" className="text-button" onClick={()=>setSelectedIds([])}>清除</button></div>}>
   {importCount!==null&&<div className="alert success" role="status">已新增 {importCount} 笔待核对下发订单。</div>}
   {backfillCount!==null&&<div className="alert success" role="status">已成功回填 {backfillCount} 笔订单的采购单号。</div>}
   {r.loading&&!r.data&&!keepTable?<Loading/>:r.error&&!r.data?null:<>
    {(!replies||visible.length>0)&&<>
     <OrderTable queryKey={orderPath} orders={visible} groupByBatch={groupByBatch} batchExpansion={{expanded:expandedBatches,onChange:setBatchExpanded}} onCollapseBatch={removeSelection} columnOrder={columnPreferences.order} visibleColumnIds={columnPreferences.visible} columnWidths={columnWidths} onColumnWidthChange={(column,width)=>setColumnWidths(current=>({...current,[column]:width}))} onColumnWidthReset={column=>setColumnWidths(current=>{const next={...current};delete next[column];return next;})} selectedIds={selectedIds} onToggleSelected={toggleSelected} onToggleVisible={toggleVisible} rowHeights={rowHeights} onRowHeightChange={(id,height)=>setRowHeights(current=>{const next={...current};if(height===undefined)delete next[id];else next[id]=height;return next;})} scrollMode={scrollMode} horizontalScrollbarPosition={horizontalScrollbarPosition} renderHeaderMenu={column=><OrderHeaderMenu id={column.id} label={column.label} controls={listControls}/>} page={displayPage} pageSize={displayPageSize} canPaste={canEditOrders} isSupplier={supplier} onDataChanged={reload} replyMode={replies}/>
    </>}
    {!visible.length&&<Empty>{emptyContent}</Empty>}
    <Pagination total={displayTotal} page={displayPage} pageSize={displayPageSize} pageCount={displayPageCount} count={visible.length} label="订单分页" onPage={list.setPage} loading={r.loading} unit="笔" summary={groupByBatch?`本页 ${visible.length} 笔订单（含收起记录），共 ${displayTotal} 笔订单。同批订单同页。`:undefined} sizeControl={{value:pageSize,options:orderPageSizes,onChange:size=>update({pageSize:String(size)})}}/>
   </>}
  </ListWorkbench>
  {createOpen&&<OrderCreateModal onClose={()=>setCreateOpen(false)} onCreated={count=>{setCreateOpen(false);setImportCount(count??null);if(count)applyConditions({status:'待核对',sort:''});reload();}}/>}
  {backfillOpen&&<PurchaseNoBackfillModal onClose={()=>setBackfillOpen(false)} onCompleted={count=>{setBackfillOpen(false);setBackfillCount(count);reload();}}/>}
  {batchAction&&<OrderBatchActions {...batchAction} onClose={()=>setBatchAction(null)} onCompleted={ids=>{removeSelection(ids);reload();}}/>}
  {exportOpen&&<ExportModal title="导出采购订单" description={selectedIds.length?`本次导出已选择的 ${selectedIds.length} 笔订单，可选导出字段。`:'本次导出当前筛选条件下的订单，可选导出字段。'} fields={supplier?SUPPLIER_ORDER_EXPORT_FIELDS:ORDER_EXPORT_FIELDS} exportPath="/orders/export" userScope={userScope} queryParams={exportQuery} onClose={closeExport}/ >}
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
 const [createOpen,setCreateOpen]=useState(false);
 const [exportOpen,setExportOpen]=useState(false);
 const queryExtra={supplier:supplierFilter,shippedFrom,shippedTo,sort};
 const hasConditions=!!search||!!supplierFilter||!!shippedFrom||!!shippedTo;
 const path=listPath('/shipments',page,search,queryExtra);
 const r=usePagedResource<ShipmentRecord>(path,page,list.setPage);
 const rows=r.items;
 const status=r.data?<span className="page-status">{r.error?'读取失败 · 保留上次结果 · ':''}共 {r.total} 批 · 当前载入 {rows.length} 批</span>:undefined;
 const reload=()=>{invalidateResource('/shipments','/orders');r.reload();};
 const menuItems:WorkbenchMenuItem[]=[
  {label:'导出 Excel',icon:<DownloadSimple/>,run:()=>setExportOpen(true)},
  ...(supplier?[{label:'新建出货单',icon:<Plus/>,run:()=>setCreateOpen(true)}]:[]),
  {label:'刷新',icon:<ArrowClockwise/>,run:reload},
 ];
 return <>
  <h1 className="visually-hidden">发货记录</h1>
  {r.error&&r.data&&<div className="list-error"><ErrorBox message={`${r.error}；下方保留了上次成功读取的发货记录。`} requestId={r.errorRequestId} retry={r.reload}/></div>}
  <ShipmentTable rows={rows} offset={(r.page-1)*r.pageSize} queryKey={path}
   overview={<div className="shipment-workbench-overview"><strong>正式发货批次</strong>{status}</div>}
   filters={<RecordWorkbenchConditions search={search} onSearch={q=>update({q})}
    filter={{fields:[{field:'shippedDate',label:'发货日期',type:'date',operators:['between','onOrAfter','onOrBefore']},...(!supplier?[{field:'supplier',label:'供应商',type:'select' as const,operators:['equals' as const],staticOptions:supplierNames,singleValue:true}]:[])],
     rows:[dateFilter,supplier?null:recordFilter('supplier',supplierFilter)],onClear:()=>update({q:'',supplier:'',shippedFrom:'',shippedTo:''}),onChange:rows=>{
      const date=rows.find(row=>row.field==='shippedDate');
      const lower=date?.operator==='onOrBefore'?'':date?.values[0]??'';
      const upper=date?.operator==='between'?date.values[1]??'':date?.operator==='onOrBefore'?date.values[0]??'':'';
      update({supplier:rows.find(row=>row.field==='supplier')?.values[0]??'',shippedFrom:lower,shippedTo:upper});
     }}}
    sort={{fields:[recordTimeSort('shippedDate','发货日期','shipped_asc','shipped_desc'),{field:'confirmed',label:'确认时间',type:'date',descending:'confirmed_desc',descLabel:'从晚到早',defaultDirection:'descending'}],value:params.get('sort')??'',onChange:value=>update({sort:value}),hint:'默认按发货日期从新到旧。排序应用于全部符合条件的发货批次。'}}/>}
   search={<WorkbenchSearch input={{'aria-label':'搜索发货批次',...list.inputProps,placeholder:'搜索出货单号、采购单号、SKU、供应商'}} clear={list.search?list.clearSearch:undefined}/>}
   menuItems={menuItems}
   empty={r.loading&&!r.data?<Loading/>:r.error&&!r.data?<ErrorBox message={r.error} requestId={r.errorRequestId} retry={r.reload}/>:<Empty>{hasConditions?<><span>没有符合条件的发货批次</span><span className="empty-action"><button className="button" onClick={()=>setParams({})}>清空筛选条件</button></span></>:'暂无已正式确认的出货单记录。'}</Empty>}
   footer={r.data&&<Pagination total={r.total} page={r.page} pageSize={r.pageSize} pageCount={r.pageCount} count={rows.length} label="发货记录分页" onPage={list.setPage} loading={r.loading} unit="批"/>}
  />
  {createOpen&&<ShipmentCreateModal onClose={()=>setCreateOpen(false)} onCreated={()=>{setCreateOpen(false);reload();}}/>}
  {exportOpen&&<ExportModal title="导出出货单" fields={SHIPMENT_EXPORT_FIELDS} exportPath="/shipments/export" userScope={`${user.role}:${user.id}:${user.supplierId??''}`} queryParams={{q:search,...queryExtra}} onClose={()=>setExportOpen(false)}/>}
 </>;
}
