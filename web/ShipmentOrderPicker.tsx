import {useMemo,useRef,useState} from 'react';
import {ChevronRight,Search,X} from 'lucide-react';
import {qty,type OpenOrderOption,type ShipmentWorkbenchDraftRow} from './api';
import {Modal} from './common';
import {BusinessImage} from './OrderImagePreview';

function matches(query:string,text:string){
 const searchable=text.toLowerCase();
 return query.trim().toLowerCase().split(/\s+/).every(word=>searchable.includes(word));
}

function SearchField({label,value,onChange,initial=false}:{label:string;value:string;onChange:(value:string)=>void;initial?:boolean}){
 return <div className="sw-picker-search">
  <Search size={15} aria-hidden="true"/>
  <input type="search" aria-label={label} placeholder={label} value={value} onChange={event=>onChange(event.target.value)} data-dialog-safe-focus={initial||undefined}/>
 </div>;
}

type SelectedSku={id:string;number:string;sku:string;rowNumber?:number};

export function ShipmentOrderPicker({orders,rows,currentRow,limit,onClose,onConfirm,onLocate}:{
 orders:ReadonlyMap<string,OpenOrderOption>;
 rows:readonly ShipmentWorkbenchDraftRow[];
 currentRow:ShipmentWorkbenchDraftRow;
 limit:number;
 onClose:()=>void;
 onConfirm:(orders:OpenOrderOption[])=>void;
 onLocate:(rowNumber:number)=>void;
}){
 const {orderId:currentOrderId,orderNumber:currentNumber,sku:currentSku}=currentRow;
 const current=orders.get(currentOrderId);
 const [includeCompleted,setIncludeCompleted]=useState(Boolean(current?.completed));
 const [activeNumber,setActiveNumber]=useState(current?.number??currentNumber);
 const [picked,setPicked]=useState<string[]>(()=>current?[current.id]:[]);
 const [orderQuery,setOrderQuery]=useState('');
 const [skuQuery,setSkuQuery]=useState('');
 const [pickedQuery,setPickedQuery]=useState('');
 const [pane,setPane]=useState('orders');
 const skuList=useRef<HTMLDivElement>(null);

 const groups=useMemo(()=>{
  const grouped=new Map<string,OpenOrderOption[]>();
  for(const order of orders.values()){
   if(order.completed&&!includeCompleted)continue;
   if(!matches(orderQuery,`${order.number} ${order.supplierName} ${order.sku}`))continue;
   const existing=grouped.get(order.number);
   if(existing)existing.push(order);
   else grouped.set(order.number,[order]);
  }
  return grouped;
 },[orders,includeCompleted,orderQuery]);
 const displayedOrders=[...groups];
 const selectedNumber=groups.has(activeNumber)?activeNumber:displayedOrders[0]?.[0]??'';
 const activeSkus=groups.get(selectedNumber)??[];
 const showSupplier=new Set(activeSkus.map(item=>item.supplierName)).size>1;
 const visibleSkus=activeSkus.filter(item=>matches(skuQuery,`${item.sku} ${item.material??''} ${item.style??''}`));
 const selectionChanged=current?picked.length!==1||picked[0]!==current.id:picked.length>0;
 const pickedSet=new Set(picked);
 const usedRows=new Map<string,number>();
 const selection=new Map<string,SelectedSku>();
 rows.forEach((row,index)=>{
  if(!row.orderId)return;
  if(row.rowId!==currentRow.rowId)usedRows.set(row.orderId,index+1);
  else if(!pickedSet.has(row.orderId)&&(current||picked.length))return;
  selection.set(row.orderId,{id:row.orderId,number:row.orderNumber,sku:row.sku,rowNumber:index+1});
 });
 for(const id of picked){
  const item=orders.get(id);
  if(item&&!selection.has(id))selection.set(id,item);
 }
 const pickedGroups=new Map<string,SelectedSku[]>();
 for(const item of selection.values()){
  if(!matches(pickedQuery,`${item.number} ${item.sku} ${orders.get(item.id)?.supplierName??''}`))continue;
  const existing=pickedGroups.get(item.number);
  if(existing)existing.push(item);
  else pickedGroups.set(item.number,[item]);
 }
 const matchCount=[...pickedGroups.values()].reduce((count,items)=>count+items.length,0);
 const unpickedVisible=visibleSkus.filter(item=>!usedRows.has(item.id)&&!pickedSet.has(item.id));
 const pickedVisible=new Set(visibleSkus.filter(item=>pickedSet.has(item.id)).map(item=>item.id));
 const remaining=limit-picked.length;
 const replacement=currentOrderId&&!pickedSet.has(currentOrderId)&&picked.length?orders.get(picked[0]!):undefined;

 function remove(id:string){setPicked(items=>items.filter(item=>item!==id));}
 function confirm(){
  const selected=picked.flatMap(id=>{
   const order=orders.get(id);
   return order&&!usedRows.has(id)?[order]:[];
  });
  if(selected.length>0&&selected.length<=limit)onConfirm(selected);
 }

 return <Modal title="选择采购单号与 SKU" className="sw-order-picker" onClose={onClose} footer={<>
  {replacement&&<div className="sw-picker-replace" role="status" id="sw-picker-replace">
   <strong>将 {currentNumber} · {currentSku||'未填写 SKU'} 换为 {replacement.number} · {replacement.sku||'未填写 SKU'}</strong>
   发货日期保留。原款的数量、重量、明细备注和超发原因将清空。{replacement.completed?'新款需手填超发数量。':'新款按未发数量带入。'}
  </div>}
  <span className="sw-picker-count" aria-live="polite">已选 {selection.size} 款{remaining===0?' · 已达表格行数上限':''}</span>
  <button type="button" className="button" onClick={onClose}>取消</button>
  <button type="button" className="button primary" aria-describedby={replacement?'sw-picker-replace':undefined} disabled={!picked.length||remaining<0} onClick={confirm}>{replacement?'确认换款':'确认选择'}</button>
 </>}>
  <label className="sw-picker-completed"><input type="checkbox" checked={includeCompleted} onChange={event=>setIncludeCompleted(event.target.checked)}/>包含已发齐 SKU（申请超发）</label>
  <div className="sw-picker-switch" aria-label="选择区域">
   {[['orders','采购订单'],['skus','SKU'],['picked',`已选 SKU（${selection.size}）`]].map(([id,label])=><button key={id} type="button" aria-pressed={pane===id} onClick={()=>setPane(id)}>{label}</button>)}
  </div>
  <div className="sw-picker-columns" data-pane={pane}>
   <section className="sw-picker-column" data-column="orders" aria-label="采购订单">
    <h3>采购订单</h3>
    <SearchField label="搜索采购单号、SKU、供应商" value={orderQuery} onChange={value=>{setOrderQuery(value);setSkuQuery('');}} initial/>
    <div className="sw-picker-list">
     {displayedOrders.length===0&&<p className="sw-picker-empty">{orderQuery?'没有匹配的采购订单':'暂无可选采购订单'}</p>}
     {displayedOrders.map(([number,items])=><button key={number} type="button" className="sw-picker-order" aria-pressed={selectedNumber===number} onClick={()=>{
      setActiveNumber(number);
      setSkuQuery('');
      if(skuList.current)skuList.current.scrollTop=0;
      setPane('skus');
     }}>
      <span><strong>{number}</strong><small>{[...new Set(items.map(item=>item.supplierName))].join('、')}</small></span>
      <small className="sw-picker-order-count">{items.length} 款</small><ChevronRight size={15} aria-hidden="true"/>
     </button>)}
    </div>
   </section>
   <section className="sw-picker-column" data-column="skus" aria-label="当前采购单 SKU">
    <h3>SKU {selectedNumber&&<small title={selectedNumber}>{selectedNumber}</small>}</h3>
    <SearchField label="搜索 SKU、材质、款式" value={skuQuery} onChange={setSkuQuery}/>
    <div className="sw-picker-list" ref={skuList} key={selectedNumber}>
     {visibleSkus.length===0&&<p className="sw-picker-empty">{selectedNumber?'没有匹配的 SKU':orderQuery.trim()?'没有匹配的采购订单':'暂无可选 SKU'}</p>}
     {visibleSkus.map(item=>{
      const checked=selection.has(item.id);
      const usedAt=usedRows.get(item.id);
      const sku=item.sku||'未填写 SKU';
      return <label key={item.id} className="sw-picker-sku" data-checked={checked}>
       <input type="checkbox" aria-label={`选择 ${sku}`} checked={checked} disabled={usedAt!==undefined||(!checked&&remaining<=0)} onChange={()=>checked?remove(item.id):setPicked(ids=>[...ids,item.id])}/>
       {item.productImageUrl&&<BusinessImage src={item.productImageUrl} alt="" loading="lazy"/>}
       <span><strong>{sku}</strong>{showSupplier&&<small>{item.supplierName}</small>}<small>{item.completed?'已发齐 · 超发需采购批准':`未发 ${qty(item.remainingQuantity)} ${item.unit}`}</small></span>
       {usedAt!==undefined&&<small className="sw-picker-order-count">第 {usedAt} 行已选</small>}
      </label>;
     })}
    </div>
    {visibleSkus.length>0&&<div className="sw-picker-list-actions">
     {pickedVisible.size>0&&<button type="button" className="text-button" onClick={()=>setPicked(ids=>ids.filter(id=>!pickedVisible.has(id)))}>取消本列勾选</button>}
     {unpickedVisible.length>0&&<button type="button" className="text-button" disabled={unpickedVisible.length>remaining} onClick={()=>setPicked(ids=>[...ids,...unpickedVisible.map(item=>item.id)])}>全选当前结果</button>}
    </div>}
   </section>
   <section className="sw-picker-column" data-column="picked" aria-label="已选 SKU">
    <h3>已选 SKU <small>{selection.size} 款{pickedQuery.trim()&&` · 匹配 ${matchCount} 款`}</small></h3>
    <SearchField label="搜索已选采购单号、SKU" value={pickedQuery} onChange={setPickedQuery}/>
    <div className="sw-picker-list">
     {pickedGroups.size===0&&<p className="sw-picker-empty">{selection.size?'没有匹配的已选 SKU':'尚未选择 SKU'}</p>}
     {[...pickedGroups].map(([number,items])=><div className="sw-picker-group" key={number}>
      <h4>采购单号 {number}</h4>
      {items.map(item=>{
       const order=orders.get(item.id);
       const sku=item.sku||'未填写 SKU';
       return <div className="sw-picker-picked" key={item.id} aria-current={item.id===currentOrderId||undefined}>
        <span><strong>{sku}</strong><small>{order?order.supplierName+(order.completed?' · 已发齐':''):'当前不可发货'}</small></span>
        {item.rowNumber?<button type="button" className="sw-picker-order-count sw-picker-jump" disabled={selectionChanged}
         aria-label={`定位第 ${item.rowNumber} 行`} title={selectionChanged?'请先确认或取消本次选择':`返回发货表第 ${item.rowNumber} 行`}
         onClick={()=>onLocate(item.rowNumber!)}>第 {item.rowNumber} 行</button>:<small className="sw-picker-order-count">{replacement?.id===item.id?'待换入':'本次新增'}</small>}
        {pickedSet.has(item.id)&&<button type="button" className="icon-button" aria-label={`移除 ${sku}`} onClick={()=>remove(item.id)}><X size={16}/></button>}
       </div>;
      })}
     </div>)}
    </div>
   </section>
  </div>
 </Modal>;
}
