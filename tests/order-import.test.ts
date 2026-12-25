import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {fixture,headers} from './helpers.js';
import {seedUsers,login} from './fixtures.js';
import {ORDER_IMPORT_FIELDS,ORDER_IMPORT_SHEET,ORDER_IMPORT_SOURCE_HEADERS} from '../shared/order-import.js';
import {orderImportTemplate,readOrderImportWorkbook} from '../server/order-import-template.js';

// Minimal valid 1x1 PNG (red) and 1x1 PNG (blue)
const PNG_RED=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
const PNG_BLUE=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==','base64');

function colIndex(field:string){
 const labels:Record<string,string>={number:'采购单号',sku:'SKU',category:'规格',productImage:'图片',orderType:'类型',quantity:'数量',singleSilverWeight:'单个银重',laborFee:'工费',versionFee:'版费'};
 const idx=ORDER_IMPORT_SOURCE_HEADERS.findIndex(label=>label===labels[field]);
 assert.ok(idx>=0,`missing field ${field}`);
 return idx;
}

async function buildTemplateWorkbook(rows:{row:number;values:Record<string,string|number>}[]):Promise<ExcelJS.Workbook>{
 const workbook=new ExcelJS.Workbook();
 await workbook.xlsx.load(Uint8Array.from(await orderImportTemplate()).buffer);
 const sheet=workbook.getWorksheet(ORDER_IMPORT_SHEET)!;
 sheet.getCell('A2').value='下单时间：2026/12/10\n最晚交期：2026/12/31\n供应商：测试供应商';
 for(const entry of rows){
  const r=sheet.getRow(entry.row);
  for(const [field,val] of Object.entries(entry.values)){
   r.getCell(colIndex(field)+1).value=field==='category'?`材质：${val==='非银'?'不锈钢':val}`:val;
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
  assert.deepEqual((sheet.getRow(3).values as string[]).slice(1),[...ORDER_IMPORT_SOURCE_HEADERS]);
  assert.equal(sheet.getCell('B4').numFmt,'@');
  assert.equal(sheet.getCell('O4').dataValidation.type,'list');
  assert.equal(sheet.getImages().length,0);
  assert.equal(sheet.getCell('B4').text,'');
  sheet.getCell('A2').value='供应商：测试供应商';
  assert.ok(workbook.getWorksheet('填写说明'));
  const row=(number:string,line:number,quantity='3')=>{
   const values:Record<string,string>={number,sku:'001X',orderType:'样品',category:'银',quantity,singleSilverWeight:'1.25',laborFee:'2',versionFee:'0',sampleFee:'1.5',dueDate:'2026-12-31'};
   return {row:line,cells:ORDER_IMPORT_FIELDS.map(([field])=>values[field]??'')};
  };
  const valid={supplierId:'supplier',supplierName:'测试供应商',rows:[row('00012',4),row('00013',5)]};
  const invalid={supplierId:'supplier',supplierName:'测试供应商',rows:[row('00012',4),row('00012',5,'0')]};
  const post=(payload:typeof valid,session=buyer,key='purchase-import-test')=>f.app.inject({method:'POST',url,headers:{...headers(session),'x-idempotency-key':key},payload});
  const previewFile=(file:string,session=buyer)=>f.app.inject({method:'POST',url:`${url}/preview`,headers:headers(session),payload:{file}});
  const workbookFile=async(rows:typeof valid.rows)=>{
   for(const {row,cells} of rows){
    for(const [col,value] of Object.entries({B:cells[0]!,C:cells[1]!,E:'材质：925银',F:cells[4]!,G:'2',J:'1.25',L:'1.5',M:'0',O:'样品'}))sheet.getCell(`${col}${row}`).value=value;
   }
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
  sheet.getCell('A2').value='供应商：';
  const missing=await previewFile(await workbookFile(valid.rows));
  assert.equal(missing.statusCode,400);
  assert.match(missing.json().message,/缺少供应商名称/);
  sheet.getCell('A2').value='供应商：测试供应';
  const unmatched=await previewFile(await workbookFile(valid.rows));
  assert.equal(unmatched.statusCode,400);
  assert.match(unmatched.json().message,/未找到/);
  sheet.getCell('A2').value='下单时间：2026/12/10\n最晚交期：2026/12/31\n供应商：测试供应商';
  await f.db.query("UPDATE suppliers SET name='测试供应商' WHERE id='supplier2'");
  const duplicate=await previewFile(await workbookFile(valid.rows));
  assert.equal(duplicate.statusCode,409);
  assert.match(duplicate.json().message,/名称重复/);
  await f.db.query("UPDATE suppliers SET name='其他供应商' WHERE id='supplier2'");
  assert.equal((await post({...valid,supplierId:'supplier2'})).statusCode,409);
  const bad=await previewFile(await workbookFile(invalid.rows));
  assert.equal(bad.statusCode,200,bad.body);
  assert.deepEqual(bad.json().rows.map((entry:{row:number;errors:string[]})=>[entry.row,entry.errors.length]),[[4,0],[5,1]]);
  assert.equal((await post(invalid)).statusCode,409);
  const preview=await previewFile(await workbookFile(valid.rows));
  assert.equal(preview.json().validCount,2,preview.body);
  assert.equal((await f.db.query('SELECT id FROM orders')).rowCount,0);
  assert.deepEqual([preview.json().supplierName,preview.json().supplierId],['测试供应商','supplier']);
  const fromPreview={...valid,rows:preview.json().rows.map(({row,values}: {row:number;values:string[]})=>({row,cells:values}))};
  const committed=await post(fromPreview);
  assert.equal(committed.statusCode,200,committed.body);
  assert.deepEqual(committed.json(),{createdCount:2});
  assert.deepEqual((await post(fromPreview)).json(),committed.json());
  const orders=(await f.db.query('SELECT * FROM orders ORDER BY purchase_no')).rows;
  assert.deepEqual(orders.map(entry=>[entry.purchase_no,entry.status,entry.purchase_date,entry.source_batch_no,entry.execution.sku,entry.execution.unit,entry.execution.totalSilverWeight,entry.execution.totalAmount]),[
   ['00012','review',null,null,'001X','件','3.75','7.5'],['00013','review',null,null,'001X','件','3.75','7.5']
  ]);
  assert.deepEqual((await f.app.inject({url:'/api/orders',headers:headers(supplier)})).json(),[]);
  await f.db.query("UPDATE suppliers SET buyer_id='buyer2' WHERE id='supplier'");
  assert.equal((await post(valid)).statusCode,403);
 }finally{await f.close();}
});

test('用户提供的合同版式只识别两笔明细和对应的产品图片',async()=>{
 const sample=await readFile(new URL('../server/assets/发单模板.xlsx',import.meta.url));
 const {supplierName,rows}=await readOrderImportWorkbook(sample.toString('base64'));
 assert.equal(supplierName,'茂春不锈刚');
 assert.deepEqual(rows.map(({row,cells,images})=>[row,cells[0],cells[1],cells[4],Object.keys(images??{})]),[
  [4,'','GTE01-G','10',['productImage']],[5,'','GTE02-G','3',['productImage']]
 ]);
});

test('Excel 浮动图片支持识别产品图片，预览回显、入库落盘且只保存到产品图片',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer'),supplier=await login(f.app,'supplier');
  const wb=await buildTemplateWorkbook([
   {row:4,values:{number:'IMG-001',sku:'SKU-IMG-1',category:'银',orderType:'样品',quantity:5}},
   {row:5,values:{number:'IMG-002',sku:'SKU-IMG-2',category:'非银',orderType:'大货',quantity:10}},
  ]);
  const sheet=wb.getWorksheet(ORDER_IMPORT_SHEET)!;
  const prodCol=colIndex('productImage');
  const redId=wb.addImage({buffer:PNG_RED as never,extension:'png'});
  const blueId=wb.addImage({buffer:PNG_BLUE as never,extension:'png'});
  sheet.addImage(redId,{tl:{col:prodCol,row:3},ext:{width:40,height:40}});
  // Row 3 only has product image
  sheet.addImage(blueId,{tl:{col:prodCol,row:4},ext:{width:40,height:40}});

  const file=Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  const previewRes=await f.app.inject({method:'POST',url:'/api/orders/import/preview',headers:headers(buyer),payload:{file}});
  assert.equal(previewRes.statusCode,200,previewRes.body);
  const preview=previewRes.json();
  assert.equal(preview.validCount,2);
  assert.equal(preview.rows[0].images.productImage.contentType,'image/png');
  assert.equal(preview.rows[0].images.productImage.dataBase64,PNG_RED.toString('base64'));
  assert.equal(preview.rows[0].images.finalConfirmImage,undefined);
  assert.equal(preview.rows[1].images.productImage.dataBase64,PNG_BLUE.toString('base64'));
  assert.equal(preview.rows[1].images.finalConfirmImage,undefined);

  // Preview is strictly read-only
  assert.equal((await f.db.query('SELECT id FROM order_attachments')).rowCount,0);

  const commitRows=preview.rows.map((entry:any)=>({row:entry.row,cells:entry.values,...(entry.images?{images:entry.images}:{})}));
  const commitRes=await f.app.inject({
   method:'POST',url:'/api/orders/import',
   headers:{...headers(buyer),'x-idempotency-key':'import-float-images-1'},
   payload:{supplierId:'supplier',supplierName:'测试供应商',rows:commitRows},
  });
  assert.equal(commitRes.statusCode,200,commitRes.body);
  assert.deepEqual(commitRes.json(),{createdCount:2});

  const listRes=await f.app.inject({url:'/api/orders',headers:headers(buyer)});
  const orders=listRes.json();
  const order1=orders.find((o:any)=>o.purchaseNo==='IMG-001');
  const order2=orders.find((o:any)=>o.purchaseNo==='IMG-002');
  assert.ok(order1?.productImageUrl&&!order1?.finalConfirmImageUrl);
  assert.ok(order2?.productImageUrl&&!order2?.finalConfirmImageUrl);

  // Read back original image bytes from attachment endpoint
  const prodDownload=await f.app.inject({url:order1.productImageUrl,headers:headers(buyer)});
  assert.equal(prodDownload.statusCode,200);
  assert.deepEqual(prodDownload.rawPayload,PNG_RED);

  // Supplier cannot read review order images until published
  assert.equal((await f.app.inject({url:order1.productImageUrl,headers:headers(supplier)})).statusCode,404);
  const publishRes=await f.app.inject({method:'POST',url:`/api/orders/${order1.id}/publish`,headers:{...headers(buyer),'x-idempotency-key':'publish-img-order-1'},payload:{purchaseNo:'IMG-001'}});
  assert.equal(publishRes.statusCode,200,publishRes.body);
  const supplierDownload=await f.app.inject({url:order1.productImageUrl,headers:headers(supplier)});
  assert.equal(supplierDownload.statusCode,200);
  assert.deepEqual(supplierDownload.rawPayload,PNG_RED);
 }finally{await f.close();}
});

test('兼容 WPS DISPIMG 嵌入式图片（含相邻自闭合单元格与 srcRect 裁剪）及 Excel 365 单元格图片',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const wb=await buildTemplateWorkbook([
   {row:4,values:{number:'WPS-001',sku:'SKU-WPS-1',category:'银',orderType:'样品',quantity:2}},
   {row:5,values:{number:'X365-001',sku:'SKU-365-1',category:'非银',orderType:'大货',quantity:4}},
  ]);
  const rawBuf=Buffer.from(await wb.xlsx.writeBuffer());
  const zip=await JSZip.loadAsync(rawBuf);

  // Inject WPS cellimages.xml + rels + media, AND Excel 365 richData + metadata.xml
  zip.file('xl/media/wps1.png',PNG_RED);
  zip.file('xl/media/rich1.png',PNG_BLUE);

  zip.file('xl/cellimages.xml',
   `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+
   `<etc:cellImages xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:etc="http://www.wps.cn/officeDocument/2017/etCustomData">`+
   `<etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="ID_WPS_PROD"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:srcRect l="10000" t="20000"/></xdr:blipFill></xdr:pic></etc:cellImage>`+
   `</etc:cellImages>`
  );
  zip.file('xl/_rels/cellimages.xml.rels',
   `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+
   `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`+
   `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/wps1.png"/>`+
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

  // Replace the styled blank D4/D5 cells with the image references.
  let sheet1Xml=await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  sheet1Xml=sheet1Xml.replace(/<c r="D[45]"[^>]*\/>/g,'');
  sheet1Xml=sheet1Xml.replace(
   /(<row\b[^>]*\br="4"[^>]*>[\s\S]*?)(<\/row>)/,
   `$1<c r="D4" t="str"><f>_xlfn.DISPIMG("ID_WPS_PROD",1)</f><v>=DISPIMG("ID_WPS_PROD",1)</v></c>$2`
  );
  sheet1Xml=sheet1Xml.replace(
   /(<row\b[^>]*\br="5"[^>]*>[\s\S]*?)(<\/row>)/,
   `$1<c r="D5" t="e" vm="1"><v>#VALUE!</v></c>$2`
  );
  zip.file('xl/worksheets/sheet1.xml',sheet1Xml);

  const file=await zip.generateAsync({type:'base64',compression:'DEFLATE'});
  const previewRes=await f.app.inject({method:'POST',url:'/api/orders/import/preview',headers:headers(buyer),payload:{file}});
  assert.equal(previewRes.statusCode,200,previewRes.body);
  const preview=previewRes.json();
  assert.equal(preview.validCount,2,JSON.stringify(preview));
  assert.equal(preview.rows[0].images.productImage.contentType,'image/png');
  assert.equal(preview.rows[0].images.productImage.dataBase64,PNG_RED.toString('base64'));
  assert.deepEqual(preview.rows[0].images.productImage.crop,{l:10000,t:20000,r:0,b:0});
  assert.equal(preview.rows[1].images.productImage.contentType,'image/png');
  assert.equal(preview.rows[1].images.productImage.dataBase64,PNG_BLUE.toString('base64'));
  // Ensure #VALUE! fallback cell text on D5 was not treated as an error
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
   {row:4,values:{number:'ERR-TEXT',sku:'SKU-1',category:'银',orderType:'样品',quantity:1,productImage:'photo.jpg'}},
  ]);
  const resText=await f.app.inject({
   method:'POST',url:'/api/orders/import/preview',headers:headers(buyer),
   payload:{file:Buffer.from(await wbText.xlsx.writeBuffer()).toString('base64')}
  });
  assert.equal(resText.statusCode,200);
  assert.equal(resText.json().validCount,0);
  assert.match(resText.json().rows[0].errors.join('；'),/不能填写文字或路径/);

  // 2) Image placed in non-image column (col 0 = 采购单号) -> 400
  const wbWrongCol=await buildTemplateWorkbook([
   {row:4,values:{number:'ERR-COL',sku:'SKU-1',category:'银',orderType:'样品',quantity:1}},
  ]);
  const wrongId=wbWrongCol.addImage({buffer:PNG_RED as never,extension:'png'});
  wbWrongCol.getWorksheet(ORDER_IMPORT_SHEET)!.addImage(wrongId,{tl:{col:1,row:3},ext:{width:40,height:40}});
  const resWrongCol=await f.app.inject({
   method:'POST',url:'/api/orders/import/preview',headers:headers(buyer),
   payload:{file:Buffer.from(await wbWrongCol.xlsx.writeBuffer()).toString('base64')}
  });
  assert.equal(resWrongCol.statusCode,400);
  assert.match(resWrongCol.json().message,/「采购单号」列不支持图片/);

  // 3) Duplicate images in same cell -> row error
  const wbDup=await buildTemplateWorkbook([
   {row:4,values:{number:'ERR-DUP',sku:'SKU-1',category:'银',orderType:'样品',quantity:1}},
  ]);
  const dupSheet=wbDup.getWorksheet(ORDER_IMPORT_SHEET)!;
  const dupId1=wbDup.addImage({buffer:PNG_RED as never,extension:'png'});
  const dupId2=wbDup.addImage({buffer:PNG_BLUE as never,extension:'png'});
  dupSheet.addImage(dupId1,{tl:{col:prodCol,row:3},ext:{width:40,height:40}});
  dupSheet.addImage(dupId2,'D4:D4');
  const resDup=await f.app.inject({
   method:'POST',url:'/api/orders/import/preview',headers:headers(buyer),
   payload:{file:Buffer.from(await wbDup.xlsx.writeBuffer()).toString('base64')}
  });
  assert.equal(resDup.statusCode,200);
  assert.equal(resDup.json().validCount,0);
  assert.match(resDup.json().rows[0].errors.join('；'),/每行仅支持 1 张图片/);

  // 4) Unsupported image bytes (BMP bytes saved as .png) -> row error, plus hidden drawing picture ignored
  const wbBadFormat=await buildTemplateWorkbook([
   {row:4,values:{number:'ERR-BMP',sku:'SKU-1',category:'银',orderType:'样品',quantity:1}},
  ]);
  const bmpId=wbBadFormat.addImage({buffer:Buffer.from('BM00000000000000000000000000') as never,extension:'png'});
  wbBadFormat.getWorksheet(ORDER_IMPORT_SHEET)!.addImage(bmpId,{tl:{col:prodCol,row:3},ext:{width:40,height:40}});
  const badZip=await JSZip.loadAsync(Buffer.from(await wbBadFormat.xlsx.writeBuffer()));
  // Also verify hidden picture is ignored by marking the drawing hidden in a second copy
  const resBadFmt=await f.app.inject({
   method:'POST',url:'/api/orders/import/preview',headers:headers(buyer),
   payload:{file:await badZip.generateAsync({type:'base64'})}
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
   payload:{file:await badZip.generateAsync({type:'base64'})}
  });
  assert.equal(resHidden.statusCode,200);
  assert.equal(resHidden.json().validCount,1);
  assert.equal(resHidden.json().rows[0].images,undefined);
 }finally{await f.close();}
});
