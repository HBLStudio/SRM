import {test} from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {ORDER_IMPORT_FIELDS,ORDER_IMPORT_SHEET} from '../shared/order-import.js';
import {orderImportTemplate} from '../server/order-import-template.js';

// Minimal valid 1x1 PNG (red) and 1x1 PNG (blue)
const PNG_RED=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
const PNG_BLUE=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==','base64');
// Minimal valid WEBP header + VP8L payload (1x1)
const WEBP_TINY=Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=','base64');

function colIndex(field:string){
 const idx=ORDER_IMPORT_FIELDS.findIndex(([key])=>key===field);
 assert.ok(idx>=0,`missing field ${field}`);
 return idx;
}

async function buildTemplateWorkbook(rows:{row:number;values:Record<string,string|number>}[]):Promise<ExcelJS.Workbook>{
 const workbook=new ExcelJS.Workbook();
 await workbook.xlsx.load(Uint8Array.from(await orderImportTemplate()).buffer);
 const sheet=workbook.getWorksheet(ORDER_IMPORT_SHEET)!;
 for(const entry of rows){
  const r=sheet.getRow(entry.row);
  for(const [field,val] of Object.entries(entry.values)){
   r.getCell(colIndex(field)+1).value=val;
  }
 }
 return workbook;
}

test('采购模板可打开，批量新增预览只读、整批校验、保存待核对且重试不重复',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer'),otherBuyer=await login(f.app,'buyer2'),supplier=await login(f.app,'supplier');
  const url='/api/orders/import';
  const template=await f.app.inject({url:`${url}/template`,headers:headers(buyer)});
  assert.equal(template.statusCode,200);
  assert.match(String(template.headers['content-type']),/spreadsheetml/);
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(template.rawPayload).buffer);
  const sheet=workbook.getWorksheet(ORDER_IMPORT_SHEET)!;
  assert.deepEqual((sheet.getRow(1).values as string[]).slice(1),ORDER_IMPORT_FIELDS.map(([,label])=>label));
  assert.ok(ORDER_IMPORT_FIELDS.some(([,label])=>label==='产品图片'));
  assert.ok(ORDER_IMPORT_FIELDS.some(([,label])=>label==='最终确认图片'));
  assert.equal(sheet.getCell('A2').numFmt,'@');
  assert.equal(sheet.getCell('C2').dataValidation.type,'list');
  assert.ok(workbook.getWorksheet('填写说明'));
  const row=(number:string,line:number,quantity='3')=>{
   const values:Record<string,string>={number,sku:'001X',orderType:'样品',category:'银',quantity,singleSilverWeight:'1.25',laborFee:'2',versionFee:'0',dueDate:'2026-12-31'};
   return {row:line,cells:ORDER_IMPORT_FIELDS.map(([field])=>values[field]??'')};
  };
  const valid={supplierId:'supplier',rows:[row('00012',2),row('00013',4)]};
  const invalid={supplierId:'supplier',rows:[row('00012',2),row('00012',4,'0')]};
  const post=(payload:typeof valid,session=buyer,key='purchase-import-test')=>f.app.inject({method:'POST',url,headers:{...headers(session),'x-idempotency-key':key},payload});
  const previewFile=(file:string,session=buyer)=>f.app.inject({method:'POST',url:`${url}/preview`,headers:headers(session),payload:{supplierId:'supplier',file}});
  const workbookFile=async(rows:typeof valid.rows)=>{
   for(const {row,cells} of rows)sheet.getRow(row).values=cells;
   return Buffer.from(await workbook.xlsx.writeBuffer()).toString('base64');
  };
  assert.equal((await f.app.inject({url:`${url}/template`,headers:headers(supplier)})).statusCode,403);
  assert.equal((await previewFile(await workbookFile(valid.rows),otherBuyer)).statusCode,403);
  assert.equal((await post(valid,supplier)).statusCode,403);
  assert.equal((await previewFile(Buffer.from('not a workbook').toString('base64'))).statusCode,400);
  const oversized=new JSZip();
  oversized.file('xl/worksheets/sheet1.xml',' '.repeat(8*1024*1024+1));
  const rejected=await previewFile(await oversized.generateAsync({type:'base64',compression:'DEFLATE'}));
  assert.equal(rejected.statusCode,400);
  assert.match(rejected.json().message,/工作簿内容过多/);
  const bad=await previewFile(await workbookFile(invalid.rows));
  assert.equal(bad.statusCode,200,bad.body);
  assert.deepEqual(bad.json().rows.map((entry:{row:number;errors:string[]})=>[entry.row,entry.errors.length]),[[2,0],[4,1]]);
  assert.equal((await post(invalid)).statusCode,409);
  const preview=await previewFile(await workbookFile(valid.rows));
  assert.equal(preview.json().validCount,2,preview.body);
  assert.equal((await f.db.query('SELECT id FROM orders')).rowCount,0);
  const committed=await post(valid);
  assert.equal(committed.statusCode,200,committed.body);
  assert.deepEqual(committed.json(),{createdCount:2});
  assert.deepEqual((await post(valid)).json(),committed.json());
  const orders=(await f.db.query('SELECT * FROM orders ORDER BY purchase_no')).rows;
  assert.deepEqual(orders.map(entry=>[entry.purchase_no,entry.status,entry.purchase_date,entry.source_batch_no,entry.execution.sku,entry.execution.unit,entry.execution.totalSilverWeight,entry.execution.totalAmount]),[
   ['00012','review',null,null,'001X','件','3.75','6'],['00013','review',null,null,'001X','件','3.75','6']
  ]);
  assert.deepEqual((await f.app.inject({url:'/api/orders',headers:headers(supplier)})).json(),[]);
  await f.db.query("UPDATE suppliers SET buyer_id='buyer2' WHERE id='supplier'");
  assert.equal((await post(valid)).statusCode,403);
 }finally{await f.close();}
});

test('Excel 浮动图片支持识别产品图片与最终确认图片，预览回显、入库落盘并原字节可读',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer'),supplier=await login(f.app,'supplier');
  const wb=await buildTemplateWorkbook([
   {row:2,values:{number:'IMG-001',sku:'SKU-IMG-1',category:'银',orderType:'样品',quantity:5}},
   {row:3,values:{number:'IMG-002',sku:'SKU-IMG-2',category:'非银',orderType:'大货',quantity:10}},
  ]);
  const sheet=wb.getWorksheet(ORDER_IMPORT_SHEET)!;
  const prodCol=colIndex('productImage');
  const finalCol=colIndex('finalConfirmImage');
  const redId=wb.addImage({buffer:PNG_RED as never,extension:'png'});
  const blueId=wb.addImage({buffer:PNG_BLUE as never,extension:'png'});
  sheet.addImage(redId,{tl:{col:prodCol,row:1},ext:{width:40,height:40}});
  sheet.addImage(blueId,'H2:H2');
  // Row 3 only has product image
  sheet.addImage(blueId,{tl:{col:prodCol,row:2},ext:{width:40,height:40}});

  const file=Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  const previewRes=await f.app.inject({method:'POST',url:'/api/orders/import/preview',headers:headers(buyer),payload:{supplierId:'supplier',file}});
  assert.equal(previewRes.statusCode,200,previewRes.body);
  const preview=previewRes.json();
  assert.equal(preview.validCount,2);
  assert.equal(preview.rows[0].images.productImage.contentType,'image/png');
  assert.equal(preview.rows[0].images.productImage.dataBase64,PNG_RED.toString('base64'));
  assert.equal(preview.rows[0].images.finalConfirmImage.dataBase64,PNG_BLUE.toString('base64'));
  assert.equal(preview.rows[1].images.productImage.dataBase64,PNG_BLUE.toString('base64'));
  assert.equal(preview.rows[1].images.finalConfirmImage,undefined);

  // Preview is strictly read-only
  assert.equal((await f.db.query('SELECT id FROM order_attachments')).rowCount,0);

  const commitRows=preview.rows.map((entry:any)=>({row:entry.row,cells:entry.values,...(entry.images?{images:entry.images}:{})}));
  const commitRes=await f.app.inject({
   method:'POST',url:'/api/orders/import',
   headers:{...headers(buyer),'x-idempotency-key':'import-float-images-1'},
   payload:{supplierId:'supplier',rows:commitRows},
  });
  assert.equal(commitRes.statusCode,200,commitRes.body);
  assert.deepEqual(commitRes.json(),{createdCount:2});

  const listRes=await f.app.inject({url:'/api/orders',headers:headers(buyer)});
  const orders=listRes.json();
  const order1=orders.find((o:any)=>o.purchaseNo==='IMG-001');
  const order2=orders.find((o:any)=>o.purchaseNo==='IMG-002');
  assert.ok(order1?.productImageUrl&&order1?.finalConfirmImageUrl);
  assert.ok(order2?.productImageUrl&&!order2?.finalConfirmImageUrl);

  // Read back original image bytes from attachment endpoint
  const prodDownload=await f.app.inject({url:order1.productImageUrl,headers:headers(buyer)});
  assert.equal(prodDownload.statusCode,200);
  assert.deepEqual(prodDownload.rawPayload,PNG_RED);
  const finalDownload=await f.app.inject({url:order1.finalConfirmImageUrl,headers:headers(buyer)});
  assert.equal(finalDownload.statusCode,200);
  assert.deepEqual(finalDownload.rawPayload,PNG_BLUE);

  // Supplier cannot read review order images until published
  assert.equal((await f.app.inject({url:order1.productImageUrl,headers:headers(supplier)})).statusCode,404);
  const publishRes=await f.app.inject({method:'POST',url:`/api/orders/${order1.id}/publish`,headers:{...headers(buyer),'x-idempotency-key':'publish-img-order-1'},payload:{purchaseNo:'IMG-001'}});
  assert.equal(publishRes.statusCode,200,publishRes.body);
  const supplierDownload=await f.app.inject({url:order1.finalConfirmImageUrl,headers:headers(supplier)});
  assert.equal(supplierDownload.statusCode,200);
  assert.deepEqual(supplierDownload.rawPayload,PNG_BLUE);
 }finally{await f.close();}
});

test('兼容 WPS DISPIMG 嵌入式图片（含相邻自闭合单元格与 srcRect 裁剪）及 Excel 365 单元格图片',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const wb=await buildTemplateWorkbook([
   {row:2,values:{number:'WPS-001',sku:'SKU-WPS-1',category:'银',orderType:'样品',quantity:2}},
   {row:3,values:{number:'X365-001',sku:'SKU-365-1',category:'非银',orderType:'大货',quantity:4}},
  ]);
  const rawBuf=Buffer.from(await wb.xlsx.writeBuffer());
  const zip=await JSZip.loadAsync(rawBuf);

  // Inject WPS cellimages.xml + rels + media, AND Excel 365 richData + metadata.xml
  zip.file('xl/media/wps1.png',PNG_RED);
  zip.file('xl/media/wps2.webp',WEBP_TINY);
  zip.file('xl/media/rich1.png',PNG_BLUE);

  zip.file('xl/cellimages.xml',
   `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+
   `<etc:cellImages xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:etc="http://www.wps.cn/officeDocument/2017/etCustomData">`+
   `<etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="ID_WPS_PROD"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:srcRect l="10000" t="20000"/></xdr:blipFill></xdr:pic></etc:cellImage>`+
   `<etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="ID_WPS_FINAL"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId2"/></xdr:blipFill></xdr:pic></etc:cellImage>`+
   `</etc:cellImages>`
  );
  zip.file('xl/_rels/cellimages.xml.rels',
   `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+
   `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`+
   `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/wps1.png"/>`+
   `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/wps2.webp"/>`+
   `</Relationships>`
  );

  zip.file('xl/metadata.xml',
   `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+
   `<metadata xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><valueMetadata count="1"><bk><rc t="1" v="0"/></bk></valueMetadata></metadata>`
  );
  zip.file('xl/richData/rdrichvaluestructure.xml',
   `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+
   `<rvStructures xmlns="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata" count="1"><s t="_localImage"><k n="CalcOrigin" t="i"/><k n="_rvRel:LocalImageIdentifier" t="i"/></s></rvStructures>`
  );
  zip.file('xl/richData/rdrichvalue.xml',
   `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+
   `<rvData xmlns="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata" count="1"><rv s="0"><v>5</v><v>0</v></rv></rvData>`
  );
  zip.file('xl/richData/richValueRel.xml',
   `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+
   `<richValueRels xmlns="http://schemas.microsoft.com/office/spreadsheetml/2022/richvaluerel" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><rel r:id="rId1"/></richValueRels>`
  );
  zip.file('xl/richData/_rels/richValueRel.xml.rels',
   `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+
   `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/rich1.png"/></Relationships>`
  );

  // Inject self-closing F2 + DISPIMG G2 & H2 on row 2, and vm="1" G3 on row 3
  let sheet1Xml=await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  sheet1Xml=sheet1Xml.replace(
   /(<row\b[^>]*\br="2"[^>]*>[\s\S]*?)(<\/row>)/,
   `$1<c r="F2" s="1"/><c r="G2" t="str"><f>_xlfn.DISPIMG("ID_WPS_PROD",1)</f><v>=DISPIMG("ID_WPS_PROD",1)</v></c><c r="H2" t="str"><f>_xlfn.DISPIMG(&quot;ID_WPS_FINAL&quot;,1)</f><v>=DISPIMG(&quot;ID_WPS_FINAL&quot;,1)</v></c>$2`
  );
  sheet1Xml=sheet1Xml.replace(
   /(<row\b[^>]*\br="3"[^>]*>[\s\S]*?)(<\/row>)/,
   `$1<c r="G3" t="e" vm="1"><v>#VALUE!</v></c>$2`
  );
  zip.file('xl/worksheets/sheet1.xml',sheet1Xml);

  const file=await zip.generateAsync({type:'base64',compression:'DEFLATE'});
  const previewRes=await f.app.inject({method:'POST',url:'/api/orders/import/preview',headers:headers(buyer),payload:{supplierId:'supplier',file}});
  assert.equal(previewRes.statusCode,200,previewRes.body);
  const preview=previewRes.json();
  assert.equal(preview.validCount,2,JSON.stringify(preview));
  assert.equal(preview.rows[0].images.productImage.contentType,'image/png');
  assert.equal(preview.rows[0].images.productImage.dataBase64,PNG_RED.toString('base64'));
  assert.deepEqual(preview.rows[0].images.productImage.crop,{l:10000,t:20000,r:0,b:0});
  assert.equal(preview.rows[0].images.finalConfirmImage.contentType,'image/webp');
  assert.equal(preview.rows[0].images.finalConfirmImage.dataBase64,WEBP_TINY.toString('base64'));
  assert.equal(preview.rows[1].images.productImage.contentType,'image/png');
  assert.equal(preview.rows[1].images.productImage.dataBase64,PNG_BLUE.toString('base64'));
  // Ensure #VALUE! fallback cell text on G3 was not treated as an error
  assert.deepEqual(preview.rows[1].errors,[]);
 }finally{await f.close();}
});

test('图片列异常场景拦截：纯文本路径、错误图片列、不支持格式、同格多图与隐藏图忽略',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const prodCol=colIndex('productImage');

  // 1) Plain text in image column -> row error
  const wbText=await buildTemplateWorkbook([
   {row:2,values:{number:'ERR-TEXT',sku:'SKU-1',category:'银',orderType:'样品',quantity:1,productImage:'photo.jpg'}},
  ]);
  const resText=await f.app.inject({
   method:'POST',url:'/api/orders/import/preview',headers:headers(buyer),
   payload:{supplierId:'supplier',file:Buffer.from(await wbText.xlsx.writeBuffer()).toString('base64')}
  });
  assert.equal(resText.statusCode,200);
  assert.equal(resText.json().validCount,0);
  assert.match(resText.json().rows[0].errors.join('；'),/不能填写文字或路径/);

  // 2) Image placed in non-image column (col 0 = 采购单号) -> 400
  const wbWrongCol=await buildTemplateWorkbook([
   {row:2,values:{number:'ERR-COL',sku:'SKU-1',category:'银',orderType:'样品',quantity:1}},
  ]);
  const wrongId=wbWrongCol.addImage({buffer:PNG_RED as never,extension:'png'});
  wbWrongCol.getWorksheet(ORDER_IMPORT_SHEET)!.addImage(wrongId,{tl:{col:0,row:1},ext:{width:40,height:40}});
  const resWrongCol=await f.app.inject({
   method:'POST',url:'/api/orders/import/preview',headers:headers(buyer),
   payload:{supplierId:'supplier',file:Buffer.from(await wbWrongCol.xlsx.writeBuffer()).toString('base64')}
  });
  assert.equal(resWrongCol.statusCode,400);
  assert.match(resWrongCol.json().message,/「采购单号」列不支持图片/);

  // 3) Duplicate images in same cell -> row error
  const wbDup=await buildTemplateWorkbook([
   {row:2,values:{number:'ERR-DUP',sku:'SKU-1',category:'银',orderType:'样品',quantity:1}},
  ]);
  const dupSheet=wbDup.getWorksheet(ORDER_IMPORT_SHEET)!;
  const dupId1=wbDup.addImage({buffer:PNG_RED as never,extension:'png'});
  const dupId2=wbDup.addImage({buffer:PNG_BLUE as never,extension:'png'});
  dupSheet.addImage(dupId1,{tl:{col:prodCol,row:1},ext:{width:40,height:40}});
  dupSheet.addImage(dupId2,'G2:G2');
  const resDup=await f.app.inject({
   method:'POST',url:'/api/orders/import/preview',headers:headers(buyer),
   payload:{supplierId:'supplier',file:Buffer.from(await wbDup.xlsx.writeBuffer()).toString('base64')}
  });
  assert.equal(resDup.statusCode,200);
  assert.equal(resDup.json().validCount,0);
  assert.match(resDup.json().rows[0].errors.join('；'),/每行仅支持 1 张图片/);

  // 4) Unsupported image bytes (BMP bytes saved as .png) -> row error, plus hidden drawing picture ignored
  const wbBadFormat=await buildTemplateWorkbook([
   {row:2,values:{number:'ERR-BMP',sku:'SKU-1',category:'银',orderType:'样品',quantity:1}},
  ]);
  const bmpId=wbBadFormat.addImage({buffer:Buffer.from('BM00000000000000000000000000') as never,extension:'png'});
  wbBadFormat.getWorksheet(ORDER_IMPORT_SHEET)!.addImage(bmpId,{tl:{col:prodCol,row:1},ext:{width:40,height:40}});
  const badZip=await JSZip.loadAsync(Buffer.from(await wbBadFormat.xlsx.writeBuffer()));
  // Also verify hidden picture is ignored by marking the drawing hidden in a second copy
  const resBadFmt=await f.app.inject({
   method:'POST',url:'/api/orders/import/preview',headers:headers(buyer),
   payload:{supplierId:'supplier',file:await badZip.generateAsync({type:'base64'})}
  });
  assert.equal(resBadFmt.statusCode,200);
  assert.equal(resBadFmt.json().validCount,0);
  assert.match(resBadFmt.json().rows[0].errors.join('；'),/仅支持 JPG、PNG、WEBP 格式/);

  // Mark cNvPr hidden="1" -> ignored cleanly, row becomes valid with no image
  const drawingPath=Object.keys(badZip.files).find(name=>/^xl\/drawings\/drawing\d+\.xml$/.test(name))!;
  const drawingXml=(await badZip.file(drawingPath)!.async('string')).replace(/<xdr:cNvPr\b/,'<xdr:cNvPr hidden="1"');
  badZip.file(drawingPath,drawingXml);
  const resHidden=await f.app.inject({
   method:'POST',url:'/api/orders/import/preview',headers:headers(buyer),
   payload:{supplierId:'supplier',file:await badZip.generateAsync({type:'base64'})}
  });
  assert.equal(resHidden.statusCode,200);
  assert.equal(resHidden.json().validCount,1);
  assert.equal(resHidden.json().rows[0].images,undefined);
 }finally{await f.close();}
});
