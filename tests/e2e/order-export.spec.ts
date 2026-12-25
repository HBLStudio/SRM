import {test,expect} from './e2e-test';
import ExcelJS from 'exceljs';
import {ORDER_EXPORT_FIELDS} from '../../shared/order-fields';

const buyer={id:'buyer-1',name:'测试采购',username:'buyer-1',role:'buyer',supplierId:null,mustChangePassword:false,avatarUrl:null};

test.use({hasTouch:true});

test('采购订单单一导出入口按选择范围生成 Excel',async({page},testInfo)=>{
 test.setTimeout(60000);
 const exports:string[]=[];
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-02'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:1,review:0,pendingShip:1,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:[]}}));
 await page.route('**/api/suppliers',route=>route.fulfill({json:[]}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:[{
  id:'order-1',number:'PO-1',purchaseNo:'PO-1',orderSource:'manual',category:'银',orderType:'大货',supplierName:'测试供应商',
  purchaseDate:'2026-12-02',dueDate:'2026-12-17',sku:'SKU-1',productImageUrl:null,finalConfirmImageUrl:null,
  effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',unit:'件',status:'published',productionState:'normal',
  totalSilverWeight:'20',totalAmount:'100',pendingCount:0,updatedAt:'2026-12-02T00:00:00.000Z'
 }],total:1,page:1,pageSize:20}}));
 await page.route('**/api/orders/export**',async route=>{
  exports.push(route.request().url());
  const keys=new URL(route.request().url()).searchParams.get('fields')!.split(',');
  const workbook=new ExcelJS.Workbook();
  workbook.addWorksheet('采购订单').addRow(keys.map(key=>ORDER_EXPORT_FIELDS.find(field=>field.key===key)!.label));
  return route.fulfill({status:200,headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':"attachment; filename*=UTF-8''orders.xlsx"},body:Buffer.from(await workbook.xlsx.writeBuffer())});
 });

 await page.goto('/orders',{waitUntil:'domcontentloaded'});
 const table=page.getByRole('table',{name:'采购订单明细表格'});
 await expect(table.getByRole('columnheader',{name:'操作',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:/^(导出 Excel|上传回填采购单号|新建采购订单)$/})).toHaveCount(0);
 const numberCell=table.locator('tbody td[data-column-id="number"]');
 await numberCell.focus();
 await numberCell.press('Shift+F10');
 await expect(page.getByRole('menuitem',{name:'下发订单'})).toBeFocused();
 await page.keyboard.press('ArrowDown');
 await expect(page.getByRole('menuitem',{name:'下发订单'})).toBeFocused();
 await page.keyboard.press('Escape');
 await expect(numberCell).toBeFocused();
 await table.getByText('SKU-1',{exact:true}).click({button:'right'});
 const rowMenu=page.getByRole('menu',{name:'PO-1 · SKU-1的菜单'});
 await expect(rowMenu.getByRole('menuitem',{name:'定位采购订单'})).toHaveCount(0);
 await expect(rowMenu.getByRole('menuitem',{name:'合同附件与图片'})).toHaveCount(0);
 await expect(rowMenu.getByRole('menuitem',{name:'查看变更记录'})).toHaveAttribute('href','/changes?order=order-1');
 await expect(rowMenu.getByRole('menuitem',{name:'查看发货记录'})).toHaveAttribute('href','/shipments?order=order-1');
 await expect(rowMenu).toHaveCSS('background-color','rgb(255, 255, 255)');
 await page.screenshot({path:testInfo.outputPath('context-menu-desktop.png')});
 await expect(rowMenu.getByRole('menuitem',{name:/导出 Excel/})).toHaveCount(0);
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 const exportButton=page.getByRole('menu',{name:'列表菜单'}).getByRole('menuitem',{name:'导出 Excel',exact:true});
 await expect(page.getByRole('button',{name:/自定义导出|批量导出/})).toHaveCount(0);
 await exportButton.click();
 const dialog=page.getByRole('dialog',{name:'导出采购订单'});
 await page.screenshot({path:testInfo.outputPath('export-fields-desktop.png')});
 await expect(dialog.getByText('全部可见记录共 1 笔订单')).toBeVisible();
 await expect(dialog).toHaveCSS('background-color','rgb(255, 255, 255)');
 const orderedFields=dialog.getByRole('list',{name:'已选字段顺序'});
 const defaults=ORDER_EXPORT_FIELDS.filter(field=>field.defaultSelected).map(field=>field.label);
 await expect(orderedFields.locator('.export-column-label')).toHaveText(defaults);
 await expect(orderedFields.getByText('采购批次号',{exact:true})).toBeVisible();
 const skuRow=orderedFields.locator('li').filter({hasText:'SKU'});
 for(let index=0;index<defaults.indexOf('SKU');index++)await skuRow.getByRole('button',{name:'上移SKU'}).click();
 await expect(orderedFields.locator('li').first()).toContainText('SKU');
 const skuGrip=skuRow.locator('.export-grip');
 await expect(skuGrip).toHaveAttribute('draggable','true');
 await skuGrip.dragTo(orderedFields.locator('li').nth(2));
 await expect(orderedFields.locator('li').nth(1)).toContainText('SKU');
 await skuRow.getByRole('button',{name:'将SKU移至末列'}).press('Enter');
 await expect(orderedFields.locator('li').last()).toContainText('SKU');
 await expect(skuRow.getByRole('button',{name:'将SKU移至末列'})).toBeFocused();
 await dialog.getByRole('button',{name:'清空'}).click();
 await dialog.getByLabel('采购单号').check();
 await dialog.getByLabel('品类').check();
 const selectedOrder=dialog.getByRole('list',{name:'已选字段顺序'});
 await expect(selectedOrder.locator('.export-column-label')).toHaveText(['采购单号','品类']);
 await selectedOrder.getByRole('button',{name:'下移采购单号'}).click();
 await expect(selectedOrder.locator('.export-column-label')).toHaveText(['品类','采购单号']);
 const firstDownload=page.waitForEvent('download');
 await dialog.getByRole('button',{name:'确认导出 Excel'}).click();
 expect((await firstDownload).suggestedFilename()).toBe('orders.xlsx');
 expect(new URL(exports[0]!).searchParams.get('fields')).toBe('category,number');
 expect(new URL(exports[0]!).searchParams.has('ids')).toBe(false);

 await page.setViewportSize({width:320,height:720});
 await page.getByRole('checkbox',{name:'选择采购订单 PO-1'}).check();
 await page.getByRole('button',{name:'字段配置',exact:true}).click();
 const fieldConfiguration=page.getByRole('dialog',{name:'字段配置'});
 await expect(fieldConfiguration.getByText('固定显示')).toHaveCount(2);
 await expect(fieldConfiguration.getByRole('button',{name:'定位采购批次号列',exact:true})).toBeVisible();
 await expect(fieldConfiguration.getByRole('button',{name:'隐藏采购批次号',exact:true})).toBeDisabled();
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 const listMenu=page.getByRole('menu',{name:'列表菜单'});
 await expect(listMenu).toBeInViewport({ratio:1});
 await page.screenshot({path:testInfo.outputPath('context-menu-narrow.png')});
 await listMenu.getByRole('menuitem',{name:'导出 Excel（1）'}).click();
 const selectedDialog=page.getByRole('dialog',{name:'导出采购订单'});
 await expect(selectedDialog.getByText('仅导出已选的 1 笔订单')).toBeVisible();
 const choose=dialog.getByRole('tab',{name:'选择字段'}),sort=dialog.getByRole('tab',{name:'排列顺序'});
 await expect(orderedFields).toBeHidden();
 await choose.press('ArrowRight');
 await expect(sort).toBeFocused();
 await expect(orderedFields.locator('.export-column-label')).toHaveText(['品类','采购单号']);
 await sort.press('Home');
 await expect(choose).toBeFocused();
 await dialog.getByRole('button',{name:'恢复默认'}).tap();
 await dialog.getByLabel('搜索导出字段').fill('银重');
 await page.screenshot({path:testInfo.outputPath('export-fields-mobile.png')});
 await sort.tap();
 await expect(dialog.getByLabel('搜索导出字段')).toBeHidden();
 const jump=orderedFields.getByRole('button',{name:'快速移动供应商备注'});
 await jump.tap();
 await expect(orderedFields.getByRole('button',{name:'将供应商备注移至首列'})).toBeInViewport({ratio:1});
 await page.screenshot({path:testInfo.outputPath('export-jump-mobile.png')});
 await orderedFields.getByRole('button',{name:'将供应商备注移至首列'}).tap();
 await expect(jump).toBeFocused();
 await expect(jump).toBeInViewport({ratio:1});
 const expectedOrder=['供应商备注',...defaults.filter(label=>label!=='供应商备注')];
 await expect(orderedFields.locator('.export-column-label')).toHaveText(expectedOrder);
 await choose.tap();
 await expect(dialog.getByLabel('搜索导出字段')).toHaveValue('银重');
 await sort.tap();
 await expect(selectedDialog.getByRole('button',{name:'确认导出 Excel'})).toBeInViewport({ratio:1});
 await page.screenshot({path:testInfo.outputPath('export-order-mobile.png')});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
 const selectedDownload=page.waitForEvent('download');
 await selectedDialog.getByRole('button',{name:'确认导出 Excel'}).click();
 const file=await selectedDownload;
 expect(file.suggestedFilename()).toBe('orders.xlsx');
 const downloaded=new ExcelJS.Workbook();
 await downloaded.xlsx.readFile(await file.path());
 expect(downloaded.worksheets[0]!.getRow(1).values).toEqual([undefined,...expectedOrder]);
 expect(new URL(exports[1]!).searchParams.get('ids')).toBe('order-1');
 expect(new URL(exports[1]!).searchParams.get('fields')!.split(',')[0]).toBe('notes');
 await page.reload();
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'导出 Excel',exact:true}).click();
 await sort.tap();
 await expect(orderedFields.locator('.export-column-label')).toHaveText(expectedOrder);
});

test('发货导出区分统计中、失败、空结果和超过单次上限',async({page},info)=>{
 await page.setViewportSize({width:320,height:720});
 let release!:()=>void;
 const pending=new Promise<void>(resolve=>{release=resolve;});
 let total:number|null=null;
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/me')return route.fulfill({json:buyer});
  if(path==='/api/shipments'){
   await pending;
   return total===null?route.fulfill({status:503,json:{message:'暂时无法读取发货明细'}}):route.fulfill({json:{items:[],total,page:1,pageSize:20}});
  }
  return route.fulfill({json:{metrics:{},items:[],total:0,supplierNames:[]}});
 });
 const open=async()=>{
  await page.goto('/shipments?supplier=测试供应商&shippedFrom=2026-11-01',{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:'菜单',exact:true}).tap();
  await page.getByRole('menuitem',{name:'导出 Excel'}).tap();
 };
 const dialog=page.getByRole('dialog',{name:'导出出货单'});
 await open();
 await expect(dialog.getByText('正在统计导出范围…')).toBeVisible();
 await expect(dialog.getByRole('button',{name:'确认导出 Excel'})).toBeDisabled();
 release();
 await expect(dialog.getByText(/导出范围读取失败/)).toBeVisible();
 await expect(dialog.getByText(/共 0 条/)).toHaveCount(0);
 total=0;
 await dialog.getByRole('button',{name:'重新读取'}).tap();
 await expect(dialog.getByText('当前筛选共 0 条发货明细')).toBeVisible();
 await expect(dialog.getByRole('button',{name:'仅导出表头'})).toBeEnabled();
 total=5021;
 await open();
 await expect(dialog.getByText('当前筛选共 5,021 条发货明细')).toBeVisible();
 await expect(dialog.getByText(/仅导出前 5,000 条发货明细/)).toBeVisible();
 await dialog.locator('summary').tap();
 await expect(dialog.getByText('供应商：测试供应商',{exact:true})).toBeVisible();
 await expect(dialog.getByText('发货日期自 2026-11-01',{exact:true})).toBeVisible();
 await expect(dialog.getByRole('button',{name:'确认导出 Excel'})).toBeInViewport({ratio:1});
 await page.screenshot({path:info.outputPath('export-limit-mobile.png')});
});

test.describe('触屏供应商订单菜单',()=>{
 test.use({hasTouch:true,viewport:{width:320,height:720}});
 test('点击行号可下载附件及查看订单明细，采购操作不可见',async({page},testInfo)=>{
  const batch={id:'batch-1',supplierId:'supplier-1',supplierName:'测试供应商',purchaseNos:['PO-1'],skus:['SKU-1'],orderCount:1,orderStatus:'待发货',fileName:'测试供应商-PO-1-26121401.xlsx',downloadUrl:'/api/dispatch-batches/batch-1/download',dispatchedAt:'2026-12-14T00:00:00Z',actorName:'测试采购'};
  await page.route('**/api/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/api/auth/me')return route.fulfill({json:{...buyer,role:'supplier',supplierId:'supplier-1'}});
   if(path==='/api/dispatch-batches')return route.fulfill({json:{items:[batch],total:1,page:1,pageSize:20}});
   if(path==='/api/dispatch-batches/batch-1')return route.fulfill({json:{...batch,orders:[{
    id:'order-1',purchaseNo:'PO-1',sku:'SKU-1',status:'published',productionState:'normal',pendingCount:1,
    effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',unit:'件',
   }]}});
   if(path==='/api/orders/summary')return route.fulfill({json:{metrics:{total:1,pendingShip:1,replies:1},attention:[],supplierNames:[]}});
   return route.fulfill({json:{total:0,items:[]}});
  });
  await page.goto('/orders');
  const rowTrigger=page.getByRole('button',{name:'打开PO-1 · 2026-12-14 08:00:00 · 测试供应商的菜单'});
  await rowTrigger.tap();
  const menu=page.getByRole('menu',{name:'PO-1 · 2026-12-14 08:00:00 · 测试供应商的菜单'});
  await expect(menu).toBeInViewport({ratio:1});
  await expect(menu.getByRole('menuitem',{name:'下载附件 Excel'})).toBeVisible();
  await expect(menu.getByRole('menuitem',{name:/登记发货|处理协商/})).toHaveCount(0);
  await expect(menu.getByRole('menuitem',{name:/下发订单|新建采购订单|上传回填采购单号/})).toHaveCount(0);
  await page.screenshot({path:testInfo.outputPath('supplier-context-menu-320.png')});
  await menu.getByRole('menuitem',{name:'查看包含订单'}).tap();
  const detail=page.getByRole('dialog',{name:/订单明细/});
  await expect(detail.getByRole('link',{name:'PO-1'})).toHaveAttribute('href','/orders?order=order-1');
  await expect(detail.getByText('SKU-1')).toBeVisible();
  await expect(menu).toHaveCount(0);
 });
});
