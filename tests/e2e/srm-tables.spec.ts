import {test,expect} from './e2e-test';

const buyer={id:'buyer-1',name:'测试采购',username:'buyer-1',role:'buyer',supplierId:null,mustChangePassword:false,avatarUrl:null};
const supplierUser={id:'sup-u-1',name:'军盛文员',username:'junsheng-01',role:'supplier',supplierId:'sup-1',mustChangePassword:false,avatarUrl:null};

test.beforeEach(async({page})=>{
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));
 await page.route('**/api/shipment-exceptions?status=pending&pageSize=1',route=>route.fulfill({json:{pendingCount:0,items:[],total:0}}));
});

test('500 条采购订单滚动时按视口绘制并保留整页选择范围',async({page},info)=>{
 test.setTimeout(60_000);
 await page.setViewportSize({width:1697,height:956});
 const orders=Array.from({length:500},(_,index)=>({id:`large-${index}`,purchaseNo:`PO-${index}`,sku:`SKU-${index}`,orderSource:'manual',category:'银',status:'review',productionState:'normal',requirements:'使用确认样并核对尺寸',supplierName:'测试供应商',unit:'件',effectiveQuantity:'5',shippedQuantity:'0',remainingQuantity:'5'}));
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:500,review:500},attention:[],supplierNames:[]}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:orders,total:500,totalGroups:500,page:1,pageSize:500}}));
 await page.goto('/orders?pageSize=500');
 const table=page.locator('.order-table');
 const scroller=page.locator('[data-order-table-scroll]');
 const header=table.locator('thead tr');
 await expect(table).toHaveAttribute('aria-rowcount','501');
 expect(await table.locator('tbody tr.order-row').count()).toBeLessThan(50);
 await table.getByRole('checkbox',{name:'选择本页采购订单',exact:true}).check();
 await expect(page.locator('.selection-status')).toHaveCount(0);
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await expect(page.locator('[data-workbench-selection-summary]')).toContainText('已选择 500 笔');
 await page.keyboard.press('Escape');
 const tableBox=(await scroller.boundingBox())!;
 await page.mouse.move(tableBox.x+420,tableBox.y+200);
 const rowHeight=await table.locator('tbody tr.order-row').first().evaluate(row=>row.getBoundingClientRect().height);
 await page.mouse.wheel(0,rowHeight*100);
 await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBeGreaterThan(rowHeight*98);
 await expect(table.getByRole('checkbox',{name:'选择采购订单 PO-100',exact:true})).toBeChecked();
 await expect.poll(()=>header.evaluate(element=>Math.round(element.getBoundingClientRect().top))).toBe(56);
 await page.screenshot({path:info.outputPath('整页滚动-500条.png')});
 await page.evaluate(()=>window.scrollTo(0,0));
 await page.getByRole('button',{name:'显示设置',exact:true}).click();
 await page.getByRole('button',{name:'列表',exact:true}).click();
 await page.keyboard.press('Escape');
 const listBox=(await scroller.boundingBox())!;
 await page.mouse.move(listBox.x+420,listBox.y+180);
 await page.mouse.wheel(310,40_000);
 await expect(table.getByRole('checkbox',{name:'选择采购订单 PO-499',exact:true})).toBeChecked();
 await expect.poll(()=>scroller.evaluate(element=>element.scrollLeft)).toBeGreaterThan(0);
 expect(await table.locator('tbody tr.order-row').count()).toBeLessThan(50);
 await expect(page.getByRole('navigation',{name:'订单分页'})).toBeInViewport({ratio:1});
 await table.getByRole('checkbox',{name:'选择采购订单 PO-499',exact:true}).click({button:'right'});
 await expect(page.getByRole('menu',{name:'PO-499 · SKU-499的菜单'})).toBeVisible();
 await page.keyboard.press('Escape');
 const lastNumber=table.locator('td[data-row-id="large-499"][data-column-id="number"]');
 await lastNumber.click({position:{x:6,y:10}});
 await page.keyboard.press('Shift+ArrowUp');
 await expect(table.locator('td[data-row-id="large-498"][data-column-id="number"]')).toBeFocused();
 await expect(lastNumber).toHaveAttribute('data-range-selected','true');
});

test('采购订单表格展示全部核心列、支持筛选排序搜索与字段配置、支持可选字段导出',async({page},testInfo)=>{
 test.setTimeout(60000);
 let exportUrl='';
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-03'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:1,review:0,pendingShip:1,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['军盛饰品'],filterOptions:{materials:['S925银'],styles:['戒指'],units:['件'],followers:[{name:'跟单甲',avatarUrl:null}]}}}));
 await page.route('**/api/suppliers',route=>route.fulfill({json:[
  {id:'sup-1',source_id:'SUP-00001',name:'军盛饰品',buyer_id:'buyer-1',buyer_name:'测试采购',buyer_valid:true,contact_name:'张三',phone:'138',lead_days:15,active:true}
 ]}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{
  items:[{
   id:'o1',number:'PO-2026-001',purchaseNo:'PO-2026-001',orderSource:'manual',category:'银',contractType:'供应商合同-银',
   orderType:'大货',supplierName:'军盛饰品',buyerName:'测试采购',purchaseDate:'2026-11-30',dueDate:'2026-12-15',
   sku:'S925-RING-01',productImageStatus:'来源待补',finalConfirmImageStatus:'图片待更新',requirements:'激光刻字',effectiveQuantity:'100',shippedQuantity:'20',remainingQuantity:'80',
   unit:'件',material:'S925银',style:'戒指',specification:'',quality:'',silverPrice:'7.2',stoneWeight:'0.5',
   singleSilverWeight:'2.5',totalSilverWeight:'250',laborFee:'10',versionFee:'80',totalAmount:'1080',
   follower:'跟单甲',notes:'急单',status:'published',productionState:'normal',pendingCount:0,updatedAt:'2026-11-30T02:00:00.000Z'
  }],total:1,page:1,pageSize:20
 }}));
 await page.route('**/api/orders/export**',route=>{
  exportUrl=route.request().url();
  return route.fulfill({
   status:200,
   headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':"attachment; filename*=UTF-8''orders.xlsx"},
   body:Buffer.from('PK mock xlsx')
  });
 });

 await page.goto('/orders');
 await page.getByRole('button',{name:'收起侧栏'}).click();
 await expect(page.locator('.app-shell')).toHaveClass(/nav-collapsed/);
 await expect(page.getByRole('button',{name:'展开侧栏'})).toHaveAttribute('aria-expanded','false');
 await page.reload();
 await expect(page.locator('.app-shell')).toHaveClass(/nav-collapsed/);
 await expect(page.getByRole('button',{name:'显示设置'})).toBeVisible();
 // Verify full table columns render
 for(const header of ['采购单号','品类','订单类型','供应商','采购日期','最晚交期','SKU','产品图片','生产要求','最终确认图片','采购数量','采购单位','材质','款式','银价','石头重量','单个银重','总银重','工费','版费','合计','跟单员','供应商备注']){
  await expect(page.getByRole('columnheader',{name:header,exact:true})).toBeVisible();
 }
 await expect(page.locator('.order-table tbody tr')).toHaveCount(1);
 await expect(page.locator('.order-table tbody')).toContainText('1080');
 await expect(page.locator('.order-table tbody')).toContainText('来源待补');
 await expect(page.locator('.order-table tbody')).toContainText('图片待更新');
 await page.screenshot({path:testInfo.outputPath('order-workbench.png')});
 await expect(page.getByRole('button',{name:'全部 1'})).toBeVisible();
 await expect(page.getByRole('columnheader',{name:'#'})).toBeVisible();
 await expect(page.getByRole('checkbox',{name:'选择本页采购订单'})).toBeVisible();
 await expect(page.locator('.order-row .col-sticky-left a')).toHaveCount(0);
 await expect(page.locator('.order-action-cell')).toHaveCount(0);
 const firstNumber=page.locator('tbody [data-column-id="number"]').first();
 await firstNumber.focus();
 await firstNumber.press('Shift+F10');
 await expect(page.getByRole('menuitem',{name:'定位采购订单'})).toHaveCount(0);
 await expect(page.getByRole('menuitem',{name:'新建采购订单'})).toHaveCount(0);
 await page.keyboard.press('Escape');
 await expect(firstNumber).toBeFocused();
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await expect(page.getByRole('menuitem',{name:'新建采购订单'})).toBeVisible();
 await page.keyboard.press('Escape');

 // Search scope selection syncs with URL via custom workbench popover
 const scopeTrigger=page.getByRole('combobox',{name:'搜索范围'});
 await scopeTrigger.click();
 const scopeListbox=page.getByRole('listbox',{name:'搜索范围'});
 await expect(scopeListbox).toBeVisible();
 const scopeVisual=await scopeListbox.evaluate(el=>{
  const style=getComputedStyle(el);
  return {bg:style.backgroundColor,shadow:style.boxShadow};
 });
 expect(scopeVisual.bg).toBe('rgb(255, 255, 255)');
 expect(scopeVisual.shadow).not.toBe('none');
 await page.keyboard.press('Escape');
 await expect(scopeListbox).toBeHidden();
 await expect(scopeTrigger).toBeFocused();
 await scopeTrigger.click();
 await page.getByRole('listbox',{name:'搜索范围'}).getByRole('option',{name:'SKU',exact:true}).click();
 await expect(scopeTrigger).toContainText('SKU');
 await page.getByRole('searchbox',{name:'搜索订单'}).fill('S925');
 await expect.poll(()=>new URL(page.url()).searchParams.get('searchScope')).toBe('sku');
 await expect.poll(()=>new URL(page.url()).searchParams.get('q')).toBe('S925');
 await page.getByRole('button',{name:'清空搜索'}).click();
 await scopeTrigger.click();
 await page.getByRole('listbox',{name:'搜索范围'}).getByRole('option',{name:'全部',exact:true}).click();
 await expect(scopeTrigger).toContainText('全部');

 // AIBJ filter & sort popovers
 await page.getByRole('button',{name:'筛选',exact:true}).click();
 const filterPanel=page.getByRole('dialog',{name:'筛选',exact:true});
 await expect(filterPanel).toBeVisible();
 await filterPanel.getByRole('button',{name:'添加条件'}).click();
 await filterPanel.getByRole('combobox',{name:'第 1 条筛选字段'}).click();
 await page.getByRole('listbox',{name:'第 1 条筛选字段'}).getByRole('option',{name:'供应商',exact:true}).click();
 await filterPanel.getByRole('combobox',{name:'按供应商筛选'}).click();
 await page.getByRole('listbox',{name:'按供应商筛选'}).getByRole('option',{name:'军盛饰品',exact:true}).click();
 await expect.poll(()=>new URL(page.url()).searchParams.get('filters')??'').toContain('"field":"supplier"');
 await page.keyboard.press('Escape');
 await filterPanel.getByRole('button',{name:'清除',exact:true}).click();
 await expect.poll(()=>new URL(page.url()).searchParams.get('filters')).toBeNull();
 await page.getByRole('button',{name:'筛选',exact:true}).click();

 await page.getByRole('button',{name:'排序',exact:true}).click();
 const sortPanel=page.getByRole('dialog',{name:'排序',exact:true});
 await sortPanel.getByRole('button',{name:'添加排序'}).click();
 await sortPanel.getByRole('combobox',{name:'第 1 项排序字段'}).click();
 await page.getByRole('listbox',{name:'第 1 项排序字段'}).getByRole('option',{name:'最晚交期',exact:true}).click();
 await expect.poll(()=>new URL(page.url()).searchParams.get('sort')).toBe('due');
 await page.getByRole('button',{name:'排序',exact:true}).click();

 await page.getByRole('button',{name:'字段配置'}).click();
 const orderFields=page.getByRole('dialog',{name:'字段配置'});
 const fieldSearch=orderFields.getByRole('searchbox',{name:'搜索字段'});
 await fieldSearch.fill('SKU');
 await expect(orderFields.getByRole('list',{name:'字段排列顺序'}).locator('li')).toHaveCount(1);
 await fieldSearch.clear();
 const imageGrip=orderFields.getByRole('button',{name:'拖动产品图片排序'}),skuGrip=orderFields.getByRole('button',{name:'拖动SKU排序'});
 await imageGrip.evaluate(grip=>grip.scrollIntoView({block:'center'}));
 await expect(imageGrip).toBeInViewport({ratio:1});
 const fieldViewport=(await orderFields.getByRole('list',{name:'字段排列顺序'}).boundingBox())!;
 const imageBox=(await imageGrip.boundingBox())!;
 await page.mouse.move(imageBox.x+imageBox.width/2,imageBox.y+imageBox.height/2);
 await page.mouse.down();
 await page.mouse.move(imageBox.x+imageBox.width/2,fieldViewport.y+10,{steps:8});
 await expect(skuGrip).toBeInViewport({ratio:1});
 await expect.poll(()=>orderFields.locator('.workbench-field-list').evaluate(list=>list.scrollTop)).toBe(0);
 const skuBox=(await skuGrip.boundingBox())!;
 await page.mouse.move(skuBox.x+skuBox.width/2,skuBox.y+skuBox.height/4,{steps:8});await page.mouse.up();
 const fieldOrder=orderFields.getByRole('list',{name:'字段排列顺序'}).locator('li');
 const reorderedFields=await fieldOrder.evaluateAll(items=>items.map(item=>item.getAttribute('data-column-id')));
 expect(reorderedFields.indexOf('productImage')).toBeLessThan(reorderedFields.indexOf('sku'));
 await orderFields.getByRole('button',{name:'隐藏品类'}).click();
 await page.getByRole('button',{name:'字段配置'}).click();
 await expect(page.locator('.order-table tbody tr')).toHaveCount(1);
 await expect(page.getByRole('columnheader',{name:'品类',exact:true})).toHaveCount(0);
 let headers=(await page.locator('.order-table thead th').allTextContents()).map(value=>value.trim());
 expect(headers.indexOf('供应商')).toBeLessThan(headers.indexOf('订单类型'));
 expect(headers.indexOf('产品图片')).toBeLessThan(headers.indexOf('SKU'));
 const resizeHandle=page.getByRole('separator',{name:'调整SKU列宽'});
 const initialWidth=Number(await resizeHandle.getAttribute('aria-valuenow'));
 await resizeHandle.focus();await page.keyboard.press('ArrowRight');
 await expect(resizeHandle).toHaveAttribute('aria-valuenow',String(initialWidth+10));
 await page.keyboard.press('Shift+ArrowRight');
 await expect(resizeHandle).toHaveAttribute('aria-valuenow',String(initialWidth+60));
 await resizeHandle.dblclick();
 await expect(resizeHandle).toHaveAttribute('aria-valuenow','160');
 const resizeBox=(await resizeHandle.boundingBox())!;
 await page.mouse.move(resizeBox.x+resizeBox.width/2,resizeBox.y+resizeBox.height/2);
 await page.mouse.down();await page.mouse.move(resizeBox.x+resizeBox.width/2+44,resizeBox.y+resizeBox.height/2,{steps:5});await page.mouse.up();
 await expect(resizeHandle).toHaveAttribute('aria-valuenow','204');
 await page.reload();
 await expect(page.locator('.order-table tbody tr')).toHaveCount(1);
 await expect(page.getByRole('columnheader',{name:'品类',exact:true})).toHaveCount(0);
 headers=(await page.locator('.order-table thead th').allTextContents()).map(value=>value.trim());
 expect(headers.indexOf('供应商')).toBeLessThan(headers.indexOf('订单类型'));
 expect(headers.indexOf('产品图片')).toBeLessThan(headers.indexOf('SKU'));
 await expect(page.getByRole('separator',{name:'调整SKU列宽'})).toHaveAttribute('aria-valuenow','204');
 const headerFilter=page.getByRole('button',{name:'打开供应商筛选'});
 await headerFilter.focus();
 await expect(headerFilter).toBeVisible();
 await headerFilter.click();
 await expect(page.getByRole('dialog',{name:'供应商筛选'})).toBeVisible();
 await page.getByRole('button',{name:'打开供应商筛选'}).click();
 const rowHeight=page.getByRole('separator',{name:'调整PO-2026-001行高'});
 await expect(rowHeight).toHaveAttribute('aria-valuenow','56');
 await page.getByRole('button',{name:'显示设置',exact:true}).click();
 await page.getByRole('button',{name:'标准',exact:true}).click();
 await page.keyboard.press('Escape');
 await expect(rowHeight).toHaveAttribute('aria-valuenow','80');
 await rowHeight.focus();await page.keyboard.press('ArrowDown');
 await expect(rowHeight).toHaveAttribute('aria-valuenow','88');
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('srm-order-row-heights:buyer:buyer-1')??'{}').o1===88);
 await page.reload();
 await expect(page.getByRole('separator',{name:'调整PO-2026-001行高'})).toHaveAttribute('aria-valuenow','88');

 // Verify no document-level horizontal overflow on narrow & desktop viewports
 for(const width of [320,768,1440]){
  await page.setViewportSize({width,height:900});
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth);
  expect(overflow,`视口 ${width} 存在页面级横向溢出`).toBe(false);
 }
 await page.setViewportSize({width:1440,height:900});

 // One export entry chooses the selected rows when present, otherwise current filters.
 await expect(page.getByRole('button',{name:/批量导出|自定义导出/})).toHaveCount(0);
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'导出 Excel',exact:true}).click();
 const exportDialog=page.getByRole('dialog',{name:'导出采购订单'});
 await expect(exportDialog.getByText(/共 1 笔订单/)).toBeVisible();
 await exportDialog.getByRole('button',{name:'清空'}).click();
 await exportDialog.getByLabel('采购单号').check();
 await exportDialog.getByLabel('品类').check();
 await exportDialog.getByRole('button',{name:'确认导出 Excel'}).click();
 await expect(exportDialog).toHaveCount(0);
 expect(new URL(exportUrl).searchParams.get('fields')).toBe('number,category');
 await page.getByRole('checkbox',{name:'选择采购订单 PO-2026-001'}).check();
 const batchDownload=page.waitForEvent('download');
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'导出 Excel（1）'}).click();
 const selectedExportDialog=page.getByRole('dialog',{name:'导出采购订单'});
 await expect(selectedExportDialog.getByText('仅导出已选的 1 笔订单')).toBeVisible();
 await selectedExportDialog.getByRole('button',{name:'确认导出 Excel'}).click();
 expect((await batchDownload).suggestedFilename()).toBe('orders.xlsx');
 expect(new URL(exportUrl).searchParams.get('ids')).toBe('o1');
});

test('供应商从发货记录进入发货工作台，按采购单号与 SKU 选款并保留手填重量',async({page})=>{
 let submittedBody:any=null;
 await page.route('**/api/auth/me',route=>route.fulfill({json:supplierUser}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-11-30'}}));
 await page.route('**/api/shipments?**',route=>route.fulfill({json:{
  items:[{
   id:'s1',shipmentNo:'SH-20261130-0001',orderId:'o1',orderNumber:'PO-OPEN-1',sku:'SKU-A1',unit:'件',
   supplierName:'军盛饰品',buyerName:'测试采购',quantity:'20',shippedOn:'2026-11-30',note:'顺丰发出',
   singleSilverWeight:'2.1',totalSilverWeight:'42',stoneWeight:'0.3',productImageUrl:null,
   actorName:'军盛文员',createdAt:'2026-11-30T03:00:00.000Z',batchNo:1,orderEffectiveQuantity:'100',orderShippedQuantity:'20'
  }],total:1,page:1,pageSize:20
 }}));
 await page.route('**/api/shipments/open-orders?includeCompleted=1',route=>route.fulfill({json:{
  supplierId:'sup-1',supplierName:'军盛饰品',
  orders:[
   {id:'o1',number:'PO-OPEN-1',sku:'SKU-A1',supplierName:'军盛饰品',unit:'件',effectiveQuantity:'100',shippedQuantity:'20',remainingQuantity:'80',singleSilverWeight:'2.1',stoneWeight:'0.3',productImageUrl:null}
  ]
 }}));
 await page.route('**/api/shipment-workbench/draft',route=>route.fulfill({json:{draft:null}}));
 await page.route('**/api/shipment-workbench/commit',route=>{
  submittedBody=route.request().postDataJSON();
  return route.fulfill({json:{totalItems:1,totalQuantity:'25',batches:[{batchId:'s2',shipmentNo:'SH-20261130-0002',supplierName:'军盛饰品',shippedOn:submittedBody.shippedOn,itemCount:1,totalQuantity:'25'}]}});
 });

 await page.goto('/shipments');
 for(const header of ['出货单号','供应商','采购单号','SKU','产品图片','采购数量','本单出货数量','单个银重','总银重','石头重量']){
  await expect(page.getByRole('columnheader',{name:header,exact:true})).toBeVisible();
 }
 await expect(page.locator('.shipment-table tbody')).toContainText('SH-20261130-0001');

 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await expect(page.getByRole('menuitem',{name:'导出 Excel'})).toBeVisible();
 await expect(page.getByRole('menuitem',{name:'新建出货单'})).toHaveCount(0);
 await page.keyboard.press('Escape');
 await page.getByRole('link',{name:'发货工作台'}).click();
 const trigger=page.getByRole('button',{name:'第 1 行选择采购单号与 SKU'});
 await trigger.click();
 const dialog=page.getByRole('dialog',{name:'选择采购单号与 SKU'});
 await dialog.getByRole('button',{name:/PO-OPEN-1/}).click();
 await dialog.getByRole('checkbox',{name:'选择 SKU-A1',exact:true}).check();
 await expect(dialog.getByRole('region',{name:'当前采购单 SKU'})).toContainText('未发 80 件');
 await dialog.getByRole('button',{name:'确认选择'}).click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await expect(trigger).toContainText('SKU-A1');
 for(const label of ['单个银重','总银重','石头重量'])await expect(page.getByLabel(`第 1 行${label}`)).toHaveValue('');
 await page.getByLabel('第 1 行本单出货数量').fill('25');
 await page.getByLabel('第 1 行预计下次发货日期',{exact:true}).fill('2099-12-25');
 await page.getByLabel('第 1 行单个银重').fill('2.2');
 await page.getByLabel('第 1 行总银重').fill('54');
 await page.getByLabel('第 1 行石头重量').fill('0.5');
 await page.getByRole('button',{name:'核对发货明细'}).click();
 await page.getByRole('button',{name:'确认发货',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'发货已正式写入发货记录'})).toContainText('SH-20261130-0002');
 expect(submittedBody?.items).toEqual([expect.objectContaining({orderId:'o1',quantity:'25',singleSilverWeight:'2.2',totalSilverWeight:'54',stoneWeight:'0.5'})]);
});

test('发货列表支持字段设置、按供应商和日期筛选及排序',async({page})=>{
 const requests:string[]=[];
 let exportUrl='';
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-11-30'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{review:0,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['军盛饰品','另一供应商']}}));
 await page.route('**/api/shipments?**',route=>{
  requests.push(route.request().url());
  return route.fulfill({json:{items:[{
   id:'s1',shipmentNo:'SH-20261130-0001',orderId:'o1',orderNumber:'PO-1',sku:'SKU-1',unit:'件',
   supplierName:'另一供应商',buyerName:'测试采购',quantity:'5',shippedOn:'2026-11-30',note:'',
   singleSilverWeight:'2',totalSilverWeight:'10',stoneWeight:'0.2',productImageUrl:null,
   actorName:'供应商文员',createdAt:'2026-11-30T03:00:00.000Z',batchNo:1,orderEffectiveQuantity:'20',orderShippedQuantity:'5'
  }],total:1,page:1,pageSize:20}});
 });
 await page.route('**/api/shipments/export**',route=>{
  exportUrl=route.request().url();
  return route.fulfill({status:200,headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':"attachment; filename*=UTF-8''shipments.xlsx"},body:Buffer.from('PK mock xlsx')});
 });

 await page.goto('/shipments');
 for(const header of ['出货单号','供应商','采购单号','SKU','产品图片','采购数量','本单出货数量','单个银重','总银重','石头重量','发货日期','登记人','补充说明']){
  await expect(page.getByRole('columnheader',{name:header,exact:true})).toBeVisible();
 }
 await page.getByRole('button',{name:'筛选',exact:true}).click();
 const filterPanel=page.getByRole('dialog',{name:'筛选',exact:true});
 await filterPanel.getByRole('button',{name:'添加条件'}).click();
 await filterPanel.getByLabel('发货日期开始日期').fill('2026-11-01');
 await filterPanel.getByLabel('发货日期结束日期').fill('2026-11-30');
 await filterPanel.getByRole('button',{name:'添加条件'}).click();
 await filterPanel.getByRole('combobox',{name:'按供应商筛选'}).click();
 await page.getByRole('listbox',{name:'按供应商筛选'}).getByRole('option',{name:'另一供应商'}).click();
 const matchingRequest=page.waitForRequest(request=>{
  const url=new URL(request.url());
  return url.pathname==='/api/shipments'&&url.searchParams.get('supplier')==='另一供应商'&&url.searchParams.get('shippedFrom')==='2026-11-01'&&url.searchParams.get('shippedTo')==='2026-11-30'&&url.searchParams.get('sort')==='shipped_asc';
 });
 await page.keyboard.press('Escape');
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'排序',exact:true}).click();
 const sortPanel=page.getByRole('dialog',{name:'排序',exact:true});
 await sortPanel.getByRole('button',{name:'添加排序'}).click();
 await sortPanel.getByRole('button',{name:'升序（从早到晚）'}).click();
 const request=await matchingRequest;
 expect(new URL(request.url()).searchParams.get('page')).toBe('1');
 expect(requests.some(value=>new URL(value).searchParams.get('supplier')==='另一供应商')).toBe(true);
 await page.keyboard.press('Escape');
 const downloadPromise=page.waitForEvent('download');
 await expect(page.locator('.order-toolbar .list-actions')).toHaveCount(0);
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'导出 Excel'}).click();
 const downloadDialog=page.getByRole('dialog',{name:'导出出货单'});
 await expect(downloadDialog.getByText('当前筛选共 1 条发货明细')).toBeVisible();
 await downloadDialog.getByRole('button',{name:'确认导出 Excel'}).click();
 expect((await downloadPromise).suggestedFilename()).toBe('shipments.xlsx');
 const exported=new URL(exportUrl).searchParams;
 expect(exported.get('supplier')).toBe('另一供应商');
 expect(exported.get('shippedFrom')).toBe('2026-11-01');
 expect(exported.get('shippedTo')).toBe('2026-11-30');
 expect(exported.get('sort')).toBe('shipped_asc');

 await page.getByRole('button',{name:'字段配置'}).click();
 const shipmentFields=page.getByRole('dialog',{name:'字段配置'});
 await shipmentFields.getByRole('button',{name:'隐藏登记人'}).click();
 await page.keyboard.press('Escape');
 await expect(page.getByRole('columnheader',{name:'登记人',exact:true})).toHaveCount(0);
 await page.reload();
 await expect(page.getByRole('columnheader',{name:'登记人',exact:true})).toHaveCount(0);
 await expect(page.locator('.shipment-table tbody tr')).toHaveCount(1);
 for(const width of [320,768,1440]){
  await page.setViewportSize({width,height:900});
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth);
  expect(overflow,`视口 ${width} 存在页面级横向溢出`).toBe(false);
 }
});

test('采购表格支持单元格交叉定位、矩形范围复制与安全多格粘贴',async({page})=>{
 const patches:Array<{id:string;body:any}>=[];
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-11-30'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:2,review:2,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['军盛饰品']}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:[
  {id:'paste-1',number:'PO-1',purchaseNo:'PO-1',orderSource:'manual',category:'银',orderType:'大货',supplierName:'军盛饰品',buyerName:'测试采购',sku:'SKU-1',unit:'件',material:'银',style:'戒指',requirements:'',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',status:'review',productionState:'normal',updatedAt:'2026-11-30T02:00:00.000Z'},
  {id:'paste-2',number:'PO-2',purchaseNo:'PO-2',orderSource:'manual',category:'非银',orderType:'样品',supplierName:'军盛饰品',buyerName:'测试采购',sku:'SKU-2',unit:'件',material:'银',style:'耳钉',requirements:'',effectiveQuantity:'5',shippedQuantity:'0',remainingQuantity:'5',status:'review',productionState:'normal',updatedAt:'2026-11-30T02:00:00.000Z'}
 ],total:2,page:1,pageSize:20}}));
 await page.route('**/api/orders/paste-*',async route=>{
  if(route.request().method()==='PATCH'){
   patches.push({id:new URL(route.request().url()).pathname.split('/').at(-1)!,body:route.request().postDataJSON()});
   await route.fulfill({json:{ok:true}});return;
  }
  await route.continue();
 });
 await page.goto('/orders');
 const first=page.locator('td[data-row-id="paste-1"][data-column-id="category"]');
 const second=page.locator('td[data-row-id="paste-2"][data-column-id="orderType"]');
 await first.dragTo(second,{steps:6});
 const dragSelection=page.locator('td[data-range-selected="true"]');
 await expect.poll(async()=>JSON.stringify(await dragSelection.evaluateAll(cells=>cells.map(cell=>[cell.getAttribute('data-row-id'),cell.getAttribute('data-column-id')])))).toContain('paste-2');
 expect(await dragSelection.evaluateAll(cells=>cells.map(cell=>[cell.getAttribute('data-row-id'),cell.getAttribute('data-column-id')]))).toEqual([['paste-1','category'],['paste-1','orderType'],['paste-2','category'],['paste-2','orderType']]);
 await expect(second).toHaveAttribute('data-active-cell','true');
 await expect(page.locator('td[data-row-id="paste-2"][data-column-id="sku"]')).toHaveCSS('background-color','rgb(234, 246, 238)');
 await expect(page.getByRole('listbox')).toHaveCount(0);
 const copied=await page.locator('.order-table').evaluate(table=>{
  const data=new DataTransfer();table.dispatchEvent(new ClipboardEvent('copy',{clipboardData:data,bubbles:true,cancelable:true}));return data.getData('text/plain');
 });
 expect(copied).toBe('银\t大货\n非银\t样品');
 await first.focus();
 await page.locator('.order-table').evaluate(table=>{
  const data=new DataTransfer();data.setData('text/plain','金货\t样品\n银\t大货');table.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
 });
 const preview=page.getByRole('dialog',{name:'粘贴采购订单资料'});
 await expect(preview).toContainText('2 笔');
 await preview.getByRole('button',{name:'确认粘贴'}).click();
 await expect(page.getByRole('dialog',{name:'粘贴结果'})).toContainText('已保存 2 笔订单');
 await page.getByRole('dialog',{name:'粘贴结果'}).getByRole('button',{name:'完成'}).click();
 await first.getByRole('button',{name:/编辑品类/}).click();
 await expect(page.getByRole('listbox',{name:'编辑品类'})).toBeVisible();
 await page.getByRole('option',{name:'非银'}).click();
 await expect.poll(()=>patches.length).toBe(3);
 expect(patches).toEqual([
  {id:'paste-1',body:{category:'金货',orderType:'样品'}},
  {id:'paste-2',body:{category:'银',orderType:'大货'}},
  {id:'paste-1',body:{category:'非银'}}
 ]);
 const frozen=page.locator('td[data-row-id="paste-1"][data-column-id="number"]');
 await page.locator('.table-scroll').evaluate(scroller=>{scroller.scrollLeft=80;});
 const frozenLeft=(await frozen.boundingBox())!.x;
 await page.locator('.table-scroll').evaluate(scroller=>{scroller.scrollLeft=200;});
 expect((await frozen.boundingBox())!.x).toBeCloseTo(frozenLeft,0);
 await page.locator('td[data-row-id="paste-1"][data-column-id="sku"]').dragTo(page.locator('td[data-row-id="paste-2"][data-column-id="requirements"]'),{steps:6});
 const columns=await page.locator('td[data-row-id="paste-1"][data-column-id]').evaluateAll(cells=>cells.map(cell=>cell.getAttribute('data-column-id')));
 const range=columns.slice(columns.indexOf('sku'),columns.indexOf('requirements')+1);
 expect(range[0]).toBe('sku');
 expect(range.at(-1)).toBe('requirements');
 expect(await dragSelection.evaluateAll(cells=>cells.map(cell=>[cell.getAttribute('data-row-id'),cell.getAttribute('data-column-id')]))).toEqual(['paste-1','paste-2'].flatMap(row=>range.map(column=>[row,column])));
 await expect(page.locator('td[data-row-id="paste-2"][data-column-id="requirements"]')).toHaveAttribute('data-active-cell','true');
});

test('采购表格支持编辑即输入、单元格拖拽下拉填充及Ctrl+D',async({page})=>{
 await page.setViewportSize({width:1440,height:960});
 const patches:Array<{id:string;body:any}>=[];
 let failOrder='';
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-11-30'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:4,review:3,pendingShip:1,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['军盛饰品']}}));
 const orders=[
  {id:'fill-1',number:'PO-FILL-1',purchaseNo:'PO-FILL-1',orderSource:'manual',category:'银',orderType:'大货',supplierName:'军盛饰品',buyerName:'测试采购',sku:'SKU-1',unit:'件',material:'银',style:'戒指',requirements:'',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',status:'review',productionState:'normal',updatedAt:'2026-11-30T02:00:00.000Z'},
  {id:'fill-2',number:'PO-FILL-2',purchaseNo:'PO-FILL-2',orderSource:'manual',category:'非银',orderType:'样品',supplierName:'军盛饰品',buyerName:'测试采购',sku:'SKU-2',unit:'件',material:'银',style:'耳钉',requirements:'',effectiveQuantity:'5',shippedQuantity:'0',remainingQuantity:'5',status:'review',productionState:'normal',updatedAt:'2026-11-30T02:00:00.000Z'},
  {id:'fill-3',number:'SYS-3',purchaseNo:null,orderSource:'aibj',category:'金货',orderType:'样品',supplierName:'军盛饰品',buyerName:'测试采购',sku:'SKU-AIBJ-3',unit:'件',effectiveQuantity:'5',shippedQuantity:'0',remainingQuantity:'5',status:'review',productionState:'normal',updatedAt:'2026-11-30T02:00:00.000Z'},
  {id:'fill-4',number:'PO-FILL-4',purchaseNo:'PO-FILL-4',orderSource:'manual',category:'银',orderType:'大货',supplierName:'军盛饰品',buyerName:'测试采购',sku:'SKU-4',unit:'件',effectiveQuantity:'5',shippedQuantity:'0',remainingQuantity:'5',status:'published',productionState:'normal',updatedAt:'2026-11-30T02:00:00.000Z'}
 ];
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:orders,total:4,page:1,pageSize:20}}));
 await page.route('**/api/orders/purchase-number/fill',route=>route.fulfill({status:409,json:{message:'采购单号 PO-FILL-1 已存在，不能重复填充'}}));
 await page.route('**/api/orders/fill-*',async route=>{
  if(route.request().method()==='PATCH'){
   const id=new URL(route.request().url()).pathname.split('/').at(-1)!;
   patches.push({id,body:route.request().postDataJSON()});
   if(id===failOrder){failOrder='';await route.fulfill({status:503,json:{message:'暂时无法保存'}});return;}
   Object.assign(orders.find(order=>order.id===id)!,route.request().postDataJSON());
   await route.fulfill({json:{ok:true}});return;
  }
  await route.continue();
 });
 await page.goto('/orders');
 const categorySource=page.locator('td[data-row-id="fill-1"][data-column-id="category"]');
 const categoryTarget=page.locator('td[data-row-id="fill-3"][data-column-id="category"]');
 const lockedCell=page.locator('td[data-row-id="fill-4"][data-column-id="category"]');
 const sourceNumber=page.locator('td[data-row-id="fill-3"][data-column-id="number"]');
 const sourceBatch=page.locator('td[data-row-id="fill-3"][data-column-id="sourceBatchNo"]');
 const sourceRow=page.locator('tr').filter({has:sourceNumber});
 await expect(page.getByRole('columnheader',{name:'品类',exact:true})).toHaveCSS('background-color','rgb(221, 243, 235)');
 await expect(page.getByRole('columnheader',{name:'采购批次号',exact:true})).toHaveCSS('background-color','rgb(237, 240, 243)');
 await expect(categorySource).toHaveCSS('background-color','rgb(255, 255, 255)');
 await expect(categoryTarget).toHaveCSS('background-color','rgb(246, 248, 249)');
 await expect(lockedCell).toHaveCSS('background-color','rgb(246, 248, 249)');
 await expect(sourceNumber).toHaveCSS('background-color','rgb(255, 255, 255)');
 await expect(sourceBatch).toHaveCSS('background-color','rgb(246, 248, 249)');
 await categoryTarget.hover();
 await expect(categoryTarget).toHaveCSS('background-color','rgb(232, 238, 240)');
 await categoryTarget.click();
 await expect(categoryTarget).toHaveCSS('background-color','rgb(213, 234, 220)');
 await expect(categorySource).toHaveCSS('background-color','rgb(234, 246, 238)');
 await expect(sourceNumber).toHaveCSS('background-color','rgb(234, 246, 238)');
 await expect(sourceBatch).toHaveCSS('background-color','rgb(226, 235, 229)');
 await expect(lockedCell).toHaveCSS('background-color','rgb(226, 235, 229)');
 await expect(sourceRow).toHaveCSS('outline-style','none');
 await page.getByRole('searchbox',{name:'搜索订单'}).click();
 await expect(sourceBatch).toHaveCSS('background-color','rgb(246, 248, 249)');
 const sourceCheckbox=sourceRow.getByRole('checkbox');
 await sourceCheckbox.check();
 await page.getByRole('searchbox',{name:'搜索订单'}).hover();
 await expect(sourceNumber).toHaveCSS('background-color','rgb(240, 250, 246)');
 await expect(sourceBatch).toHaveCSS('background-color','rgb(237, 244, 241)');
 await sourceCheckbox.uncheck();
 const handle=categorySource.getByRole('button',{name:/向下填充/});
 await expect(handle).toBeAttached();
 await expect(handle).toHaveCSS('opacity','0');
 await expect(handle).toHaveCSS('pointer-events','none');
 await expect(categorySource).toHaveCSS('cursor','default');
 await categorySource.hover({position:{x:3,y:3}});
 await expect(handle).toHaveCSS('opacity','1');
 await expect(handle).toHaveCSS('pointer-events','auto');
 await expect(handle).toHaveCSS('cursor','crosshair');
 await page.mouse.move(1400,900);
 await expect(handle).toHaveCSS('opacity','0');
 await categorySource.click({position:{x:3,y:3}});
 await expect(handle).toHaveCSS('opacity','1');
 await page.mouse.move(1400,900);
 await expect(handle).toHaveCSS('opacity','1');
 await expect(page.locator('td[data-row-id="fill-1"][data-column-id="number"]').getByRole('button',{name:/向下填充/})).toBeAttached();
 await expect(categoryTarget.getByRole('button',{name:/向下填充/})).toHaveCount(0);
 const editableTarget=page.locator('td[data-row-id="fill-2"][data-column-id="category"]');
 const grab=await handle.boundingBox(),destination=await lockedCell.boundingBox();
 await page.mouse.move(grab!.x+grab!.width/2,grab!.y+grab!.height/2);
 await page.mouse.down();
 await page.mouse.move(destination!.x+destination!.width/2,destination!.y+destination!.height/2,{steps:6});
 await expect(categorySource).toHaveAttribute('data-fill-state','source');
 await expect(editableTarget).toHaveAttribute('data-fill-state','target');
 await expect(categoryTarget).toHaveAttribute('data-fill-state','blocked');
 await expect(lockedCell).toHaveAttribute('data-fill-state','blocked');
 await expect(editableTarget).toHaveCSS('background-color','rgb(229, 245, 237)');
 await expect(lockedCell).toHaveCSS('background-color','rgb(255, 242, 232)');
 expect(patches).toHaveLength(0);
 await page.mouse.up();
 await expect(editableTarget.getByRole('button',{name:'编辑品类：银'})).toBeVisible();
 await expect(page.getByRole('status').filter({hasText:'已填充 1 笔订单'})).toContainText('跳过 2 个单元格');
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'保存修改',exact:true})).toHaveCount(0);
 expect(patches).toEqual([{id:'fill-2',body:{category:'银'}}]);
 const orderType=page.locator('td[data-row-id="fill-2"][data-column-id="orderType"]');
 await orderType.focus();
 await page.keyboard.press('Control+d');
 await expect(orderType.getByRole('button',{name:'编辑订单类型：大货'})).toBeVisible();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 const skuCell=page.locator('td[data-row-id="fill-1"][data-column-id="sku"]');
 await skuCell.focus();await page.keyboard.press('F2');
 const skuInput=page.locator('td[data-row-id="fill-1"][data-column-id="sku"] input');
 await expect(skuInput).toHaveValue('SKU-1');await skuInput.fill('SKU-CANCEL');await skuInput.press('Escape');
 await expect(skuInput).toHaveCount(0);await expect(skuCell).toContainText('SKU-1');
 await skuCell.focus();await page.keyboard.press('X');
 await expect(skuInput).toHaveValue('X');await skuInput.fill('SKU-TYPED');await skuInput.press('Enter');
 await expect(page.locator('td[data-row-id="fill-2"][data-column-id="sku"] input')).toBeFocused();
 await expect.poll(()=>patches.length).toBe(3);
 expect(patches).toEqual([
  {id:'fill-2',body:{category:'银'}},
  {id:'fill-2',body:{orderType:'大货'}},
  {id:'fill-1',body:{sku:'SKU-TYPED'}}
 ]);
 await page.keyboard.press('Escape');
 const targetNumber=page.locator('td[data-row-id="fill-2"][data-column-id="number"]');
 await targetNumber.focus();await page.keyboard.press('Control+d');
 await expect(page.getByRole('status').filter({hasText:'已填充 0 笔订单'})).toContainText('1 笔未写入');
 await expect(page.getByRole('status')).toContainText('采购单号 PO-FILL-1');
 const requirements=page.locator('td[data-row-id="fill-1"][data-column-id="requirements"]');
 await requirements.focus();await page.keyboard.press('F2');
 const requirementsInput=requirements.getByRole('textbox');
 await requirementsInput.fill('第一行\n第二行');
 const requirementsTarget=page.locator('td[data-row-id="fill-2"][data-column-id="requirements"]');
 const requirementsHandle=requirements.getByRole('button',{name:/向下填充/});
 await requirementsHandle.scrollIntoViewIfNeeded();
 const editingGrab=await requirementsHandle.boundingBox(),editingDestination=await requirementsTarget.boundingBox();
 await page.mouse.move(editingGrab!.x+editingGrab!.width/2,editingGrab!.y+editingGrab!.height/2);
 await page.mouse.down();
 await page.mouse.move(editingDestination!.x+editingDestination!.width/2,editingDestination!.y+editingDestination!.height/2,{steps:6});
 await expect(requirementsTarget).toHaveAttribute('data-fill-state','target');
 await page.keyboard.press('Escape');
 await page.mouse.up();
 await expect(requirementsTarget).not.toHaveAttribute('data-fill-state','target');
 await expect(requirementsInput).toHaveValue('第一行\n第二行');
 expect(patches).toHaveLength(3);
 failOrder='fill-2';
 await requirementsHandle.dragTo(requirementsTarget,{steps:6});
 await expect(requirementsInput).toHaveCount(0);
 await expect(page.getByRole('status').filter({hasText:'1 笔未写入'})).toContainText('PO-FILL-2');
 await expect(requirementsTarget.getByRole('button',{name:'编辑生产要求：未填写'})).toBeVisible();
 await expect(requirements.getByRole('button',{name:/第一行\s+第二行/})).toBeVisible();
 await requirementsHandle.dragTo(requirementsTarget,{steps:6});
 await expect(requirementsTarget.getByRole('button',{name:/第一行\s+第二行/})).toBeVisible();
 expect(patches.slice(3)).toEqual([
  {id:'fill-1',body:{requirements:'第一行\n第二行'}},
  {id:'fill-2',body:{requirements:'第一行\n第二行'}},
  {id:'fill-2',body:{requirements:'第一行\n第二行'}}
 ]);
});

test('AIBJ订单的系统内部编号不预填为采购单号，采购员可自行填写后再保存',async({page})=>{
 let saved:any=null;
 let currentPurchaseNo:string|null=null;
 const sourceOrder={id:'aibj-no-number',number:'SYS-IMPORT-008',purchaseNo:null,orderSource:'aibj',category:'银',contractType:'供应商合同-银',orderType:'大货',supplierName:'军盛饰品',buyerName:'测试采购',sku:'SKU-008',material:'银',style:'戒指',specification:'',quality:'',requirements:'',unit:'件',dueDate:'',notes:'',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',status:'review',productionState:'normal',pendingCount:0,updatedAt:'2026-11-30T02:00:00.000Z'};
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-11-30'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:1,review:1,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['军盛饰品']}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:[{...sourceOrder,purchaseNo:currentPurchaseNo}],total:1,page:1,pageSize:20}}));
 await page.route('**/api/orders/check-number**',route=>route.fulfill({json:{available:true}}));
 await page.route('**/api/orders/aibj-no-number',async route=>{
  if(route.request().method()==='PATCH'){saved=route.request().postDataJSON();currentPurchaseNo=saved.number;return route.fulfill({json:{ok:true}});}
  return route.fulfill({json:{...sourceOrder,shipments:[],changes:[],draft:null}});
 });
 await page.goto('/orders');
 const numberCell=page.locator('td.order-number-col');
 await expect(numberCell).toHaveText('待填写');
 await expect(page.locator('.grid-table .cell-edit-trigger')).toHaveCount(1);
 await expect(page.locator('.grid-table .cell-fill-handle')).toHaveCount(0);
 await numberCell.getByRole('button',{name:/编辑采购单号/}).click();
 const gridNumber=numberCell.getByRole('textbox',{name:'编辑采购单号'});
 await expect(gridNumber).toHaveValue('');
 await gridNumber.fill('PO-GRID-008');await gridNumber.press('Enter');
 await expect.poll(()=>saved).toEqual({number:'PO-GRID-008'});
 await numberCell.getByRole('button',{name:/编辑采购单号/}).click();
 const numberInput=numberCell.getByRole('textbox',{name:'编辑采购单号'});
 await expect(numberInput).toHaveValue('PO-GRID-008');
 await numberInput.fill('PO-BUYER-008');
 await numberInput.press('Enter');
 await expect.poll(()=>saved).toEqual({number:'PO-BUYER-008'});
});

test('采购单号可从冻结列的拖柄或 Ctrl+D 填入选中的同批待核对订单',async({page})=>{
 await page.setViewportSize({width:1440,height:960});
 const batchNo='26120101';
 const orders=[
  {id:'fill-number-source',sourceBatchNo:batchNo,status:'review',purchaseNo:null},
  {id:'fill-number-first',sourceBatchNo:batchNo,status:'review',purchaseNo:null},
  {id:'fill-number-published',sourceBatchNo:batchNo,status:'published',purchaseNo:'PO-PUBLISHED'},
  {id:'fill-number-last',sourceBatchNo:batchNo,status:'review',purchaseNo:'PO-OLD'},
  {id:'fill-number-outside',sourceBatchNo:batchNo,status:'review',purchaseNo:null},
  {id:'fill-number-other',sourceBatchNo:'26120102',status:'review',purchaseNo:null},
  {id:'fill-number-legacy',sourceBatchNo:null,status:'review',purchaseNo:null}
 ].map(order=>({...order,number:order.id,sku:order.id,orderSource:'aibj',supplierId:'supplier-fill',supplierName:'测试供应商',buyerName:buyer.name,unit:'件',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',productionState:'normal',pendingCount:0}));
 const writes:{number:string;fill:{source:{id:string;previousNumber:string|null};targets:{id:string;previousNumber:string|null}[]}}[]=[];
 let rejectWrite=true;
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-01'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:7,review:6,pendingShip:1,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['测试供应商']}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:orders,total:orders.length,page:1,pageSize:20}}));
 await page.route('**/api/orders/purchase-number/fill',route=>{
  const body=route.request().postDataJSON() as (typeof writes)[number];
  writes.push(body);
  if(rejectWrite)return route.fulfill({status:409,json:{message:'采购单号已变化，请刷新后重试。'}});
  for(const {id} of [body.fill.source,...body.fill.targets])orders.find(order=>order.id===id)!.purchaseNo=body.number;
  return route.fulfill({json:{ok:true,updatedCount:body.fill.targets.length}});
 });

 await page.goto('/orders');
 await page.getByRole('button',{name:`展开采购批次 ${batchNo}（4 条子记录）`}).click();
 const cell=(suffix:string)=>page.locator(`td[data-row-id="fill-number-${suffix}"][data-column-id="number"]`);
 const source=cell('source'),target=cell('last');
 await source.getByRole('button',{name:/编辑采购单号/}).click();
 const editor=source.getByRole('textbox',{name:'编辑采购单号'});
 await expect(editor).toHaveValue('');
 await editor.fill('PO-手填-01');
 const handle=source.getByRole('button',{name:/向下填充.*采购单号/});
 await expect(handle).toHaveCSS('opacity','1');
 await expect(cell('legacy').getByRole('button',{name:/向下填充/})).toHaveCount(0);
 await expect(cell('published').getByRole('button',{name:/向下填充/})).toHaveCount(0);
 await page.locator('.table-scroll').evaluate(scroller=>{scroller.scrollLeft=280;});
 const drag=async()=>{
  await source.scrollIntoViewIfNeeded();
  const start=(await handle.boundingBox())!,end=(await target.boundingBox())!;
  await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
  await page.mouse.down();
  await page.mouse.move(end.x+end.width/2,end.y+end.height/2,{steps:8});
  await expect(target).toHaveAttribute('data-fill-state','target');
 };
 await drag();
 await expect(cell('published')).toHaveAttribute('data-fill-state','blocked');
 await expect(cell('other')).not.toHaveAttribute('data-fill-state');
 await expect(cell('legacy')).not.toHaveAttribute('data-fill-state');
 await page.keyboard.press('Escape');
 await page.mouse.up();
 await expect(editor).toHaveValue('PO-手填-01');
 expect(writes).toHaveLength(0);
 await drag();
 expect(writes).toHaveLength(0);
 await page.mouse.up();
 await expect(page.getByRole('status').filter({hasText:'2 笔未写入'})).toContainText('采购单号已变化');
 await expect(editor).toHaveValue('PO-手填-01');
 await expect(cell('first')).toContainText('待填写');
 await expect(target).toContainText('PO-OLD');
 expect(writes).toHaveLength(1);
 rejectWrite=false;
 await drag();
 await page.mouse.up();
 await expect(target).toContainText('PO-手填-01');
 await expect(cell('first')).toContainText('PO-手填-01');
 await expect(cell('outside')).toContainText('待填写');
 await expect(cell('published')).toContainText('PO-PUBLISHED');
 await expect(page.getByRole('status').filter({hasText:'已填充 2 笔订单'})).toContainText('跳过 1 个单元格');
 expect(writes[0]).toEqual({number:'PO-手填-01',fill:{source:{id:'fill-number-source',previousNumber:null},targets:[{id:'fill-number-first',previousNumber:null},{id:'fill-number-last',previousNumber:'PO-OLD'}]}});
 expect(writes[1]).toEqual(writes[0]);

 await cell('outside').focus();
 await page.keyboard.press('Control+d');
 await expect(cell('outside')).toContainText('PO-手填-01');
 expect(writes[2]?.fill.targets).toEqual([{id:'fill-number-outside',previousNumber:null}]);
});

test('无批次号订单可用采购单号拖柄填充同一供应商的待核对范围',async({page})=>{
 await page.setViewportSize({width:1440,height:960});
 const orders=[
  {id:'manual-fill-source',sourceBatchNo:null,status:'review',purchaseNo:null},
  {id:'manual-fill-target',sourceBatchNo:null,status:'review',purchaseNo:null},
  {id:'manual-fill-other-supplier',sourceBatchNo:null,status:'review',purchaseNo:null,supplierId:'another-supplier'},
  {id:'manual-fill-published',sourceBatchNo:null,status:'published',purchaseNo:'PO-PUBLISHED'}
 ].map(order=>({...order,number:order.id,sku:order.id,orderSource:'aibj',supplierId:order.supplierId??'supplier-fill',supplierName:'测试供应商',buyerName:buyer.name,unit:'件',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',productionState:'normal',pendingCount:0}));
 const writes:{number:string;fill:{source:{id:string;previousNumber:string|null};targets:{id:string;previousNumber:string|null}[]}}[]=[];
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-02'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:4,review:3,pendingShip:1,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['测试供应商']}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:orders,total:orders.length,page:1,pageSize:20}}));
 await page.route('**/api/orders/purchase-number/fill',route=>{
  const body=route.request().postDataJSON() as (typeof writes)[number];writes.push(body);
  for(const {id} of [body.fill.source,...body.fill.targets])orders.find(order=>order.id===id)!.purchaseNo=body.number;
  return route.fulfill({json:{ok:true,updatedCount:body.fill.targets.length}});
 });
 await page.goto('/orders');
 const cell=(id:string)=>page.locator(`td[data-row-id="${id}"][data-column-id="number"]`);
 const source=cell('manual-fill-source'),target=cell('manual-fill-target');
 await source.getByRole('button',{name:/编辑采购单号/}).click();
 const input=source.getByRole('textbox',{name:'编辑采购单号'});await input.fill('PO-手填-无批次');
 const handle=source.getByRole('button',{name:/向下填充.*采购单号/});
 await expect(handle).toBeVisible();
 const start=(await handle.boundingBox())!,end=(await cell('manual-fill-published').boundingBox())!;
 await page.mouse.move(start.x+start.width/2,start.y+start.height/2);await page.mouse.down();
 await page.mouse.move(end.x+end.width/2,end.y+end.height/2,{steps:8});
 await expect(source).toHaveAttribute('data-fill-state','source');
 await expect(target).toHaveAttribute('data-fill-state','target');
 await expect(cell('manual-fill-other-supplier')).toHaveAttribute('data-fill-state','target');
 await expect(cell('manual-fill-published')).toHaveAttribute('data-fill-state','blocked');
 expect(writes).toHaveLength(0);await page.mouse.up();
 await expect(target).toContainText('PO-手填-无批次');
 await expect(cell('manual-fill-other-supplier')).toContainText('PO-手填-无批次');
 await expect(page.getByRole('status').filter({hasText:'已填充 2 笔订单'})).toBeVisible();
 expect(writes).toEqual([{number:'PO-手填-无批次',fill:{source:{id:'manual-fill-source',previousNumber:null},targets:[{id:'manual-fill-target',previousNumber:null},{id:'manual-fill-other-supplier',previousNumber:null}]}}]);
});

test('采购列表默认折叠子记录，展开后可逐笔操作，缺号独立显示',async({page},testInfo)=>{
 const batchNo='26120101';
 const sourceOrders=[
  {id:'batch-first',sku:'SKU-BATCH-1',sourceBatchNo:batchNo},
  {id:'batch-peer',sku:'SKU-BATCH-2',sourceBatchNo:batchNo},
  {id:'other-batch-first',sku:'SKU-OTHER-1',sourceBatchNo:'26120102'},
  {id:'other-batch-peer',sku:'SKU-OTHER-2',sourceBatchNo:'26120102'},
  {id:'batch-legacy',sku:'SKU-LEGACY',sourceBatchNo:null},
  {id:'another-legacy',sku:'SKU-LEGACY-2',sourceBatchNo:null},
  ...Array.from({length:6},(_,index)=>({id:`single-${index}`,sku:`SKU-SINGLE-${index}`,sourceBatchNo:null})),
 ].map(order=>({...order,number:order.id,purchaseNo:null,orderSource:'aibj',supplierName:'测试供应商',buyerName:buyer.name,unit:'件',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',status:'review',productionState:'normal',pendingCount:0}));
 let saveRequests=0;
 await page.route('**/api/**',route=>route.fulfill({json:{}}));
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-01'}}));
 await page.route('**/api/orders/delivery-summary',route=>route.fulfill({json:{
  today:'2026-12-10',range:'30d',
  alerts:{severeOverdue:0,overdue:0,dueToday:0,dueSoon:0,promisedLate:0,missingDueDate:0,totalOpen:0},
  suppliers:[]
 }}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:13,review:13,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['测试供应商']}}));
 await page.route('**/api/orders?**',route=>{
  const search=new URL(route.request().url()).searchParams;
  expect(search.get('groupByBatch')).toBe('1');
  expect(search.get('pageSize')).toBe('10');
  const page=Number(search.get('page'));
  const lastOrder={...sourceOrders[0],id:'last-page',sku:'SKU-LAST-PAGE',sourceBatchNo:null};
  const items=search.has('q')?[...sourceOrders,lastOrder].filter(order=>order.sku.includes(search.get('q')!)):page===1?sourceOrders:[lastOrder];
  const totalGroups=search.has('q')?new Set(items.map(order=>order.sourceBatchNo??order.id)).size:11;
  return route.fulfill({json:{items,total:search.has('q')?items.length:13,totalGroups,page,pageSize:10}});
 });
 await page.route(`**/api/orders/batches/${batchNo}`,route=>route.fulfill({json:{batchNo,orderCount:2,orders:sourceOrders.slice(0,2).map(({id,sku})=>({id,sku,purchase_no:null}))}}));
 await page.route(`**/api/orders/batches/${batchNo}/purchase-number`,route=>{saveRequests++;return route.fulfill({json:{ok:true}});});

 await page.goto('/orders');
 const table=page.locator('.order-table');
 const batchHeader=table.getByRole('columnheader',{name:'采购批次号'});
 await expect(batchHeader).toBeVisible();
 const batchColumn=await batchHeader.evaluate(header=>(header as HTMLTableCellElement).cellIndex);
 const stickyGeometry=await table.evaluate(element=>{
  const rect=(selector:string)=>{
   const node=element.querySelector<HTMLElement>(`thead ${selector}`)!;
   const box=node.getBoundingClientRect();
   return {left:box.left,right:box.right,width:box.width,stickyLeft:getComputedStyle(node).left};
  };
  return {selection:rect('.order-select-col'),index:rect('.order-index-col'),number:rect('.order-number-col')};
 });
 expect(stickyGeometry.index.left).toBeCloseTo(stickyGeometry.selection.right,0);
 expect(stickyGeometry.number.left).toBeCloseTo(stickyGeometry.index.right,0);
 expect(Number.parseFloat(stickyGeometry.index.stickyLeft)).toBeCloseTo(stickyGeometry.selection.width,0);
 expect(Number.parseFloat(stickyGeometry.number.stickyLeft)).toBeCloseTo(stickyGeometry.index.right-stickyGeometry.selection.left,0);
 expect(stickyGeometry.selection.right).toBeLessThanOrEqual(stickyGeometry.index.left);
 expect(stickyGeometry.index.right).toBeLessThanOrEqual(stickyGeometry.number.left);
 await page.screenshot({path:testInfo.outputPath('batch-columns-desktop.png')});
 const row=(sku:string)=>table.locator('tbody tr').filter({has:page.getByText(sku,{exact:true})});
 const toggle=page.getByRole('button',{name:`展开采购批次 ${batchNo}（1 条子记录）`});
 const collapse=page.getByRole('button',{name:`收起采购批次 ${batchNo}（1 条子记录）`});
 const hierarchyGeometry=await toggle.evaluate(button=>{
  const cell=button.closest('td')!,buttonRect=button.getBoundingClientRect(),cellRect=cell.getBoundingClientRect(),numberRect=cell.nextElementSibling!.getBoundingClientRect();
  const style=getComputedStyle(button),iconRect=button.querySelector('svg')!.getBoundingClientRect();
  return {
   buttonLeft:buttonRect.left,buttonRight:buttonRect.right,indexLeft:cellRect.left,indexRight:cellRect.right,numberLeft:numberRect.left,position:getComputedStyle(cell).position,
   borderWidth:style.borderTopWidth,background:style.backgroundColor,
   iconCenterDx:Math.abs((iconRect.left+iconRect.width/2)-(buttonRect.left+buttonRect.width/2)),
   iconCenterDy:Math.abs((iconRect.top+iconRect.height/2)-(buttonRect.top+buttonRect.height/2)),
  };
 });
 expect(hierarchyGeometry.position).toBe('sticky');
 expect(hierarchyGeometry.buttonLeft).toBeGreaterThanOrEqual(hierarchyGeometry.indexLeft);
 expect(hierarchyGeometry.buttonRight).toBeLessThanOrEqual(hierarchyGeometry.indexRight);
 expect(hierarchyGeometry.indexRight).toBeLessThanOrEqual(hierarchyGeometry.numberLeft);
 expect(hierarchyGeometry.borderWidth).toBe('0px');
 expect(hierarchyGeometry.background).toBe('rgba(0, 0, 0, 0)');
 expect(hierarchyGeometry.iconCenterDx).toBeLessThanOrEqual(1);
 expect(hierarchyGeometry.iconCenterDy).toBeLessThanOrEqual(1);
 await toggle.hover();
 await expect.poll(()=>toggle.evaluate(el=>getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
 await page.mouse.move(0,0);
 await expect(table.locator('tbody tr')).toHaveCount(10);
 await expect(row('SKU-BATCH-1').getByRole('cell').nth(batchColumn)).toContainText(batchNo);
 await expect(row('SKU-BATCH-2')).toHaveCount(0);
 await expect(row('SKU-LEGACY').getByRole('cell').nth(batchColumn)).toHaveText('');
 await expect(row('SKU-LEGACY-2').getByRole('button',{name:/展开采购批次/})).toHaveCount(0);
 await expect(toggle).toHaveAttribute('aria-expanded','false');
 const parentCheckbox=row('SKU-BATCH-1').getByRole('checkbox');
 await parentCheckbox.check();
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await expect(page.locator('[data-workbench-selection-summary]')).toContainText('已选择 2 笔');
 await page.keyboard.press('Escape');
 for(const width of [1697,320]){
  await page.setViewportSize({width,height:850});
  await parentCheckbox.check();
  await page.getByRole('button',{name:'菜单',exact:true}).click();
  await page.getByRole('menuitem',{name:/^批量下发给供应商/}).click();
  const batchDialog=page.getByRole('dialog',{name:'批量下发给供应商'});
  await expect(batchDialog.getByRole('status')).toContainText('已选 2 笔');
  await expect(batchDialog.locator('.order-batch-entries > li')).toHaveCount(2);
  await expect(batchDialog.locator('.order-batch-entries')).toContainText('SKU-BATCH-1');
  await expect(batchDialog.locator('.order-batch-entries')).toContainText('SKU-BATCH-2');
  await page.addStyleTag({content:'.order-batch-modal{height:260px!important}'});
  const list=batchDialog.locator('.order-batch-entries');
  await expect.poll(()=>list.evaluate(element=>element.scrollHeight>element.clientHeight)).toBe(true);
  const fixedPositions=await batchDialog.evaluate(element=>{
   const rect=(selector:string)=>{
    const box=element.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
    return {top:box.top,bottom:box.bottom};
   };
   return {head:rect('.modal-head'),hint:rect('.modal-body > .hint'),status:rect('.modal-body [role="status"]'),footer:rect('.modal-footer')};
  });
  await list.evaluate(element=>{element.scrollTop=element.scrollHeight;});
  await expect.poll(()=>list.evaluate(element=>element.scrollTop)).toBeGreaterThan(0);
  expect(await batchDialog.evaluate(element=>{
   const rect=(selector:string)=>{
    const box=element.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
    return {top:box.top,bottom:box.bottom};
   };
   return {head:rect('.modal-head'),hint:rect('.modal-body > .hint'),status:rect('.modal-body [role="status"]'),footer:rect('.modal-footer')};
  })).toEqual(fixedPositions);
  await batchDialog.getByRole('button',{name:'关闭',exact:true}).click();
 }
 await page.setViewportSize({width:1280,height:720});
 await parentCheckbox.check();
 await toggle.click();
 await expect(collapse).toHaveAttribute('aria-expanded','true');
 await expect(row('SKU-BATCH-2').getByRole('cell').nth(1)).toContainText('1.1');
 await expect(row('SKU-BATCH-2').getByRole('checkbox')).toBeChecked();
 await row('SKU-BATCH-2').getByRole('checkbox').uncheck();
 expect(await parentCheckbox.evaluate(input=>(input as HTMLInputElement).indeterminate)).toBe(true);
 await parentCheckbox.check();
 await expect(row('SKU-BATCH-2').getByRole('checkbox')).toBeChecked();
 await collapse.click();
 await expect(parentCheckbox).toBeChecked();
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await expect(page.locator('[data-workbench-selection-summary]')).toContainText('已选择 2 笔');
 await page.keyboard.press('Escape');
 await parentCheckbox.uncheck();
 await page.getByRole('checkbox',{name:'选择本页采购订单'}).check();
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await expect(page.locator('[data-workbench-selection-summary]')).toContainText('已选择 12 笔');
 await page.keyboard.press('Escape');
 await toggle.click();
 await expect(collapse).toHaveAttribute('aria-expanded','true');
 await expect(row('SKU-BATCH-2').getByRole('checkbox')).toBeChecked();
 await collapse.click();
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await expect(page.locator('[data-workbench-selection-summary]')).toContainText('已选择 12 笔');
 await page.keyboard.press('Escape');
 await page.getByRole('checkbox',{name:'选择本页采购订单'}).uncheck();
 await toggle.click();
 await expect(collapse).toHaveAttribute('aria-expanded','true');
 await expect(row('SKU-BATCH-2').getByRole('checkbox')).not.toBeChecked();
 await page.mouse.move(0,0);
 await page.evaluate(()=>(document.activeElement as HTMLElement|null)?.blur());
 await expect(collapse).toHaveCSS('border-top-width','0px');
 await expect(collapse).toHaveCSS('background-color','rgb(230, 247, 242)');
 await expect(collapse.locator('svg')).toHaveCSS('transform','matrix(0, 1, -1, 0, 0, 0)');
 const expandedToggleGeometry=await collapse.evaluate(button=>{
  const buttonRect=button.getBoundingClientRect(),iconRect=button.querySelector('svg')!.getBoundingClientRect();
  return {
   iconCenterDx:Math.abs((iconRect.left+iconRect.width/2)-(buttonRect.left+buttonRect.width/2)),
   iconCenterDy:Math.abs((iconRect.top+iconRect.height/2)-(buttonRect.top+buttonRect.height/2)),
  };
 });
 expect(expandedToggleGeometry.iconCenterDx).toBeLessThanOrEqual(1);
 expect(expandedToggleGeometry.iconCenterDy).toBeLessThanOrEqual(1);
 await page.screenshot({path:testInfo.outputPath('batch-columns-expanded-desktop.png')});
 await row('SKU-BATCH-2').locator('.order-index-col').click({button:'right'});
 await expect(page.getByRole('menuitem',{name:'定位采购订单'})).toHaveCount(0);
 await page.keyboard.press('Escape');
 await expect(row('SKU-BATCH-2').getByRole('checkbox')).not.toBeChecked();
 await expect(row('SKU-OTHER-2')).toHaveCount(0);
 const parentCell=row('SKU-BATCH-1').locator('[data-column-id="number"]');
 const childCell=row('SKU-BATCH-2').locator('[data-column-id="number"]');
 await parentCell.focus();await page.keyboard.press('ArrowDown');await expect(childCell).toBeFocused();
 await row('SKU-BATCH-2').getByRole('checkbox').check();
 expect(await parentCheckbox.evaluate(input=>(input as HTMLInputElement).indeterminate)).toBe(true);
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await expect(page.locator('[data-workbench-selection-summary]')).toContainText('已选择 1 笔');
 await page.keyboard.press('Escape');
 await collapse.click();
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await expect(page.locator('[data-workbench-selection-summary]')).toContainText('已选择 1 笔');
 await page.keyboard.press('Escape');
 await parentCell.focus();await page.keyboard.press('ArrowDown');
 await expect(row('SKU-OTHER-1').locator('[data-column-id="number"]')).toBeFocused();
 await page.setViewportSize({width:320,height:720});
 const narrowGeometry=await table.evaluate(element=>{
  const rect=(selector:string)=>{
   const node=element.querySelector<HTMLElement>(`thead ${selector}`)!;
   const box=node.getBoundingClientRect();
   return {left:box.left,right:box.right,stickyLeft:getComputedStyle(node).left,position:getComputedStyle(node).position};
  };
  return {selection:rect('.order-select-col'),index:rect('.order-index-col'),number:rect('.order-number-col'),unpinNumber:element.hasAttribute('data-unpin-number')};
 });
 expect(narrowGeometry.index.left).toBeGreaterThanOrEqual(narrowGeometry.selection.right-1);
 expect(narrowGeometry.unpinNumber).toBe(true);
 expect(narrowGeometry.number.position).toBe('static');
 await toggle.focus();await page.keyboard.press('Enter');
 await expect(collapse).toBeInViewport();
 await page.screenshot({path:testInfo.outputPath('batch-columns-narrow.png')});
 await expect(row('SKU-BATCH-2')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
 await page.reload();
 await expect(toggle).toHaveAttribute('aria-expanded','false');
 await page.getByRole('searchbox',{name:'搜索订单'}).fill('SKU-BATCH-2');
 await expect(table.locator('tbody tr')).toHaveCount(1);
 await expect(row('SKU-BATCH-2')).toBeVisible();
 await expect(table.getByRole('button',{name:/展开采购批次/})).toHaveCount(0);
 await page.getByRole('button',{name:'清空搜索'}).click();
 await expect(toggle).toBeVisible();
 await page.setViewportSize({width:1440,height:900});
 await expect(page.locator('.table-foot')).toContainText('显示 1–10 笔，共 13 笔订单');
 await toggle.click();
 await page.getByRole('button',{name:'下一页'}).click();
 await expect(row('SKU-LAST-PAGE').getByRole('cell').nth(1).locator('.workbench-row-number')).toHaveText('11');
 await expect(page.getByRole('button',{name:'下一页'})).toBeDisabled();
 await page.getByRole('button',{name:'上一页'}).click();
 await expect(collapse).toHaveAttribute('aria-expanded','true');
 await expect(row('SKU-BATCH-2')).toBeVisible();
 await page.getByRole('searchbox',{name:'搜索订单'}).fill('SKU-BATCH');
 await expect(table.locator('tbody tr')).toHaveCount(2);
 await expect(collapse).toHaveAttribute('aria-expanded','true');
 await page.getByRole('button',{name:'清空搜索'}).click();
 await expect(table.locator('tbody tr')).toHaveCount(11);
 await expect(page.getByRole('combobox',{name:'选择采购批次'})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'批量修改采购单号'})).toHaveCount(0);
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await expect(page.getByRole('menuitem',{name:'上传回填采购单号'})).toBeVisible();
 expect(saveRequests).toBe(0);
});

test('表头高度、序号列行高拖柄与底部横向滚动条吸顶同步无回弹',async({page},testInfo)=>{
 const orders=Array.from({length:24},(_,index)=>({
  id:`ux-${index}`,
  purchaseNo:null,
  sku:`SKU-UX-${String(index+1).padStart(2,'0')}`,
  sourceBatchNo:index<2?'26120809':index<14?'26120810':'26120811',
  orderSource:'aibj',
  status:'review',
  category:'银',
  orderType:index%3===0?'大货':'样品',
  supplierName:'待关联供应商',
  requirements:'按确认样生产并核对电镀厚度与尺寸公差',
  unit:'件',
  effectiveQuantity:'10',
  shippedQuantity:'0',
  remainingQuantity:'10',
  productionState:'normal',
 }));
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-08'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:24,review:24,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['待关联供应商']}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:orders,total:24,totalGroups:3,page:1,pageSize:10}}));

 await page.setViewportSize({width:1440,height:860});
 await page.goto('/orders');
 const table=page.locator('.order-table');
 await expect(table.locator('tbody tr.order-row')).toHaveCount(3);

 // 1. 表头高度保持紧凑 42px（不被数据行高误撑到 80px）
 const headerHeight=await table.locator('thead tr').evaluate(el=>Math.round(el.getBoundingClientRect().height));
 expect(headerHeight).toBeLessThanOrEqual(46);

 await page.getByRole('button',{name:/展开采购批次 26120809/}).click();
 await page.getByRole('button',{name:/展开采购批次 26120810/}).click();
 await page.getByRole('button',{name:/展开采购批次 26120811/}).click();
 await expect(table.locator('tbody tr.order-row')).toHaveCount(orders.length);

 // 2. 行高拖柄精准贴合序号列底边全宽，静止时不露出横线，悬停时显色
 const indexCell=table.locator('tbody tr.order-row').first().locator('td.order-index-col');
 const rowHandle=indexCell.locator('.order-row-resize');
 const handleGeometry=await indexCell.evaluate(cell=>{
  const handle=cell.querySelector<HTMLElement>('.order-row-resize')!;
  const line=handle.querySelector<HTMLElement>('span')!;
  const c=cell.getBoundingClientRect(),h=handle.getBoundingClientRect();
  return {
   widthDiff:Math.abs(h.width-c.width),
   bottomDiff:Math.abs((h.top+h.height)-(c.top+c.height)),
   idleOpacity:getComputedStyle(line).opacity,
  };
 });
 expect(handleGeometry.widthDiff).toBeLessThanOrEqual(2);
 expect(handleGeometry.bottomDiff).toBeLessThanOrEqual(2);
 expect(handleGeometry.idleOpacity).toBe('0');
 await rowHandle.hover();
 await expect(rowHandle.locator('span')).toHaveCSS('opacity','1');

 // 3. 切换底部横向滚动条：首屏未滚到底时即吸顶可见，快速拖动无回弹，Shift+滚轮丝滑同步
 await page.getByRole('button',{name:'显示设置',exact:true}).click();
 await page.getByRole('button',{name:'底部',exact:true}).click();
 await page.keyboard.press('Escape');
 const replica=page.locator('[data-order-table-h-scroll]');
 const body=page.locator('[data-order-table-scroll]');
 await expect(replica).toHaveAttribute('data-position','bottom');
 await expect(replica).toHaveAttribute('data-overflowing','true');
 await expect(replica).toBeInViewport({ratio:1});
 await page.screenshot({path:testInfo.outputPath('ux-top-bottom-scrollbar-1440.png')});

 // 模拟快速连续拖动底部横向滚动条，验证不回弹且完全跟手
 const dragResult=await page.evaluate(async()=>{
  const rep=document.querySelector<HTMLElement>('[data-order-table-h-scroll]')!;
  const scroller=document.querySelector<HTMLElement>('[data-order-table-scroll]')!;
  rep.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:1}));
  for(const target of [110,240,390,540]){
   rep.scrollLeft=target;
   rep.dispatchEvent(new Event('scroll'));
   await new Promise(resolve=>requestAnimationFrame(resolve));
  }
  window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1}));
  await new Promise(resolve=>setTimeout(resolve,180));
  return {replicaLeft:Math.round(rep.scrollLeft),bodyLeft:Math.round(scroller.scrollLeft)};
 });
 expect(dragResult.replicaLeft).toBe(540);
 expect(dragResult.bodyLeft).toBe(540);

 // Shift + 滚轮横向滚动同步
 const bodyBox=(await body.boundingBox())!;
 await page.mouse.move(bodyBox.x+420,bodyBox.y+120);
 await page.keyboard.down('Shift');
 await page.mouse.wheel(0,-200);
 await page.keyboard.up('Shift');
 await expect.poll(()=>body.evaluate(el=>Math.round(el.scrollLeft))).toBeLessThan(400);
 await expect.poll(async()=>{
  const a=await body.evaluate(el=>Math.round(el.scrollLeft));
  const b=await replica.evaluate(el=>Math.round(el.scrollLeft));
  return Math.abs(a-b);
 }).toBeLessThanOrEqual(1);

 // 纵向滚动后表头同步吸顶带阴影且底部滚动条仍保持在视口底边
 await page.mouse.wheel(0,600);
 await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBeGreaterThan(300);
 await expect(table.locator('thead tr')).toHaveAttribute('data-stuck','true');
 await expect(replica).toBeInViewport({ratio:1});
 await page.screenshot({path:testInfo.outputPath('ux-scrolled-bottom-scrollbar-1440.png')});

 // 320 像素窄屏无横向溢出且底部滚动条仍可达
 await page.setViewportSize({width:320,height:720});
 await expect(replica).toBeInViewport({ratio:1});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
 await page.screenshot({path:testInfo.outputPath('ux-bottom-scrollbar-320.png')});
});

test('右键菜单排序分层、批量显隐逻辑、目标行高亮、键鼠协同与边缘翻转定位',async({page},testInfo)=>{
 const orders=[
  {id:'m-review',purchaseNo:'PO-M-01',sku:'SKU-M-01',orderSource:'aibj',status:'review',category:'银',orderType:'大货',supplierName:'测试供应商',unit:'件',effectiveQuantity:'20',shippedQuantity:'0',remainingQuantity:'20',productionState:'normal',pendingCount:0,sourceConflict:true},
  {id:'m-pub',purchaseNo:'PO-M-02',sku:'SKU-M-02',orderSource:'aibj',status:'published',category:'银',orderType:'样品',supplierName:'测试供应商',unit:'件',effectiveQuantity:'10',shippedQuantity:'4',remainingQuantity:'6',productionState:'normal',pendingCount:2,sourceAdoption:{sequence:2,all:[],typeOnly:[]}},
 ];
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-08'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:2,review:1,pendingShip:1,replies:1,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['测试供应商']}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:orders,total:2,totalGroups:2,page:1,pageSize:10}}));

 await page.setViewportSize({width:1440,height:860});
 await page.goto('/orders');
 const table=page.locator('.order-table');
 const firstRow=table.locator('tbody tr.order-row').nth(0);
 const secondRow=table.locator('tbody tr.order-row').nth(1);

 // 1. 待下发行右键：目标行高亮 + 分层排序 + 主操作与警示色
 await firstRow.locator('.order-index-col').click({button:'right'});
 await expect(firstRow).toHaveAttribute('data-context-target','true');
 const firstMenu=page.getByRole('menu',{name:'PO-M-01 · SKU-M-01的菜单'});
 await expect(firstMenu).toBeVisible();
 const firstLabels=await firstMenu.getByRole('menuitem').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')));
 expect(firstLabels).toEqual(['下发订单','核对来源差异','查看变更记录','查看发货记录']);
 await expect(firstMenu.getByRole('menuitem',{name:'下发订单',exact:true})).toHaveAttribute('data-tone','accent');
 await expect(firstMenu.getByRole('menuitem',{name:'核对来源差异',exact:true})).toHaveAttribute('data-tone','warning');
 await page.screenshot({path:testInfo.outputPath('context-menu-review-1440.png')});

 // 2. 悬停 + 方向键协同
 await firstMenu.getByRole('menuitem',{name:'核对来源差异',exact:true}).hover();
 await expect(firstMenu.getByRole('menuitem',{name:'核对来源差异',exact:true})).toBeFocused();
 await page.keyboard.press('ArrowDown');
 await expect(firstMenu.getByRole('menuitem',{name:'查看变更记录',exact:true})).toBeFocused();

 // 3. 直接在另一行（未被当前菜单遮挡的单元格）右键：平滑切换目标行高亮与已下发订单状态徽标
 await secondRow.locator('td[data-column-id="supplier"]').click({button:'right'});
 await expect(firstRow).not.toHaveAttribute('data-context-target','true');
 await expect(secondRow).toHaveAttribute('data-context-target','true');
 const secondMenu=page.getByRole('menu',{name:'PO-M-02 · SKU-M-02的菜单'});
 await expect(secondMenu.getByRole('menuitem',{name:'下发订单',exact:true})).toBeDisabled();
 await expect(secondMenu.getByRole('menuitem',{name:'采用来源资料',exact:true})).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('context-menu-published-1440.png')});
 await page.keyboard.press('Escape');
 await expect(secondRow).not.toHaveAttribute('data-context-target','true');

 // 4. 菜单位于左侧筛选/排序旁且无独立选中条；仅勾选待下发单：菜单内显示已选摘要与取消选择，批量下发置顶可用
 const sortBox=(await page.getByRole('button',{name:'排序',exact:true}).boundingBox())!;
 const menuBtnBox=(await page.getByRole('button',{name:'菜单',exact:true}).boundingBox())!;
 const searchBox=(await page.locator('.order-search-group').boundingBox())!;
 expect(menuBtnBox.x).toBeGreaterThanOrEqual(sortBox.x+sortBox.width-1);
 expect(menuBtnBox.x+menuBtnBox.width).toBeLessThanOrEqual(searchBox.x+1);
 await firstRow.getByRole('checkbox').check();
 await expect(page.locator('.selection-status')).toHaveCount(0);
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 const batchReviewMenu=page.getByRole('menu',{name:'列表菜单'});
 const batchSummary=batchReviewMenu.locator('[data-workbench-selection-summary]');
 await expect(batchSummary).toContainText('已选择 1 笔');
 const batchReviewBox=(await batchReviewMenu.boundingBox())!;
 expect(Math.abs(batchReviewBox.x-menuBtnBox.x)).toBeLessThanOrEqual(4);
 const batchReviewLabels=await batchReviewMenu.getByRole('menuitem').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')));
 expect(batchReviewLabels).toEqual(['新建采购订单','上传回填采购单号','取消选择','批量下发给供应商（1）','生成微信提醒文案（1）','批量导出 Excel（1）']);
 await expect(batchReviewMenu.getByRole('menuitem',{name:'批量下发给供应商（1）'})).toBeEnabled();
 await page.screenshot({path:testInfo.outputPath('context-menu-batch-1440.png')});
 await batchSummary.getByRole('menuitem',{name:'取消选择',exact:true}).click();
 await expect(firstRow.getByRole('checkbox')).not.toBeChecked();

 // 5. 仅勾选含新版来源的已下发单：批量下发置灰提示「均已下发」，并显示「批量采用来源资料」
 await secondRow.getByRole('checkbox').check();
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 const batchPubMenu=page.getByRole('menu',{name:'列表菜单'});
 const batchPubLabels=await batchPubMenu.getByRole('menuitem').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')));
 expect(batchPubLabels).toEqual(['新建采购订单','上传回填采购单号','取消选择','批量下发给供应商（1）','批量采用来源资料（1）','生成微信提醒文案（1）','批量导出 Excel（1）']);
 await expect(batchPubMenu.getByRole('menuitem',{name:'批量下发给供应商（1）'})).toBeDisabled();
 await page.keyboard.press('Escape');

 // 6. 视口靠底区域触发右键：菜单智能向上翻转且完整在视口内
 await page.setViewportSize({width:900,height:520});
 await secondRow.locator('td[data-column-id="number"]').click({button:'right'});
 const flippedMenu=page.getByRole('menu',{name:'PO-M-02 · SKU-M-02的菜单'});
 await expect(flippedMenu).toBeInViewport({ratio:1});
});
