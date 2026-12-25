import {test,expect} from './e2e-test';
import ExcelJS from 'exceljs';
import {orderImportTemplate,readOrderImportWorkbook} from '../../server/order-import-template';
import {ORDER_IMPORT_SOURCE_HEADERS,type OrderImportCommitRow} from '../../shared/order-import';

const PNG_RED=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');

test('桌面及窄屏居中弹窗支持合同模板下载、拖拽与粘贴、供应商名称匹配及产品图片导入',async({page},testInfo)=>{
 const bytes=await orderImportTemplate();
 const buyer={id:'buyer-import',name:'测试采购',role:'buyer',supplierId:null,mustChangePassword:false};
 const writes:OrderImportCommitRow[][]=[];
 const productCol=ORDER_IMPORT_SOURCE_HEADERS.indexOf('图片');

 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:0,review:0,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:[]}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:20}}));
 await page.route('**/api/suppliers',route=>route.fulfill({json:[{id:'supplier-import',name:'测试供应商',active:true}]}));
 await page.route('**/api/orders/import/template',route=>route.fulfill({body:bytes,headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':'attachment'}}));
 await page.route('**/api/orders/import/preview',async route=>{
  const {file}=route.request().postDataJSON() as {file:string};
  const {supplierName,rows}=await readOrderImportWorkbook(file);
  expect(supplierName).toBe('测试供应商');
  const preview=rows.map(({row,cells,images,imageErrors})=>({
   row,
   values:cells,
   ...(images?{images}:{}),
   errors:[...(cells[4]==='0'?['请核对采购数量的格式或长度']:[]),...(imageErrors??[])],
  }));
  return route.fulfill({json:{supplierId:'supplier-import',supplierName,rows:preview,validCount:preview.filter(entry=>!entry.errors.length).length}});
 });
 await page.route('**/api/orders/import',route=>{
  expect(route.request().headers()['x-idempotency-key']).toBeTruthy();
  const body=route.request().postDataJSON();
  expect([body.supplierId,body.supplierName]).toEqual(['supplier-import','测试供应商']);
  writes.push(body.rows);
  return route.fulfill({json:{createdCount:2}});
 });

 for(const [index,viewport] of [{width:1697,height:956},{width:320,height:720}].entries()){
  await page.setViewportSize(viewport);
  await page.goto('/orders');
  if(index===0)await page.getByText(/^暂无采购订单/).click({button:'right'});
  else await page.getByRole('button',{name:'菜单',exact:true}).click();
  await page.getByRole('menuitem',{name:'新建采购订单'}).click();
  const modal=page.getByRole('dialog',{name:'新建采购订单'});
  await expect(modal).not.toHaveClass(/modal-right/);
  await expect(modal.getByRole('button',{name:'手工填写'})).toHaveCount(0);
  await expect(modal.getByRole('button',{name:'确认新增'})).toBeDisabled();
  const downloadButton=modal.getByRole('button',{name:'下载 Excel 模板'});
  await expect(downloadButton).toBeInViewport({ratio:1});
  await page.screenshot({path:testInfo.outputPath(`${viewport.width}-Excel新增弹窗.png`)});

  const downloadReady=page.waitForEvent('download');
  await downloadButton.click();
  const download=await downloadReady;
  expect(download.suggestedFilename()).toBe('采购订单新增模板.xlsx');

  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.readFile((await download.path())!);
  const sheet=workbook.getWorksheet('采购订单')!;
  const headersRow=(sheet.getRow(3).values as string[]).slice(1);
  expect(headersRow).toEqual(ORDER_IMPORT_SOURCE_HEADERS);
  sheet.getCell('A2').value='下单时间：2026/12/10\n最晚交期：2026/12/30\n供应商：测试供应商';
  sheet.getCell('B4').value='00021';sheet.getCell('C4').value='000SKU';sheet.getCell('E4').value='材质：925银';sheet.getCell('F4').value=2;
  sheet.getCell('B5').value='00022';sheet.getCell('C5').value='001SKU';sheet.getCell('E5').value='材质：925银';sheet.getCell('F5').value=0;
  const prodImgId=workbook.addImage({buffer:PNG_RED as never,extension:'png'});
  sheet.addImage(prodImgId,{tl:{col:productCol,row:3},ext:{width:40,height:40}});
  const invalidBuf=Buffer.from(await workbook.xlsx.writeBuffer());

  // Dropping the file starts preview immediately.
  const dropzone=modal.getByRole('region',{name:'Excel 文件上传区'});
  await dropzone.evaluate((el,b64)=>{
   const binary=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
   const file=new File([binary],'拖拽订单.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
   const dt=new DataTransfer();
   dt.items.add(file);
   el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
  },invalidBuf.toString('base64'));
  await expect(dropzone).toContainText('拖拽订单.xlsx');
  await expect(modal.getByRole('combobox',{name:'本次新增的供应商'})).toHaveCount(0);
  await expect(modal.getByRole('region',{name:'订单预览'})).toContainText('第 5 行');
  await expect(modal.getByText('请核对采购数量的格式或长度')).toBeVisible();
  await expect(modal.getByRole('button',{name:'确认新增'})).toBeDisabled();
  expect(writes).toHaveLength(index);

  // 2) Paste valid workbook directly into modal (Ctrl+V file upload).
  sheet.getCell('F5').value=5;
  const validBuf=Buffer.from(await workbook.xlsx.writeBuffer());
  await page.evaluate(b64=>{
   const binary=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
   const file=new File([binary],'粘贴订单.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
   const dt=new DataTransfer();
   dt.items.add(file);
   document.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}));
  },validBuf.toString('base64'));
  await expect(dropzone).toContainText('粘贴订单.xlsx');
  await expect(dropzone).toContainText('测试供应商');
  await expect(modal.getByText('2 笔 · 2 笔通过 · 含 1 张图片')).toBeVisible();
  await expect(modal.getByText('00021',{exact:true})).toBeVisible();
  await expect(modal.getByRole('img',{name:'第 4 行产品图片'})).toBeVisible();
  await expect(modal.getByRole('img',{name:'第 4 行最终确认图片'})).toHaveCount(0);

  // Click thumbnail to open lightbox modal above import modal, then close it
  await modal.getByRole('button',{name:/产品图片/}).first().click();
  const lightbox=page.getByRole('dialog',{name:'第 4 行 · 产品图片'});
  await expect(lightbox).toBeVisible();
  await lightbox.getByRole('button',{name:'关闭图片预览'}).click();
  await expect(lightbox).toHaveCount(0);

  const confirm=modal.getByRole('button',{name:'确认新增 2 笔'});
  await expect(confirm).toBeInViewport({ratio:1});
  await page.screenshot({path:testInfo.outputPath(`${viewport.width}-Excel订单预览.png`)});
  await confirm.click();
  await expect(page.getByRole('status').filter({hasText:'已新增 2 笔待下发订单'})).toBeVisible();
  expect(writes[index]?.map(entry=>[entry.row,...entry.cells.slice(0,2)])).toEqual([[4,'00021','000SKU'],[5,'00022','001SKU']]);
  expect(writes[index]?.[0]?.images?.productImage?.dataBase64).toBe(PNG_RED.toString('base64'));
  expect(Object.keys(writes[index]?.[0]?.images??{})).toEqual(['productImage']);
 }
});
