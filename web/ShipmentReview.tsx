import Decimal from 'decimal.js';
import {qty,type OpenOrderOption,type ShipmentWorkbenchDraftRow} from './api';
import {Modal} from './common';
import './shipment-review.css';

export type ShipmentItem=Omit<ShipmentWorkbenchDraftRow,'rowId'|'orderNumber'|'sku'>&{overShipReason:string};
type ReviewGroup={supplier:string;date:string;lines:{item:ShipmentItem;order:OpenOrderOption}[];amounts:Map<string,Decimal>};

function groupItems(items:ShipmentItem[],orders:ReadonlyMap<string,OpenOrderOption>){
 const groups=new Map<string,ReviewGroup>();
 for(const item of items){
  const order=orders.get(item.orderId)!;
  const key=JSON.stringify([order.supplierId||order.supplierName,item.shippedOn]);
  let group=groups.get(key);
  if(!group){
   group={supplier:order.supplierName,date:item.shippedOn,lines:[],amounts:new Map()};
   groups.set(key,group);
  }
  group.lines.push({item,order});
  const unit=order.unit||'件';
  group.amounts.set(unit,new Decimal(item.quantity).plus(group.amounts.get(unit)??0));
 }
 return groups;
}

function ReviewGroups({groups,approval=false}:{groups:Map<string,ReviewGroup>;approval?:boolean}){
 if(!groups.size)return null;
 return <section className="sw-review-section" data-approval={approval||undefined}>
  <h3>{approval?'超发审批 · 整行待批准，暂不计入已发':`正常发货 · 预计生成 ${groups.size} 份送货单`}</h3>
  {[...groups].map(([key,group])=><div className="sw-review-group" key={key}>
   <h4><strong>{group.supplier}</strong><time>{group.date}</time><span>{group.lines.length} 款 · {Array.from(group.amounts,([unit,amount])=>`${qty(amount.toFixed(4))} ${unit}`).join('、')}</span></h4>
   {group.lines.map(({item,order})=>{
    const weights=[['单个银重',item.singleSilverWeight],['总银重',item.totalSilverWeight],['石头重量',item.stoneWeight]].filter(([,value])=>value).map(([label,value])=>`${label} ${value} g`);
    return <div className="sw-review-line" key={item.orderId}>
     <span>采购单号 {order.number}</span><strong>{order.sku||'未填写 SKU'}</strong>
     <b>{qty(item.quantity)} {order.unit||'件'}</b>
     {item.nextShipmentDate&&<div>预计下次发货日期：{item.nextShipmentDate}</div>}
     {approval&&<div className="sw-review-reason">超出 {qty(new Decimal(item.quantity).minus(order.remainingQuantity).toFixed(4))} {order.unit||'件'} · {item.overShipReason}</div>}
     {!!weights.length&&<div>{weights.join(' · ')}</div>}
     {item.note&&<div>明细备注：{item.note}</div>}
    </div>;
   })}
  </div>)}
 </section>;
}

export function ShipmentReview({items,orders,note,onClose,onConfirm}:{items:ShipmentItem[];orders:ReadonlyMap<string,OpenOrderOption>;note:string;onClose:()=>void;onConfirm:()=>void}){
 const normal=groupItems(items.filter(item=>!item.overShipReason),orders);
 const pending=groupItems(items.filter(item=>item.overShipReason),orders);
 return <Modal title="核对发货明细" className="sw-review" onClose={onClose} footer={<>
  <button type="button" className="button" data-dialog-safe-focus onClick={onClose}>返回修改</button>
  <button type="button" className="button primary" onClick={onConfirm}>{pending.size?(normal.size?'确认发货并申请超发':'确认申请超发'):'确认发货'}</button>
 </>}>
  {note&&<p>整批送货备注：{note}</p>}
  <ReviewGroups groups={pending} approval/>
  <ReviewGroups groups={normal}/>
 </Modal>;
}
