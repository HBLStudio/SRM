import type {FastifyInstance} from 'fastify';
import ExcelJS from 'exceljs';
import type {Database} from './db.js';
import {fail,requireUser} from './auth.js';
import {buildOrderListFilter,FOLLOWER_NAME_SQL,orderDto} from './orders.js';
import {buildShipmentListFilter} from './shipments.js';
import {FINAL_IMAGE_SQL,PRODUCT_IMAGE_SQL} from './source-order-details.js';
import {beijingDate} from './context.js';
import {formatQty,isQtyPositive,isQtyZero} from '../shared/contracts.js';
import {ORDER_EXPORT_FIELDS,SUPPLIER_ORDER_EXPORT_FIELDS,SHIPMENT_EXPORT_FIELDS,type ExportFieldDef} from '../shared/order-fields.js';

const MAX_EXPORT_ROWS=5000;

async function buildWorkbook(columns:readonly ExportFieldDef[],rows:Record<string,string>[],sheetName:string):Promise<Buffer>{
 const workbook=new ExcelJS.Workbook();
 const sheet=workbook.addWorksheet(sheetName);
 sheet.columns=columns.map(column=>({header:column.label,key:column.key,width:Math.min(32,Math.max(12,column.label.length+4))}));
 for(const row of rows)sheet.addRow(columns.map(column=>row[column.key]??''));
 sheet.getRow(1).font={bold:true};
 sheet.views=[{state:'frozen',ySplit:1}];
 return Buffer.from(await workbook.xlsx.writeBuffer());
}

function selectExportFields(raw:unknown,allowed:readonly ExportFieldDef[]):ExportFieldDef[]{
 if(typeof raw!=='string'||!raw.trim())return allowed.filter(f=>f.defaultSelected);
 const byKey=new Map(allowed.map(f=>[f.key,f]));
 const keys=[...new Set(raw.split(',').map(s=>s.trim()).filter(Boolean))];
 const chosen:ExportFieldDef[]=[];
 for(const k of keys){
  const def=byKey.get(k);
  if(!def)fail(400,`不支持导出字段：${k}`);
  chosen.push(def);
 }
 if(!chosen.length)fail(400,'请至少选择一个导出字段');
 return chosen;
}

function orderStatusText(dto:ReturnType<typeof orderDto>):string{
 if(dto.status==='review')return '待下发';
 if(dto.productionState==='pause_requested')return '要求暂停生产';
 if(dto.productionState==='resume_requested')return '待确认恢复生产';
 if(dto.shortClosedAt)return `短缺结单（短缺 ${formatQty(dto.shortClosedQuantity)}）`;
 if(dto.remainingQuantity===null||dto.effectiveQuantity===null)return '待核对数量';
 if(isQtyZero(dto.remainingQuantity)){
  return isQtyPositive(dto.overShippedQuantity)?`已发齐（超发 +${formatQty(dto.overShippedQuantity)}）`:'已发齐';
 }
 return '待发货';
}

export async function registerExport(app:FastifyInstance,db:Database){
 app.get('/api/orders/export',async(req,reply)=>{
  const u=requireUser(req);
  const fields=selectExportFields((req.query as any)?.fields,u.role==='supplier'?SUPPLIER_ORDER_EXPORT_FIELDS:ORDER_EXPORT_FIELDS);
  const {params,where,orderBy}=buildOrderListFilter(u,req.query);
  const imageColumns=[fields.some(field=>field.key==='productImage')?PRODUCT_IMAGE_SQL:null,fields.some(field=>field.key==='finalConfirmImage')?FINAL_IMAGE_SQL:null].filter(Boolean);
  const rows=(await db.query(
   `SELECT o.id,o.purchase_no,o.display_no,o.source_batch_no,o.order_source,o.purchase_date,o.execution,o.status,o.production_state,
    o.effective_quantity,o.source_quantity,o.shipped_quantity,o.approved_over_quantity,o.short_closed_quantity,o.short_closed_at,o.short_closed_reason,s.name AS supplier_name${fields.some(field=>field.key==='follower')&&u.role!=='supplier'?`, ${FOLLOWER_NAME_SQL} AS follower_name`:''}${imageColumns.map(column=>`, ${column}`).join('')}
    FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
    WHERE ${where} ORDER BY ${orderBy} LIMIT ${MAX_EXPORT_ROWS}`,
   params
  )).rows;
  const mapped=rows.map(raw=>{
   const d=orderDto(raw,u,{includeSource:false});
   return {
    number:d.purchaseNo??'',
    sourceBatchNo:u.role==='supplier'?'':raw.source_batch_no??'',
    category:d.category||'',
    orderType:d.orderType??'',
    supplierName:d.supplierName??'',
    purchaseDate:d.purchaseDate??'',
    dueDate:d.dueDate??'',
    sku:d.sku??'',
    productImage:raw.product_image?.file_name?'有（'+raw.product_image.file_name+'）':d.productImageUrl?'有':'无',
    requirements:d.requirements??'',
    finalConfirmImage:raw.final_confirm_image?.file_name?'有（'+raw.final_confirm_image.file_name+'）':d.finalConfirmImageUrl?'有':'无',
    effectiveQuantity:d.effectiveQuantity!==null?formatQty(d.effectiveQuantity):'',
    unit:d.unit||'件',
    material:d.material??'',
    style:d.style??'',
    silverPrice:d.silverPrice??'',
    stoneWeight:d.stoneWeight??'',
    singleSilverWeight:d.singleSilverWeight??'',
    totalSilverWeight:d.totalSilverWeight??'',
    laborFee:d.laborFee??'',
    versionFee:d.versionFee??'',
    sampleFee:d.sampleFee??'',
    totalAmount:d.totalAmount??'',
    follower:d.follower??'',
    notes:d.notes??'',
    shippedQuantity:formatQty(d.shippedQuantity),
    remainingQuantity:d.remainingQuantity!==null?formatQty(d.remainingQuantity):'',
    statusLabel:orderStatusText(d)
   };
  });
  const filename=`采购订单_${beijingDate()}.xlsx`;
  reply
   .header('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
   .header('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(filename)}`)
   .header('Cache-Control','private, no-store');
  return reply.send(await buildWorkbook(fields,mapped,'采购订单'));
 });

 app.get('/api/shipments/export',async(req,reply)=>{
  const u=requireUser(req);
  const fields=selectExportFields((req.query as any)?.fields,SHIPMENT_EXPORT_FIELDS);
  const {params,where,orderBy}=buildShipmentListFilter(u,req.query);
  const rows=(await db.query(
   `SELECT sh.shipment_no AS "shipmentNo",s.name AS "supplierName",
    COALESCE(o.purchase_no,'') AS "orderNumber",
    o.execution->>'sku' AS sku,
    ${PRODUCT_IMAGE_SQL},
    o.effective_quantity AS "orderEffectiveQuantity",
    sh.quantity,sh.single_silver_weight AS "singleSilverWeight",sh.total_silver_weight AS "totalSilverWeight",sh.stone_weight AS "stoneWeight",
    sh.shipped_on::text AS "shippedOn",sh.next_shipment_date::text AS "nextShipmentDate",u.display_name AS "actorName",sh.note
    FROM shipments sh
    JOIN orders o ON o.id=sh.order_id
    LEFT JOIN suppliers s ON s.id=o.supplier_id
    JOIN app_users u ON u.id=sh.actor_id
    WHERE ${where}
    ORDER BY ${orderBy}
    LIMIT ${MAX_EXPORT_ROWS}`,
   params
  )).rows;
  const mapped=rows.map(r=>({
   shipmentNo:r.shipmentNo??'',
   supplierName:r.supplierName??'',
   orderNumber:r.orderNumber??'',
   sku:r.sku??'',
   productImage:r.product_image?.file_name?'有（'+r.product_image.file_name+'）':'无',
   orderEffectiveQuantity:r.orderEffectiveQuantity!==null?formatQty(r.orderEffectiveQuantity):'',
   quantity:formatQty(r.quantity),
   singleSilverWeight:r.singleSilverWeight??'',
   totalSilverWeight:r.totalSilverWeight??'',
   stoneWeight:r.stoneWeight??'',
   shippedOn:r.shippedOn??'',
   nextShipmentDate:r.nextShipmentDate??'',
   actorName:r.actorName??'',
   note:r.note??''
  }));
  const filename=`出货单_${beijingDate()}.xlsx`;
  reply
   .header('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
   .header('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(filename)}`)
   .header('Cache-Control','private, no-store');
  return reply.send(await buildWorkbook(fields,mapped,'出货记录'));
 });
}
