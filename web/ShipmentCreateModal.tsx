import {useMemo,useRef,useState,type FormEvent} from 'react';
import {CircleCheck as CheckCircle} from 'lucide-react';
import {api,ApiError,isQtyPositive,isValidDate,qty,today,type OpenOrderOption} from './api';
import {useResource,Modal,Feedback,Loading,ErrorBox,Empty} from './common';
import {BusinessImage} from './OrderImagePreview';
import {DateField} from './components/DateField';
import {useAuth} from './App';
import Decimal from 'decimal.js';
import {needsNextShipment,nextShipmentDateError} from '../shared/contracts';

type OpenOrdersResponse={supplierId:string;supplierName:string;orders:OpenOrderOption[]};

function makeKey(){
 try{if(typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function')return crypto.randomUUID();}catch{}
 return `ship-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}`;
}

export function ShipmentCreateModal({onClose,onCreated}:{onClose:()=>void;onCreated:()=>void}){
 const {user}=useAuth();
 const res=useResource<OpenOrdersResponse>('/shipments/open-orders',{cache:false});
 const orders=res.data?.orders??[];

 const orderNumbers=useMemo(()=>[...new Set(orders.map(o=>o.number).filter(Boolean))],[orders]);
 const [selectedNumber,setSelectedNumber]=useState('');
 const [selectedOrderId,setSelectedOrderId]=useState('');
 const [orderSearch,setOrderSearch]=useState('');
 const [quantity,setQuantity]=useState('');
 const [singleSilverWeight,setSingleSilverWeight]=useState('');
 const [totalSilverWeight,setTotalSilverWeight]=useState('');
 const [stoneWeight,setStoneWeight]=useState('');
 const [shippedOn,setShippedOn]=useState(today());
 const [nextDate,setNextDate]=useState('');
 const [note,setNote]=useState('');
 const [step,setStep]=useState<'edit'|'confirm'>('edit');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [reqId,setReqId]=useState('');
 const requestKeyRef=useRef(makeKey());
 const submitting=useRef(false);
 const [recovering,setRecovering]=useState(false);

 const matchingOrders=useMemo(()=>orders.filter(o=>o.number===selectedNumber),[orders,selectedNumber]);
 const selectedOrder=useMemo(()=>matchingOrders.find(o=>o.id===selectedOrderId)??null,[matchingOrders,selectedOrderId]);
 const partial=needsNextShipment(quantity,selectedOrder?.remainingQuantity);
 const search=orderSearch.trim().toLowerCase();
 const matchedOrders=useMemo(()=>orders.filter(order=>!search||order.number.toLowerCase().includes(search)||(order.sku??'').toLowerCase().includes(search)||order.supplierName.toLowerCase().includes(search)),[orders,search]);
 const matchingNumbers=useMemo(()=>new Set(matchedOrders.map(order=>order.number)),[matchedOrders]);
 const skuOptions=search&&!selectedNumber.toLowerCase().includes(search)?matchingOrders.filter(order=>order.id===selectedOrderId||(order.sku??'').toLowerCase().includes(search)):matchingOrders;

 function handleOrderNumberChange(nextNumber:string){
  setNextDate('');
  setSelectedNumber(nextNumber);
  setError('');
  const list=orders.filter(o=>o.number===nextNumber);
  if(list.length===1){
   setSelectedOrderId(list[0].id);
  }else{
   setSelectedOrderId('');
  }
 }

 function validateAndNext(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  const form=e.currentTarget;
  const invalid=(name:string,message:string)=>{setError(message);form.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();};
  setError('');setReqId('');
  if(!selectedNumber){setError('请先选择采购单号');return;}
  if(!selectedOrder){setError('请选择对应的 SKU');return;}
  if(!/^(0|[1-9]\d{0,11})(\.\d{1,4})?$/.test(quantity)||!isQtyPositive(quantity)){
   return invalid('quantity','请填写大于零的本单出货数量，最多四位小数');
  }
  if(new Decimal(quantity).gt(selectedOrder.remainingQuantity)){
   return invalid('quantity',`本单出货数量超过当前剩余可发数量（${qty(selectedOrder.remainingQuantity)} ${selectedOrder.unit}）`);
  }
  for(const [label,val] of [['单个银重',singleSilverWeight],['总银重',totalSilverWeight],['石头重量',stoneWeight]]){
   if(val.trim()&&!/^(0|[1-9]\d{0,11})(\.\d{1,4})?$/.test(val.trim())){
    setError(`${label}请填写有效数字，最多四位小数`);return;
   }
  }
  if(!isValidDate(shippedOn)){setError('请按 YYYY-MM-DD 填写有效的实际发货日期');return;}
  if(shippedOn>today()){setError('实际发货日期不能晚于今天');return;}
  const dateError=partial?nextShipmentDateError(shippedOn,nextDate.trim()):'';
  if(dateError)return invalid('nextShipmentDate',dateError);
  setStep('confirm');
 }

 async function confirmSubmit(){
  if(!selectedOrder||submitting.current)return;
  const storageKey=`shipment-pending:${user.id}:${selectedOrder.id}`;
  const body={quantity,shippedOn,nextShipmentDate:partial?nextDate.trim():undefined,note,singleSilverWeight:singleSilverWeight.trim(),totalSilverWeight:totalSilverWeight.trim(),stoneWeight:stoneWeight.trim()};
  try{
   const saved=JSON.parse(sessionStorage.getItem(storageKey)??'null');
   if(saved?.key&&saved.key!==requestKeyRef.current){
    setError('这个订单有尚未核实的发货，请先在发货工作台完成上次提交核实。');return;
   }
   sessionStorage.setItem(storageKey,JSON.stringify({key:requestKeyRef.current,body}));
  }catch{}
  submitting.current=true;
  setBusy(true);setError('');setReqId('');
  try{
   await api(`/orders/${selectedOrder.id}/shipments`,'POST',{
    ...body,
    requestKey:requestKeyRef.current
   });
   try{sessionStorage.removeItem(storageKey);}catch{}
   requestKeyRef.current=makeKey();setRecovering(false);
   onCreated();
  }catch(err){
   setError((err as Error).message);
   setReqId(err instanceof ApiError?err.requestId:'');
   if(err instanceof ApiError&&[400,403,404,409,422].includes(err.status)){
    try{sessionStorage.removeItem(storageKey);}catch{}
    requestKeyRef.current=makeKey();setRecovering(false);
   }else setRecovering(true);
  }finally{
   submitting.current=false;setBusy(false);
  }
 }

 return <Modal title={step==='edit'?'新建出货单':'核对并确认出货单'} onClose={onClose} busy={busy}>
  {res.loading&&!res.data?<Loading/>:res.error&&!res.data?<ErrorBox message={res.error} requestId={res.errorRequestId} retry={res.reload}/>:!orders.length?(
   <Empty>当前没有未完结的已下发采购订单，暂无需登记出货单。</Empty>
  ):step==='edit'?(
   <form className="form-stack" onSubmit={validateAndNext}>
    <label>搜索采购单号或 SKU<input type="search" value={orderSearch} onChange={event=>setOrderSearch(event.target.value)} placeholder="输入采购单号或 SKU" maxLength={120}/></label>
    {search&&!matchingNumbers.size&&<p role="status" className="hint">没有匹配的未完结订单。</p>}
    <div className="form-grid-2">
     <label>
      <span>出货单号</span>
      <input value="提交后系统自动生成" readOnly className="computed-input"/>
     </label>
     <label>
      <span>供应商</span>
      <input value={selectedOrder?.supplierName??res.data?.supplierName??''} readOnly className="computed-input"/>
     </label>
     <label>
      <span>采购单号（仅显示未完结订单） <span className="required-mark">*</span></span>
      <select aria-label="选择采购单号" value={selectedNumber} onChange={e=>handleOrderNumberChange(e.target.value)} required>
       <option value="">请选择采购单号</option>
       {orderNumbers.filter(no=>no===selectedNumber||matchingNumbers.has(no)).map(no=><option key={no} value={no}>{no}</option>)}
      </select>
     </label>
     <label>
      <span>SKU（按采购单号级联） <span className="required-mark">*</span></span>
      <select aria-label="选择SKU" value={selectedOrderId} onChange={e=>{setSelectedOrderId(e.target.value);setNextDate('');setError('');}} disabled={!selectedNumber} required>
       <option value="">{selectedNumber?'请选择 SKU':'请先选择采购单号'}</option>
       {skuOptions.map(o=><option key={o.id} value={o.id}>{o.sku||'未填写SKU'} · {o.supplierName}（剩余 {qty(o.remainingQuantity)} {o.unit}）</option>)}
      </select>
     </label>
    </div>
    {selectedOrder&&<div className="cascade-order-preview">
     {selectedOrder.productImageUrl&&<BusinessImage src={selectedOrder.productImageUrl} alt={`${selectedOrder.sku}产品图片`} className="cascade-thumb"/>}
     <div className="cascade-meta">
      <div><span>采购数量</span><strong>{qty(selectedOrder.effectiveQuantity)} {selectedOrder.unit}</strong></div>
      <div><span>已出货</span><strong>{qty(selectedOrder.shippedQuantity)} {selectedOrder.unit}</strong></div>
      <div><span>剩余可发</span><strong className="accent-text">{qty(selectedOrder.remainingQuantity)} {selectedOrder.unit}</strong></div>
     </div>
    </div>}
    <div className="form-grid-2">
     <label>
      <span>本单出货数量 <span className="required-mark">*</span></span>
      <input name="quantity" value={quantity} onChange={event=>{
       const value=event.target.value;
       if(isQtyPositive(value)&&!needsNextShipment(value,selectedOrder?.remainingQuantity))setNextDate('');
       setQuantity(value);
      }} inputMode="decimal" placeholder="请输入本单出货数量" required/>
     </label>
     <DateField label="实际发货日期" value={shippedOn} onChange={setShippedOn} max={today()} required/>
     {partial&&<DateField label="预计下次发货日期" name="nextShipmentDate" value={nextDate} onChange={setNextDate} required/>}
     <label>
      <span>单个银重</span>
      <input value={singleSilverWeight} onChange={e=>setSingleSilverWeight(e.target.value)} inputMode="decimal" placeholder="请输入单个银重"/>
     </label>
     <label>
      <span>总银重</span>
      <input value={totalSilverWeight} onChange={e=>setTotalSilverWeight(e.target.value)} inputMode="decimal" placeholder="请输入总银重"/>
     </label>
     <label>
      <span>石头重量</span>
      <input value={stoneWeight} onChange={e=>setStoneWeight(e.target.value)} inputMode="decimal" placeholder="请输入石头重量"/>
     </label>
    </div>
    <label>补充说明（选填）<textarea value={note} onChange={e=>setNote(e.target.value)} placeholder="如物流单号、装箱说明" maxLength={1000}/></label>
    <Feedback error={error} requestId={reqId}/>
    <div className="button-group">
     <button className="button primary" disabled={busy||!selectedOrder}>下一步，核对出货单<CheckCircle/></button>
     <button type="button" className="button" disabled={busy} onClick={onClose} data-dialog-safe-focus>取消</button>
    </div>
   </form>
  ):(
   <div className="form-stack">
    <p>请核对以下出货单内容。确认后将自动生成出货单号并正式计入已出货数量。</p>
    <dl className="confirm-data">
     <div><dt>供应商</dt><dd>{selectedOrder?.supplierName??res.data?.supplierName}</dd></div>
     <div><dt>采购单号 / SKU</dt><dd>{selectedOrder?.number} / {selectedOrder?.sku}</dd></div>
     <div><dt>采购数量</dt><dd>{qty(selectedOrder?.effectiveQuantity)} {selectedOrder?.unit}</dd></div>
     <div><dt>此前已发数量</dt><dd>{qty(selectedOrder?.shippedQuantity)} {selectedOrder?.unit}</dd></div>
     <div><dt>本单出货数量</dt><dd className="confirm-number">{qty(quantity)} {selectedOrder?.unit}</dd></div>
     {selectedOrder&&<div><dt>本单确认后预计剩余</dt><dd>{qty(new Decimal(selectedOrder.remainingQuantity).minus(quantity).toString())} {selectedOrder.unit}</dd></div>}
     <div><dt>单个银重 / 总银重 / 石头重量</dt><dd>{singleSilverWeight||'—'} / {totalSilverWeight||'—'} / {stoneWeight||'—'}</dd></div>
     <div><dt>实际发货日期</dt><dd>{shippedOn}</dd></div>
     {partial&&<div><dt>预计下次发货日期</dt><dd>{nextDate}</dd></div>}
     <div><dt>补充说明</dt><dd>{note||'无'}</dd></div>
    </dl>
    <Feedback error={error} requestId={reqId}/>
    <button type="button" className="button primary full" disabled={busy} onClick={()=>void confirmSubmit()}>{busy?'正在提交…':recovering?'核实并继续原批次':'确认以上内容，正式提交出货单'}</button>
    <button type="button" className="button full" disabled={busy} onClick={()=>{if(recovering)onClose();else{setStep('edit');setError('');}}} data-dialog-safe-focus>{recovering?'返回发货记录，保留原提交':'返回修改'}</button>
   </div>
  )}
 </Modal>;
}
