import {useState,type ComponentProps} from 'react';
import {Link} from 'react-router-dom';
import {type ShipmentRecord,qty,time} from './api';
import {Badge,Modal} from './common';
import {PersonBadge} from './PersonBadge';
import type {ListColumnDefinition} from './list-column-preferences';
import {RecordWorkbench} from './RecordWorkbench';
import {workbenchOrderLink} from './WorkbenchMenu';

const SHIPMENT_TABLE_COLUMNS:(ListColumnDefinition&{width?:number})[]=[
 {id:'supplier',label:'供应商'},
 {id:'orderNumber',label:'采购单号'},
 {id:'sku',label:'SKU'},
 {id:'productImage',label:'产品图片',type:'image',width:108},
 {id:'orderQuantity',label:'采购数量',type:'number',width:110},
 {id:'quantity',label:'本单出货数量',type:'number'},
 {id:'singleSilverWeight',label:'单个银重',type:'number',width:110},
 {id:'totalSilverWeight',label:'总银重',type:'number',width:110},
 {id:'stoneWeight',label:'石头重量',type:'number',width:114},
 {id:'shippedOn',label:'发货日期',type:'date'},
 {id:'actorName',label:'登记人',type:'person',width:116},
 {id:'note',label:'补充说明',width:220},
];

type ShipmentWorkbenchProps=Pick<ComponentProps<typeof RecordWorkbench<ShipmentRecord>>,'rows'|'overview'|'filters'|'search'|'menuItems'|'empty'|'footer'|'offset'|'queryKey'>;
export function ShipmentTable(props:ShipmentWorkbenchProps){
 const [preview,setPreview]=useState<{url:string;title:string}|null>(null);

 function renderCell(id:string,s:ShipmentRecord){
  switch(id){
   case 'supplier':return s.supplierName;
   case 'orderNumber':return <Link className="inline-link mono" to={`/orders/${s.orderId}`}>{s.orderNumber||'未填写'}</Link>;
   case 'sku':return s.sku?<strong>{s.sku}</strong>:null;
   case 'productImage':return s.productImageUrl?<button type="button" className="thumb-button" onClick={()=>setPreview({url:s.productImageUrl!,title:`${s.sku||s.orderNumber}产品图片`})} aria-label={`查看${s.sku||s.orderNumber}产品图片`}><img src={s.productImageUrl} alt={`${s.sku||s.orderNumber}产品图片`} loading="lazy"/></button>:null;
   case 'orderQuantity':return <>{qty(s.orderEffectiveQuantity)} {s.unit||'件'}</>;
   case 'quantity':return <><b>{qty(s.quantity)}</b> {s.unit||'件'}<small className="table-sub">累计 {qty(s.orderShippedQuantity)}</small></>;
   case 'singleSilverWeight':return s.singleSilverWeight||'';
   case 'totalSilverWeight':return s.totalSilverWeight||'';
   case 'stoneWeight':return s.stoneWeight||'';
   case 'shippedOn':return <><span>{s.shippedOn}</span><small className="table-sub">{time(s.createdAt)} 确认</small></>;
   case 'actorName':return <PersonBadge name={s.actorName} size="xs" fallback=""/>;
   case 'note':return <span className="clamp-2">{s.note||'无补充说明'}</span>;
   default:return null;
  }
 }

 return <>
  <RecordWorkbench {...props} fitViewport name="shipments" caption="出货单明细表格" tableClass="shipment-table" rowKey={row=>row.id} rowLabel={row=>row.shipmentNo||`批次${row.batchNo}`}
   fixed={{id:'shipmentNo',label:'出货单号',width:172,render:row=><><span className="mono">{row.shipmentNo||`批次-${row.batchNo}`}</span><small className="table-sub"><Badge tone="accent">第{row.batchNo}批</Badge></small></>}}
   fields={SHIPMENT_TABLE_COLUMNS.map(field=>({...field,render:(row:ShipmentRecord)=>renderCell(field.id,row)}))} rowMenu={row=>[workbenchOrderLink(`/orders/${row.orderId}`)]}/>
  {preview&&<Modal title={preview.title} onClose={()=>setPreview(null)}>
   <div className="image-preview-wrap">
    <img src={preview.url} alt={preview.title} className="image-preview-full"/>
   </div>
  </Modal>}
 </>;
}
