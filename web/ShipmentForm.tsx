import {useEffect,useRef,useState,type FormEvent} from 'react';
import Decimal from 'decimal.js';
import {Truck,FloppyDisk,CheckCircle} from '@phosphor-icons/react';
import {api,ApiError,isQtyPositive,isQtyZero,qty,today,isValidDate,type Detail} from './api';
import {Feedback,Modal,invalidateResource} from './common';
import {useAuth} from './App';
import {DateField} from './components/DateField';
import {useBeforeUnloadGuard,useDetailSaveShortcut} from './useDetailShortcuts';

type Body={quantity:string;shippedOn:string;note:string;singleSilverWeight:string;totalSilverWeight:string;stoneWeight:string};
type Pending={key:string;body:Body};

export function ShipmentForm({order:o,reload}:{order:Detail;reload:()=>void}){
 const {user}=useAuth();
 const storageKey=`shipment-pending:${user.id}:${o.id}`;
 const [pending,setPending]=useState<Pending|null>(()=>{
  try{const saved=JSON.parse(sessionStorage.getItem(storageKey)??'null');return saved?.key&&saved?.body?.quantity?saved:null;}catch{return null;}
 });
 const [quantity,setQuantity]=useState(pending?.body.quantity??(o.draft?qty(o.draft.quantity):''));
 const [date,setDate]=useState(pending?.body.shippedOn??o.draft?.shippedOn??today());
 const [singleSilverWeight,setSingleSilverWeight]=useState(pending?.body.singleSilverWeight??o.draft?.singleSilverWeight??'');
 const [totalSilverWeight,setTotalSilverWeight]=useState(pending?.body.totalSilverWeight??o.draft?.totalSilverWeight??'');
 const [stoneWeight,setStoneWeight]=useState(pending?.body.stoneWeight??o.draft?.stoneWeight??'');
 const [note,setNote]=useState(pending?.body.note??o.draft?.note??'');
 const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false);
 const [error,setError]=useState(''),[reqId,setReqId]=useState(''),[success,setSuccess]=useState('');
 const sending=useRef(false);
 const draftDirty=!pending&&(
  quantity.trim()!==(o.draft?qty(o.draft.quantity):'').trim()
  ||date!==(o.draft?.shippedOn??today())
  ||singleSilverWeight.trim()!==(o.draft?.singleSilverWeight??'').trim()
  ||totalSilverWeight.trim()!==(o.draft?.totalSilverWeight??'').trim()
  ||stoneWeight.trim()!==(o.draft?.stoneWeight??'').trim()
  ||note!==(o.draft?.note??'')
 );
 useBeforeUnloadGuard(draftDirty);
 useDetailSaveShortcut({
  canInvoke:draftDirty&&!busy&&Boolean(quantity.trim()),
  onSave:()=>{void save();},
 });

 useEffect(()=>{
  if(pending&&o.shipments.some(s=>s.submissionKey===pending.key)){
   sessionStorage.removeItem(storageKey);setPending(null);setQuantity('');setSingleSilverWeight('');setTotalSilverWeight('');setStoneWeight('');setNote('');setSuccess('上次发货已确认，未重复登记。');
  }
 },[pending,o.shipments,storageKey]);

 function review(e:FormEvent){
  e.preventDefault();setError('');setReqId('');
  if(!isValidDate(date)){setError('请按 YYYY-MM-DD 填写有效的实际发货日期');return;}
  if(date>today()){setError('实际发货日期不能晚于今天');return;}
  if(!pending){
   if(!/^(0|[1-9]\d{0,11})(\.\d{1,4})?$/.test(quantity)||!isQtyPositive(quantity)){setError('请填写大于零的本批发货数量，最多四位小数');return;}
   if(o.remainingQuantity===null||Number(quantity)>Number(o.remainingQuantity)){setError('本批数量超过剩余应发量，请核对或联系采购');return;}
   for(const [label,val] of [['单个银重',singleSilverWeight],['总银重',totalSilverWeight],['石头重量',stoneWeight]]){
    if(val.trim()&&!/^(0|[1-9]\d{0,11})(\.\d{1,4})?$/.test(val.trim())){setError(`${label}请填写有效数字，最多四位小数`);return;}
   }
  }
  setConfirm(true);
 }

 async function save(){
  if(sending.current)return;
  sending.current=true;
  setBusy(true);setError('');setReqId('');
  try{await api(`/orders/${o.id}/draft`,'PUT',{quantity,shippedOn:date,note,singleSilverWeight:singleSilverWeight.trim(),totalSilverWeight:totalSilverWeight.trim(),stoneWeight:stoneWeight.trim()});setSuccess('草稿已保存，尚未计入正式发货。');}
  catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{sending.current=false;setBusy(false);}
 }

 async function submit(){
  if(sending.current)return;
  sending.current=true;
  setBusy(true);setError('');setReqId('');
  const attempt=pending??{key:crypto.randomUUID(),body:{quantity,shippedOn:date,note,singleSilverWeight:singleSilverWeight.trim(),totalSilverWeight:totalSilverWeight.trim(),stoneWeight:stoneWeight.trim()}};
  try{
   sessionStorage.setItem(storageKey,JSON.stringify(attempt));setPending(attempt);
   await api(`/orders/${o.id}/shipments`,'POST',{...attempt.body,requestKey:attempt.key});
   sessionStorage.removeItem(storageKey);setPending(null);setConfirm(false);setSuccess('本批发货已正式确认。');setQuantity('');setSingleSilverWeight('');setTotalSilverWeight('');setStoneWeight('');setNote('');
   invalidateResource('/orders','/shipments');reload();
  }catch(e){
   setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');
   if(e instanceof ApiError&&[400,403,404,409].includes(e.status)){sessionStorage.removeItem(storageKey);setPending(null);}
  }finally{sending.current=false;setBusy(false);}
 }

 const noRemaining=o.remainingQuantity===null||isQtyZero(o.remainingQuantity);
 const unit=o.unit||'件';

 return <section className="panel shipment-form">
  <div className="section-head"><h2><Truck size={23}/>登记本批发货</h2></div>
  <div className="inset">
   <div className="step"><span>1</span>填写实际发货</div>
   <div className="step"><span>2</span>核对后正式确认</div>
   {pending&&<div className="alert warning">上次提交结果尚未核实。已恢复原数量、日期和说明，请继续核实原批次，暂不能登记新一批。</div>}
   <form className="form-stack" onSubmit={review}>
    <label>本批实际发货数量（{unit}）<input className="quantity-input" value={quantity} onChange={e=>{setQuantity(e.target.value);setSuccess('');}} readOnly={!!pending} inputMode="decimal" placeholder="请输入本批数量" required/></label>
    <p className="hint">当前剩余应发 {qty(o.remainingQuantity)} {unit}，提交后自动生成出货单号。</p>
    <div className="form-grid-2">
     <label>单个银重<input value={singleSilverWeight} onChange={e=>setSingleSilverWeight(e.target.value)} readOnly={!!pending} inputMode="decimal" placeholder="选填"/></label>
     <label>总银重<input value={totalSilverWeight} onChange={e=>setTotalSilverWeight(e.target.value)} readOnly={!!pending} inputMode="decimal" placeholder="选填"/></label>
     <label>石头重量<input value={stoneWeight} onChange={e=>setStoneWeight(e.target.value)} readOnly={!!pending} inputMode="decimal" placeholder="选填"/></label>
    </div>
    <DateField label="实际发货日期" value={date} onChange={setDate} readOnly={!!pending} max={today()} required/>
    <label>补充说明（选填）<textarea value={note} onChange={e=>setNote(e.target.value)} readOnly={!!pending} placeholder="如物流信息、补录说明" maxLength={1000}/></label>
    <Feedback error={!confirm?error:''} requestId={!confirm?reqId:''} success={success}/>
    <button className="button primary full" disabled={busy||(!pending&&noRemaining)}>{pending?'核实并继续上次提交':'下一步，核对发货'}<CheckCircle/></button>
    <button type="button" className="button full" disabled={busy||!quantity||!!pending} onClick={save}><FloppyDisk/>仅保存草稿</button>
    <p className="hint">草稿不计入已发。正式确认后请联系采购处理更正事宜。</p>
   </form>
  </div>
  {confirm&&<Modal title="核对本批发货" busy={busy} onClose={()=>{if(!busy)setConfirm(false);}}>
   <p>{pending?'继续核实原批次。系统沿用原提交编号，不会重复登记。':'请核对以下内容。确认后将自动生成出货单号并正式计入已发数量。'}</p>
   <dl className="confirm-data">
    <div><dt>产品 / 订单</dt><dd>{o.sku} / {o.number}</dd></div>
    <div><dt>本批实际发货</dt><dd className="confirm-number">{qty(quantity)} {unit}</dd></div>
    <div><dt>当前已发数量</dt><dd>{qty(o.shippedQuantity)} {unit}</dd></div>
    {!pending&&o.remainingQuantity!==null&&<div><dt>本批确认后预计剩余</dt><dd>{qty(new Decimal(o.remainingQuantity).minus(quantity).toString())} {unit}</dd></div>}
    <div><dt>单个银重 / 总银重 / 石头重量</dt><dd>{singleSilverWeight||'—'} / {totalSilverWeight||'—'} / {stoneWeight||'—'}</dd></div>
    <div><dt>实际发货日期</dt><dd>{date}</dd></div>
    <div><dt>补充说明</dt><dd>{note||'无'}</dd></div>
   </dl>
   <Feedback error={error} requestId={reqId}/>
   <button className="button primary full" onClick={submit} disabled={busy}>{busy?'正在确认，请稍候…':pending?'核实并继续原批次':'确认以上内容，正式发货'}</button>
   <button className="button full" onClick={()=>setConfirm(false)} disabled={busy} data-dialog-safe-focus>{pending?'返回订单，保留原提交':'返回修改'}</button>
  </Modal>}
 </section>;
}
