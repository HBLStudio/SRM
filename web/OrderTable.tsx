import {useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode,type ClipboardEvent,type KeyboardEvent as ReactKeyboardEvent,type PointerEvent as ReactPointerEvent} from 'react';
import {Link} from 'react-router-dom';
import {useWorkbenchDisplay} from './useWorkbenchDisplay';
import {useOrderCheckboxDrag} from './useOrderCheckboxDrag';
import {WorkbenchRowMenuButton,useWorkbenchMenu,workbenchRowMenu,type WorkbenchMenuItem} from './WorkbenchMenu';
import {ChevronRight, FilePenLine, ListChecks, Send, Truck, ChevronDown as CaretDown, Pencil as PencilSimple} from 'lucide-react';
import {orderListLink} from './order-list-links';
import {OrderTaskModal,type OrderTask} from './OrderTaskModal';
import {api,type Order,type OrderWorkflow,qty,orderStatus,isOverdue,isQtyPositive,isQtyZero} from './api';
import {Badge,Modal,invalidateResource} from './common';
import {SelectTag} from './SelectTag';
import {PersonBadge} from './PersonBadge';
import {categoryFromContractType} from '../shared/order-fields';
import type {ListColumnDefinition} from './list-column-preferences';
import {SelectField} from './components/SelectField';
import {OrderGridResizeHandle} from './OrderGridResizeHandle';
import {OrderColumnHelp,orderColumnIcon} from './OrderColumnHelp';
import {OrderImageCell,OrderImagePreviewProvider} from './OrderImagePreview';
import {OrderNumberText} from './OrderNumberText';
import {OrderTextReader,OrderTextSummary} from './OrderTextReader';
import {BusinessTime,formatDateTime} from './BusinessTime';
import {OrderTableScroller,useOrderPageTableHeader} from './OrderTableScroller';
import {useOrderVisibleRows} from './useOrderVisibleRows';
import {revealWorkbenchCell,useRestoreWorkbenchCell,useWorkbenchReturn} from './useWorkbenchReturn';
import type {OrderHorizontalScrollbarPosition,OrderScrollMode} from './OrderWorkbenchControls';
import {ORDER_BATCH_INDEX_WIDTH,ORDER_CHECKBOX_WIDTH,ORDER_DEFAULT_ROW_HEIGHT,ORDER_INDEX_WIDTH,ORDER_MAX_COLUMN_WIDTH,ORDER_MAX_ROW_HEIGHT,ORDER_MIN_COLUMN_WIDTH,ORDER_MIN_ROW_HEIGHT,orderRowTextLineCount} from './order-grid-sizing';

export const ORDER_TABLE_COLUMNS:ListColumnDefinition[]=[
 {id:'sku',label:'SKU'},
 {id:'effectiveQuantity',label:'采购数量'},
 {id:'shippedQuantity',label:'已发数量'},
 {id:'remainingQuantity',label:'剩余数量'},
 {id:'supplier',label:'供应商'},
 {id:'dueDate',label:'最晚交期'},
 {id:'category',label:'品类'},
 {id:'orderType',label:'订单类型'},
 {id:'purchaseDate',label:'采购日期'},
 {id:'downloadedAt',label:'供应商首次下载'},
 {id:'productImage',label:'产品图片'},
 {id:'requirements',label:'生产要求'},
 {id:'finalImage',label:'最终确认图片'},
 {id:'unit',label:'采购单位'},
 {id:'material',label:'材质'},
 {id:'style',label:'款式'},
 {id:'silverPrice',label:'银价'},
 {id:'stoneWeight',label:'石头重量'},
 {id:'singleSilverWeight',label:'单个银重'},
 {id:'totalSilverWeight',label:'总银重'},
 {id:'laborFee',label:'工费'},
 {id:'versionFee',label:'版费'},
 {id:'sampleFee',label:'样品费'},
 {id:'totalAmount',label:'合计'},
 {id:'follower',label:'跟单员'},
 {id:'notes',label:'供应商备注'},
 {id:'status',label:'状态'},
];

export function migrateOrderQuantityColumns(value:unknown){
 if(!value||typeof value!=='object')return value;
 const saved=value as {order?:unknown;visible?:unknown};
 if(!Array.isArray(saved.order))return value;
 const defaults=ORDER_TABLE_COLUMNS.map(field=>field.id);
 const previous=['category','orderType','supplier','purchaseDate','downloadedAt','dueDate','sku','productImage','requirements','finalImage','effectiveQuantity','shippedQuantity','remainingQuantity',...defaults.slice(13)];
 if(previous.length===saved.order.length&&saved.order.every((id,index)=>id===previous[index]))return {...saved,order:defaults};
 if(!saved.order.includes('deliveryProgress'))return value;
 const quantityColumns=['shippedQuantity','remainingQuantity'];
 const anchor=saved.order.includes('effectiveQuantity')?'effectiveQuantity':'deliveryProgress';
 const order=saved.order.flatMap(id=>{
  if(id===anchor)return id==='deliveryProgress'?quantityColumns:[id,...quantityColumns];
  return id==='deliveryProgress'?[]:[id];
 });
 const visible=Array.isArray(saved.visible)?saved.visible.flatMap(id=>id==='deliveryProgress'?quantityColumns:[id]):saved.visible;
 return {order,visible};
}

const defaultColumnWidths:Record<string,number>={number:160,sourceBatchNo:128,category:96,orderType:104,supplier:144,purchaseDate:120,dueDate:112,sku:160,productImage:184,requirements:300,finalImage:176,effectiveQuantity:102,shippedQuantity:102,remainingQuantity:102,unit:104,material:112,style:128,silverPrice:100,stoneWeight:112,singleSilverWeight:112,totalSilverWeight:112,laborFee:100,versionFee:100,sampleFee:100,totalAmount:112,follower:132,notes:240,status:184};
const generalColumnWidth=128;
const minUnfrozenSpace=112;

type CellPoint={row:string;column:string};
type CellRange={anchor:CellPoint;focus:CellPoint;wholeColumn?:true};
type BatchUpdate={orderId:string;number:string;patch:Record<string,unknown>};
type BatchChange={orderId:string;orderName:string;column:string;before:string;after:string};
type PasteBatch={updates:BatchUpdate[];changes:BatchChange[];issues:string[]};
type PurchaseNumberFill={batchNo?:string;number:string;source:{id:string;previousNumber:string|null};targets:{id:string;previousNumber:string|null}[]};
type CellEdit={orderId:string;column:string;value:string};
type FillDrag={column:string;sourceIndex:number;targetIndex:number;pointerId:number;layout:string;value:string};
type SelectionDrag={anchor:CellPoint;pointerId:number;focus:CellPoint};
function bounds(first:number,second:number){return [Math.min(first,second),Math.max(first,second)] as const;}
function firstDownload(order:Order){
 return 'downloadedAt' in order&&typeof order.downloadedAt==='string'?order.downloadedAt:null;
}
function OrderAttention({order}:{order:Order}){
 const urgent='urgent' in order&&order.urgent===true;
 const pending='pendingChanges' in order?Number(order.pendingChanges):0;
 if(!urgent&&!(pending>0))return null;
 return <span className="order-number-flags">
  {urgent&&<strong>加急</strong>}
  {pending>0&&<Link to={{pathname:'/changes',search:'?'+new URLSearchParams({status:'待确认',order:order.id})}}
   aria-label={`有待确认变更：${order.sku||order.purchaseNo||'本款'}，${pending} 条`} title={`查看本款 ${pending} 条待确认变更`}>
   <span>{pending} 条</span><span>变更</span>待确认
  </Link>}
 </span>;
}

function cellText(order:Order,column:string){
 if(column==='sourceBatchNo')return order.sourceBatchNo??'';
 if(column==='downloadedAt'){
  const stamp=firstDownload(order);
  return order.status==='review'?'—':stamp?formatDateTime(stamp):'未下载';
 }
 const values:Record<string,unknown>={number:order.purchaseNo??'',category:order.category||categoryFromContractType(order.contractType),orderType:order.orderType,supplier:order.supplierName,purchaseDate:order.purchaseDate,dueDate:order.dueDate,sku:order.sku,productImage:order.productImageUrl,requirements:order.requirements,finalImage:order.finalConfirmImageUrl,effectiveQuantity:order.effectiveQuantity,shippedQuantity:order.shippedQuantity,remainingQuantity:order.remainingQuantity,unit:order.unit,material:order.material,style:order.style,silverPrice:order.silverPrice,stoneWeight:order.stoneWeight,singleSilverWeight:order.singleSilverWeight,totalSilverWeight:order.totalSilverWeight,laborFee:order.laborFee,versionFee:order.versionFee,sampleFee:order.sampleFee,totalAmount:order.totalAmount,follower:order.follower,notes:order.notes,status:orderStatus(order)};
 const value=values[column];
 return value===null||value===undefined?'':String(value);
}
function quoteTsv(value:string){return /[\t\r\n"]/.test(value)?`"${value.replace(/"/g,'""')}"`:value;}
function parseTsv(value:string){
 const rows:string[][]=[[]];let cell='',quoted=false;
 for(let index=0;index<value.length;index++){
  const character=value[index]!;
  if(quoted){if(character==='"'&&value[index+1]==='"'){cell+='"';index++;}else if(character==='"')quoted=false;else cell+=character;continue;}
  if(character==='"'&&cell===''){quoted=true;continue;}
  if(character==='\t'){rows.at(-1)!.push(cell);cell='';continue;}
  if(character==='\n'){rows.at(-1)!.push(cell);cell='';rows.push([]);continue;}
  if(character==='\r')continue;
  cell+=character;
 }
 rows.at(-1)!.push(cell);
 if(rows.length>1&&rows.at(-1)!.length===1&&rows.at(-1)![0]==='')rows.pop();
 return rows;
}
function pastePatch(column:string,raw:string):Record<string,unknown>|null{
 const value=raw.trim();
 if(column==='number'){if(!value||value.length>100)throw new Error('采购单号不能为空且不超过 100 个字符');return{number:value};}
 if(column==='category'){if(!['银','非银','金货','易发配件'].includes(value))throw new Error('品类须为银、非银、金货或易发配件');return{category:value};}
 if(column==='orderType'){if(!['大货','样品'].includes(value))throw new Error('订单类型须为大货或样品');return{orderType:value};}
 if(column==='effectiveQuantity'){if(!/^\d+(?:\.\d{1,4})?$/.test(value)||Number(value)<=0)throw new Error('采购数量须为大于 0 的数字');return{quantity:value};}
 if(column==='sku'){if(!value||value.length>200)throw new Error('SKU 不能为空且不超过 200 个字符');return{sku:value};}
 if(column==='unit'){if(!value||value.length>40)throw new Error('采购单位不能为空且不超过 40 个字符');return{unit:value};}
 if(column==='material'||column==='style'){if(value.length>200)throw new Error('内容不能超过 200 个字符');return{[column]:value};}
 if(column==='requirements'){if(raw.length>10000)throw new Error('生产要求不能超过 10000 个字符');return{requirements:raw};}
 if(['silverPrice','stoneWeight','singleSilverWeight','laborFee','versionFee','sampleFee'].includes(column)){if(value&&!/^\d+(?:\.\d{1,6})?$/.test(value))throw new Error('数值须为不小于 0 的数字');return{[column]:value};}
 if(column==='follower'){if(value.length>100)throw new Error('跟单员不能超过 100 个字符');return{follower:value};}
 if(column==='notes'){if(raw.length>5000)throw new Error('供应商备注不能超过 5000 个字符');return{notes:raw};}
 if(column==='dueDate'){if(value&&!/^\d{4}-\d{2}-\d{2}$/.test(value))throw new Error('最晚交期须为 YYYY-MM-DD');return{dueDate:value};}
 return null;
}

const COMPACT_COLUMN_IDS=['category','orderType','supplier','purchaseDate','dueDate','sku','effectiveQuantity','shippedQuantity','remainingQuantity','status'];
const EDITABLE_COLUMN_IDS=['number','category','orderType','sku','effectiveQuantity','unit','material','style','requirements','silverPrice','stoneWeight','singleSilverWeight','laborFee','versionFee','sampleFee','follower','notes','dueDate'];

export function orderColumnAccess(column:string,canEdit:boolean){
 return canEdit&&EDITABLE_COLUMN_IDS.includes(column)?'editable':'readonly';
}
const CHOICE_COLUMNS=['category','orderType'];
const columnLabel=(column:string)=>column==='sourceBatchNo'?'采购批次号':ORDER_TABLE_COLUMNS.find(item=>item.id===column)?.label??'采购单号';
const orderName=(order:Order)=>order.purchaseNo||order.sku||'采购单号待填写';
const isEditable=(order:Order,column:string)=>order.canManage!==false&&order.status==='review'&&EDITABLE_COLUMN_IDS.includes(column)&&(order.orderSource==='manual'||column==='number');
const isFillable=(order:Order,column:string)=>isEditable(order,column);
const canFillTarget=(_source:Order,target:Order,column:string)=>isFillable(target,column);
const numberFillRule='采购单号只可向待下发订单填充，已下发订单不会修改';

function groupOrderRows(orders:Order[],groupByBatch:boolean){
 const batches=new Map<string,Order[]>(),groups:Order[][]=[];
 for(const order of orders){
  const batch=groupByBatch?order.sourceBatchNo:null;
  const existing=batch?batches.get(batch):undefined;
  if(existing){existing.push(order);continue;}
  const group=[order];groups.push(group);
  if(batch)batches.set(batch,group);
 }
 return groups;
}

export function OrderTable({orders:allOrders,queryKey,groupByBatch=false,batchExpansion,compact=false,columnOrder,visibleColumnIds,columnWidths={},onColumnWidthChange,onColumnWidthReset,selectedIds=[],onToggleSelected,onToggleVisible,page=1,pageSize=20,rowHeights={},defaultRowHeight=ORDER_DEFAULT_ROW_HEIGHT,onRowHeightChange,scrollMode='page',horizontalScrollbarPosition='top',renderHeaderMenu,canPaste=false,isSupplier=false,onDataChanged,replyMode=false}:{orders:Order[];queryKey?:string;groupByBatch?:boolean;batchExpansion?:{expanded:ReadonlySet<string>;onChange:(batchNo:string,expanded:boolean)=>void};compact?:boolean;columnOrder?:string[];visibleColumnIds?:string[];columnWidths?:Record<string,number>;onColumnWidthChange?:(column:string,width:number)=>void;onColumnWidthReset?:(column:string)=>void;selectedIds?:string[];onToggleSelected?:(id:string)=>void;onToggleVisible?:(checked:boolean,ids:string[])=>void;page?:number;pageSize?:number;rowHeights?:Record<string,number>;defaultRowHeight?:number;onRowHeightChange?:(id:string,height?:number)=>void;scrollMode?:OrderScrollMode;horizontalScrollbarPosition?:OrderHorizontalScrollbarPosition;renderHeaderMenu?:(column:ListColumnDefinition)=>ReactNode;canPaste?:boolean;isSupplier?:boolean;onDataChanged?:()=>void;replyMode?:boolean}){
 const openMenu=useWorkbenchMenu();
 const [heightPreview,setHeightPreview]=useState<{id:string;height:number}|null>(null);
 const [widthPreview,setWidthPreview]=useState<{id:string;width:number}|null>(null);
 const [viewportWidth,setViewportWidth]=useState(0);
 const [taskTarget,setTaskTarget]=useState<{order:Order;task:OrderTask}|null>(null);
 const [publishUrgent,setPublishUrgent]=useState(false);
 const [publishTarget,setPublishTarget]=useState<(Order&OrderWorkflow)|null>(null);
 const [publishNumber,setPublishNumber]=useState('');
 const [publishSaving,setPublishSaving]=useState(false);
 const [publishError,setPublishError]=useState('');
 const groups=useMemo(()=>groupOrderRows(allOrders,groupByBatch&&!compact),[allOrders,groupByBatch,compact]);
 const expandedBatches=batchExpansion?.expanded;
 const batchAnchor=useRef<{button:HTMLButtonElement;top:number}|null>(null);
 const visibleRows=useMemo(()=>groups.flatMap((group,index)=>{
  const batch=group[0]?.sourceBatchNo;
  const expanded=Boolean(batch&&expandedBatches?.has(batch));
  return (expanded?group:group.slice(0,1)).map((order,childIndex)=>({order,group,index,childIndex,expanded}));
 }),[groups,expandedBatches]);
 const orders=useMemo(()=>visibleRows.map(row=>row.order),[visibleRows]);
 const pageOrders=useMemo(()=>groups.flat(),[groups]);
 const rowIndexes=useMemo(()=>new Map(orders.map((order,index)=>[order.id,index])),[orders]);
 const hasChildren=groups.some(group=>group.length>1);
 const batchTones=useMemo(()=>{
  const tones=new Map<string,number>();
  let next=0;
  for(const group of groups){
   const batch=group[0]?.sourceBatchNo;
   if(batch&&group.length>1&&!tones.has(batch)){
    tones.set(batch,next%4);
    next+=1;
   }
  }
  return tones;
 },[groups]);
 const [hoveredBatchNo,setHoveredBatchNo]=useState<string|null>(null);
 const headerCheckbox=useRef<HTMLInputElement>(null);
 const selected=new Set(selectedIds);
 const dragCheckbox=useOrderCheckboxDrag(visibleRows,selected,onToggleVisible,clearGridSelection);
 const pageSelected=pageOrders.filter(order=>selected.has(order.id)).length;
 const allPageSelected=pageOrders.length>0&&pageSelected===pageOrders.length;
 useEffect(()=>{if(headerCheckbox.current)headerCheckbox.current.indeterminate=pageSelected>0&&!allPageSelected;},[pageSelected,allPageSelected]);
 const headRef=useRef<HTMLTableSectionElement>(null);
 useOrderPageTableHeader(headRef,!compact&&scrollMode==='page');
 const [cellRange,setCellRange]=useState<CellRange|null>(null);
 const selectedColumn=cellRange?.wholeColumn?cellRange.anchor.column:null;
 const [activeCell,setActiveCell]=useState<CellPoint|null>(null);
 const [cellEdit,setCellEdit]=useState<CellEdit|null>(null);
 const [reading,setReading]=useState<CellPoint|null>(null);
 const readingOrder=reading?orders.find(order=>order.id===reading.row):undefined;
 const [cellSaving,setCellSaving]=useState(false);
 const cellSavingRef=useRef(false);
 const [cellNotice,setCellNotice]=useState('');
 const [pasteBatch,setPasteBatch]=useState<PasteBatch|null>(null);
 const [pasteSaving,setPasteSaving]=useState(false);
 const pasteSavingRef=useRef(false);
 const [pasteResult,setPasteResult]=useState<string[]|null>(null);
 const selecting=useRef<SelectionDrag|null>(null);
 const suppressCellClick=useRef(false);
 const scrollRef=useRef<HTMLDivElement>(null);
 const windowRows=!compact&&orders.length>100;
 const multilineEditRow=cellEdit&&(cellEdit.column==='requirements'||cellEdit.column==='notes')?cellEdit.orderId:null;
 const {display:{rowHeight:preferredHeight}}=useWorkbenchDisplay();
 const chosenOrder=compact?COMPACT_COLUMN_IDS:(columnOrder??ORDER_TABLE_COLUMNS.map(column=>column.id));
 const chosenVisible=compact?COMPACT_COLUMN_IDS:(visibleColumnIds??chosenOrder);
 const showProductImage=chosenVisible.includes('productImage')&&chosenOrder.includes('productImage');
 const showFinalImage=chosenVisible.includes('finalImage')&&chosenOrder.includes('finalImage');
 const baseHeights=useMemo(()=>orders.map(order=>{
  if(heightPreview?.id===order.id)return heightPreview.height;
  if(rowHeights[order.id]!==undefined)return rowHeights[order.id]!;
  if(compact)return defaultRowHeight;
  if(preferredHeight!=='auto')return preferredHeight;
  const needsSpace=(showProductImage&&order.productImageUrl)||(showFinalImage&&order.finalConfirmImageUrl)||order.sourceConflict||order.replyKind||Number(order.pendingCount)>0;
  return needsSpace||viewportWidth<740?defaultRowHeight:ORDER_MIN_ROW_HEIGHT;
 }),[orders,heightPreview,rowHeights,compact,defaultRowHeight,preferredHeight,viewportWidth,showProductImage,showFinalImage]);
 const windowHeights=useMemo(()=>orders.map((order,index)=>{
  const height=baseHeights[index]!;
  if(multilineEditRow===order.id)return Math.max(height,168);
  return windowRows&&order.sourceConflict&&(order.replyKind||Number(order.pendingCount)>0)?Math.max(height,72):height;
 }),[orders,baseHeights,multilineEditRow,windowRows]);
 const rowWindow=useOrderVisibleRows(windowHeights,windowRows,scrollMode,scrollRef);
 const keyboardMove=useRef<CellPoint|null>(null);
 useLayoutEffect(()=>{
  const next=keyboardMove.current;
  if(!next||next!==activeCell)return;
  keyboardMove.current=null;
  focusCell(next);
  rowWindow.syncViewport.current?.();
 },[activeCell,rowWindow.syncViewport]);
 useLayoutEffect(()=>{
  const anchor=batchAnchor.current;batchAnchor.current=null;
  if(!anchor?.button.isConnected)return;
  const scroll=scrollRef.current;
  if(scroll)scroll.scrollTop+=anchor.button.getBoundingClientRect().top-anchor.top;
  const difference=anchor.button.getBoundingClientRect().top-anchor.top;
  if(Math.abs(difference)>1)window.scrollBy(0,difference);
 },[expandedBatches]);
 const fillDrag=useRef<FillDrag|null>(null);
 const [fillPreview,setFillPreview]=useState<FillDrag|null>(null);
 const ordersRef=useRef(orders);
 const layoutRef=useRef('');
 const activeFillValue=useRef<(order:Order,column:string)=>string>(cellText);
 const prepareFillRef=useRef<(sourceIndex:number,targetIndex:number,columns:string[])=>void>(()=>undefined);
 activeFillValue.current=(order,column)=>cellEdit?.orderId===order.id&&cellEdit.column===column?cellEdit.value:cellText(order,column);
 ordersRef.current=orders;
 const byId=new Map(ORDER_TABLE_COLUMNS.map(column=>[column.id,column]));
 const displayColumns=chosenOrder.filter(id=>chosenVisible.includes(id)).map(id=>byId.get(id)).filter((column):column is ListColumnDefinition=>Boolean(column));
 const cellColumns=['number',...(!compact?['sourceBatchNo']:[]),...displayColumns.map(column=>column.id)];
 const sized=!compact&&Boolean(onColumnWidthChange);
 useEffect(()=>{
  const viewport=scrollRef.current;if(!sized||!viewport)return;
  const measure=()=>setViewportWidth(viewport.clientWidth);
  measure();const observer=new ResizeObserver(measure);observer.observe(viewport);
  return ()=>observer.disconnect();
 },[sized]);
 const savedWidth=(id:string)=>columnWidths[id]??defaultColumnWidths[id]??generalColumnWidth;
 const widthOf=(id:string)=>widthPreview?.id===id?widthPreview.width:savedWidth(id);
 const indexWidth=hasChildren?ORDER_BATCH_INDEX_WIDTH:ORDER_INDEX_WIDTH;
 const colWidths=[ORDER_CHECKBOX_WIDTH,indexWidth,...cellColumns.map(widthOf)];
 const selectorWidth=ORDER_CHECKBOX_WIDTH+indexWidth;
 const unpinNumber=sized&&viewportWidth>0&&selectorWidth+savedWidth('number')+minUnfrozenSpace>viewportWidth;
 const tableStyle=sized?{width:colWidths.reduce((sum,width)=>sum+width,0),'--order-checkbox-width':`${ORDER_CHECKBOX_WIDTH}px`,'--order-index-width':`${indexWidth}px`,'--order-number-left':`${selectorWidth}px`} as CSSProperties:undefined;
 const columnResize=(column:string,label:string)=>sized&&onColumnWidthChange&&onColumnWidthReset&&<OrderGridResizeHandle axis="column" label={`调整${label}列宽`} size={widthOf(column)} min={ORDER_MIN_COLUMN_WIDTH} max={ORDER_MAX_COLUMN_WIDTH} step={10} largeStep={50} onPreview={width=>setWidthPreview(width===undefined?null:{id:column,width})} onCommit={width=>onColumnWidthChange(column,width)} onReset={()=>onColumnWidthReset(column)}/>;
 const layout=JSON.stringify([orders.map(order=>order.id),cellColumns]);
 layoutRef.current=layout;
 const pointAt=(row:string,column:string)=>({row,column});
 const rangeContains=(row:string,column:string)=>{
  if(!cellRange)return false;
  const rowA=rowIndexes.get(cellRange.anchor.row)??-1,rowB=rowIndexes.get(cellRange.focus.row)??-1,columnA=cellColumns.indexOf(cellRange.anchor.column),columnB=cellColumns.indexOf(cellRange.focus.column),rowIndex=rowIndexes.get(row)??-1,columnIndex=cellColumns.indexOf(column);
  if([rowA,rowB,columnA,columnB,rowIndex,columnIndex].some(index=>index<0))return false;
  const [top,bottom]=bounds(rowA,rowB),[left,right]=bounds(columnA,columnB);
  return rowIndex>=top&&rowIndex<=bottom&&columnIndex>=left&&columnIndex<=right;
 };
 useEffect(()=>{setActiveCell(null);setCellRange(null);setCellEdit(null);setReading(null);setCellNotice('');setPasteBatch(null);},[queryKey]);
 useEffect(()=>{if(activeCell&&(!orders.some(order=>order.id===activeCell.row)||!cellColumns.includes(activeCell.column))){setActiveCell(null);setCellRange(null);}},[orders,cellColumns,activeCell]);
 useEffect(()=>{if(selectedColumn&&!cellColumns.includes(selectedColumn))setCellRange(null);},[cellColumns,selectedColumn]);
 useEffect(()=>{if(fillDrag.current&&fillDrag.current.layout!==layout){fillDrag.current=null;setFillPreview(null);setCellNotice('订单列表已变化，已取消下拉填充。');}},[layout]);
 useEffect(()=>{
  let position:{x:number;y:number}|null=null,frame=0;
  const hitCell=(x:number,y:number)=>{
   const cell=document.elementFromPoint(x,y)?.closest<HTMLElement>('td[data-grid-cell]');
   return cell&&scrollRef.current?.contains(cell)?cell:undefined;
  };
  const updateTarget=()=>{
   if(!position)return;
   const hit=hitCell(position.x,position.y),row=hit?.dataset.rowId,column=hit?.dataset.columnId;
   if(!row||!column)return;
   const drag=fillDrag.current;
   if(drag){
    if(column!==drag.column)return;
    const index=Math.max(drag.sourceIndex,ordersRef.current.findIndex(order=>order.id===row));
    if(index!==drag.targetIndex){const next={...drag,targetIndex:index};fillDrag.current=next;setFillPreview(next);}
   }else if(selecting.current&&(selecting.current.focus.row!==row||selecting.current.focus.column!==column)){
    const focus={row,column};selecting.current.focus=focus;suppressCellClick.current=true;
    setActiveCell(focus);setCellRange({anchor:selecting.current.anchor,focus});
   }
  };
  const scroll=()=>{
   frame=0;const box=scrollRef.current;
   if(!box||!position||(!selecting.current&&!fillDrag.current))return;
   const rect=box.getBoundingClientRect(),top=Math.max(0,rect.top),bottom=Math.min(rect.bottom,window.innerHeight),left=rect.left,right=rect.right;
   const near=position.x>=left&&position.x<=right&&position.y>=top&&position.y<=bottom;
   if(near){
    if(!fillDrag.current)box.scrollLeft+=position.x>right-35?14:position.x<left+30?-14:0;
    const scroller=box.scrollHeight>box.clientHeight+1?box:document.scrollingElement;
    if(scroller)scroller.scrollTop+=position.y>bottom-28?12:position.y<top+28?-12:0;
    updateTarget();
   }
   frame=requestAnimationFrame(scroll);
  };
  const cancel=()=>{selecting.current=null;position=null;if(frame){cancelAnimationFrame(frame);frame=0;}if(fillDrag.current){fillDrag.current=null;setFillPreview(null);}};
  const move=(event:PointerEvent)=>{
   if(event.pointerId!==(fillDrag.current?.pointerId??selecting.current?.pointerId))return;
   if(fillDrag.current&&event.cancelable)event.preventDefault();
   position={x:event.clientX,y:event.clientY};updateTarget();if(!frame)frame=requestAnimationFrame(scroll);
  };
  const finish=(event:PointerEvent)=>{
   if(event.pointerId!==(fillDrag.current?.pointerId??selecting.current?.pointerId))return;
   position={x:event.clientX,y:event.clientY};updateTarget();
   const drag=fillDrag.current,hit=hitCell(position.x,position.y);
   cancel();
   if(drag&&hit?.dataset.columnId===drag.column&&drag.targetIndex>drag.sourceIndex&&drag.layout===layoutRef.current){
    const source=ordersRef.current[drag.sourceIndex];
    if(source&&activeFillValue.current(source,drag.column)===drag.value)prepareFillRef.current(drag.sourceIndex,drag.targetIndex,[drag.column]);
    else setCellNotice('源单元格已变化，请重新拖动填充。');
   }else if(drag)setCellNotice('已取消填充');
  };
  const cancelFill=()=>{if(fillDrag.current)setCellNotice('已取消填充');cancel();};
  const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'&&(fillDrag.current||selecting.current)){event.preventDefault();event.stopPropagation();cancelFill();}};
  const clearOutside=(event:PointerEvent)=>{if(event.target instanceof Element&&!event.target.closest('.order-column-help,.workbench-context-menu,dialog[open]')&&!scrollRef.current?.contains(event.target)){suppressCellClick.current=false;setActiveCell(null);setCellRange(null);}};
  document.addEventListener('pointerdown',clearOutside,true);document.addEventListener('pointermove',move,{passive:false});document.addEventListener('pointerup',finish);document.addEventListener('pointercancel',cancelFill);document.addEventListener('keydown',escape,true);window.addEventListener('blur',cancelFill);
  return()=>{if(frame)cancelAnimationFrame(frame);document.removeEventListener('pointerdown',clearOutside,true);document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',finish);document.removeEventListener('pointercancel',cancelFill);document.removeEventListener('keydown',escape,true);window.removeEventListener('blur',cancelFill);};
 },[]);
 const startCell=(event:ReactPointerEvent<HTMLTableCellElement>,row:string,column:string)=>{
  if(compact||event.button!==0||event.pointerType==='touch'||event.target instanceof Element&&event.target.closest('button,input,a,select,textarea')&&!event.target.closest('.cell-edit-trigger'))return;
  event.stopPropagation();
  const point=pointAt(row,column),anchor=event.shiftKey&&cellRange?cellRange.anchor:point;
  setActiveCell(point);setCellRange({anchor,focus:point});selecting.current={anchor,focus:point,pointerId:event.pointerId};
  suppressCellClick.current=event.shiftKey;window.getSelection()?.removeAllRanges();event.preventDefault();event.currentTarget.focus({preventScroll:true});
 };
 const selectColumn=(column:string)=>{
  if(compact||!orders.length)return;
  const anchor=pointAt(orders[0]!.id,column),focus=pointAt(orders.at(-1)!.id,column);
  onToggleVisible?.(false,selectedIds);
  setActiveCell(null);setCellRange({anchor,focus,wholeColumn:true});selecting.current=null;suppressCellClick.current=false;
  window.getSelection()?.removeAllRanges();
 };
 const startFill=(event:ReactPointerEvent<HTMLButtonElement>,order:Order,column:string)=>{
  event.preventDefault();event.stopPropagation();
  if(event.button!==0||!canPaste||!isFillable(order,column)||cellEdit&&(cellEdit.orderId!==order.id||cellEdit.column!==column)||cellSavingRef.current||pasteSavingRef.current)return;
  const sourceIndex=orders.findIndex(item=>item.id===order.id);if(sourceIndex<0)return;
  const value=activeFillValue.current(order,column);
  try{pastePatch(column,value);}catch(error){setCellNotice(error instanceof Error?error.message:'请检查源单元格的值。');return;}
  suppressCellClick.current=false;
  const drag={column,sourceIndex,targetIndex:sourceIndex,pointerId:event.pointerId,layout,value};fillDrag.current=drag;setFillPreview(drag);
 };
 const onTableClickCapture=(event:React.MouseEvent<HTMLTableElement>)=>{
  if(!suppressCellClick.current||!(event.target instanceof Element)||!event.target.closest('td[data-grid-cell]'))return;
  suppressCellClick.current=false;event.preventDefault();event.stopPropagation();
 };
 const onTableKeyDown=(event:ReactKeyboardEvent<HTMLTableElement>)=>{
  if(event.key==='Escape'&&selectedColumn){setCellRange(null);return;}
  if(compact||!activeCell||event.defaultPrevented||event.nativeEvent.isComposing||event.nativeEvent.keyCode===229||!(event.target instanceof HTMLElement)||!event.target.matches('td[data-grid-cell], .cell-edit-trigger'))return;
  if(!cellEdit&&event.key==='Enter'&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&(activeCell.column==='requirements'||activeCell.column==='notes')){
   const row=orders.find(order=>order.id===activeCell.row);
   if(row&&cellText(row,activeCell.column)&&(event.altKey||!canPaste||!isEditable(row,activeCell.column))){
    event.preventDefault();event.stopPropagation();setReading(activeCell);return;
   }
  }
  if(canPaste&&!cellEdit&&!event.altKey&&!event.shiftKey&&(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='d'){
   event.preventDefault();event.stopPropagation();
   const rowA=orders.findIndex(order=>order.id===(cellRange?.anchor.row??activeCell.row)),rowB=orders.findIndex(order=>order.id===(cellRange?.focus.row??activeCell.row)),columnA=cellColumns.indexOf(cellRange?.anchor.column??activeCell.column),columnB=cellColumns.indexOf(cellRange?.focus.column??activeCell.column);
   if([rowA,rowB,columnA,columnB].some(index=>index<0))return;
   const top=Math.min(rowA,rowB),bottom=Math.max(rowA,rowB),left=Math.min(columnA,columnB),right=Math.max(columnA,columnB),source=top===bottom?top-1:top,target=bottom;
   if(source>=0&&target>=(top===bottom?top:top+1))prepareFillRef.current(source,target,cellColumns.slice(left,right+1));
   else setCellNotice('当前页首行上方没有数据；请选择至少两行，从顶行向下填充。');
   return;
  }
  if(canPaste&&!cellEdit&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&['Enter','F2'].includes(event.key)){
   const row=orders.find(order=>order.id===activeCell.row);
   if(row&&isEditable(row,activeCell.column)){
    event.preventDefault();event.stopPropagation();beginCellEdit(row,activeCell.column);
   }
   return;
  }
  if(canPaste&&!cellEdit&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&event.key.length===1&&!event.nativeEvent.isComposing){
   const row=orders.find(order=>order.id===activeCell.row),column=activeCell.column;
   if(row&&isEditable(row,column)&&!CHOICE_COLUMNS.includes(column)&&column!=='dueDate'){
    event.preventDefault();event.stopPropagation();beginCellEdit(row,column,event.key);
   }
   return;
  }
  const edge=event.key==='Home'||event.key==='End';
  if(event.altKey||(!edge&&(event.ctrlKey||event.metaKey||!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key))))return;
  const row=orders.findIndex(order=>order.id===activeCell.row),column=cellColumns.indexOf(activeCell.column);
  const nextRow=edge&&(event.ctrlKey||event.metaKey)?(event.key==='Home'?0:orders.length-1):Math.max(0,Math.min(orders.length-1,row+(event.key==='ArrowUp'?-1:event.key==='ArrowDown'?1:0)));
  const nextColumn=edge?(event.key==='Home'?0:cellColumns.length-1):Math.max(0,Math.min(cellColumns.length-1,column+(event.key==='ArrowLeft'?-1:event.key==='ArrowRight'?1:0)));
  if(edge){
   event.preventDefault();
   if(event.key==='Home'&&scrollRef.current)scrollRef.current.scrollLeft=0;
  }
  if(nextRow===row&&nextColumn===column)return;
  event.preventDefault();event.stopPropagation();const next=pointAt(orders[nextRow]!.id,cellColumns[nextColumn]!);setActiveCell(next);setCellRange(current=>event.shiftKey&&current?{anchor:current.anchor,focus:next}:{anchor:next,focus:next});
  keyboardMove.current=next;
 };
 const onTableCopy=(event:ClipboardEvent<HTMLTableElement>)=>{
  if(compact||!cellRange||(!activeCell&&!selectedColumn))return;
  if(event.target instanceof Element&&event.target.closest('input,textarea,select,[contenteditable="true"]'))return;
  if(window.getSelection()?.isCollapsed===false)return;
  const rowA=orders.findIndex(order=>order.id===cellRange.anchor.row),rowB=orders.findIndex(order=>order.id===cellRange.focus.row),columnA=cellColumns.indexOf(cellRange.anchor.column),columnB=cellColumns.indexOf(cellRange.focus.column);
  if([rowA,rowB,columnA,columnB].some(index=>index<0))return;
  const [top,bottom]=bounds(rowA,rowB),[left,right]=bounds(columnA,columnB);
  const text=orders.slice(top,bottom+1).map(order=>cellColumns.slice(left,right+1).map(column=>quoteTsv(cellText(order,column))).join('\t')).join('\n');
  event.preventDefault();event.clipboardData.setData('text/plain',text);
 };
 const onTablePaste=(event:ClipboardEvent<HTMLTableElement>)=>{
  if(compact||!canPaste||selectedColumn||cellSavingRef.current||pasteSavingRef.current)return;
  if(event.target instanceof Element&&event.target.closest('input,textarea,select,[contenteditable="true"]'))return;
  const text=event.clipboardData.getData('text/plain');
  const target=activeCell??cellRange?.anchor;
  if(!text||!target)return;
  let source=parseTsv(text),startRow=orders.findIndex(order=>order.id===target.row),startColumn=cellColumns.indexOf(target.column);
  if(startRow<0||startColumn<0)return;
  event.preventDefault();
  const batches=new Map<string,BatchUpdate>(),issues:string[]=[],changes:BatchChange[]=[];
  if(cellRange){
   const rowA=orders.findIndex(order=>order.id===cellRange.anchor.row),rowB=orders.findIndex(order=>order.id===cellRange.focus.row),colA=cellColumns.indexOf(cellRange.anchor.column),colB=cellColumns.indexOf(cellRange.focus.column);
   if(Math.min(rowA,rowB,colA,colB)>=0){
    const height=Math.abs(rowA-rowB)+1,width=Math.abs(colA-colB)+1,sourceWidth=Math.max(...source.map(line=>line.length));
    if(source.length===1&&sourceWidth===1||source.length===height&&sourceWidth===width){
     startRow=Math.min(rowA,rowB);startColumn=Math.min(colA,colB);
     if(source.length===1&&sourceWidth===1)source=Array.from({length:height},()=>Array<string>(width).fill(source[0]![0]!));
    }else if(height>1||width>1)issues.push(`剪贴板与选区尺寸不一致，将从活动格按剪贴板大小展开，不重复铺满。`);
   }
  }
  source.forEach((line,rowOffset)=>line.forEach((value,columnOffset)=>{
   if(value===''&&source.length===1&&line.length===1)return;
   const row=orders[startRow+rowOffset],column=cellColumns[startColumn+columnOffset];
   if(!row||!column){issues.push(`第 ${rowOffset+1} 行第 ${columnOffset+1} 列超出当前表格范围`);return;}
   if(!isEditable(row,column)){issues.push(`${orderName(row)} · ${columnLabel(column)}：当前订单不允许修改此字段`);return;}
   if(column==='number'&&(source.length!==1||line.length!==1)){issues.push(`${orderName(row)} · 采购单号：请逐笔填写，不参与批量粘贴`);return;}
   try{
    const patch=pastePatch(column,value);
    if(!patch){issues.push(`${orderName(row)}：${columnLabel(column)}为只读字段，已跳过`);return;}
    stageBatchChange(batches,changes,row,column,patch);
   }catch(error){issues.push(`${orderName(row)} · ${columnLabel(column)}：${error instanceof Error?error.message:'内容无效'}`);}
  }));
  if(!batches.size){setPasteResult(issues.length?issues:['剪贴板中没有可粘贴的有效内容']);return;}
  setPasteBatch({updates:[...batches.values()],changes,issues});
 };
 function stageBatchChange(batches:Map<string,BatchUpdate>,changes:BatchChange[],order:Order,column:string,patch:Record<string,unknown>){
  const before=cellText(order,column),after=String(Object.values(patch)[0]??'');
  if(before===after)return;
  const batch=batches.get(order.id)??{orderId:order.id,number:orderName(order),patch:{}};
  Object.assign(batch.patch,patch);batches.set(order.id,batch);changes.push({orderId:order.id,orderName:orderName(order),before,after,column});
 }
 prepareFillRef.current=(sourceIndex,targetIndex,columns)=>{
  if(!canPaste||cellSavingRef.current||pasteSavingRef.current)return;
  const source=orders[sourceIndex],targets=orders.slice(sourceIndex+1,targetIndex+1),batches=new Map<string,BatchUpdate>(),changes:BatchChange[]=[];
  if(!source||!targets.length)return;
  let modified=0,skipped=0;
  let numberFill:PurchaseNumberFill|undefined;
  const editingSource=cellEdit?.orderId===source.id&&columns.includes(cellEdit.column)?cellEdit:null;
  const errors=new Set<string>();
  for(const column of columns){
   if(!isFillable(source,column)){
    skipped+=targets.length;
    if(column==='number')errors.add(numberFillRule);
    continue;
   }
   let patch:Record<string,unknown>|null;
   try{patch=pastePatch(column,activeFillValue.current(source,column));}
   catch(error){skipped+=targets.length;errors.add(error instanceof Error?error.message:'请检查源单元格的值。');continue;}
    if(column==='number'&&typeof patch?.number==='string'){
     const number=patch.number;
     const compatible=targets.filter(target=>canFillTarget(source,target,column));
     if(compatible.length<targets.length)errors.add(numberFillRule);
     skipped+=targets.length-compatible.length;
     const targetsToFill=compatible.filter(target=>target.purchaseNo!==number||(editingSource?.column==='number'&&source.purchaseNo!==number));
     if(targetsToFill.length){
      numberFill={number,source:{id:source.id,previousNumber:source.purchaseNo??null},targets:targetsToFill.map(target=>({id:target.id,previousNumber:target.purchaseNo??null}))};
      modified+=targetsToFill.length;
     }
    continue;
   }
   if(patch&&editingSource?.column===column)stageBatchChange(batches,changes,source,column,patch);
   for(const target of targets){
    if(!patch||!isFillable(target,column)){skipped++;continue;}
    const previousCount=changes.length;stageBatchChange(batches,changes,target,column,patch);
    if(changes.length===previousCount)skipped++;else modified++;
   }
  }
  const notes=[skipped?`跳过 ${skipped} 个单元格`:'',...errors].filter(Boolean);
  if(!modified){setCellNotice(['未填充',...notes].join('，'));return;}
  void submitFill({updates:[...batches.values()],changes,issues:notes},editingSource,numberFill);
 };
 function focusCell(point:CellPoint,table:HTMLElement|null=scrollRef.current){
  const cell=Array.from(table?.querySelectorAll<HTMLTableCellElement>('td[data-grid-cell]')??[]).find(item=>item.dataset.rowId===point.row&&item.dataset.columnId===point.column);
  if(!cell)return;
  cell.focus({preventScroll:true});
  const scroll=scrollRef.current;if(!scroll)return;
  revealWorkbenchCell(cell,scroll);
 }
 function beginCellEdit(row:Order,column:string,value=cellText(row,column)){
  if(compact||!canPaste||cellSavingRef.current||pasteSaving||!isEditable(row,column))return;
  const point=pointAt(row.id,column);setActiveCell(point);setCellRange({anchor:point,focus:point});setCellNotice('');setCellEdit({orderId:row.id,column,value});
 }
 function nextEdit(point:CellPoint,reverse:boolean,byColumn:boolean){
  const row=orders.findIndex(order=>order.id===point.row),column=cellColumns.indexOf(point.column),step=reverse?-1:1;
  if(row<0||column<0)return;
  const width=cellColumns.length;
  for(let index=row*width+column+step*(byColumn?width:1);index>=0&&index<orders.length*width;index+=step*(byColumn?width:1)){
   const order=orders[Math.floor(index/width)]!,field=cellColumns[index%width]!;
   if(isEditable(order,field))return {order,field};
  }
 }
 const commitCellEdit=async(edit=cellEdit)=>{
  if(!edit||cellSavingRef.current||pasteSavingRef.current)return false;
  const row=orders.find(order=>order.id===edit.orderId);
  if(!row||!isEditable(row,edit.column)){setCellEdit(null);return false;}
  if(cellText(row,edit.column)===edit.value){setCellEdit(null);return true;}
  try{
   const patch=pastePatch(edit.column,edit.value);
   if(!patch)throw new Error('当前字段不可直接编辑');
   cellSavingRef.current=true;setCellSaving(true);await api(`/orders/${row.id}`,'PATCH',patch);invalidateResource('/orders');onDataChanged?.();setCellEdit(current=>current?.orderId===edit.orderId&&current.column===edit.column?null:current);setCellNotice(`${columnLabel(edit.column)}已保存`);return true;
  }catch(error){setCellNotice(`${columnLabel(edit.column)}：${error instanceof Error?error.message:'保存失败'}。原值未改动。`);return false;}
  finally{cellSavingRef.current=false;setCellSaving(false);}
 };
 const confirmPaste=async()=>{
  if(!pasteBatch||pasteSavingRef.current)return;
  pasteSavingRef.current=true;setPasteSaving(true);const results=[...pasteBatch.issues];let saved=0;
  for(const update of pasteBatch.updates){
   const order=ordersRef.current.find(item=>item.id===update.orderId);
   if(!order||pasteBatch.changes.some(change=>change.orderId===update.orderId&&(!isEditable(order,change.column)||cellText(order,change.column)!==change.before))){results.push(`${update.number}：订单已变化，请重新选择并核对。`);continue;}
   try{await api(`/orders/${update.orderId}`,'PATCH',update.patch);saved++;}
   catch(error){results.push(`${update.number}：${error instanceof Error?error.message:'保存失败'}`);}
  }
  if(saved){invalidateResource('/orders');onDataChanged?.();}
  pasteSavingRef.current=false;setPasteBatch(null);setPasteSaving(false);setPasteResult([`已保存 ${saved} 笔订单${saved<pasteBatch.updates.length?`，失败 ${pasteBatch.updates.length-saved} 笔`:''}`,...results]);
 };
 async function submitFill(batch:PasteBatch,editingSource:CellEdit|null,numberFill?:PurchaseNumberFill){
  if(!canPaste||pasteSavingRef.current||cellSavingRef.current)return;
  pasteSavingRef.current=true;setPasteSaving(true);setCellNotice('正在填充…');
  const results=[...batch.issues];let saved=0,filled=0,sourceFailed=false,numberFailed=0;
  if(numberFill){
   const {batchNo,number,source,targets}=numberFill;
   try{
    const result=await api<{updatedCount:number}>(batchNo?`/orders/batches/${encodeURIComponent(batchNo)}/purchase-number`:'/orders/purchase-number/fill','POST',batchNo?{number,fill:{source,targets}}:{number,fill:{source,targets}});
    filled=result.updatedCount;
   }catch(error){
    numberFailed=targets.length;
    sourceFailed=editingSource?.column==='number';
    results.push(`采购单号 ${number}：${error instanceof Error?error.message:'保存失败'}`);
   }
  }
  for(const update of batch.updates){
   const order=ordersRef.current.find(item=>item.id===update.orderId),source=editingSource?.orderId===update.orderId;
   try{
    if(!order||batch.changes.some(change=>change.orderId===update.orderId&&(!isFillable(order,change.column)||cellText(order,change.column)!==change.before)))throw new Error('订单状态或原值已变化，请核对后重新填充。');
    await api(`/orders/${update.orderId}`,'PATCH',update.patch);saved++;if(!source)filled++;
   }catch(error){
    results.push(`${update.number}：${error instanceof Error?error.message:'保存失败'}`);
    if(source){sourceFailed=true;results.push('源单元格未保存，未修改目标订单');break;}
   }
  }
  if(saved||filled){invalidateResource('/orders');onDataChanged?.();}
  if(editingSource&&!sourceFailed&&(editingSource.column!=='number'||numberFill))setCellEdit(null);
  const remaining=batch.updates.length-saved+numberFailed;
  setCellNotice([`已填充 ${filled} 笔订单${remaining?`，${remaining} 笔未写入`:''}`,...results].join('；'));
  pasteSavingRef.current=false;setPasteSaving(false);
 }
 function renderCell(id:string,o:Order){
  const category=o.category||categoryFromContractType(o.contractType);
  const overdue=isOverdue(o),paused=o.productionState==='pause_requested';
  const complete=o.status==='published'&&isQtyZero(o.remainingQuantity);
  const unit=o.unit||'件';
  switch(id){
   case 'number':return o.purchaseNo?<OrderNumberText value={o.purchaseNo}/>:<span className="muted">待填写</span>;
   case 'downloadedAt':{
    const stamp=firstDownload(o);
    return o.status==='published'&&stamp?<BusinessTime value={stamp}/>:cellText(o,id);
   }
   case 'category':return category?<SelectTag value={category}/>:null;
   case 'orderType':{
    if(o.orderType?.trim())return <SelectTag value={o.orderType}/>;
    if(o.pendingOrderType)return <span className="order-type-pending"><SelectTag value={o.pendingOrderType}/><span title="尚达 PCM 当前来源值。筛选、排序和导出使用当前来源订单类型。">待采用</span></span>;
    return null;
   }
   case 'supplier':return o.supplierName?<span className="wb-text-clamp">{o.supplierName}</span>:null;
   case 'purchaseDate':return o.purchaseDate||(o.status==='review'?'待下发':'未记录');
   case 'dueDate':return (o.dueDate||o.promisedShipDate)?<div>{o.dueDate&&<span className={overdue?'late':''}>{o.dueDate}{overdue?` · 逾期${o.overdueDays?`${o.overdueDays}天`:''}`:''}</span>}{o.promisedShipDate&&<small className="table-sub" style={{display:'block',color:o.deliveryAlert==='promised_late'?'var(--warning)':undefined}}>预计 {o.promisedShipDate}</small>}</div>:null;
   case 'sku':return o.sku?<strong className="wb-text-clamp">{o.sku}</strong>:null;
   case 'productImage':return <OrderImageCell url={o.productImageUrl} status={o.productImageStatus} alt={`${o.sku||o.purchaseNo||o.number}产品图片`}/>;
   case 'requirements':return <span className="wb-text-clamp">{o.requirements||'未填写'}</span>;
   case 'finalImage':return <OrderImageCell url={o.finalConfirmImageUrl} status={o.finalConfirmImageStatus} alt={`${o.sku||o.purchaseNo||o.number}最终确认图片`}/>;
   case 'effectiveQuantity':return <b>{qty(o.effectiveQuantity)}</b>;
   case 'shippedQuantity':return <span className="qty-cell-stack"><span>{qty(o.shippedQuantity)}</span>{isQtyPositive(o.overShippedQuantity)&&<small className="over-ship-flag">超发 +{qty(o.overShippedQuantity)}</small>}</span>;
   case 'remainingQuantity':return <span className="qty-cell-stack"><span>{qty(o.remainingQuantity)}</span>{o.shortClosedAt&&<small className="short-close-flag">短缺结单 -{qty(o.shortClosedQuantity)}</small>}</span>;
   case 'unit':return <SelectTag value={unit}/>;
   case 'material':return o.material?<SelectTag value={o.material}/>:null;
   case 'style':return o.style?<SelectTag value={o.style}/>:null;
   case 'silverPrice':return o.silverPrice||'';
   case 'stoneWeight':return o.stoneWeight||'';
   case 'singleSilverWeight':return o.singleSilverWeight||'';
   case 'totalSilverWeight':return o.totalSilverWeight||'';
   case 'laborFee':return o.laborFee||'';
   case 'versionFee':return o.versionFee||'';
   case 'sampleFee':return o.sampleFee||'';
   case 'totalAmount':return o.totalAmount?<b>{o.totalAmount}</b>:null;
   case 'follower':return <PersonBadge name={o.follower} avatarUrl={o.followerAvatarUrl} size="xs" fallback=""/>;
   case 'notes':return o.notes?<span className="wb-text-clamp">{o.notes}</span>:null;
   case 'status':return <><Badge tone={paused?'danger':o.status==='review'||o.productionState!=='normal'||o.remainingQuantity===null?'amber':complete?'green':'neutral'}>{orderStatus(o)}</Badge>{o.sourceConflict&&<small className="source-flag">来源新版本待核对</small>}{Number(o.pendingExceptionCount)>0&&<small className="source-flag">超发/短缺待审批</small>}{replyMode&&o.replyKind?<small className="source-flag">{o.replyKind}</small>:Number(o.pendingCount)>0&&<small className="source-flag">有待回复协商</small>}</>;
   default:return null;
  }
 }

 function gridCellContent(id:string,o:Order){
  const editable=!compact&&canPaste&&isEditable(o,id);
  const editing=cellEdit?.orderId===o.id&&cellEdit.column===id;
  if(editing){
   const point=pointAt(o.id,id);
   const restore=()=>requestAnimationFrame(()=>focusCell(point));
   const accept=async(edit=cellEdit,next?:ReturnType<typeof nextEdit>)=>{
    if(await commitCellEdit(edit)){
     if(next){focusCell(pointAt(next.order.id,next.field));beginCellEdit(next.order,next.field);}
     else restore();
    }
   };
   const common={autoFocus:true,readOnly:pasteSaving,disabled:cellSaving,'aria-label':`编辑${columnLabel(id)}`,onBlur:(event:React.FocusEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
    if(!event.relatedTarget?.closest('[data-field-configuration]'))void commitCellEdit();
   },onKeyDown:(event:ReactKeyboardEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
    event.stopPropagation();
    if(pasteSavingRef.current||event.nativeEvent.isComposing||event.nativeEvent.keyCode===229)return;
    if(event.key==='Escape'){event.preventDefault();setCellEdit(null);setCellNotice('');restore();return;}
    if(event.key==='Tab'){
     const next=nextEdit(point,event.shiftKey,false);
     if(next){event.preventDefault();void accept(cellEdit,next);}
    }
    if(event.key==='Enter'&&(!(event.currentTarget instanceof HTMLTextAreaElement)||event.ctrlKey||event.metaKey)){event.preventDefault();void accept(cellEdit,event.currentTarget instanceof HTMLTextAreaElement?undefined:nextEdit(point,event.shiftKey,true));}
   }};
   if(CHOICE_COLUMNS.includes(id))return <SelectField key={`${o.id}:${id}`} label={`编辑${columnLabel(id)}`} hideLabel autoOpen value={cellEdit.value} unavailable={cellSaving?'正在保存':undefined} options={(id==='category'?['银','非银','金货','易发配件']:['大货','样品']).map(value=>({value,label:value}))} onChange={value=>{const edit={...cellEdit,value};setCellEdit(edit);void accept(edit);}} onDismiss={()=>{if(!cellSavingRef.current)setCellEdit(null);}}/>;
   if(id==='requirements'||id==='notes')return <textarea {...common} value={cellEdit.value} maxLength={id==='notes'?5000:10000} onChange={event=>setCellEdit(current=>current?{...current,value:event.target.value}:current)}/>;
   return <input {...common} type={id==='dueDate'?'date':id==='effectiveQuantity'||['silverPrice','stoneWeight','singleSilverWeight','laborFee','versionFee','sampleFee'].includes(id)?'number':'text'} min={id==='effectiveQuantity'?'0.0001':undefined} step={id==='effectiveQuantity'?'0.0001':'any'} maxLength={id==='sku'?200:id==='unit'?40:id==='follower'?100:undefined} value={cellEdit.value} onChange={event=>setCellEdit(current=>current?{...current,value:event.target.value}:current)}/>;
  }
  if(!editable)return renderCell(id,o);
  const choice=CHOICE_COLUMNS.includes(id);
  const multiline=id==='requirements'||id==='notes'||id==='sku';
  const title=choice?'点击打开下拉选项':id==='number'&&!isFillable(o,id)?`点击编辑。${numberFillRule}`:'点击编辑；也可双击、按 Enter 或 F2';
  return <button type="button" disabled={pasteSaving} className={'cell-edit-trigger'+(choice?' cell-choice-trigger':'')+(multiline?' cell-text-trigger':'')} aria-label={`编辑${columnLabel(id)}：${cellText(o,id)||'未填写'}`} title={title} onClick={event=>{event.stopPropagation();beginCellEdit(o,id);}}><span className="cell-edit-value">{renderCell(id,o)}</span>{choice?<CaretDown size={12}/>:<PencilSimple size={12} className="cell-edit-icon"/>}</button>;
 }

 function fillHandle(order:Order,column:string){
  if(!canPaste||!isFillable(order,column)||orders.at(-1)?.id===order.id)return null;
  return <button type="button" className="cell-fill-handle" aria-label={`向下填充 ${order.purchaseNo||order.sku||'当前订单'} ${columnLabel(column)}`} title="按住右下角向下拖动填充；Enter 填充下一行" disabled={cellSaving||pasteSaving} onPointerDown={event=>startFill(event,order,column)} onClick={event=>{event.preventDefault();event.stopPropagation();if(event.detail===0){const sourceIndex=orders.findIndex(item=>item.id===order.id);if(sourceIndex+1<orders.length)prepareFillRef.current(sourceIndex,sourceIndex+1,[column]);}}} onDoubleClick={event=>event.stopPropagation()}/>;
 }

 function fillState(orderId:string,column:string){
  if(!fillPreview||fillPreview.column!==column)return undefined;
  const source=orders[fillPreview.sourceIndex];
  if(!source)return undefined;
  const index=rowIndexes.get(orderId)??-1;
  if(index===fillPreview.sourceIndex)return 'source';
  if(index>fillPreview.sourceIndex&&index<=fillPreview.targetIndex)return canFillTarget(source,orders[index]!,column)?'target':'blocked';
  return undefined;
 }

 function cellProps(order:Order,column:string){
  if(compact)return {};
  const point=pointAt(order.id,column);
  return {
   'data-grid-cell':true,'data-row-id':order.id,'data-column-id':column,'data-workbench-column':column,'data-range-selected':rangeContains(order.id,column)||undefined,'data-column-selected':selectedColumn===column||undefined,
   'data-readonly-cell':!canPaste||!isEditable(order,column)||undefined,
   'data-focus-row':activeCell?.row===order.id||undefined,'data-focus-column':activeCell?.column===column||undefined,
   'data-active-cell':activeCell?.row===order.id&&activeCell.column===column||undefined,'data-fill-state':fillState(order.id,column),tabIndex:0,
   onPointerDown:(event:ReactPointerEvent<HTMLTableCellElement>)=>startCell(event,order.id,column),
   onFocus:()=>{
    setActiveCell(current=>current?.row===point.row&&current.column===point.column?current:point);
    setCellRange(current=>!current?.wholeColumn&&current?.focus.row===point.row&&current.focus.column===point.column?current:{anchor:point,focus:point});
   },
   onDoubleClick:(event:React.MouseEvent<HTMLTableCellElement>)=>{
    if(!(event.target instanceof Element)||event.target.closest('button,input,select,textarea,a'))return;
    if((column==='requirements'||column==='notes')&&cellText(order,column)&&(!canPaste||!isEditable(order,column)))setReading(point);
    else beginCellEdit(order,column);
   },
  };
 }

 function headerAccess(column:string){
  return compact?undefined:orderColumnAccess(column,canPaste);
 }

 function headerContent(column:ListColumnDefinition,menu?:ReactNode){
  if(compact)return <span className="order-column-label">{orderColumnIcon(column.id)}<span>{column.label}</span></span>;
  return <div className="order-header-content"><span className="order-column-label">{orderColumnIcon(column.id)}<OrderColumnHelp id={column.id} label={column.label} editable={headerAccess(column.id)==='editable'} canEditField={EDITABLE_COLUMN_IDS.includes(column.id)} onSelect={()=>selectColumn(column.id)}/></span>{menu}</div>;
 }

 function headerSelection(column:string){
  if(compact)return {};
  return {'data-workbench-column':column,'data-column-selected':selectedColumn===column||undefined,'data-focus-header':activeCell?.column===column||undefined,onClick:(event:React.MouseEvent<HTMLTableCellElement>)=>{
   if(!(event.target instanceof Element)||event.target.closest('button,[role=separator]'))return;
   event.currentTarget.focus({preventScroll:true});
   selectColumn(column);
  }};
 }

 function clearGridSelection(){
  setActiveCell(null);setCellRange(null);selecting.current=null;suppressCellClick.current=false;
 }

 function toggleBatch(batchNo:string,group:Order[],expanded:boolean,button:HTMLButtonElement){
  if(expanded){
   const children=group.slice(1);
   if(cellEdit&&children.some(order=>order.id===cellEdit.orderId&&cellText(order,cellEdit.column)!==cellEdit.value)){
    setCellNotice('请先完成或取消子记录的编辑，再收起批次。');return;
   }
  }
  setActiveCell(null);setCellRange(null);selecting.current=null;suppressCellClick.current=false;
  batchAnchor.current={button,top:button.getBoundingClientRect().top};
  batchExpansion?.onChange(batchNo,!expanded);
 }

 const confirmPublish=async()=>{
  if(!publishTarget||publishSaving)return;
  const trimmed=publishNumber.trim();
  if(!trimmed){setPublishError('请先填写采购单号后再下发给供应商');return;}
  setPublishSaving(true);setPublishError('');
  try{
   await api(`/orders/${publishTarget.id}/publish`,'POST',{purchaseNo:trimmed,expectedSourceSequence:publishTarget.sourceSequence,urgent:publishUrgent});
   setPublishTarget(null);setPublishNumber('');
   invalidateResource('/orders');onDataChanged?.();
  }catch(error){
   setPublishError(error instanceof Error?error.message:'下发未完成，请核对订单资料');
  }finally{setPublishSaving(false);}
 };

 function rowMenuItems(o:Order&OrderWorkflow):WorkbenchMenuItem[]{
  const hasPending=Number(o.pendingCount)>0;
  const published=o.status==='published';
  const items:WorkbenchMenuItem[]=[];
  if(compact)return items;
  if(isSupplier&&published&&isQtyPositive(o.remainingQuantity)&&o.productionState==='normal'){
   items.push({label:'登记发货',icon:<Truck size={16}/>,href:'/shipment-workbench',hideInBatchRow:true,tone:'accent'});
  }
  if(!isSupplier&&o.canManage!==false){
   const canPublish=canPaste&&o.status==='review';
   items.push({
    label:'下发订单',
    icon:<Send size={16}/>,
    hideInBatchRow:true,
    disabled:!canPublish,
    tone:canPublish?'accent':'default',
    badge:o.status==='review'?(canPaste?(o.purchaseNo?'可下发':'需填单号'):'无权限'):'已下发',
    hint:o.status==='review'?(canPaste?(o.purchaseNo?'确认并下发给供应商':'下发前需填写采购单号'):'当前角色无权下发'):'订单已下发给供应商',
    run:()=>{setPublishTarget(o);setPublishNumber(o.purchaseNo??'');setPublishUrgent(false);setPublishError('');},
   });
   if(canPaste&&o.orderSource!=='manual'&&(o.sourceConflict||o.sourceAdoption||o.status==='review'))items.push({
    label:o.sourceAdoption?'采用来源资料':o.sourceConflict?'核对来源差异':'核对来源资料',icon:<ListChecks size={16}/>,hideInBatchRow:true,
    tone:o.sourceConflict||o.sourceAdoption?'warning':'default',run:()=>setTaskTarget({order:o,task:'source'}),
   });
  }
  items.push(
   {label:'查看变更记录',icon:<FilePenLine size={16}/>,href:orderListLink(o.id,'/changes'),dividerBefore:true,tone:hasPending?'warning':'default',badge:hasPending?`${o.pendingCount} 项待办`:undefined,hint:hasPending?`有 ${o.pendingCount} 项待回复协商`:undefined},
   {label:'查看发货记录',icon:<Truck size={16}/>,href:orderListLink(o.id,'/shipments'),badge:isQtyPositive(o.shippedQuantity)?`已发 ${qty(o.shippedQuantity)}`:undefined},
  );
  return items;
 }

 const {saved:origin}=useWorkbenchReturn();
 const returningRow=useRestoreWorkbenchCell(scrollRef,!!queryKey&&viewportWidth>0&&!!origin&&rowIndexes.has(origin.row),rowWindow.syncViewport);
 const pinnedRows=new Set([activeCell?.row,cellEdit?.orderId,heightPreview?.id,returningRow]);
 const renderedRows:ReactNode[]=[];
 let nextRenderedIndex=0;
 const rowSpacer=(from:number,to:number)=>{
  if(to<=from)return;
  const height=rowWindow.offsets[to]!-rowWindow.offsets[from]!;
  renderedRows.push(<tr key={`order-gap-${from}`} aria-hidden="true" className="order-window-spacer"><td colSpan={cellColumns.length+2} style={{height}}/></tr>);
 };
 visibleRows.forEach(({order:o,group,index,childIndex,expanded},visibleIndex)=>{
      if(windowRows&&(visibleIndex<rowWindow.start||visibleIndex>=rowWindow.end)&&!pinnedRows.has(o.id))return;
      rowSpacer(nextRenderedIndex,visibleIndex);
      nextRenderedIndex=visibleIndex+1;
      const overdue=isOverdue(o);
      const paused=o.productionState==='pause_requested';
      const batchNo=o.sourceBatchNo,childCount=group.length-1,isParent=Boolean(batchNo&&childCount&&!childIndex);
      const isMultiBatch=Boolean(groupByBatch&&!compact&&batchNo&&group.length>1);
      const batchTone=isMultiBatch?batchTones.get(batchNo!):undefined;
      const batchRole=isMultiBatch?(!expanded?'collapsed':childIndex===0?'parent':'child'):(groupByBatch&&!compact?'single':undefined);
      const batchPos=isMultiBatch&&expanded?(childIndex===0?'first':childIndex===group.length-1?'last':'middle'):undefined;
      const isBatchEnd=Boolean(groupByBatch&&!compact&&(!expanded||childIndex===group.length-1)&&visibleIndex<visibleRows.length-1);
      const isBatchHovered=Boolean(isMultiBatch&&hoveredBatchNo===batchNo);
      const groupSelectedCount=group.filter(order=>selected.has(order.id)).length;
      const groupFullySelected=groupSelectedCount===group.length;
      const rowNumber=(page-1)*pageSize+index+1;
       const rowHeight=baseHeights[visibleIndex]!;
      const displayRowHeight=windowHeights[visibleIndex]!;
      const textLines=orderRowTextLineCount(displayRowHeight);
      const menuLabel=[o.purchaseNo?.trim()||'采购单号待填写',o.sku?.trim()||'SKU 未填写',o.replyKind].filter(Boolean).join(' · ');
      renderedRows.push(<tr key={o.id} aria-rowindex={windowRows?visibleIndex+2:undefined} {...workbenchRowMenu(openMenu,menuLabel,()=>rowMenuItems(o))} style={{'--order-row-height':`${displayRowHeight}px`,'--order-text-lines':textLines} as CSSProperties} data-row-checked={!compact&&selected.has(o.id)||undefined} data-row-focused={!compact&&activeCell?.row===o.id||undefined} data-batch-tone={batchTone!==undefined?String(batchTone):undefined} data-batch-role={batchRole} data-batch-pos={batchPos} data-batch-end={isBatchEnd?'true':undefined} data-batch-hover={isBatchHovered?'true':undefined} onMouseEnter={groupByBatch&&!compact?()=>setHoveredBatchNo(current=>{const next=isMultiBatch?batchNo!:null;return current===next?current:next;}):undefined} className={'order-row'+(paused?' row-urgent':overdue?' row-overdue':'')}>
       {!compact&&<td {...dragCheckbox(visibleIndex)} className="order-select-col col-sticky-select"><input type="checkbox" aria-label={isParent?`选择采购批次 ${batchNo}（${group.length} 笔订单）`:`选择采购订单 ${o.purchaseNo||'采购单号待填写'}`} checked={isParent?groupFullySelected:selected.has(o.id)} ref={isParent?input=>{if(input)input.indeterminate=groupSelectedCount>0&&!groupFullySelected;}:undefined} onChange={()=>{clearGridSelection();if(isParent)onToggleVisible?.(!groupFullySelected,group.map(order=>order.id));else onToggleSelected?.(o.id);}}/></td>}
       {!compact&&<td className="order-index-col"><span className="order-hierarchy-index">
        {isParent&&batchNo&&<button type="button" className="order-batch-toggle" aria-expanded={expanded} aria-label={`${expanded?'收起':'展开'}采购批次 ${batchNo}（${childCount} 条子记录）`} title={`${expanded?'收起':'展开'} ${childCount} 条子记录`} onClick={event=>toggleBatch(batchNo,group,expanded,event.currentTarget)}><ChevronRight size={14} strokeWidth={2} aria-hidden="true"/></button>}
        {childIndex>0&&<><span className="order-child-branch" aria-hidden="true"/><span className="visually-hidden">子记录 </span></>}
        <WorkbenchRowMenuButton open={openMenu} label={menuLabel} items={()=>rowMenuItems(o)}>{childIndex?`${rowNumber}.${childIndex}`:rowNumber}</WorkbenchRowMenuButton>
       </span>{onRowHeightChange&&<OrderGridResizeHandle axis="row" label={`调整${orderName(o)}行高`} size={rowHeight} min={ORDER_MIN_ROW_HEIGHT} max={ORDER_MAX_ROW_HEIGHT} step={8} largeStep={32} onPreview={height=>setHeightPreview(height===undefined?null:{id:o.id,height})} onCommit={height=>onRowHeightChange(o.id,height)} onReset={()=>onRowHeightChange(o.id,undefined)}/>}</td>}
       <td {...cellProps(o,'number')} className={(compact?'col-sticky-left':'col-sticky-left order-number-col')+' cell-nowrap'}>
        {gridCellContent('number',o)}
        {!compact&&viewportWidth>0&&viewportWidth<800&&chosenVisible.includes('sku')&&o.sku&&<span className="order-mobile-identity" data-sku={o.sku} aria-hidden="true"/>}
        <OrderAttention order={o}/>
        {!compact&&fillHandle(o,'number')}
       </td>
       {!compact&&<td {...cellProps(o,'sourceBatchNo')} className="cell-nowrap">{batchNo?(isParent?<span className="order-batch-pill"><span className="order-batch-code">{batchNo}</span><span className="order-batch-child-count" title={`当前条件下 ${group.length} 笔订单`}>{group.length} 笔</span></span>:<span className={'order-batch-code'+(childIndex>0?' is-child':'')}>{batchNo}</span>):null}</td>}
       {displayColumns.map(column=>{
        const isImage=column.id==='productImage'||column.id==='finalImage';
        const isText=column.id==='requirements'||column.id==='notes';
        const cellTitle=column.id==='supplier'?o.supplierName||'':column.id==='sku'?o.sku||'':'';
        const value=gridCellContent(column.id,o);
        const summaryText=isText&&!compact&&!(cellEdit?.orderId===o.id&&cellEdit.column===column.id)?(column.id==='notes'?o.notes:o.requirements):'';
        const content=summaryText?<OrderTextSummary label={column.label} text={summaryText} onOpen={()=>setReading(pointAt(o.id,column.id))}>{value}</OrderTextSummary>:value;
        return <td key={column.id} {...cellProps(o,column.id)} className={`${['purchaseDate','dueDate','effectiveQuantity','shippedQuantity','remainingQuantity','silverPrice','stoneWeight','singleSilverWeight','totalSilverWeight','laborFee','versionFee','sampleFee','totalAmount'].includes(column.id)?'numeric ':''}${column.id==='supplier'?'cell-supplier ':''}${isImage?'cell-thumb ':''}${column.id==='sku'?'cell-sku ':''}${isText?'cell-text ':''}${column.id==='status'?'order-status-cell cell-nowrap':column.id==='sku'||column.id==='supplier'||isText||isImage?'':'cell-nowrap'}`} title={cellTitle}>{compact?content:<div className={`order-row-cell${isImage?' is-attachment':''}`}><div className="order-row-cell-scroll">{content}</div></div>}{!compact&&fillHandle(o,column.id)}</td>;
       })}
      </tr>);
 });
 rowSpacer(nextRenderedIndex,visibleRows.length);

 const tableNode=(
    <table aria-rowcount={windowRows?orders.length+1:undefined} data-windowed={windowRows||undefined} data-unpin-number={unpinNumber||undefined} className={'order-table '+(compact?'compact-table':'grid-table')+(hasChildren?' batch-tree':'')} style={tableStyle} onKeyDown={onTableKeyDown} onClickCapture={onTableClickCapture} onCopy={onTableCopy} onPaste={onTablePaste}>
    <caption className="visually-hidden">采购订单明细表格</caption>
    {!compact&&<colgroup>{colWidths.map((width,index)=><col key={index} style={{width}}/>)}</colgroup>}
    <thead ref={headRef} data-order-table-head>
     <tr>
      {!compact&&<th scope="col" className="order-select-col col-sticky-select"><input ref={headerCheckbox} type="checkbox" aria-label="选择本页采购订单" checked={allPageSelected} disabled={!pageOrders.length} onChange={event=>{clearGridSelection();onToggleVisible?.(event.target.checked,pageOrders.map(order=>order.id));}}/></th>}
      {!compact&&<th scope="col" className="order-index-col">#</th>}
      <th scope="col" aria-label="采购单号" tabIndex={compact?undefined:-1} data-column-access={headerAccess('number')} {...headerSelection('number')} className={compact?'col-sticky-left':'col-sticky-left order-number-col'}>{headerContent({id:'number',label:'采购单号'},!compact?renderHeaderMenu?.({id:'number',label:'采购单号'}):undefined)}{!compact&&columnResize('number','采购单号')}</th>
      {!compact&&<th scope="col" aria-label="采购批次号" tabIndex={-1} data-column-access="readonly" {...headerSelection('sourceBatchNo')}>{headerContent({id:'sourceBatchNo',label:'采购批次号'},renderHeaderMenu?.({id:'sourceBatchNo',label:'采购批次号'}))}{columnResize('sourceBatchNo','采购批次号')}</th>}
      {displayColumns.map(column=><th key={column.id} scope="col" aria-label={column.label} data-order-column={column.id} tabIndex={-1} data-column-access={headerAccess(column.id)} {...headerSelection(column.id)} className="order-resizable-column" style={{width:widthOf(column.id)}}>{headerContent(column,renderHeaderMenu?.(column))}{columnResize(column.id,column.label)}</th>)}
     </tr>
    </thead>
    <tbody ref={rowWindow.bodyRef} onMouseLeave={groupByBatch&&!compact?()=>setHoveredBatchNo(null):undefined}>{renderedRows}</tbody>
   </table>
 );
 return <OrderImagePreviewProvider>
  {reading&&readingOrder&&<OrderTextReader label={columnLabel(reading.column)} text={cellText(readingOrder,reading.column)} number={readingOrder.purchaseNo} sku={readingOrder.sku} onClose={()=>{setReading(null);requestAnimationFrame(()=>focusCell(reading));}}/>}
  {cellNotice&&<p className="panel-note order-fill-status" role="status" aria-live="polite">{cellNotice}</p>}
  {compact?<div className="table-scroll" ref={scrollRef}>{tableNode}</div>:<OrderTableScroller scrollerRef={scrollRef} pageVerticalScroll={scrollMode==='page'} horizontalScrollbarPosition={horizontalScrollbarPosition}>{tableNode}</OrderTableScroller>}
  {pasteBatch&&<Modal title="粘贴采购订单资料" busy={pasteSaving} onClose={()=>{if(!pasteSaving)setPasteBatch(null);}}>
   <p>将修改 {pasteBatch.updates.length} 笔待下发订单。每笔订单单独保存；若部分失败，其他成功项不会自动回滚。</p>
   <p>预计更改 {pasteBatch.changes.length} 个单元格：</p>
   <ul className="order-cell-changes">{pasteBatch.changes.slice(0,8).map(change=><li key={`${change.orderId}:${change.column}`}><b>{change.orderName} · {columnLabel(change.column)}</b>：{change.before||'空白'} → {change.after||'空白'}</li>)}{pasteBatch.changes.length>8&&<li>另有 {pasteBatch.changes.length-8} 个单元格</li>}</ul>
   {pasteBatch.issues.length>0&&<div className="alert warning" role="status"><div className="alert-body"><strong>以下内容将跳过</strong><ul>{pasteBatch.issues.slice(0,8).map((issue,index)=><li key={index}>{issue}</li>)}</ul>{pasteBatch.issues.length>8&&<small>另有 {pasteBatch.issues.length-8} 项未显示</small>}</div></div>}
   <div className="button-group modal-actions"><button type="button" className="button" disabled={pasteSaving} onClick={()=>setPasteBatch(null)}>取消</button><button type="button" className="button primary" disabled={pasteSaving} onClick={()=>void confirmPaste()}>{pasteSaving?'正在保存…':'确认粘贴'}</button></div>
  </Modal>}
  {pasteResult&&<Modal title="粘贴结果" onClose={()=>setPasteResult(null)}>
   <div className="alert" role="status"><div className="alert-body"><ul>{pasteResult.slice(0,12).map((item,index)=><li key={index}>{item}</li>)}</ul>{pasteResult.length>12&&<small>另有 {pasteResult.length-12} 项</small>}</div></div>
   <div className="button-group modal-actions"><button type="button" className="button primary" onClick={()=>setPasteResult(null)}>完成</button></div>
  </Modal>}
  {taskTarget&&<OrderTaskModal {...taskTarget} onClose={()=>setTaskTarget(null)} onChanged={onDataChanged}/>}
  {publishTarget&&<Modal title="确认下发给供应商" busy={publishSaving} onClose={()=>{if(!publishSaving)setPublishTarget(null);}}>
   <p>下发后供应商即可查看订单并登记发货，采购单号将锁定。</p>
   <dl className="order-publish-summary">
    <div><dt>供应商</dt><dd>{publishTarget.supplierName}</dd></div>
    <div><dt>SKU</dt><dd>{publishTarget.sku||'—'}</dd></div>
    <div><dt>采购数量</dt><dd>{qty(publishTarget.effectiveQuantity)} {publishTarget.unit||'件'}</dd></div>
   </dl>
   <label className="field"><span>采购单号</span><input value={publishNumber} disabled={publishSaving} onChange={event=>{setPublishNumber(event.target.value);setPublishError('');}} placeholder="请填写采购单号" maxLength={100} autoFocus/></label>
   {!publishNumber.trim()&&<p className="hint">请填写采购单号后再下发。</p>}
   {!!publishTarget.publishBlockers?.length&&<p className="field-err">暂不能下发。{publishTarget.publishBlockers.join('；')}</p>}
   <label><input type="checkbox" checked={publishUrgent} disabled={publishSaving} onChange={event=>setPublishUrgent(event.target.checked)}/>本款加急</label>
   {publishTarget.orderSource!=='manual'&&Boolean(publishTarget.sourceConflict||publishTarget.sourceAdoption||publishTarget.publishBlockers?.length)&&<button type="button" className="text-button" disabled={publishSaving} onClick={()=>{setTaskTarget({order:publishTarget,task:'source'});setPublishTarget(null);}}>核对来源资料</button>}
   {publishError&&<p className="field-err" role="alert">{publishError}</p>}
   <div className="button-group modal-actions">
    <button type="button" className="button" disabled={publishSaving} onClick={()=>setPublishTarget(null)}>取消</button>
    <button type="button" className="button primary" disabled={publishSaving||!publishNumber.trim()||!!publishTarget.publishBlockers?.length} onClick={()=>void confirmPublish()}>{publishSaving?'正在下发…':'确认下发'}</button>
   </div>
  </Modal>}
 </OrderImagePreviewProvider>;
}
