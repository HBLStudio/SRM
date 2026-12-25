import {randomUUID} from 'node:crypto';
import {Decimal} from 'decimal.js';
import ExcelJS from 'exceljs';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {Database,Queryable} from './db.js';
import {fail,requireInternal,requireUser,sha,type User} from './auth.js';
import {requireCurrentActor} from './actor.js';
import {orderVisibilityFilter,parseListQuery} from './access.js';
import {openCheckedWorkbook} from './order-import-template.js';

const columns=['发货单号','SKU','采购单号','实收数量','次品数量','次品原因'];
const base=`FROM shipments sh JOIN orders o ON o.id=sh.order_id JOIN suppliers s ON s.id=o.supplier_id`;
const sku=`coalesce(sh.shipped_sku,o.execution->>'sku')`;
const totals=`LEFT JOIN LATERAL (SELECT coalesce(sum(quantity) FILTER(WHERE kind='receipt'),0) AS received,
 coalesce(sum(defective),0) AS defects,coalesce(sum(quantity) FILTER(WHERE kind='return'),0) AS returned
 FROM goods_records WHERE shipment_id=sh.id) balance ON true`;
const selection=`sh.id AS "shipmentId",sh.shipment_no AS "shipmentNo",o.purchase_no AS "purchaseNo",${sku} AS sku,
 s.name AS supplier,sh.quantity AS shipped,received,defects,returned,sh.quantity-received AS remaining`;
const filePayload=z.object({file:z.string().min(1).max(4000000)});
const amount=z.string().trim().regex(/^\d{1,12}(\.\d{1,4})?$/,'请填写非负数量，最多四位小数');

async function parseReceipts(file:string){
 const {workbook,bytes}=await openCheckedWorkbook(file);
 const sheet=workbook.worksheets[0];
 if(workbook.worksheets.length!==1||!sheet||columns.some((name,index)=>sheet.getCell(1,index+1).text.trim()!==name))fail(400,'请使用收货模板，保留表头和一个工作表');
 if(sheet.rowCount>501)fail(400,'一次最多导入500行');
 const lines=[];
 for(let index=2;index<=sheet.rowCount;index++){
  const row=sheet.getRow(index);
  const [shipmentNo,code,purchaseNo,received,defects,reason]=columns.map((_,column)=>row.getCell(column+1).text.trim());
  if(!received&&!defects&&!reason)continue;
  if(!shipmentNo||!code||!amount.safeParse(received||'0').success||!amount.safeParse(defects||'0').success||reason.length>500)fail(400,`第${index}行请核对发货单号、SKU、数量和原因`);
  if(!new Decimal(received||0).plus(defects||0).gt(0))fail(400,`第${index}行请填写实收或次品数量`);
  lines.push({index,shipmentNo,code,purchaseNo,received:received||'0',defects:defects||'0',reason});
 }
 if(!lines.length)fail(400,'没有可登记的收货数量');
 return {lines,key:`receipt:${sha(bytes.toString('base64'))}`};
}

async function matchLines(client:Queryable,user:User,input:Awaited<ReturnType<typeof parseReceipts>>,write:boolean){
 const scope=orderVisibilityFilter(user,'o','s',false);
 const params=[...scope.params,input.lines.map(line=>line.shipmentNo)];
 const where=`(${scope.clause}) AND sh.shipment_no=ANY($${params.length}::text[])`;
 if(write)await client.query(`SELECT sh.id ${base} WHERE ${where} ORDER BY sh.id FOR UPDATE OF sh`,params);
 const rows=(await client.query(`SELECT ${selection},EXISTS(SELECT 1 FROM goods_records g WHERE g.shipment_id=sh.id AND g.request_key=$${params.length+1}) AS duplicate ${base} ${totals} WHERE ${where}`,[...params,input.key])).rows;
 const seen=new Set<string>();
 const items=[];
 for(const line of input.lines){
  const found=rows.filter(row=>row.shipmentNo===line.shipmentNo&&row.sku===line.code&&(!line.purchaseNo||row.purchaseNo===line.purchaseNo));
  if(found.length!==1)fail(409,`第${line.index}行${found.length?'匹配多条，请核对采购单号':'未匹配到有权办理的发货明细'}`);
  const row=found[0];
  if(row.duplicate||seen.has(row.shipmentId))fail(409,`第${line.index}行重复导入，请核对收货记录`);
  seen.add(row.shipmentId);
  const remaining=new Decimal(row.remaining).minus(line.received);
  if(remaining.lt(0)||new Decimal(line.defects).gt(row.shipped))fail(409,`第${line.index}行实收超过待收或次品超过本单出货数量`);
  if(write)await client.query(`INSERT INTO goods_records(id,shipment_id,actor_id,kind,quantity,defective,reason,request_key) VALUES($1,$2,$3,'receipt',$4,$5,$6,$7)`,[randomUUID(),row.shipmentId,user.id,line.received,line.defects,line.reason,input.key]);
  items.push({...row,quantity:line.received,defective:line.defects,reason:line.reason,remaining:remaining.toString()});
 }
 return {items};
}

export async function registerGoods(app:FastifyInstance,db:Database){
 app.get('/api/goods/template',async(request,reply)=>{
  const user=requireInternal(request);
  if(user.role==='follower')fail(403,'无权办理收货');
  const book=new ExcelJS.Workbook();
  const sheet=book.addWorksheet('收货登记',{views:[{state:'frozen',ySplit:1}]});
  sheet.columns=columns.map((header,index)=>({header,width:[26,24,24,16,16,40][index],style:{numFmt:index<3?'@':'General'}}));
  sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};
  sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF185B64'}};
  sheet.getRow(1).height=26;
  sheet.getCell('D1').note='仅填合格数量，不含次品。剩余待收只扣实收。';
  reply.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('Content-Disposition',`attachment; filename="receipts.xlsx"; filename*=UTF-8''${encodeURIComponent('收货登记模板.xlsx')}`);
  return Buffer.from(await book.xlsx.writeBuffer());
 });
 app.get('/api/goods',async request=>{
  const user=requireUser(request);
  const query=parseListQuery(request.query,20);
  const work=query.status==='available';
  const returns=query.status==='return';
  if(user.role==='follower'||(user.role==='supplier'&&!returns))fail(403,'无权查看这些记录');
  const scope=orderVisibilityFilter(user,'o','s',false);
  const params=[...scope.params,`%${query.q}%`];
  const term=`$${params.length}`;
  const filters=request.query as Record<string,unknown>;
  const conditions:string[]=[];
  for(const [key,column] of [['purchaseNo','o.purchase_no'],['sku',sku]] as const){
   const value=filters[key];
   if(typeof value==='string'&&value.trim())conditions.push(`${column}=$${params.push(value.trim())}`);
  }
  const amount=work?'received+defects-returned':'g.quantity';
  const ordering=filters.sort==='amount_asc'?`${amount} ASC`:filters.sort==='amount_desc'?`${amount} DESC`:work?'sh.created_at DESC':'g.recorded_at DESC';
  const from=`${base} ${totals} ${work?'':`JOIN goods_records g ON g.shipment_id=sh.id JOIN app_users actor ON actor.id=g.actor_id`}
   WHERE (${scope.clause}) AND (sh.shipment_no ILIKE ${term} OR ${sku} ILIKE ${term} OR o.purchase_no ILIKE ${term} OR s.name ILIKE ${term})
   AND ${work?'received+defects>returned':returns?"g.kind='return'":"g.kind='receipt'"}${conditions.length?' AND '+conditions.join(' AND '):''}`;
  const extra=work?'sh.id,received+defects-returned AS available':`g.id,g.quantity,g.defective,g.reason,g.tracking,g.recorded_at AS "recordedAt"${user.role==='supplier'?'':',actor.display_name AS actor'}`;
  const items=(await db.query(`SELECT ${selection},${extra} ${from} ORDER BY ${ordering},${work?'sh.id':'g.id'} LIMIT $${params.length+1} OFFSET $${params.length+2}`,[...params,query.limit,query.offset])).rows;
  const total=(await db.query(`SELECT count(*)::int AS count ${from}`,params)).rows[0].count;
  return {items,total,page:query.page,pageSize:query.limit};
 });
 for(const action of ['preview','commit'])app.post(`/api/goods/receipt/${action}`,{bodyLimit:4200000},async request=>{
  const user=requireInternal(request);
  if(user.role==='follower')fail(403,'无权办理收货');
  const input=await parseReceipts(filePayload.parse(request.body).file);
  if(action==='preview')return matchLines(db,user,input,false);
  return db.transaction(async client=>matchLines(client,await requireCurrentActor(client,request,['buyer','admin','superadmin']),input,true));
 });
 app.post('/api/goods/return',async request=>db.transaction(async client=>{
  const user=await requireCurrentActor(client,request,['buyer','admin','superadmin']);
  const body=z.object({shipmentId:z.string().min(1),quantity:amount,reason:z.string().trim().min(1).max(500),tracking:z.string().trim().max(100),key:z.uuid()}).parse(request.body);
  const scope=orderVisibilityFilter(user,'o','s',false);
  const row=(await client.query(`SELECT sh.id ${base} WHERE (${scope.clause}) AND sh.id=$${scope.params.length+1} FOR UPDATE OF sh`,[...scope.params,body.shipmentId])).rows[0];
  if(!row)fail(404,'找不到可退货的发货明细');
  const balance=(await client.query(`SELECT received+defects-returned AS available FROM shipments sh ${totals} WHERE sh.id=$1`,[row.id])).rows[0];
  const quantity=new Decimal(body.quantity);
  if(!quantity.gt(0)||quantity.gt(balance.available))fail(409,'退货数量须大于零且不能超过可退数量');
  const inserted=await client.query(`INSERT INTO goods_records(id,shipment_id,actor_id,kind,quantity,reason,tracking,request_key) VALUES($1,$2,$3,'return',$4,$5,$6,$7) ON CONFLICT DO NOTHING`,[randomUUID(),row.id,user.id,body.quantity,body.reason,body.tracking,body.key]);
  if(!inserted.rowCount)fail(409,'已登记，请刷新退货记录');
  return {ok:true};
 }));
}
