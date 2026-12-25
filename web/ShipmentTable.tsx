import {orderListLink} from './order-list-links';
import {useState,type ComponentProps} from 'react';
import {useAuth} from './auth-context';
import {Download as DownloadSimple, Printer} from 'lucide-react';
import {type ShipmentRecord,qty} from './api';
import {BusinessTime,formatDateTime} from './BusinessTime';
import {RecordOrderNumber} from './OrderNumberText';
import {OrderTextReader,OrderTextSummary} from './OrderTextReader';
import {PersonBadge} from './PersonBadge';
import {RecordWorkbench,type RecordColumn} from './RecordWorkbench';
import {workbenchOrderLink} from './WorkbenchMenu';
import {DeliveryNotePrintModal} from './DeliveryNotePrintModal';
import {OrderImageCell,useOrderImagePreview} from './OrderImagePreview';

const copyQuantity=(value:string|null)=>value==null||value===''?'':qty(value);
const SHIPMENT_TABLE_COLUMNS:Omit<RecordColumn<ShipmentRecord>,'render'>[]=[
 {id:'sku',label:'SKU',width:136,mobileWidth:116},
 {id:'orderNumber',label:'采购单号',width:146,copyValue:row=>row.orderNumber??''},
 {id:'quantity',label:'本单出货数量',type:'number',width:132,copyValue:row=>copyQuantity(row.quantity)},
 {id:'orderShippedQuantity',label:'累计出货数量',type:'number',width:132,copyValue:row=>copyQuantity(row.orderShippedQuantity)},
 {id:'orderQuantity',label:'采购数量',type:'number',width:110,copyValue:row=>copyQuantity(row.orderEffectiveQuantity)},
 {id:'shippedOn',label:'发货日期',type:'date',width:114},
 {id:'nextShipmentDate',label:'预计下次发货日期',type:'date',width:166,copyValue:row=>row.nextShipmentDate??''},
 {id:'supplier',label:'供应商',width:146},
 {id:'productImage',label:'产品图片',type:'image',width:108,hasImage:row=>Boolean(row.productImageUrl),copyValue:()=>''},
 {id:'singleSilverWeight',label:'单个银重',type:'number',width:110,copyValue:row=>row.singleSilverWeight??''},
 {id:'totalSilverWeight',label:'总银重',type:'number',width:110,copyValue:row=>row.totalSilverWeight??''},
 {id:'stoneWeight',label:'石头重量',type:'number',width:114,copyValue:row=>row.stoneWeight??''},
 {id:'confirmedAt',label:'确认时间',type:'date',width:176,minWidth:176,copyValue:row=>row.createdAt?formatDateTime(row.createdAt):''},
 {id:'actorName',label:'登记人',type:'person',width:116},
 {id:'note',label:'补充说明',width:220,copyValue:row=>row.note??''},
];

function shipmentQuantity(value:string|null,unit:string){
 if(value==null||value==='')return <span className="muted">待核对</span>;
 return <>{qty(value)} <span className="shipment-unit">{unit||'件'}</span></>;
}

function migrateShipmentColumns(value:unknown){
 if(!value||typeof value!=='object'||!('order' in value)||!Array.isArray(value.order))return value;
 const order=[...value.order];
 const visible='visible' in value&&Array.isArray(value.visible)?[...value.visible]:null;
 for(const [previous,added] of [['quantity','orderShippedQuantity'],['shippedOn','confirmedAt'],['shippedOn','nextShipmentDate']] as const){
  const position=order.indexOf(previous);
  if(position<0||order.includes(added))continue;
  order.splice(position+1,0,added);
  if(visible?.includes(previous))visible.push(added);
 }
 const original=['supplier','orderNumber','sku','productImage','orderQuantity','quantity','orderShippedQuantity','singleSilverWeight','totalSilverWeight','stoneWeight','shippedOn','nextShipmentDate','confirmedAt','actorName','note'];
 const useDefaults=order.length===original.length&&order.every((id,index)=>id===original[index]);
 return {...value,order:useDefaults?SHIPMENT_TABLE_COLUMNS.map(field=>field.id):order,visible};
}

type ShipmentWorkbenchProps=Pick<ComponentProps<typeof RecordWorkbench<ShipmentRecord>>,'rows'|'overview'|'filters'|'search'|'menuItems'|'empty'|'footer'|'offset'|'queryKey'>;
export function ShipmentTable(props:ShipmentWorkbenchProps){
 const supplier=useAuth().user.role==='supplier';
 const preview=useOrderImagePreview();
 function openImage(row:ShipmentRecord){
  const pictures=props.rows.filter(item=>item.productImageUrl);
  const images=pictures.map(item=>({url:item.productImageUrl!,name:`${item.sku||item.orderNumber}产品图片`}));
  const index=pictures.indexOf(row);
  if(images[index])preview?.open(images[index],{images,index});
 }
 const [printBatchId,setPrintBatchId]=useState<string|null>(null);
 const [reading,setReading]=useState<ShipmentRecord|null>(null);

 function renderCell(id:string,s:ShipmentRecord){
  switch(id){
   case 'supplier':return s.supplierName;
   case 'orderNumber':return <RecordOrderNumber value={s.orderNumber||'未填写'} orderId={supplier?undefined:s.orderId}/>;
   case 'sku':return s.sku?<strong>{s.sku}</strong>:null;
   case 'productImage':return <OrderImageCell url={s.productImageUrl} alt={`${s.sku||s.orderNumber}产品图片`} onView={()=>openImage(s)} download={false}/>;
   case 'orderQuantity':return shipmentQuantity(s.orderEffectiveQuantity,s.unit);
   case 'quantity':return <b>{shipmentQuantity(s.quantity,s.unit)}</b>;
   case 'orderShippedQuantity':return shipmentQuantity(s.orderShippedQuantity,s.unit);
   case 'singleSilverWeight':case 'totalSilverWeight':case 'stoneWeight':return s[id]==null||s[id]===''?<span className="muted">—</span>:s[id];
   case 'shippedOn':return s.shippedOn;
   case 'nextShipmentDate':return s.nextShipmentDate||<span className="muted">—</span>;
   case 'confirmedAt':return <BusinessTime value={s.createdAt}/>;
   case 'actorName':return <PersonBadge name={s.actorName} size="xs" fallback=""/>;
   case 'note':return s.note?<OrderTextSummary label="补充说明" text={s.note} onOpen={()=>setReading(s)} shortcut={false}><span className="wb-text-clamp">{s.note}</span></OrderTextSummary>:null;
   default:return null;
  }
 }

 return <>
  <RecordWorkbench {...props} fitViewport name="shipments" caption="出货单明细表格" tableClass="shipment-table" rowKey={row=>row.id} rowLabel={row=>`${row.shipmentNo||'出货单号未记录'} · ${row.sku||'SKU 未填写'}`}
   fixed={{id:'shipmentNo',label:'出货单号',width:172,mobileWidth:140,copyValue:row=>row.shipmentNo??'',render:row=><span className="mono">{row.shipmentNo||'未记录'}<span aria-hidden="true" className="record-mobile-identity" data-value={row.sku||'SKU 未填写'}/><span aria-hidden="true" className="record-mobile-amount" data-value={`本单 ${qty(row.quantity)} ${row.unit||'件'}`}/></span>}}
   fields={SHIPMENT_TABLE_COLUMNS.map(field=>({...field,render:(row:ShipmentRecord)=>renderCell(field.id,row)}))} migrateColumns={migrateShipmentColumns} rowMenu={row=>[
    ...(supplier?[]:[workbenchOrderLink(orderListLink(row.orderId))]),
    {label:'预览 / 打印送货单（A4）',icon:<Printer/>,run:()=>setPrintBatchId(row.batchId||row.shipmentNo||row.id)},
    {label:'导出带图送货单 Excel',icon:<DownloadSimple/>,run:()=>window.open(`/api/shipments/batches/${encodeURIComponent(row.batchId||row.shipmentNo||row.id)}/export`,'_blank','noopener')}
   ]}/>
  {reading&&<OrderTextReader label="补充说明" text={reading.note} shipmentNo={reading.shipmentNo||'未记录'} number={reading.orderNumber} sku={reading.sku} onClose={()=>setReading(null)}/>}
  {printBatchId&&<DeliveryNotePrintModal batchId={printBatchId} onClose={()=>setPrintBatchId(null)}/>}
 </>;
}
