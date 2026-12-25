import {useEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {useNavigate} from 'react-router-dom';
import Decimal from 'decimal.js';
import {needsNextShipment,nextShipmentDateError} from '../shared/contracts';
import {
 AlertTriangle,CheckCircle2,ChevronDown,Download,Package,Plus,Printer,Trash2,X
} from 'lucide-react';
import {
 api,ApiError,isQtyPositive,isValidDate,qty,today,
 type OpenOrderOption,type ShipmentWorkbenchDraft,type ShipmentWorkbenchDraftRow
} from './api';
import {useAuth} from './App';
import {ErrorBox,Feedback,Loading,Modal,invalidateResource,useResource} from './common';
import {DateField} from './components/DateField';
import {DeliveryNotePrintModal} from './DeliveryNotePrintModal';
import {ShipmentOrderPicker} from './ShipmentOrderPicker';
import {ShipmentReview,type ShipmentItem} from './ShipmentReview';
import {BusinessImage,useOrderImagePreview} from './OrderImagePreview';

type OpenOrdersResponse={supplierId:string;supplierName:string;orders:OpenOrderOption[]};
type ActiveDraftResponse={draft:ShipmentWorkbenchDraft|null};
type OverShipmentCreated={
 id:string;
 orderId:string;
 orderNumber:string;
 sku:string;
 supplierName:string;
 requestedQuantity:string;
 overQuantity:string;
 shippedOn:string;
 reason:string;
};
type CommitResult={
 ok:true;
 batches:Array<{batchId:string;shipmentNo:string;supplierName:string;shippedOn:string;itemCount:number;totalQuantity:string}>;
 overShipmentRequests?:OverShipmentCreated[];
 totalItems:number;
 totalQuantity:string;
 overRequestCount?:number;
};
type Receipt=CommitResult&{amounts:string;batchAmounts:Map<string,string>};

type EditorRow=ShipmentWorkbenchDraftRow&{quantityFromRemaining?:boolean};
type EntryField='orderId'|'quantity'|'overShipReason'|'shippedOn'|'nextShipmentDate'|'singleSilverWeight'|'totalSilverWeight'|'stoneWeight';
type EntryIssue={field:EntryField;message:string};
type LocalDraftPayload={
 note:string;
 rows:EditorRow[];
 updatedAt:number;
};

function makeId(prefix='row'){
 try{if(typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function')return `${prefix}-${crypto.randomUUID()}`;}catch{}
 return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}`;
}

function emptyRow():EditorRow{
 return {
  rowId:makeId('r'),
  orderNumber:'',
  orderId:'',
  sku:'',
  quantity:'',
  singleSilverWeight:'',
  totalSilverWeight:'',
  stoneWeight:'',
  shippedOn:today(),
  note:'',
  overShipReason:''
 };
}

function isRowTouched(row:ShipmentWorkbenchDraftRow):boolean{
 return Boolean(
  row.orderNumber.trim()||row.orderId.trim()||row.sku.trim()||row.quantity.trim()||
  row.singleSilverWeight.trim()||row.totalSilverWeight.trim()||row.stoneWeight.trim()||row.note.trim()||(row.overShipReason??'').trim()
 );
}

function restoreRow(row:EditorRow,legacyDate=''):EditorRow{
 return {...emptyRow(),...row,rowId:row.rowId||makeId('r'),shippedOn:row.shippedOn||legacyDate};
}

function readLocalDraft(storageKey:string):LocalDraftPayload|null{
 try{
  const raw=localStorage.getItem(storageKey);
  if(!raw)return null;
  const parsed=JSON.parse(raw) as (Partial<LocalDraftPayload>&{shippedOn?:string})|null;
  if(!parsed||typeof parsed!=='object'||!Array.isArray(parsed.rows))return null;
  return {
   note:typeof parsed.note==='string'?parsed.note:'',
   rows:parsed.rows.map(row=>restoreRow(row,parsed.shippedOn)),
   updatedAt:typeof parsed.updatedAt==='number'?parsed.updatedAt:0
  };
 }catch{
  return null;
 }
}

function writeLocalDraft(storageKey:string,payload:LocalDraftPayload|null){
 try{
  if(!payload)localStorage.removeItem(storageKey);
  else localStorage.setItem(storageKey,JSON.stringify(payload));
  return true;
 }catch{return false;}
}

function formatClock(ts:number){
 return new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(ts));
}

function validQuantity(value:string){
 return /^(0|[1-9]\d{0,11})(\.\d{1,4})?$/.test(value)&&isQtyPositive(value);
}

function formatAmounts(amounts:Map<string,Decimal>){
 return Array.from(amounts,([unit,amount])=>`${qty(amount.toFixed(4))} ${unit}`).join('、');
}

function shipmentReceipt(result:CommitResult,items:{orderId:string;shippedOn:string;quantity:string}[],orders:ReadonlyMap<string,OpenOrderOption>):Receipt{
 const pending=new Set(result.overShipmentRequests?.map(request=>request.orderId));
 const shipped=items.filter(item=>!pending.has(item.orderId));
 function matchedAmounts(lines:typeof shipped,count:number,total:string){
  if(lines.length!==count||!/^\d+(\.\d+)?$/.test(total))return '';
  const amounts=new Map<string,Decimal>();
  let sum=new Decimal(0);
  for(const item of lines){
   const unit=orders.get(item.orderId)?.unit;
   if(!unit)return '';
   amounts.set(unit,new Decimal(item.quantity).plus(amounts.get(unit)??0));
   sum=sum.plus(item.quantity);
  }
  return sum.eq(total)?formatAmounts(amounts):'';
 }
 const amounts=matchedAmounts(shipped,result.totalItems,result.totalQuantity);
 const batchAmounts=new Map<string,string>();
 if(amounts)for(const batch of result.batches){
  const lines=shipped.filter(item=>item.shippedOn===batch.shippedOn&&orders.get(item.orderId)?.supplierName===batch.supplierName);
  batchAmounts.set(batch.batchId,matchedAmounts(lines,batch.itemCount,batch.totalQuantity));
 }
 return {...result,amounts,batchAmounts};
}

function focusFirstIssue(){
 const target=document.querySelector<HTMLElement>('.sw-grid-table tr[data-issue] :is([aria-describedby][aria-invalid=true],.sw-col-date[data-invalid] input)');
 if(!target)return;
 const area=target.closest('.sw-col-reason')??target;
 area.scrollIntoView({block:'center',inline:'nearest'});
 target.focus({preventScroll:true});
}

function moveEntry(event:KeyboardEvent<HTMLTableElement>){
 const input=event.target;
 if(event.key!=='Enter'||event.nativeEvent.isComposing||event.ctrlKey||event.altKey||event.metaKey||!(input instanceof HTMLInputElement)||input.inputMode!=='decimal')return;
 const cell=input.closest('td');
 const row=cell?.parentElement;
 if(!cell||!row)return;
 event.preventDefault();
 const next=event.shiftKey?row.previousElementSibling:row.nextElementSibling;
 const target=next?.children[cell.cellIndex]?.querySelector<HTMLInputElement>('input[inputmode="decimal"]');
 if(target){target.focus();target.select();}
}

export function ShipmentWorkbenchPage(){
 const {user}=useAuth();
 const navigate=useNavigate();
 const storageKey=`srm-shipment-workbench-draft:${user.id}`;
 const openRes=useResource<OpenOrdersResponse>('/shipments/open-orders?includeCompleted=1',{cache:false});
 const orderById=useMemo(()=>new Map((openRes.data?.orders??[]).map(order=>[order.id,order])),[openRes.data]);

 const initialDraft=useMemo(()=>readLocalDraft(storageKey),[storageKey]);
 const [batchNote,setBatchNote]=useState<string>(()=>initialDraft?.note??'');
 const [rows,setRows]=useState<EditorRow[]>(()=>
  initialDraft?.rows.length?initialDraft.rows:[emptyRow(),emptyRow()]
 );
 const [draftStatus,setDraftStatus]=useState<string>(()=>{
  if(!initialDraft?.updatedAt)return '暂无草稿';
  return `已恢复本机草稿 · ${formatClock(initialDraft.updatedAt)}`;
 });
 const [retrySync,setRetrySync]=useState(false);
 const [syncAttempt,setSyncAttempt]=useState(0);
 const [clearing,setClearing]=useState(false);
 const [deleted,setDeleted]=useState<{row:EditorRow;index:number;placeholder?:EditorRow}|null>(null);
 const [review,setReview]=useState<ShipmentItem[]|null>(null);
 const [rowErrors,setRowErrors]=useState<Record<string,EntryIssue>>({});
 const [busy,setBusy]=useState(false);
 const [rowMenu,setRowMenu]=useState<{x:number;y:number}|null>(null);
 const [addingRows,setAddingRows]=useState(false);
 const [rowCount,setRowCount]=useState('1');
 const [error,setError]=useState('');
 const [reqId,setReqId]=useState('');
 const [commitResult,setCommitResult]=useState<Receipt|null>(null);
 const [printBatchId,setPrintBatchId]=useState<string|null>(null);
 const preview=useOrderImagePreview();

 const requestKeyRef=useRef(makeId('sw-commit'));
 const submittingRef=useRef(false);
 const syncQueue=useRef(Promise.resolve());
 const syncVersion=useRef(0);
 const wasEdited=useRef(false);
 const userEditedRef=useRef(false);
 const syncTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);

 // Hydrate from server active draft on mount if localStorage has no newer draft
 useEffect(()=>{
  let cancelled=false;
  void api<ActiveDraftResponse>('/shipment-workbench/draft','GET',undefined,{background:true})
   .then(res=>{
    if(cancelled||wasEdited.current||submittingRef.current)return;
    const serverDraft=res.draft;
    if(serverDraft&&serverDraft.rows.length){
     const serverTs=Date.parse(serverDraft.updatedAt)||0;
     const localTs=initialDraft?.updatedAt??0;
     if(!initialDraft||serverTs>localTs){
      const localRows=new Map(initialDraft?.rows.map(row=>[row.rowId,row]));
      const nextRows=serverDraft.rows.map(row=>{
       const saved=localRows.get(row.rowId);
       const quantityFromRemaining=saved?.orderId===row.orderId&&saved?.quantity===row.quantity&&saved?.quantityFromRemaining;
       return {...restoreRow(row,serverDraft.shippedOn),quantityFromRemaining};
      });
      setBatchNote(serverDraft.note??'');
      setRows(nextRows);
      writeLocalDraft(storageKey,{note:serverDraft.note??'',rows:nextRows,updatedAt:serverTs||Date.now()});
      setDraftStatus(`已恢复上次草稿（${formatClock(serverTs||Date.now())}）`);
     }
    }
   })
   .catch(()=>{if(!cancelled&&!wasEdited.current)setDraftStatus(initialDraft?'已恢复本机草稿，未能读取同步草稿':'暂时无法读取同步草稿');});
  return()=>{cancelled=true;};
 },[storageKey,initialDraft]);

 // Persist draft automatically on every edit (immediate localStorage + debounced server sync)
 const touchedCount=useMemo(()=>rows.filter(isRowTouched).length,[rows]);
 const currentDate=today();
 const draftRowCount=rows.filter(row=>row.shippedOn!==currentDate||isRowTouched(row)).length;
 const hasDraftContent=Boolean(batchNote.trim()||draftRowCount);
 const invalidDateRow=rows.findIndex(row=>!isValidDate(row.shippedOn)||row.shippedOn>currentDate)+1;
 const firstIssueIndex=rows.findIndex(row=>rowErrors[row.rowId]);
 useEffect(()=>{
  if(!userEditedRef.current)return;
  const version=++syncVersion.current;
  const now=Date.now();
  const localOk=writeLocalDraft(storageKey,hasDraftContent?{note:batchNote,rows,updatedAt:now}:null);
  const localStatus=hasDraftContent?(localOk?'本机已保存':'本机保存失败'):(localOk?'本机已清空':'本机清空失败');
  setRetrySync(false);
  if(invalidDateRow){
   setDraftStatus(localStatus);
   return;
  }
  setDraftStatus(`${localStatus}，正在同步…`);
  const enqueue=()=>{
   syncTimerRef.current=null;
   syncQueue.current=syncQueue.current.then(async()=>{
    if(version!==syncVersion.current)return;
    try{
     if(hasDraftContent)await api('/shipment-workbench/draft','PUT',{
      title:'工作台草稿',shippedOn:rows[0]!.shippedOn,note:batchNote.trim(),
      rows:rows.slice(0,200).map(({quantityFromRemaining,...row})=>row)
     },{background:true});
     else await api('/shipment-workbench/draft','DELETE',undefined,{background:true});
     if(version!==syncVersion.current)return;
     setDraftStatus(`${localOk?'':localStatus+'，'}${hasDraftContent?'草稿已同步':'草稿已清空'} · ${formatClock(Date.now())}`);
     setRetrySync(!localOk);
    }catch{
     if(version!==syncVersion.current)return;
     setDraftStatus(`${localStatus}，同步失败`);
     setRetrySync(true);
    }
   });
  };
  if(hasDraftContent)syncTimerRef.current=setTimeout(enqueue,600);
  else enqueue();
  return()=>{
   if(syncTimerRef.current){clearTimeout(syncTimerRef.current);syncTimerRef.current=null;}
  };
 },[invalidDateRow,batchNote,rows,hasDraftContent,storageKey,syncAttempt]);

 const [pickerRowId,setPickerRowId]=useState<string|null>(null);
 const pickerRow=rows.find(row=>row.rowId===pickerRowId);
 function locateRow(rowNumber:number){
  const row=rows[rowNumber-1];
  if(!row)return;
  const field=row.orderNumber.trim()&&orderById.has(row.orderId)?'.sw-col-qty>input':'.sw-order-trigger';
  const target=document.querySelector<HTMLTableElement>('.sw-grid-table')?.tBodies[0]?.rows[rowNumber-1]?.querySelector<HTMLElement>(field);
  if(!target)return;
  setPickerRowId(null);
  requestAnimationFrame(()=>{
   target.scrollIntoView({block:'center',inline:'center'});
   target.focus({preventScroll:true});
  });
 }

 function markEdited(){
  userEditedRef.current=true;
  wasEdited.current=true;
 }

 function updateRow(rowId:string,updater:(row:EditorRow)=>EditorRow,field?:EntryField){
  markEdited();
  setRows(current=>current.map(r=>r.rowId===rowId?updater(r):r));
  setRowErrors(current=>{
   const issue=current[rowId];
   if(!issue)return current;
   const dateAffected=issue.field==='nextShipmentDate'&&(field==='quantity'||field==='shippedOn');
   if(issue.field!==field&&!dateAffected&&!(field==='quantity'&&issue.field==='overShipReason'))return current;
   const copy={...current};
   delete copy[rowId];
   return copy;
  });
  setError('');
 }

 function selectOrderSkus(rowId:string,pickedOrders:OpenOrderOption[]){
  setPickerRowId(null);
  markEdited();
  setRows(current=>{
   const idx=current.findIndex(r=>r.rowId===rowId);
   if(idx<0)return current;
   const baseRow=current[idx]!;
   const usedElsewhere=new Set(current.filter(r=>r.rowId!==rowId&&r.orderId).map(r=>r.orderId));
   const eligible=pickedOrders.filter(o=>!usedElsewhere.has(o.id));
   const existingIndex=eligible.findIndex(order=>order.id===baseRow.orderId);
   if(existingIndex>0)eligible.unshift(...eligible.splice(existingIndex,1));
   if(!eligible.length)return current;

   const buildRow=(picked:OpenOrderOption,existing?:EditorRow):EditorRow=>{
    if(existing&&existing.orderId===picked.id){
     return {...existing,orderNumber:picked.number,sku:picked.sku};
    }
    const previous=existing&&!existing.orderId?existing:undefined;
    const quantityFromRemaining=!previous?.quantity.trim()&&!picked.completed&&isQtyPositive(picked.remainingQuantity);
    return {
     rowId:existing?existing.rowId:makeId('r'),
     orderNumber:picked.number,
     orderId:picked.id,
     sku:picked.sku,
     quantity:quantityFromRemaining?qty(picked.remainingQuantity):previous?.quantity??'',
     quantityFromRemaining,
     singleSilverWeight:previous?.singleSilverWeight??'',
     totalSilverWeight:previous?.totalSilverWeight??'',
     stoneWeight:previous?.stoneWeight??'',
     shippedOn:existing?.shippedOn??today(),
     note:previous?.note??'',
     overShipReason:previous?.overShipReason??''
    };
   };

   const first=buildRow(eligible[0]!,baseRow);
   const maxExtra=Math.max(0,200-current.length);
   const extra=eligible.slice(1,1+maxExtra).map(o=>buildRow(o));
   const next=[...current];
   next.splice(idx,1,first,...extra);
   return next;
  });
  setRowErrors(current=>{
   if(!current[rowId])return current;
   const copy={...current};
   delete copy[rowId];
   return copy;
  });
  setError('');
 }

 function addRows(count=1){
  markEdited();
  setRows(current=>{
   const remainingSlots=Math.max(0,200-current.length);
   const toAdd=Math.min(count,remainingSlots);
   if(toAdd<=0)return current;
   return [...current,...Array.from({length:toAdd},()=>emptyRow())];
  });
 }

 function removeRow(rowId:string){
  const index=rows.findIndex(row=>row.rowId===rowId);
  if(index<0||busy)return;
  const placeholder=rows.length===1?emptyRow():undefined;
  setDeleted({row:rows[index]!,index,placeholder});
  markEdited();
  setRows(placeholder?[placeholder]:rows.filter(row=>row.rowId!==rowId));
  setRowErrors(current=>{
   if(!current[rowId])return current;
   const copy={...current};
   delete copy[rowId];
   return copy;
  });
 }

 const undoBlock=deleted?.row.orderId&&rows.some(row=>row.orderId===deleted.row.orderId)?'该款已重新选入':rows.length>=200&&!rows.some(row=>row===deleted?.placeholder)?'已达 200 行上限':'';
 function undoDelete(){
  if(!deleted||busy||undoBlock)return;
  const next=rows.filter(row=>row!==deleted.placeholder);
  next.splice(deleted.index,0,deleted.row);
  markEdited();
  setRows(next);
  setDeleted(null);
  setError('');
 }

 function resetEditor(){
  setDeleted(null);
  setClearing(false);
  markEdited();
  setBatchNote('');
  setRows([emptyRow(),emptyRow()]);
  setRowErrors({});
  setError('');
  setReqId('');
  requestKeyRef.current=makeId('sw-commit');
 }

 const totals=useMemo(()=>{
  const incomplete:EditorRow[]=[];
  let normalCount=0;
  let overCount=0;
  const normalAmounts=new Map<string,Decimal>();
  const approvalAmounts=new Map<string,Decimal>();
  let silverSum=new Decimal(0);
  let stoneSum=new Decimal(0);
  let hasSilver=false,hasStone=false;
  for(const r of rows){
   if(!isRowTouched(r))continue;
   const qStr=r.quantity.trim();
   const ord=orderById.get(r.orderId);
   if(!r.orderNumber.trim()||!ord||!validQuantity(qStr))incomplete.push(r);
   else{
    const amount=new Decimal(qStr);
    const over=amount.gt(ord.remainingQuantity);
    const bucket=over?approvalAmounts:normalAmounts;
    const unit=ord.unit||'件';
    bucket.set(unit,amount.plus(bucket.get(unit)??0));
    if(over)overCount+=1;
    else normalCount+=1;
   }
   const totalSilver=r.totalSilverWeight.trim();
   if(/^\d+(\.\d{1,4})?$/.test(totalSilver)){silverSum=silverSum.plus(totalSilver);hasSilver=true;}
   if(/^\d+(\.\d{1,4})?$/.test(r.stoneWeight.trim())){stoneSum=stoneSum.plus(r.stoneWeight.trim());hasStone=true;}
  }
  return {
   incomplete,
   normalCount,
   overCount,
   normalQty:formatAmounts(normalAmounts),
   approvalQty:formatAmounts(approvalAmounts),
   totalSilver:hasSilver?silverSum.toDecimalPlaces(4).toString():'',
   totalStone:hasStone?stoneSum.toDecimalPlaces(4).toString():''
  };
 },[rows,orderById]);

 function reviewShipments(){
  if(submittingRef.current||busy)return;
  setError('');setReqId('');
  const maxDate=today();

  const activeRows=rows.filter(isRowTouched);
  if(!activeRows.length){
   setError('请至少录入一行发货明细（选择采购单号、SKU 并填写出货数量）');
   return;
  }

  const nextErrors:Record<string,EntryIssue>={};
  const seenOrderIds=new Set<string>();
  const items:ShipmentItem[]=[];

  for(const r of activeRows){
   if(!r.orderNumber.trim()){
    nextErrors[r.rowId]={field:'orderId',message:'请选择采购单号'};continue;
   }
   if(!r.orderId){
    nextErrors[r.rowId]={field:'orderId',message:'请选择对应的 SKU'};continue;
   }
   if(seenOrderIds.has(r.orderId)){
    nextErrors[r.rowId]={field:'orderId',message:'该订单 SKU 已在其他行录入，请合并到同一行'};continue;
   }
   seenOrderIds.add(r.orderId);
   const order=orderById.get(r.orderId);
   if(!order){
    nextErrors[r.rowId]={field:'orderId',message:'该 SKU 当前不可发货，请重新选择或移除此行'};continue;
   }
   const q=r.quantity.trim();
   if(!validQuantity(q)){
    nextErrors[r.rowId]={field:'quantity',message:'请填写大于零的出货数量（最多4位小数）'};continue;
   }
   const isOver=new Decimal(q).gt(order.remainingQuantity);
   const overShipReason=(r.overShipReason??'').trim();
   if(isOver&&!overShipReason){
    nextErrors[r.rowId]={field:'overShipReason',message:`剩余 ${qty(order.remainingQuantity)} ${order.unit}，请填写超发原因以提交采购员批准`};continue;
   }
   const rowDate=r.shippedOn.trim();
   if(!isValidDate(rowDate)){
    nextErrors[r.rowId]={field:'shippedOn',message:rowDate?'发货日期格式无效':'请填写发货日期'};continue;
   }
   if(rowDate>maxDate){
    nextErrors[r.rowId]={field:'shippedOn',message:'发货日期不能晚于今天'};continue;
   }
   const partial=needsNextShipment(q,order.remainingQuantity);
   const nextShipmentDate=partial?r.nextShipmentDate?.trim():undefined;
   const dateError=partial?nextShipmentDateError(rowDate,nextShipmentDate):'';
   if(dateError){
    nextErrors[r.rowId]={field:'nextShipmentDate',message:dateError};continue;
   }
   for(const [field,label] of [['singleSilverWeight','单个银重'],['totalSilverWeight','总银重'],['stoneWeight','石头重量']] as const){
    const value=r[field].trim();
    if(value&&!/^(0|[1-9]\d{0,11})(\.\d{1,4})?$/.test(value)){
     nextErrors[r.rowId]={field,message:`${label}须为有效数字（最多4位小数）`};break;
    }
   }
   if(nextErrors[r.rowId])continue;

   items.push({
    orderId:r.orderId,
    quantity:q,
    singleSilverWeight:r.singleSilverWeight.trim(),
    totalSilverWeight:r.totalSilverWeight.trim(),
    stoneWeight:r.stoneWeight.trim(),
    shippedOn:rowDate,
    nextShipmentDate,
    note:r.note.trim(),
    overShipReason:isOver?overShipReason:''
   });
  }

  setRowErrors(nextErrors);
  if(Object.keys(nextErrors).length>0){
   requestAnimationFrame(focusFirstIssue);
   return;
  }

  setReview(items);
 }

 async function commitShipments(){
  if(!review||submittingRef.current||busy)return;
  const items=review;
  setReview(null);
  submittingRef.current=true;
  wasEdited.current=true;
  setBusy(true);
  setRowMenu(null);
  if(syncTimerRef.current){clearTimeout(syncTimerRef.current);syncTimerRef.current=null;}
  try{
   await syncQueue.current;
   const result=await api<CommitResult>('/shipment-workbench/commit','POST',{
    shippedOn:items[0]!.shippedOn,
    note:batchNote.trim(),
    requestKey:requestKeyRef.current,
    items
   });
   userEditedRef.current=false;
   const cleared=writeLocalDraft(storageKey,null);
   setRetrySync(false);
   setCommitResult(shipmentReceipt(result,items,orderById));
   setDeleted(null);
   setBatchNote('');
   setRows([emptyRow(),emptyRow()]);
   setRowErrors({});
   setDraftStatus(cleared?'暂无草稿':'已提交，本机草稿未能清除，请勿重复提交');
   requestKeyRef.current=makeId('sw-commit');
   invalidateResource('/shipments','/shipments/open-orders','/shipment-exceptions','/orders');
   openRes.reload();
  }catch(e){
   setError((e as Error).message);
   setReqId(e instanceof ApiError?e.requestId:'');
   if(userEditedRef.current)setSyncAttempt(attempt=>attempt+1);
  }finally{
   submittingRef.current=false;
   setBusy(false);
  }
 }

 const submitButtonLabel=busy?'提交中…':totals.incomplete.length?'检查发货明细':'核对发货明细';

 return <section className="shipment-workbench-page">
  <h1 className="visually-hidden">发货工作台</h1>

  <div className="sw-topbar">
   <div className="sw-title-group">
    <strong>发货工作台</strong>
    <span className="sw-draft-status" role="status" data-failed={retrySync||!!invalidDateRow||undefined}>{busy?'正在提交…':invalidDateRow?`${draftStatus}，请修正第 ${invalidDateRow} 行发货日期后同步`:draftStatus}</span>
    {retrySync&&<button type="button" className="text-button" disabled={busy} onClick={()=>setSyncAttempt(attempt=>attempt+1)}>重试同步</button>}
   </div>
   <div className="sw-topbar-actions">
    {deleted&&<button type="button" className="text-button sw-undo" disabled={busy||!!undoBlock} onClick={undoDelete} title={deleted.row.sku||'空白行'}>{undoBlock||`撤销删除第 ${deleted.index+1} 行`}</button>}
    <button type="button" className="text-button" onClick={()=>hasDraftContent?setClearing(true):resetEditor()} disabled={busy||(!hasDraftContent&&rows.length===2)}>
     清空表格
    </button>
   </div>
  </div>

  <Feedback error={error} requestId={reqId}/>
  {firstIssueIndex>=0&&<div className="sw-error-summary">
   <span role="status">有 {Object.keys(rowErrors).length} 行明细未通过校验</span>
   <button type="button" className="text-button" onClick={focusFirstIssue}>定位第 {firstIssueIndex+1} 行</button>
  </div>}

  <fieldset className="sw-editor-card" disabled={busy} inert={busy} aria-busy={busy} aria-label="发货明细">
   <div className="sw-meta-bar">
    <label className="sw-meta-field sw-meta-note">
     <span>整批送货备注（选填）</span>
     <input
      value={batchNote}
      maxLength={500}
      placeholder="如：顺丰单号、件数箱数说明"
      onChange={e=>{markEdited();setBatchNote(e.target.value);}}
     />
    </label>
    <div className="sw-grid-toolbar-btns" style={{alignSelf:'flex-end'}}>
     <button type="button" className="button" disabled={rows.length>=200} onClick={()=>{setRowCount('1');setAddingRows(true);}}><Plus size={15} aria-hidden="true"/>添加行</button>
    </div>
   </div>

   {openRes.loading&&!openRes.data?<Loading/>:openRes.error&&!openRes.data?<ErrorBox message={openRes.error} requestId={openRes.errorRequestId} retry={openRes.reload}/>:<>
    <div className="sw-table-wrap" onContextMenu={e=>{if(busy)return;e.preventDefault();setRowMenu({x:Math.min(e.clientX,window.innerWidth-150),y:Math.min(e.clientY,window.innerHeight-50)});}}>
     <table className="sw-grid-table" onKeyDown={moveEntry}>
      <caption className="visually-hidden">发货工作台多行录入表格</caption>
      <thead>
       <tr>
        <th className="sw-col-idx">#</th>
        <th className="sw-col-order">采购单号 / SKU *</th>
        <th className="sw-col-img">产品图片</th>
        <th className="sw-col-sup">供应商</th>
        <th className="sw-col-rem">采购数量</th>
        <th className="sw-col-rem">未发数量</th>
        <th className="sw-col-qty">本单出货数量 *</th>
        <th className="sw-col-reason">超发原因</th>
        <th className="sw-col-num">单个银重 (g)</th>
        <th className="sw-col-num">总银重 (g)</th>
        <th className="sw-col-num">石头重量 (g)</th>
        <th className="sw-col-date">发货日期</th>
        <th className="sw-col-date sw-next-date">预计下次发货日期</th>
        <th className="sw-col-note">明细备注</th>
        <th className="sw-col-act">操作</th>
       </tr>
      </thead>
      <tbody>
       {rows.map((row,index)=>{
        const selectedOrder=row.orderId?orderById.get(row.orderId)??null:null;
        const qTrim=row.quantity.trim();
        const balance=selectedOrder&&validQuantity(qTrim)?new Decimal(selectedOrder.remainingQuantity).minus(qTrim):null;
        const overDiff=balance?.lt(0)?balance.negated():null;
        const partial=balance?.gt(0);
        const fromRemaining=row.quantityFromRemaining&&balance?.isZero();
        const issue=rowErrors[row.rowId];
        const rowErr=issue?.message||(row.orderId&&!selectedOrder&&openRes.data?'该 SKU 当前不可发货，请重新选择或移除此行':'');
        const errorId=`sw-error-${row.rowId}`;
        const validation=(field:EntryField)=>issue?.field===field?{'aria-invalid':true,'aria-describedby':errorId} as const:{};
        return <tr key={row.rowId} data-issue={issue?.field} className={rowErr?'sw-row-error':overDiff?'sw-row-overship':undefined}>
         <td className="sw-col-idx">{index+1}</td>
         <td className="sw-col-order">
          <button type="button" className="sw-order-trigger" {...validation('orderId')} aria-haspopup="dialog" title={row.orderId?`${row.orderNumber} · ${row.sku}`:undefined} aria-label={`第 ${index+1} 行选择采购单号与 SKU`} onClick={()=>setPickerRowId(row.rowId)}>
           <span>{row.orderNumber||'选择订单与 SKU'}{row.sku&&<strong>{row.sku}</strong>}</span>
           <ChevronDown size={14} aria-hidden="true"/>
          </button>
          {rowErr&&<div className="sw-cell-err" id={errorId}>{rowErr}</div>}
         </td>
         <td className="sw-col-img">
          {selectedOrder?.productImageUrl
           ?<button type="button" className="thumb-button" onClick={()=>preview?.open({url:selectedOrder.productImageUrl!,name:`${selectedOrder.number} · ${selectedOrder.sku}`})} aria-label={`查看 ${selectedOrder.sku} 产品图片`}><BusinessImage src={selectedOrder.productImageUrl} alt={selectedOrder.sku}/></button>
           :<span className="muted">—</span>}
         </td>
         <td className="sw-col-sup" data-empty={!selectedOrder||undefined}>{selectedOrder?.supplierName||<span className="muted">—</span>}</td>
         <td className="sw-col-rem" data-label="采购数量">{selectedOrder?qty(selectedOrder.effectiveQuantity):<span className="muted">—</span>}</td>
         <td className="sw-col-rem" data-label="未发数量">
          {selectedOrder?<>
           <strong>{qty(selectedOrder.remainingQuantity)}</strong>
           {selectedOrder.completed&&<span className="sw-badge-completed">已发齐</span>}
          </>:<span className="muted">—</span>}
         </td>
         <td className="sw-col-qty" data-label="本单出货数量">
          <input
           type="text"
           inputMode="decimal"
           aria-label={`第 ${index+1} 行本单出货数量`}
           aria-describedby={balance?`sw-amount-${row.rowId}`:undefined}
           {...validation('quantity')}
           title="回车跳到下一行同列，Shift + 回车返回上一行"
           value={row.quantity}
           placeholder={selectedOrder?(selectedOrder.completed?'填写超发数量':`≤ ${qty(selectedOrder.remainingQuantity)}`):'数量'}
           onChange={event=>{
            const quantity=event.target.value;
            const completed=selectedOrder&&validQuantity(quantity.trim())&&new Decimal(quantity.trim()).gte(selectedOrder.remainingQuantity);
            updateRow(row.rowId,current=>({...current,quantity,quantityFromRemaining:false,nextShipmentDate:completed?undefined:current.nextShipmentDate}),'quantity');
           }}
          />
          {balance&&!overDiff&&<span className="sw-quantity-hint" id={`sw-amount-${row.rowId}`} data-filled={fromRemaining||undefined}>
           {fromRemaining?'按未发量带入':balance.isZero()?'本次发齐':`发后余 ${qty(balance.toFixed(4))} ${selectedOrder?.unit||'件'}`}
          </span>}
          {overDiff&&<span id={`sw-amount-${row.rowId}`} className="sw-quantity-hint sw-overship-tag">超发 +{qty(overDiff.toFixed(4))}</span>}
         </td>
         <td className="sw-col-reason" data-label="超发原因" data-empty={!overDiff||undefined}>
          {overDiff?<>
            <input
             type="text"
             className="sw-overship-reason"
             required
             {...validation('overShipReason')}
             aria-label={`第 ${index+1} 行超发原因`}
             value={row.overShipReason??''}
             maxLength={1000}
             placeholder="超发时必填"
             aria-description="需采购批准"
             onChange={e=>updateRow(row.rowId,r=>({...r,overShipReason:e.target.value}),'overShipReason')}
            />
            <span className="sw-quantity-hint sw-overship-tag">需采购批准</span>
          </>:<span className="muted">—</span>}
         </td>
         <td className="sw-col-num" data-label="单个银重 (g)">
          <input
           type="text"
           inputMode="decimal"
           aria-label={`第 ${index+1} 行单个银重`}
           {...validation('singleSilverWeight')}
           value={row.singleSilverWeight}
           placeholder="克重"
           onChange={e=>updateRow(row.rowId,r=>({...r,singleSilverWeight:e.target.value}),'singleSilverWeight')}
          />
         </td>
         <td className="sw-col-num" data-label="总银重 (g)">
          <input inputMode="decimal" aria-label={`第 ${index+1} 行总银重`} {...validation('totalSilverWeight')} value={row.totalSilverWeight} placeholder="选填"
           onChange={event=>updateRow(row.rowId,current=>({...current,totalSilverWeight:event.target.value}),'totalSilverWeight')}/>
         </td>
         <td className="sw-col-num" data-label="石头重量 (g)">
          <input
           type="text"
           inputMode="decimal"
           aria-label={`第 ${index+1} 行石头重量`}
           {...validation('stoneWeight')}
           value={row.stoneWeight}
           placeholder="克重"
           onChange={e=>updateRow(row.rowId,r=>({...r,stoneWeight:e.target.value}),'stoneWeight')}
          />
         </td>
         <td className="sw-col-date" data-label="发货日期" data-invalid={issue?.field==='shippedOn'||undefined}>
          <DateField
           label={`第 ${index+1} 行发货日期`}
           value={row.shippedOn}
           max={currentDate}
           onChange={val=>updateRow(row.rowId,r=>({...r,shippedOn:val}),'shippedOn')}
           compact
          />
         </td>
         <td className="sw-col-date sw-next-date" data-label="预计下次发货日期" data-invalid={issue?.field==='nextShipmentDate'||undefined}>
          {partial?<>
           <DateField label={`第 ${index+1} 行预计下次发货日期`} value={row.nextShipmentDate??''}
            compact required errorId={issue?.field==='nextShipmentDate'?errorId:undefined}
            onChange={value=>updateRow(row.rowId,current=>({...current,nextShipmentDate:value||undefined}),'nextShipmentDate')}/>
           {!row.nextShipmentDate&&<span className="sw-next-required">未发齐，必填</span>}
          </>:<span className="muted">—</span>}
         </td>
         <td className="sw-col-note" data-label="明细备注">
          <input
           type="text"
           aria-label={`第 ${index+1} 行明细备注`}
           value={row.note}
           maxLength={500}
           placeholder="选填"
           onChange={e=>updateRow(row.rowId,r=>({...r,note:e.target.value}))}
          />
         </td>
         <td className="sw-col-act">
          <button type="button" className="icon-button" aria-label={`删除第 ${index+1} 行`} title="删除此行" onClick={()=>removeRow(row.rowId)}>
           <Trash2 size={15}/>
          </button>
         </td>
        </tr>;
       })}
      </tbody>
     </table>
    </div>

   </>}
  </fieldset>
  <div className="sw-summary-bar">
     <div className="sw-summary-stats">
      {totals.normalCount>0&&<span className="sw-normal-amount">本次发货 <strong>{totals.normalQty}</strong> · {totals.normalCount} 行</span>}
      {totals.overCount>0&&<span className="sw-approval-amount">超发申请 <strong>{totals.approvalQty}</strong> · {totals.overCount} 行待审批</span>}
      {!!totals.incomplete.length&&openRes.data&&<button type="button" className="text-button sw-incomplete" disabled={busy} onClick={()=>locateRow(rows.indexOf(totals.incomplete[0]!)+1)}>待补全款式或数量 {totals.incomplete.length} 行</button>}
      {!touchedCount&&<span>选择采购单号与 SKU 后，核对本单出货数量</span>}
      {totals.totalSilver&&<span>录入总银重 <strong>{totals.totalSilver} g</strong></span>}
      {totals.totalStone&&<span>录入石头重量 <strong>{totals.totalStone} g</strong></span>}
     </div>
   <button type="button" className="button primary" onClick={reviewShipments} disabled={busy||!touchedCount||!openRes.data}>
    <Package size={15}/>{submitButtonLabel}
   </button>
  </div>

  {review&&<ShipmentReview items={review} orders={orderById} note={batchNote.trim()} onClose={()=>setReview(null)} onConfirm={()=>void commitShipments()}/>}
  {clearing&&<Modal title="清空发货草稿" onClose={()=>setClearing(false)} footer={<div className="panel-actions">
   <button type="button" className="button" data-dialog-safe-focus onClick={()=>setClearing(false)}>取消</button>
   <button type="button" className="button danger" onClick={resetEditor}>确认清空</button>
  </div>}>
   <p>将清空 {draftRowCount} 行已填写的发货明细和整批备注，已提交的发货记录不受影响。</p>
  </Modal>}
  {pickerRow&&<ShipmentOrderPicker key={pickerRow.rowId} orders={orderById} rows={rows} currentRow={pickerRow} limit={201-rows.length} onLocate={locateRow} onClose={()=>setPickerRowId(null)} onConfirm={orders=>selectOrderSkus(pickerRow.rowId,orders)}/>}
  {rowMenu&&createPortal(<>
   <div className="sw-row-menu-backdrop" onClick={()=>setRowMenu(null)} onContextMenu={e=>{e.preventDefault();setRowMenu(null);}}/>
   <div className="sw-row-menu" style={{left:rowMenu.x,top:rowMenu.y}} role="menu" onKeyDown={e=>{if(e.key==='Escape')setRowMenu(null);}}>
    <button type="button" role="menuitem" autoFocus onClick={()=>{setRowMenu(null);setRowCount('1');setAddingRows(true);}}>添加行</button>
   </div>
  </>,document.body)}
  {addingRows&&<Modal title="添加行" onClose={()=>setAddingRows(false)} footer={<div className="panel-actions">
   <button type="button" className="button" onClick={()=>setAddingRows(false)}>取消</button>
   <button type="submit" form="sw-add-rows" className="button primary" disabled={rows.length>=200}>添加</button>
  </div>}>
   <form id="sw-add-rows" className="form-stack" onSubmit={e=>{e.preventDefault();const count=Number(rowCount);if(Number.isInteger(count)&&count>0&&count<=200-rows.length){addRows(count);setAddingRows(false);}}}>
    <label>新增行数<input type="number" min="1" max={Math.max(1,200-rows.length)} step="1" required value={rowCount} onChange={e=>setRowCount(e.target.value)} autoFocus disabled={rows.length>=200}/></label>
    <span className="muted">{rows.length>=200?'表格最多支持 200 行':`当前可添加 ${200-rows.length} 行`}</span>
   </form>
  </Modal>}

  {commitResult&&<Modal
   title={commitResult.batches.length>0&&(commitResult.overShipmentRequests?.length??0)>0
    ?'正常发货已写入，超发申请已提交采购审批'
    :(commitResult.overShipmentRequests?.length??0)>0
     ?'SKU 超发申请已提交采购员审批'
     :'发货已正式写入发货记录'}
   onClose={()=>setCommitResult(null)}
   position="center"
   footer={<div className="panel-actions">
    {(commitResult.overShipmentRequests?.length??0)>0&&(
     <button type="button" className="button" onClick={()=>{setCommitResult(null);navigate('/shipment-exceptions');}}>查看超发审批</button>
    )}
    {commitResult.batches.length>0&&(
     <button type="button" className="button" onClick={()=>{setCommitResult(null);navigate('/shipments');}}>前往发货记录</button>
    )}
    <button type="button" className="button primary" onClick={()=>setCommitResult(null)}>继续录入发货</button>
   </div>}
  >
   <div className="form-stack">
    {commitResult.batches.length>0&&<>
     <div className="inset" style={{textAlign:'center',padding:'16px'}}>
      <CheckCircle2 size={36} color="var(--success)"/>
      <h3 style={{margin:'8px 0 4px'}}>已成功写入 {commitResult.totalItems} 行发货记录</h3>
      <p className="hint">{commitResult.amounts&&<>合计出货数量：<strong>{commitResult.amounts}</strong>，</>}生成 {commitResult.batches.length} 份送货单。</p>
     </div>
     <ul className="sw-commit-batches">
      {commitResult.batches.map(b=><li key={b.batchId} className="sw-commit-batch-row">
       <div>
        <strong className="mono">{b.shipmentNo}</strong>
        <span className="hint"> · {b.supplierName} · {b.shippedOn} · {b.itemCount} 款{commitResult.batchAmounts.get(b.batchId)&&` · 合计 ${commitResult.batchAmounts.get(b.batchId)}`}</span>
       </div>
       <div className="sw-commit-batch-btns">
        <button type="button" className="button" onClick={()=>window.open(`/api/shipments/batches/${encodeURIComponent(b.batchId)}/export`,'_blank','noopener')}><Download size={14}/>送货单 Excel</button>
        <button type="button" className="button" onClick={()=>setPrintBatchId(b.batchId)}><Printer size={14}/>A4 打印</button>
       </div>
      </li>)}
     </ul>
    </>}
    {(commitResult.overShipmentRequests?.length??0)>0&&<>
     <div className="alert warning" style={{margin:0}}>
      <AlertTriangle size={20}/>
      <span>以下 {commitResult.overShipmentRequests!.length} 个 SKU 超出应交量，已转为超发审批申请，须待采购员批准后才会正式写入发货记录。</span>
     </div>
     <ul className="sw-commit-batches">
      {commitResult.overShipmentRequests!.map(req=><li key={req.id} className="sw-commit-batch-row">
       <div>
        <strong className="mono">{req.sku}</strong>
        <span className="hint">（单号 <span className="mono">{req.orderNumber}</span>） · 申请本批 {qty(req.requestedQuantity)} · <strong className="se-over-text">超发 +{qty(req.overQuantity)}</strong></span>
        <div className="hint">原因：{req.reason}</div>
       </div>
       <span className="badge amber">待采购审批</span>
      </li>)}
     </ul>
    </>}
   </div>
  </Modal>}

  {printBatchId&&<DeliveryNotePrintModal batchId={printBatchId} onClose={()=>setPrintBatchId(null)}/>}
 </section>;
}
