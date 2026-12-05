import {test,expect} from '@playwright/test';
import ExcelJS from 'exceljs';
import {orderImportTemplate,readOrderImportWorkbook} from '../../server/order-import-template';
import {ORDER_IMPORT_FIELDS,type OrderImportCommitRow} from '../../shared/order-import';

const PNG_RED=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
const PNG_BLUE=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==','base64');

test('桌面及窄屏居中弹窗支持模板下载、拖拽与粘贴及文件选择上传预览并批量保存（含产品图片与最终确认图片）',async({page},testInfo)=>{
 const bytes=await orderImportTemplate();
 const buyer={id:'buyer-import',name:'测试采购',role:'buyer',supplierId:null,mustChangePassword:false};
 const writes:OrderImportCommitRow[][]=[];
 const prodCol=ORDER_IMPORT_FIELDS.findIndex(([key])=>key==='productImage');
 const finalCol=ORDER_IMPORT_FIELDS.findIndex(([key])=>key==='finalConfirmImage');

 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:0,review:0,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:[]}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:20}}));
 await page.route('**/api/suppliers',route=>route.fulfill({json:[{id:'supplier-import',name:'测试供应商',active:true}]}));
 await page.route('**/api/orders/import/template',route=>route.fulfill({body:bytes,headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':'attachment'}}));
 await page.route('**/api/orders/import/preview',async route=>{
  const {supplierId,file}=route.request().postDataJSON() as {supplierId:string;file:string};
  expect(supplierId).toBe('supplier-import');
  const rows=await readOrderImportWorkbook(file);
  const preview=rows.map(({row,cells,images,imageErrors})=>({
   row,
   values:cells,
   ...(images?{images}:{}),
   errors:[...(cells[4]==='0'?['请核对采购数量的格式或长度']:[]),...(imageErrors??[])],
  }));
  return route.fulfill({json:{rows:preview,validCount:preview.filter(entry=>!entry.errors.length).length}});
 });
 await page.route('**/api/orders/import',route=>{
  expect(route.request().headers()['x-idempotency-key']).toBeTruthy();
  writes.push(route.request().postDataJSON().rows);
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
  const headersRow=(sheet.getRow(1).values as string[]).slice(1);
  expect(headersRow).toContain('产品图片');
  expect(headersRow).toContain('最终确认图片');
  sheet.getRow(2).values=['00021','000SKU','银','大货',2];
  sheet.getRow(4).values=['00022','001SKU','银','大货',0];
  const prodImgId=workbook.addImage({buffer:PNG_RED as never,extension:'png'});
  const finalImgId=workbook.addImage({buffer:PNG_BLUE as never,extension:'png'});
  sheet.addImage(prodImgId,{tl:{col:prodCol,row:1},ext:{width:40,height:40}});
  sheet.addImage(finalImgId,{tl:{col:finalCol,row:1},ext:{width:40,height:40}});
  const invalidBuf=Buffer.from(await workbook.xlsx.writeBuffer());

  // 1) Drag & drop BEFORE choosing supplier: stages file, then auto-previews when supplier is chosen.
  const dropzone=modal.getByRole('region',{name:'Excel 文件上传区'});
  await dropzone.evaluate((el,b64)=>{
   const binary=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
   const file=new File([binary],'拖拽订单.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
   const dt=new DataTransfer();
   dt.items.add(file);
   el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
  },invalidBuf.toString('base64'));
  await expect(dropzone).toContainText('拖拽订单.xlsx');
  await expect(dropzone).toContainText('请先选择上方供应商以开始校验');

  await modal.getByRole('combobox',{name:'本次新增的供应商'}).click();
  await modal.getByRole('option',{name:'测试供应商'}).click();
  await expect(modal.getByRole('region',{name:'订单预览'})).toContainText('第 4 行');
  await expect(modal.getByText('请核对采购数量的格式或长度')).toBeVisible();
  await expect(modal.getByRole('button',{name:'确认新增'})).toBeDisabled();
  expect(writes).toHaveLength(index);

  // 2) Paste valid workbook directly into modal (Ctrl+V file upload).
  sheet.getCell('E4').value=5;
  const validBuf=Buffer.from(await workbook.xlsx.writeBuffer());
  await page.evaluate(b64=>{
   const binary=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
   const file=new File([binary],'粘贴订单.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
   const dt=new DataTransfer();
   dt.items.add(file);
   document.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}));
  },validBuf.toString('base64'));
  await expect(dropzone).toContainText('粘贴订单.xlsx');
  await expect(modal.getByText('2 笔 · 2 笔通过 · 含 2 张图片')).toBeVisible();
  await expect(modal.getByText('00021',{exact:true})).toBeVisible();
  await expect(modal.getByRole('img',{name:'第 2 行产品图片'})).toBeVisible();
  await expect(modal.getByRole('img',{name:'第 2 行最终确认图片'})).toBeVisible();

  // Click thumbnail to open lightbox modal above import modal, then close it
  await modal.getByRole('button',{name:/产品图片/}).first().click();
  const lightbox=page.getByRole('dialog',{name:'第 2 行 · 产品图片'});
  await expect(lightbox).toBeVisible();
  await lightbox.getByRole('button',{name:'关闭弹窗'}).click();
  await expect(lightbox).toHaveCount(0);

  const confirm=modal.getByRole('button',{name:'确认新增 2 笔'});
  await expect(confirm).toBeInViewport({ratio:1});
  await page.screenshot({path:testInfo.outputPath(`${viewport.width}-Excel订单预览.png`)});
  await confirm.click();
  await expect(page.getByRole('status').filter({hasText:'已新增 2 笔待核对下发订单'})).toBeVisible();
  expect(writes[index]?.map(entry=>[entry.row,...entry.cells.slice(0,2)])).toEqual([[2,'00021','000SKU'],[4,'00022','001SKU']]);
  expect(writes[index]?.[0]?.images?.productImage?.dataBase64).toBe(PNG_RED.toString('base64'));
  expect(writes[index]?.[0]?.images?.finalConfirmImage?.dataBase64).toBe(PNG_BLUE.toString('base64'));
 }
});
