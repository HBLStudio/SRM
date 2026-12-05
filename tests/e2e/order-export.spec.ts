import {test,expect} from '@playwright/test';

const buyer={id:'buyer-1',name:'测试采购',username:'buyer-1',role:'buyer',supplierId:null,mustChangePassword:false,avatarUrl:null};

test('采购订单单一导出入口按选择范围生成 Excel',async({page},testInfo)=>{
 test.setTimeout(60000);
 const exports:string[]=[];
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
 await page.route('**/api/orders/export**',route=>{
  exports.push(route.request().url());
  return route.fulfill({status:200,headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':"attachment; filename*=UTF-8''orders.xlsx"},body:Buffer.from('PK mock xlsx')});
 });

 await page.goto('/orders',{waitUntil:'domcontentloaded'});
 const table=page.getByRole('table',{name:'采购订单明细表格'});
 await expect(table.getByRole('columnheader',{name:'操作',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:/^(导出 Excel|上传回填采购单号|新建采购订单)$/})).toHaveCount(0);
 const numberCell=table.locator('tbody td[data-column-id="number"]');
 await numberCell.focus();
 await numberCell.press('Shift+F10');
 await expect(page.getByRole('menuitem',{name:'查看订单'})).toBeFocused();
 await page.keyboard.press('ArrowDown');
 await expect(page.getByRole('menuitem',{name:'下发订单'})).toBeFocused();
 await page.keyboard.press('Escape');
 await expect(numberCell).toBeFocused();
 await table.getByText('SKU-1',{exact:true}).click({button:'right'});
 const rowMenu=page.getByRole('menu',{name:'PO-1的菜单'});
 await expect(rowMenu.getByRole('menuitem',{name:'查看订单'})).toHaveAttribute('href','/orders/order-1');
 await expect(rowMenu.getByRole('menuitem',{name:'上传回填采购单号'})).toBeEnabled();
 await expect(rowMenu.getByRole('menuitem',{name:'新建采购订单'})).toBeEnabled();
 await expect(rowMenu).toHaveCSS('background-color','rgb(255, 255, 255)');
 await page.screenshot({path:testInfo.outputPath('context-menu-desktop.png')});
 const exportButton=rowMenu.getByRole('menuitem',{name:'导出 Excel',exact:true});
 await expect(page.getByRole('button',{name:/自定义导出|批量导出/})).toHaveCount(0);
 await exportButton.click();
 const dialog=page.getByRole('dialog',{name:'导出采购订单'});
 await page.screenshot({path:testInfo.outputPath('export-fields-desktop.png')});
 await expect(dialog.getByText('本次导出当前筛选条件下的订单，可选导出字段。')).toBeVisible();
 await expect(dialog).toHaveCSS('background-color','rgb(255, 255, 255)');
 const orderedFields=dialog.getByRole('list',{name:'已选字段顺序'});
 await expect(orderedFields.locator('li')).toHaveCount(24);
 await expect(orderedFields.getByText('采购批次号',{exact:true})).toBeVisible();
 const skuRow=orderedFields.locator('li').filter({hasText:'SKU'});
 for(let index=0;index<7;index++)await skuRow.getByRole('button',{name:'上移SKU'}).click();
 await expect(orderedFields.locator('li').first()).toContainText('SKU');
 const skuGrip=skuRow.locator('.export-grip');
 await expect(skuGrip).toHaveAttribute('draggable','true');
 await skuGrip.dragTo(orderedFields.locator('li').nth(2));
 await expect(orderedFields.locator('li').nth(1)).toContainText('SKU');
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
 await expect(fieldConfiguration.getByRole('button',{name:'隐藏采购批次号',exact:true})).toHaveCount(0);
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 const listMenu=page.getByRole('menu',{name:'列表菜单'});
 await expect(listMenu).toBeInViewport({ratio:1});
 await page.screenshot({path:testInfo.outputPath('context-menu-narrow.png')});
 await listMenu.getByRole('menuitem',{name:'导出 Excel（1）'}).click();
 const selectedDialog=page.getByRole('dialog',{name:'导出采购订单'});
 await page.screenshot({path:testInfo.outputPath('export-fields-mobile.png')});
 await expect(selectedDialog.getByRole('list',{name:'已选字段顺序'}).locator('.export-column-label')).toHaveText(['品类','采购单号']);
 await expect(selectedDialog.getByText('本次导出已选择的 1 笔订单，可选导出字段。')).toBeVisible();
 await expect(selectedDialog.locator('.export-pane').nth(0)).toBeInViewport();
 await expect(selectedDialog.locator('.export-pane').nth(1)).toBeInViewport();
 await expect(selectedDialog.getByRole('button',{name:'确认导出 Excel'})).toBeInViewport();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
 const selectedDownload=page.waitForEvent('download');
 await selectedDialog.getByRole('button',{name:'确认导出 Excel'}).click();
 expect((await selectedDownload).suggestedFilename()).toBe('orders.xlsx');
 expect(new URL(exports[1]!).searchParams.get('ids')).toBe('order-1');
 expect(new URL(exports[1]!).searchParams.get('fields')).toBe('category,number');
 await page.reload();
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'导出 Excel',exact:true}).click();
 await expect(dialog.getByRole('list',{name:'已选字段顺序'}).locator('.export-column-label')).toHaveText(['品类','采购单号']);
});

test.describe('触屏供应商订单菜单',()=>{
 test.use({hasTouch:true,viewport:{width:320,height:720}});
 test('点击行号打开本单发货及协商，采购操作不可见',async({page},testInfo)=>{
  await page.route('**/api/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/api/auth/me')return route.fulfill({json:{...buyer,role:'supplier',supplierId:'supplier-1'}});
   if(path==='/api/orders')return route.fulfill({json:{items:[{
    id:'order-1',purchaseNo:'PO-1',sku:'SKU-1',status:'published',productionState:'normal',pendingCount:1,
    effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',unit:'件',
   }],total:1,page:1,pageSize:20}});
   if(path==='/api/orders/summary')return route.fulfill({json:{metrics:{total:1,pendingShip:1,replies:1},attention:[],supplierNames:[]}});
   return route.fulfill({json:{total:0,items:[]}});
  });
  await page.goto('/orders');
  const rowTrigger=page.getByRole('button',{name:'打开PO-1的菜单'});
  await rowTrigger.tap();
  const menu=page.getByRole('menu',{name:'PO-1的菜单'});
  await expect(menu).toBeInViewport({ratio:1});
  await expect(menu.getByRole('menuitem',{name:'登记发货'})).toHaveAttribute('href','/orders/order-1#order-shipments');
  await expect(menu.getByRole('menuitem',{name:'处理协商'})).toHaveAttribute('href','/orders/order-1#supplier-replies');
  await expect(menu.getByRole('menuitem',{name:/下发订单|新建采购订单|上传回填采购单号/})).toHaveCount(0);
  await page.screenshot({path:testInfo.outputPath('supplier-context-menu-320.png')});
  await menu.getByRole('menuitem',{name:'登记发货'}).tap();
  await expect(page).toHaveURL(/\/orders\/order-1#order-shipments$/);
  await expect(menu).toHaveCount(0);
 });
});
