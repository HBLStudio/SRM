import {test,expect} from '@playwright/test';

const buyer={id:'buyer-1',name:'测试采购',username:'buyer-1',role:'buyer',supplierId:null,mustChangePassword:false,avatarUrl:null};
const supplierUser={id:'sup-u-1',name:'军盛文员',username:'junsheng-01',role:'supplier',supplierId:'sup-1',mustChangePassword:false,avatarUrl:null};

for(const viewport of [{width:1697,height:956},{width:320,height:720}]){
 test(`采购订单表头先切换筛选方式再输入值（${viewport.width} 像素）`,async({page},testInfo)=>{
  await page.setViewportSize(viewport);
  const orders=['大货','样品',''].map((orderType,index)=>({id:`order-${index}`,purchaseNo:`PO-${index}`,sku:`SKU-${index}`,orderSource:'manual',status:'review',category:'银',orderType,supplierName:'测试供应商',unit:'件',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',productionState:'normal'}));
  let latestFilters:string|null=null;
  await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
  await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-04'}}));
  await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:3,review:3,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['测试供应商']}}));
  await page.route('**/api/orders?**',route=>{
   latestFilters=new URL(route.request().url()).searchParams.get('filters');
   return route.fulfill({json:{items:orders,total:3,totalGroups:3,page:1,pageSize:20}});
  });

  await page.goto('/orders');
  await expect(page.locator('.order-table tbody tr')).toHaveCount(3);
  const trigger=page.getByRole('button',{name:'打开订单类型筛选'});
  await trigger.scrollIntoViewIfNeeded();
  await trigger.hover();
  await trigger.click();
  const dialog=page.getByRole('dialog',{name:'订单类型筛选'});
  const operator=dialog.getByRole('combobox',{name:'订单类型筛选方式'});
  const operators=page.getByRole('listbox',{name:'订单类型筛选方式'});
  const selectOperator=async(label:string)=>{
   await operator.click();
   await expect(operators).toBeInViewport({ratio:1});
   if(label==='不等于')await page.screenshot({path:testInfo.outputPath('订单类型-筛选方式.png')});
   await operators.getByRole('option',{name:label,exact:true}).click();
   await expect(operator).toHaveText(label);
  };
  const expectFilter=async(operatorName:string,values:string[])=>{
   await expect.poll(()=>JSON.parse(latestFilters??'[]')).toEqual([{field:'orderType',operator:operatorName,values}]);
  };

  await selectOperator('不等于');
  expect(latestFilters).toBeNull();
  const valuePicker=dialog.getByRole('combobox',{name:'按订单类型筛选'});
  await valuePicker.click();
  const choice=page.getByRole('listbox',{name:'按订单类型筛选'}).getByRole('option',{name:'大货',exact:true});
  await choice.click();
  await expectFilter('notEquals',['大货']);
  await choice.click();
  await expect.poll(()=>latestFilters).toBeNull();
  await page.keyboard.press('Escape');
  await expect(operator).toHaveText('不等于');
  await expect(valuePicker).toHaveText('请选择选项');

  await selectOperator('包含');
  const keyword=dialog.getByRole('textbox',{name:'按订单类型筛选内容'});
  await expect(keyword).toBeVisible();
  expect(latestFilters).toBeNull();
  await keyword.fill('货');
  await expectFilter('contains',['货']);
  await keyword.clear();
  await expect.poll(()=>latestFilters).toBeNull();
  await expect(operator).toHaveText('包含');
  await expect(keyword).toHaveValue('');
  await page.screenshot({path:testInfo.outputPath('订单类型-包含.png')});

  await selectOperator('不包含');
  await keyword.fill('样');
  await expectFilter('notContains',['样']);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await trigger.click();
  await expect(operator).toHaveText('不包含');
  await expect(keyword).toHaveValue('样');
  await selectOperator('为空');
  await expectFilter('empty',[]);
  await expect(keyword).toHaveCount(0);
  const ascending=dialog.getByRole('button',{name:'升序'});
  await ascending.click();
  await expect(ascending).toHaveAttribute('aria-pressed','true');
  await dialog.getByRole('button',{name:'清除',exact:true}).click();
  await expect.poll(()=>latestFilters).toBeNull();
  await expect(ascending).toHaveAttribute('aria-pressed','false');
  await expect(operator).toHaveText('等于');
 });
}

test('采购订单在列表内纵横滚动后仍可看清并操作整行表头',async({page},testInfo)=>{
 const orders=Array.from({length:20},(_,index)=>({id:`order-${index}`,purchaseNo:`PO-${index}`,sku:`SKU-${index}`,orderSource:'manual',status:'review',category:'银',orderType:'大货',supplierName:'测试供应商',requirements:'按确认样制作',unit:'件',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',productionState:'normal'}));
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-04'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:20,review:20,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['测试供应商']}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:orders,total:20,totalGroups:20,page:1,pageSize:20}}));

 for(const viewport of [{width:1697,height:956},{width:900,height:720}]){
  await page.setViewportSize(viewport);
  await page.goto('/orders');
  const workbench=page.locator('.order-workbench');
  const scroller=workbench.locator('[data-order-table-scroll]');
  const settings=page.getByRole('button',{name:'显示设置',exact:true});
  await settings.click();
  await page.getByRole('dialog',{name:'显示设置'}).getByRole('button',{name:'列表',exact:true}).click();
  await page.keyboard.press('Escape');
  await expect(workbench).toHaveAttribute('data-scroll-mode','list');
  await expect(scroller.locator('tbody tr')).toHaveCount(20);
  const footer=workbench.getByRole('navigation',{name:'订单分页'});
  await expect(footer).toBeInViewport({ratio:1});
  await scroller.evaluate(element=>{
   const requirements=element.querySelector<HTMLElement>('th[data-order-column="requirements"]')!;
   element.scrollLeft+=requirements.getBoundingClientRect().left-element.getBoundingClientRect().left-270;
  });
  const scrollBox=(await scroller.boundingBox())!;
  await page.mouse.move(scrollBox.x+scrollBox.width/2,scrollBox.y+100);
  await page.mouse.wheel(0,710);
  await expect.poll(()=>scroller.evaluate(element=>element.scrollTop)).toBeGreaterThan(400);
  await expect(footer).toBeInViewport({ratio:1});
  await expect(settings).toBeInViewport({ratio:1});
  expect(await page.evaluate(()=>({pageScroll:window.scrollY,overflow:document.documentElement.scrollHeight-innerHeight}))).toEqual({pageScroll:0,overflow:0});
  expect(await workbench.evaluate(element=>innerHeight-element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(16);
  await expect(page.getByText('数据以正式确认记录为准 · 草稿不计入已发货',{exact:true})).toHaveCount(0);

  const header=await scroller.evaluate(element=>{
   const bounds=element.getBoundingClientRect();
   const row=element.querySelector('thead tr')!.getBoundingClientRect();
   const covers:string[]=[];
   for(let offset=4;offset<element.clientWidth;offset+=8){
    const hit=document.elementFromPoint(bounds.left+offset,bounds.top+row.height/2);
    if(!hit?.closest('thead th'))covers.push(hit?.closest('td')?.getAttribute('data-column-id')??hit?.tagName??'outside');
   }
   return {horizontal:element.scrollLeft,covers:[...new Set(covers)]};
  });
  expect(header.horizontal).toBeGreaterThan(100);
  expect(header.covers).toEqual([]);
  await page.screenshot({path:testInfo.outputPath(`list-header-${viewport.width}.png`)});
  await scroller.getByRole('columnheader',{name:'生产要求',exact:true}).hover();
  await scroller.getByRole('button',{name:'打开生产要求筛选',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'生产要求筛选'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(scroller.getByRole('columnheader',{name:'操作',exact:true})).toHaveCount(0);
  await scroller.getByRole('checkbox',{name:'选择本页采购订单',exact:true}).check();
  await expect(scroller.locator('tbody input[type="checkbox"]:checked')).toHaveCount(20);
 }
});

for(const user of [buyer,supplierUser]){
 test(`订单列表模式在 320 像素内只滚动表格（${user.name}）`,async({page},testInfo)=>{
  await page.setViewportSize({width:320,height:720});
  const orders=Array.from({length:20},(_,index)=>({id:`order-${index}`,purchaseNo:`PO-${index}`,sku:`SKU-${index}`,orderSource:'manual',status:'review',supplierName:'测试供应商',effectiveQuantity:'10'}));
  await page.route('**/api/auth/me',route=>route.fulfill({json:user}));
  await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:20,review:20,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:[]}}));
  await page.route('**/api/orders?**',route=>route.fulfill({json:{items:orders,total:20,totalGroups:20,page:1,pageSize:20}}));
  await page.goto('/orders');
  const workbench=page.locator('.order-workbench');
  const scroller=workbench.locator('[data-order-table-scroll]');
  const footer=workbench.locator('.table-foot');
  const settings=page.getByRole('button',{name:'显示设置',exact:true});
  await settings.click();
  await page.getByRole('button',{name:'列表',exact:true}).click();
  await page.keyboard.press('Escape');
  await expect(workbench).toHaveAttribute('data-scroll-mode','list');
  await expect(scroller.locator('tbody tr')).toHaveCount(20);
  await scroller.hover();
  await page.mouse.wheel(240,440);
  await expect.poll(()=>scroller.evaluate(element=>element.scrollTop)).toBeGreaterThan(100);
  await expect.poll(()=>scroller.evaluate(element=>element.scrollLeft)).toBeGreaterThan(100);
  await expect(footer).toBeInViewport({ratio:1});
  await expect(settings).toBeInViewport({ratio:1});
  await expect(page.getByText('数据以正式确认记录为准 · 草稿不计入已发货',{exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>({pageScroll:window.scrollY,overflow:document.documentElement.scrollHeight-innerHeight}))).toEqual({pageScroll:0,overflow:0});
  expect(await workbench.evaluate(element=>element.closest('main')!.getBoundingClientRect().bottom-element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(8);
  if(user.role==='supplier'){
   const nav=await page.getByRole('navigation',{name:'手机导航'}).boundingBox();
   const paging=await footer.boundingBox();
   expect(paging!.y+paging!.height).toBeLessThanOrEqual(nav!.y);
  }
  await page.screenshot({path:testInfo.outputPath('订单列表-320.png')});

  const helpButton=page.getByRole('button',{name:'帮助',exact:true});
  await helpButton.click();
  const help=page.getByRole('complementary',{name:'页面帮助',exact:true});
  await expect(help).toBeInViewport({ratio:1});
  await expect(footer).toBeInViewport({ratio:1});
  await help.getByRole('button',{name:'收起页面帮助'}).click();
  await expect(help).toHaveCount(0);

  await settings.click();
  await page.getByRole('button',{name:'整页',exact:true}).click();
  await page.keyboard.press('Escape');
  await expect(workbench).toHaveAttribute('data-scroll-mode','page');
  await scroller.locator('thead').hover();
  await page.mouse.wheel(0,480);
  await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBeGreaterThan(100);
 });
}

test('采购订单浮层不透出底下的表格和按钮',async({page},testInfo)=>{
 test.setTimeout(60000);
 const orders=Array.from({length:8},(_,index)=>({id:`order-${index}`,purchaseNo:`PO-${index}`,sku:`S925-${index}`,orderSource:'manual',status:'review',category:'银',orderType:'大货',supplierName:'测试供应商',unit:'件',material:'S925银',style:'戒指',follower:'跟单甲',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',productionState:'normal'}));
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-03'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:8,review:8,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['测试供应商'],filterOptions:{materials:['S925银','14K金'],styles:['戒指','项链'],units:['件'],followers:[{name:'跟单甲',avatarUrl:null}]}}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:orders,total:8,totalGroups:8,page:1,pageSize:20}}));
 for(const viewport of [{width:1697,height:956},{width:320,height:720}]){
  await page.setViewportSize(viewport);
  await page.goto('/orders');
  await expect(page.locator('.order-table tbody tr')).toHaveCount(8);
  await expect(page.getByRole('button',{name:'重置筛选'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'刷新'})).toHaveCount(0);
  await expect(page.getByRole('combobox',{name:'搜索范围'})).toBeVisible();
  for(const [triggerName,dialogName] of [['筛选','筛选'],['排序','排序'],['显示设置','显示设置'],['字段配置','字段配置'],['打开品类筛选','品类筛选']]){
   const trigger=page.getByRole('button',{name:triggerName,exact:true});
   await trigger.scrollIntoViewIfNeeded();
   await trigger.hover();
   await trigger.click();
   const dialog=page.getByRole('dialog',{name:dialogName,exact:true});
   await expect(dialog).toHaveCSS('background-color','rgb(255, 255, 255)');
   await expect(dialog).toHaveCSS('opacity','1');
   await expect(dialog).not.toHaveCSS('box-shadow','none');
   await expect(dialog).toBeInViewport({ratio:1});
   await page.screenshot({path:testInfo.outputPath(`${viewport.width}-${dialogName}.png`)});
   if(dialogName==='筛选'){
    await dialog.getByRole('button',{name:'添加条件'}).click();
    const field=dialog.getByRole('combobox',{name:'第 1 条筛选字段'});
    await field.click();
    const fieldListbox=page.getByRole('listbox',{name:'第 1 条筛选字段'});
    await expect(fieldListbox).toBeInViewport({ratio:1});
    await expect(fieldListbox).toHaveCSS('background-color','rgb(255, 255, 255)');
    await page.screenshot({path:testInfo.outputPath(`${viewport.width}-筛选选项.png`)});
    await fieldListbox.getByRole('option',{name:'材质',exact:true}).click();
    const valueTrigger=dialog.getByRole('combobox',{name:'按材质筛选'});
    await valueTrigger.click();
    const valListbox=page.getByRole('listbox',{name:'按材质筛选'});
    await expect(valListbox).toBeInViewport({ratio:1});
    await valListbox.getByRole('option',{name:'S925银',exact:true}).click();
    await valListbox.getByRole('option',{name:'14K金',exact:true}).click();
    await page.screenshot({path:testInfo.outputPath(`${viewport.width}-筛选多选.png`)});
    await page.keyboard.press('Escape');
    await expect(valueTrigger).toBeFocused();
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await dialog.getByRole('button',{name:'清除',exact:true}).click();
   }else if(dialogName==='排序'){
    await dialog.getByRole('button',{name:'添加排序'}).click();
    const sortField=dialog.getByRole('combobox',{name:'第 1 项排序字段'});
    await sortField.click();
    const sortListbox=page.getByRole('listbox',{name:'第 1 项排序字段'});
    await expect(sortListbox).toBeInViewport({ratio:1});
    await page.screenshot({path:testInfo.outputPath(`${viewport.width}-排序选项.png`)});
    await sortListbox.getByRole('option',{name:'最晚交期',exact:true}).click();
    await dialog.getByRole('button',{name:'清除',exact:true}).click();
   }else if(dialogName==='显示设置'){
    await expect(dialog.getByRole('button',{name:'整页',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(dialog.getByRole('button',{name:'顶部',exact:true})).toBeVisible();
    await dialog.getByRole('button',{name:'底部',exact:true}).click();
    await expect(dialog.getByRole('button',{name:'底部',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(page.locator('[data-order-table-scroller]')).toHaveAttribute('data-h-scroll-position','bottom');
    await dialog.getByRole('button',{name:'列表',exact:true}).click();
    await expect(dialog.getByRole('button',{name:'列表',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(page.locator('.order-workbench')).toHaveAttribute('data-scroll-mode','list');
    await expect(dialog.getByRole('button',{name:'顶部',exact:true})).toHaveCount(0);
    await dialog.getByRole('button',{name:'整页',exact:true}).click();
    await dialog.getByRole('button',{name:'顶部',exact:true}).click();
   }else if(dialogName==='字段配置'){
    for(const fixed of await dialog.locator('.workbench-fixed-field').all()){
     const row=(await fixed.boundingBox())!,label=(await fixed.getByText('固定显示').boundingBox())!;
     expect(row.height).toBeLessThanOrEqual(41);
     expect(label.y+label.height).toBeLessThanOrEqual(row.y+row.height);
    }
    await dialog.getByRole('searchbox',{name:'搜索字段'}).fill('SKU');
    await expect(dialog.getByRole('listitem')).toHaveCount(1);
   }else{
    await dialog.getByRole('combobox',{name:'按品类筛选'}).click();
    await page.getByRole('listbox',{name:'按品类筛选'}).getByRole('option',{name:'银',exact:true}).click();
    await expect.poll(()=>new URL(page.url()).searchParams.get('filters')??'').toContain('"field":"category"');
    await page.keyboard.press('Escape');
    await dialog.getByRole('button',{name:'清除',exact:true}).click();
   }
   await page.keyboard.press('Escape');
   await expect(dialog).toHaveCount(0);
  }
 }
});

test('采购表头按字段类型显示图标，悬停说明、整列选择与批量勾选各自生效',async({page,context},testInfo)=>{
 const orders=[
  {id:'manual',orderSource:'manual',status:'review',requirements:'按确认样制作'},
  {id:'source',orderSource:'aibj',status:'review',requirements:'以原单为准'},
  {id:'published',orderSource:'manual',status:'published',requirements:''},
 ].map(order=>({...order,number:`PO-${order.id}`,purchaseNo:`PO-${order.id}`,sku:`SKU-${order.id}`,category:'银',supplierName:'测试供应商',unit:'件',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',productionState:'normal'}));
 const writes:string[]=[];
 await context.grantPermissions(['clipboard-read','clipboard-write']);
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-02'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:3,review:2,pendingShip:1,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['测试供应商']}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:orders,total:3,totalGroups:3,page:1,pageSize:20}}));
 await page.route('**/api/orders/*',route=>{if(route.request().method()==='GET')return route.fallback();writes.push(route.request().url());return route.fulfill({json:{ok:true}});});

 await page.setViewportSize({width:1697,height:956});
 await page.goto('/orders');
 const table=page.locator('.order-workbench .order-table');
 const header=(name:string)=>table.getByRole('columnheader',{name,exact:true});
 const requirements=header('生产要求').getByRole('button',{name:'生产要求字段说明'});
 const tooltip=page.getByRole('tooltip');
 const parts=[['采购单号','text-align-start'],['采购批次号','text-align-start'],['状态','circle-dot'],['品类','circle-dot'],['采购单位','circle-dot'],['材质','circle-dot'],['款式','circle-dot'],['供应商','text-align-start'],['跟单员','user-round'],['采购日期','calendar-days'],['SKU','text-align-start'],['产品图片','image'],['生产要求','text-align-start'],['最终确认图片','image'],['采购数量','hash'],['已发数量','hash'],['剩余数量','hash']];
 for(const [name,icon] of parts)await expect(header(name).locator(`.order-column-label > .lucide-${icon}`)).toHaveCount(1);
 const body=table.locator('tbody');
 const column=body.locator('td[data-column-id="requirements"]');
 const checkboxes=body.getByRole('checkbox');
 await expect(column.nth(0)).not.toHaveAttribute('data-readonly-cell','true');
 await expect(column.nth(1)).toHaveAttribute('data-readonly-cell','true');
 await expect(column.nth(2)).toHaveAttribute('data-readonly-cell','true');
 await expect(column.nth(2)).toHaveText('未填写');
 for(const blankColumn of ['sourceBatchNo','orderType','dueDate','material','style','silverPrice','stoneWeight','singleSilverWeight','totalSilverWeight','laborFee','versionFee','totalAmount','follower','notes']){
  await expect(body.locator(`td[data-column-id="${blankColumn}"]`).nth(1)).toHaveText('');
 }

 const numberHelp=header('采购单号').getByRole('button',{name:'采购单号字段说明'});
 await expect(header('采购单号')).toHaveCSS('background-color','rgb(221, 243, 235)');
 await numberHelp.hover();
 await expect(tooltip).toContainText('不由系统生成');
 await expect(tooltip.locator('dt')).toHaveText(['字段含义','谁可编辑','可编辑状态']);
 await expect(tooltip).toContainText('本单采购负责人');
 await expect(tooltip).toContainText('自建和尚达 PCM 来源订单均可填写');
 await expect(tooltip).toBeInViewport({ratio:1});
 await page.screenshot({path:testInfo.outputPath('desktop-field-help.png')});
 await page.keyboard.press('Escape');
 await expect(tooltip).toHaveCount(0);
 await page.mouse.move(2,2);

 for(const [label,formulaText] of [
  ['最晚交期','最晚交期 = 采购日期 + 货期天数'],
  ['总银重','总银重 = 采购数量 × 单个银重'],
  ['合计','合计 = 采购数量 × 工费 + 版费'],
  ['剩余数量','剩余数量 = 采购数量 − 已发数量'],
 ] as const){
  const helpButton=header(label).getByRole('button',{name:`${label}字段说明`});
  await helpButton.scrollIntoViewIfNeeded();
  await helpButton.focus();
  await expect(tooltip.locator('dt')).toHaveText(['字段含义','计算公式','谁可编辑','可编辑状态']);
  await expect(tooltip.locator('.order-help-formula')).toHaveText(formulaText);
  await expect(tooltip).toHaveCSS('background-color','rgb(255, 255, 255)');
  expect(await tooltip.evaluate(element=>getComputedStyle(element).boxShadow)).not.toBe('none');
  await expect(tooltip).toBeInViewport({ratio:1});
  if(label==='合计')await page.screenshot({path:testInfo.outputPath('desktop-formula-help.png')});
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
 }
 const notesHelp=header('供应商备注').getByRole('button',{name:'供应商备注字段说明'});
 await notesHelp.scrollIntoViewIfNeeded();
 await notesHelp.focus();
 await expect(tooltip.locator('dt')).toHaveText(['字段含义','文本组合规则','谁可编辑','可编辑状态']);
 await expect(tooltip.locator('.order-help-rule')).toContainText('报价单供应商备注 + 工费确认单供应商备注');
 await expect(tooltip.locator('.order-help-rule')).toContainText('不消耗银库存');
 await expect(tooltip).toHaveCSS('background-color','rgb(255, 255, 255)');
 expect(await tooltip.evaluate(element=>getComputedStyle(element).boxShadow)).not.toBe('none');
 await expect(tooltip).toBeInViewport({ratio:1});
 await page.screenshot({path:testInfo.outputPath('desktop-notes-rule-help.png')});
 await page.keyboard.press('Escape');
 await expect(tooltip).toHaveCount(0);
 await table.evaluate(element=>{element.closest<HTMLElement>('.table-scroll')!.scrollLeft=0;});

 await checkboxes.nth(0).check();await checkboxes.nth(1).check();
 await expect(page.locator('.selection-status')).toContainText('已选择 2 笔');
 await expect(table.getByRole('checkbox',{name:'选择本页采购订单'})).toHaveJSProperty('indeterminate',true);
 await page.mouse.move(2,2);
 await expect(column.nth(0)).toHaveCSS('background-color','rgb(240, 250, 246)');
 await expect(column.nth(1)).toHaveCSS('background-color','rgb(237, 244, 241)');
 await expect(column.nth(2)).toHaveCSS('background-color','rgb(246, 248, 249)');
 await expect(body.locator('tr').nth(1).locator('.order-action-cell')).toHaveCount(0);
 await page.screenshot({path:testInfo.outputPath('desktop-checked-rows.png')});

 await header('生产要求').click({position:{x:12,y:16}});
 await expect(header('生产要求')).toHaveAttribute('data-column-selected','true');
 await expect(body.locator('td[data-column-selected]')).toHaveCount(3);
 await expect(body.locator('td[data-active-cell]')).toHaveCount(0);
 await expect(body.locator(':checked')).toHaveCount(0);
 await expect(column.nth(0)).toHaveCSS('background-color','rgb(223, 244, 238)');
 await expect(column.nth(1)).toHaveCSS('background-color','rgb(222, 239, 233)');
 await page.keyboard.press('Control+c');
 await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe('按确认样制作\n以原单为准\n');
 await page.keyboard.press('Control+v');
 await expect(page.getByRole('dialog',{name:'粘贴采购订单资料'})).toHaveCount(0);
 await page.screenshot({path:testInfo.outputPath('desktop-column-selection.png')});
 await header('采购批次号').click({position:{x:12,y:16}});
 await expect(header('采购批次号')).toHaveAttribute('data-column-selected','true');
 await expect(header('采购批次号')).toHaveCSS('background-color','rgb(237, 240, 243)');
 expect(await header('采购批次号').evaluate(element=>getComputedStyle(element).boxShadow)).toContain('0px -2px');
 await header('生产要求').click({position:{x:12,y:16}});
 await checkboxes.nth(1).check();
 await expect(body.locator('td[data-column-selected]')).toHaveCount(0);
 await expect(checkboxes.nth(1)).toBeChecked();

 await page.setViewportSize({width:320,height:720});
 await table.evaluate(element=>{element.closest<HTMLElement>('.table-scroll')!.scrollLeft=0;});
 await page.waitForTimeout(60);
 await requirements.scrollIntoViewIfNeeded();
 await requirements.focus();
 await expect(tooltip).toContainText('仅自建订单');
 await expect(tooltip).toBeInViewport({ratio:1});
 await page.screenshot({path:testInfo.outputPath('mobile-field-help.png')});
 await page.keyboard.press('Enter');
 await expect(body.locator('td[data-column-selected]')).toHaveCount(3);
 await page.keyboard.press('Escape');
 await expect(body.locator('td[data-column-selected]')).toHaveCount(0);
 const mobileTotalHelp=header('合计').getByRole('button',{name:'合计字段说明'});
 await mobileTotalHelp.scrollIntoViewIfNeeded();
 await mobileTotalHelp.focus();
 await expect(tooltip.locator('dt')).toHaveText(['字段含义','计算公式','谁可编辑','可编辑状态']);
 await expect(tooltip.locator('.order-help-formula')).toHaveText('合计 = 采购数量 × 工费 + 版费');
 await expect(tooltip).toBeInViewport({ratio:1});
 await page.screenshot({path:testInfo.outputPath('mobile-formula-help.png')});
 await page.keyboard.press('Escape');
 await expect(tooltip).toHaveCount(0);
 const mobileNotesHelp=header('供应商备注').getByRole('button',{name:'供应商备注字段说明'});
 await mobileNotesHelp.scrollIntoViewIfNeeded();
 await mobileNotesHelp.focus();
 await expect(tooltip.locator('dt')).toHaveText(['字段含义','文本组合规则','谁可编辑','可编辑状态']);
 await expect(tooltip.locator('.order-help-rule')).toContainText('报价单供应商备注 + 工费确认单供应商备注');
 await expect(tooltip).toBeInViewport({ratio:1});
 await page.screenshot({path:testInfo.outputPath('mobile-notes-rule-help.png')});
 await page.keyboard.press('Escape');
 await expect(tooltip).toHaveCount(0);
 await expect(table.getByRole('button',{name:'打开品类筛选'})).toHaveCount(1);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
 expect(writes).toEqual([]);
});

test('采购数量、已发数量和剩余数量独立展示，旧列配置可迁移并继续保存',async({page},testInfo)=>{
 const orders=[
  {id:'partial',effectiveQuantity:'10.0000',shippedQuantity:'3.5000',remainingQuantity:'6.5000'},
  {id:'complete',effectiveQuantity:'5.0000',shippedQuantity:'5.0000',remainingQuantity:'0.0000'},
  {id:'missing',effectiveQuantity:null,shippedQuantity:'0.0000',remainingQuantity:null},
 ].map(values=>({...values,purchaseNo:`PO-${values.id}`,orderSource:'manual',status:'published',supplierName:'测试供应商',unit:'件',productionState:'normal'}));
 const preferenceKey=`supplier-collaboration:list-columns:v1:orders:${buyer.role}:${buyer.id}`;
 await page.addInitScript(key=>{
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({order:['sku','effectiveQuantity','unit','deliveryProgress'],visible:['sku','effectiveQuantity','unit','deliveryProgress']}));
 },preferenceKey);
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-04'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:3,review:0,pendingShip:1,replies:0,overdue:0,complete:1},attention:[],attentionTotal:0,supplierNames:['测试供应商']}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:orders,total:3,totalGroups:3,page:1,pageSize:20}}));

 await page.setViewportSize({width:1697,height:956});
 await page.goto('/orders');
 const table=page.locator('.order-workbench .order-table');
 const heading=(name:string)=>table.getByRole('columnheader',{name,exact:true});
 const quantityCell=(id:string)=>table.locator(`tbody td[data-column-id="${id}"]`);
 await expect(heading('采购数量').locator('xpath=following-sibling::th[1]')).toHaveAccessibleName('已发数量');
 await expect(heading('已发数量').locator('xpath=following-sibling::th[1]')).toHaveAccessibleName('剩余数量');
 await expect(heading('交付进度')).toHaveCount(0);
 await expect(table.locator('progress')).toHaveCount(0);
 await expect(quantityCell('effectiveQuantity')).toHaveText(['10','5','待核对']);
 await expect(quantityCell('shippedQuantity')).toHaveText(['3.5','5','0']);
 await expect(quantityCell('remainingQuantity')).toHaveText(['6.5','0','待核对']);
 await expect(quantityCell('shippedQuantity').first()).toHaveAttribute('data-readonly-cell','true');
 await expect(quantityCell('remainingQuantity').first()).toHaveAttribute('data-readonly-cell','true');
 await page.screenshot({path:testInfo.outputPath('desktop-order-quantities.png')});

 await page.setViewportSize({width:320,height:720});
 await quantityCell('remainingQuantity').first().scrollIntoViewIfNeeded();
 await expect(quantityCell('remainingQuantity').first()).toBeInViewport({ratio:1});
 await page.screenshot({path:testInfo.outputPath('mobile-order-quantities.png')});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);

 const configuration=page.getByRole('button',{name:'字段配置',exact:true});
 await configuration.click();
 await page.getByRole('searchbox',{name:'搜索字段'}).fill('数量');
 await page.getByRole('button',{name:'隐藏已发数量',exact:true}).click();
 await expect(heading('已发数量')).toHaveCount(0);
 await expect(heading('剩余数量')).toHaveCount(1);
 await page.reload();
 await expect(heading('剩余数量')).toHaveCount(1);
 await expect(heading('已发数量')).toHaveCount(0);
 await configuration.click();
 await page.getByRole('searchbox',{name:'搜索字段'}).fill('数量');
 await page.getByRole('button',{name:'定位已发数量列',exact:true}).click();
 await expect(heading('采购数量').locator('xpath=following-sibling::th[1]')).toHaveAccessibleName('已发数量');
});

test('行右键菜单快捷下发、标签与人员头像组件在订单列表中正常工作',async({page},testInfo)=>{
 let publishedBody:any=null;
 const orders=[
  {id:'o-review',number:'PO-REV-01',purchaseNo:'',orderSource:'manual',category:'银',contractType:'供应商合同-银',orderType:'大货',supplierName:'军盛饰品',buyerName:'测试采购',sku:'S925-R01',requirements:'刻字',effectiveQuantity:'50',shippedQuantity:'0',remainingQuantity:'50',unit:'件',material:'S925银',style:'戒指',follower:'张跟单',followerAvatarUrl:null,status:'review',productionState:'normal',pendingCount:0,updatedAt:'2026-12-03T02:00:00.000Z'},
  {id:'o-pub',number:'PO-PUB-02',purchaseNo:'PO-PUB-02',orderSource:'aibj',category:'金货',contractType:'金货',orderType:'样品',supplierName:'军盛饰品',buyerName:'测试采购',sku:'K18-N02',requirements:'精抛',effectiveQuantity:'20',shippedQuantity:'5',remainingQuantity:'15',unit:'件',material:'18K金',style:'项链',follower:'李跟单',followerAvatarUrl:'https://example.invalid/avatar.png',status:'published',productionState:'normal',pendingCount:1,updatedAt:'2026-12-03T03:00:00.000Z'},
 ];
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-03'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:2,review:1,pendingShip:1,replies:1,overdue:0,complete:0},attention:[],attentionTotal:1,supplierNames:['军盛饰品'],filterOptions:{materials:['S925银','18K金'],styles:['戒指','项链'],units:['件'],followers:[{name:'张跟单',avatarUrl:null},{name:'李跟单',avatarUrl:null}]}}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:orders,total:2,totalGroups:2,page:1,pageSize:20}}));
 await page.route('**/api/orders/o-review/publish',route=>{publishedBody=route.request().postDataJSON();return route.fulfill({json:{ok:true,number:publishedBody.purchaseNo}});});
 await page.setViewportSize({width:1697,height:956});
 await page.goto('/orders');

 const firstRow=page.locator('.order-table tbody tr').nth(0);
 const secondRow=page.locator('.order-table tbody tr').nth(1);
 // Verify SelectTag renders on category, orderType, unit, material, style
 for(const col of ['category','orderType','unit','material','style']){
  await expect(firstRow.locator(`td[data-column-id="${col}"] .select-tag`)).toHaveCount(1);
 }
 // Verify PersonBadge renders avatar + name on follower (including broken avatar fallback)
 await expect(firstRow.locator('td[data-column-id="follower"] .person-badge')).toContainText('张跟单');
 await expect(firstRow.locator('td[data-column-id="follower"] .person-badge-avatar')).toContainText('跟单');
 await expect(secondRow.locator('td[data-column-id="follower"] .person-badge')).toContainText('李跟单');
 await expect(secondRow.locator('td[data-column-id="follower"] .person-badge-avatar')).toContainText('跟单');
 await secondRow.locator('.order-index-col').click({button:'right'});
 await expect(page.getByRole('menuitem',{name:'下发订单'})).toBeDisabled();
 await expect(page.getByRole('menu',{name:'PO-PUB-02 · K18-N02的菜单'})).toBeVisible();
 await expect(page.getByRole('menuitem',{name:'查看变更记录'})).toHaveAttribute('href','/orders/o-pub#order-changes');
 await page.screenshot({path:testInfo.outputPath('desktop-tags-person-actions.png')});

 await firstRow.locator('.order-index-col').click({button:'right'});
 const publish=page.getByRole('menuitem',{name:'下发订单'});
 await expect(publish).toBeEnabled();
 await publish.click();
 const publishModal=page.getByRole('dialog',{name:'确认下发给供应商'});
 const noField=publishModal.getByRole('textbox',{name:'采购单号'});
 await expect(noField).toHaveValue('');
 await noField.fill('PO-MANUAL-99');
 await publishModal.getByRole('button',{name:'确认下发'}).click();
 await expect(publishModal).toHaveCount(0);
 expect(publishedBody).toEqual({purchaseNo:'PO-MANUAL-99'});
});

for(const viewport of [{width:1697,height:956},{width:320,height:720}]){
 test.describe(`单条历史 ${viewport.width}`,()=>{
 test.use({hasTouch:viewport.width===320});
 test(`单条采购订单可直达本单历史（${viewport.width} 像素）`,async({page},info)=>{
  await page.setViewportSize(viewport);
  const orderBase={orderSource:'manual',category:'银',supplierName:'测试供应商',unit:'件',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',productionState:'normal',pendingCount:0};
  const review={...orderBase,id:'history-review',purchaseNo:'',sku:'SAME-SKU',status:'review',canManage:true};
  const published={...orderBase,id:'history-published',purchaseNo:'PO-HISTORY',sku:'SAME-SKU',status:'published',canManage:false,shippedQuantity:'3',remainingQuantity:'7'};
  await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
  await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-05'}}));
  await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:2,review:1,pendingShip:1},attention:[],supplierNames:[]}}));
  await page.route('**/api/orders?**',route=>route.fulfill({json:{items:[review,published],total:2,totalGroups:2,page:1,pageSize:10}}));
  await page.route('**/api/orders/history-review',route=>route.fulfill({json:{...review,changes:[],shipments:[],draft:null}}));
  await page.route('**/api/orders/history-published',route=>route.fulfill({json:{...published,changes:[],draft:null,shipments:[{id:'shipment-only-here',quantity:'3',shippedOn:'2026-12-05',note:'这笔订单的发货备注',actorName:'供应商文员',createdAt:'2026-12-05T03:00:00Z'}]}}));

  const openRow=async(label:string,index:number)=>{
   if(viewport.width===320)await page.getByRole('button',{name:`打开${label}的菜单`}).tap();
   else await page.locator('.order-table tbody .order-index-col').nth(index).click({button:'right'});
   const menu=page.getByRole('menu',{name:`${label}的菜单`});
   await expect(menu).toBeInViewport({ratio:1});
   await expect(menu).toHaveCSS('background-color','rgb(255, 255, 255)');
   await expect(menu).not.toHaveCSS('box-shadow','none');
   return menu;
  };
  await page.goto('/orders');
  const reviewMenu=await openRow('采购单号待填写 · SAME-SKU',0);
  await expect(reviewMenu.getByRole('menuitem',{name:'查看发货记录'})).toBeEnabled();
  await page.screenshot({path:info.outputPath(`单条菜单-${viewport.width}.png`)});
  await reviewMenu.getByRole('menuitem',{name:'查看变更记录'}).click();
  await expect(page).toHaveURL(/\/history-review#order-changes$/);
  const changes=page.getByRole('region',{name:'变更记录',exact:true});
  await expect(changes).toBeInViewport();
  await expect(changes).toBeFocused();
  await expect(changes).toContainText('这笔订单暂无变更记录');
  await page.getByRole('link',{name:'返回订单'}).click();
  const publishedMenu=await openRow('PO-HISTORY · SAME-SKU',1);
  await expect(publishedMenu.getByRole('menuitem',{name:'下发订单'})).toHaveCount(0);
  await publishedMenu.getByRole('menuitem',{name:'查看发货记录'}).click();
  await expect(page).toHaveURL(/\/history-published#order-shipments$/);
  const shipments=page.getByRole('region',{name:'正式发货记录',exact:true});
  await expect(shipments).toBeFocused();
  await expect(shipments.getByText('这笔订单的发货备注')).toBeInViewport();
 });
 });
}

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
 await expect(page.getByText('已选择 500 笔',{exact:true})).toBeVisible();
 const tableBox=(await scroller.boundingBox())!;
 await page.mouse.move(tableBox.x+420,tableBox.y+200);
 await page.mouse.wheel(0,7850);
 await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBeGreaterThan(7500);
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
   sku:'S925-RING-01',productImageStatus:'来源待补',finalConfirmImageStatus:'图片待核对',requirements:'激光刻字',effectiveQuantity:'100',shippedQuantity:'20',remainingQuantity:'80',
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
 await expect(page.locator('.order-table tbody')).toContainText('图片待核对');
 await page.screenshot({path:testInfo.outputPath('order-workbench.png')});
 await expect(page.getByRole('button',{name:'全部 1'})).toBeVisible();
 await expect(page.getByRole('columnheader',{name:'#'})).toBeVisible();
 await expect(page.getByRole('checkbox',{name:'选择本页采购订单'})).toBeVisible();
 await expect(page.locator('.order-row .col-sticky-left a')).toHaveCount(0);
 await expect(page.locator('.order-action-cell')).toHaveCount(0);
 const firstNumber=page.locator('tbody [data-column-id="number"]').first();
 await firstNumber.focus();
 await firstNumber.press('Shift+F10');
 await expect(page.getByRole('menuitem',{name:'查看订单'})).toHaveAttribute('href','/orders/o1');
 await expect(page.getByRole('menuitem',{name:'新建采购订单'})).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(firstNumber).toBeFocused();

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
 const imageBox=(await imageGrip.boundingBox())!,skuBox=(await skuGrip.boundingBox())!;
 await page.mouse.move(imageBox.x+imageBox.width/2,imageBox.y+imageBox.height/2);await page.mouse.down();await page.mouse.move(skuBox.x+skuBox.width/2,skuBox.y+skuBox.height/2,{steps:8});await page.mouse.up();
 const fieldOrder=orderFields.getByRole('list',{name:'字段排列顺序'}).locator('li');
 const reorderedFields=await fieldOrder.evaluateAll(items=>items.map(item=>item.getAttribute('data-column-id')));
 expect(reorderedFields.indexOf('productImage')).toBeLessThan(reorderedFields.indexOf('sku'));
 await orderFields.getByRole('button',{name:'隐藏品类'}).click();
 await page.getByRole('button',{name:'字段配置'}).click();
 await expect(page.locator('.order-table tbody tr')).toHaveCount(1);
 await expect(page.getByRole('columnheader',{name:'品类',exact:true})).toHaveCount(0);
 let headers=(await page.locator('.order-table thead th').allTextContents()).map(value=>value.trim());
 expect(headers.indexOf('订单类型')).toBeLessThan(headers.indexOf('供应商'));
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
 expect(headers.indexOf('订单类型')).toBeLessThan(headers.indexOf('供应商'));
 expect(headers.indexOf('产品图片')).toBeLessThan(headers.indexOf('SKU'));
 await expect(page.getByRole('separator',{name:'调整SKU列宽'})).toHaveAttribute('aria-valuenow','204');
 const headerFilter=page.getByRole('button',{name:'打开供应商筛选'});
 await headerFilter.focus();
 await expect(headerFilter).toBeVisible();
 await headerFilter.click();
 await expect(page.getByRole('dialog',{name:'供应商筛选'})).toBeVisible();
 await page.getByRole('button',{name:'打开供应商筛选'}).click();
 const rowHeight=page.getByRole('separator',{name:'调整PO-2026-001行高'});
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
 await expect(exportDialog.getByText('本次导出当前筛选条件下的订单，可选导出字段。')).toBeVisible();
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
 await expect(selectedExportDialog.getByText('本次导出已选择的 1 笔订单，可选导出字段。')).toBeVisible();
 await selectedExportDialog.getByRole('button',{name:'确认导出 Excel'}).click();
 expect((await batchDownload).suggestedFilename()).toBe('orders.xlsx');
 expect(new URL(exportUrl).searchParams.get('ids')).toBe('o1');
});

test('供应商在出货单页面通过采购单号与SKU级联创建出货单并展示完整表格',async({page})=>{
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
 await page.route('**/api/shipments/open-orders',route=>route.fulfill({json:{
  supplierId:'sup-1',supplierName:'军盛饰品',
  orders:[
   {id:'o1',number:'PO-OPEN-1',sku:'SKU-A1',unit:'件',effectiveQuantity:'100',shippedQuantity:'20',remainingQuantity:'80',singleSilverWeight:'2.1',stoneWeight:'0.3',productImageUrl:null}
  ]
 }}));
 await page.route('**/api/orders/o1/shipments',route=>{
  submittedBody=route.request().postDataJSON();
  return route.fulfill({json:{id:'s2',shipmentNo:'SH-20261130-0002'}});
 });

 await page.goto('/shipments');
 for(const header of ['出货单号','供应商','采购单号','SKU','产品图片','采购数量','本单出货数量','单个银重','总银重','石头重量']){
  await expect(page.getByRole('columnheader',{name:header,exact:true})).toBeVisible();
 }
 await expect(page.locator('.shipment-table tbody')).toContainText('SH-20261130-0001');

 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'新建出货单'}).click();
 const dialog=page.getByRole('dialog',{name:'新建出货单'});
 await dialog.getByLabel('选择采购单号').selectOption('PO-OPEN-1');
 // Auto-selects unique SKU in level-2 cascade and displays remaining quantity
 await expect(dialog.getByLabel('选择SKU')).toHaveValue('o1');
 await expect(dialog).toContainText('80 件');
 await dialog.getByPlaceholder('请输入本单出货数量').fill('25');
 await dialog.getByPlaceholder('请输入单个银重').fill('2.2');
 await dialog.getByPlaceholder('请输入总银重').fill('55');
 await dialog.getByPlaceholder('请输入石头重量').fill('0.5');
 await dialog.getByRole('button',{name:'下一步，核对出货单'}).click();
 await page.getByRole('button',{name:'确认以上内容，正式提交出货单'}).click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 expect(submittedBody?.quantity).toBe('25');
 expect(submittedBody?.singleSilverWeight).toBe('2.2');
 expect(submittedBody?.totalSilverWeight).toBe('55');
 expect(submittedBody?.stoneWeight).toBe('0.5');
});

test('发货记录提交响应断开后，订单详情识别已确认的原批次',async({page})=>{
 const order={id:'shipment-lossless',number:'PO-RETRY',purchaseNo:'PO-RETRY',sku:'SKU-RETRY',unit:'件',effectiveQuantity:'100',shippedQuantity:'0',remainingQuantity:'100',status:'published',productionState:'normal',supplierName:'军盛饰品',dueDate:'2026-12-30',changes:[],draft:null};
 let submittedKey='';
 let writes=0;
 await page.route('**/api/auth/me',route=>route.fulfill({json:supplierUser}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{environment:'development',serverDate:'2026-12-03'}}));
 await page.route('**/api/shipments?**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:20}}));
 await page.route('**/api/shipments/open-orders',route=>route.fulfill({json:{supplierId:'sup-1',supplierName:order.supplierName,orders:[order]}}));
 await page.route(`**/api/orders/${order.id}/shipments`,route=>{
  writes++;
  submittedKey=route.request().postDataJSON().requestKey;
  return route.abort('connectionreset');
 });
 await page.route(`**/api/orders/${order.id}`,route=>route.fulfill({json:{...order,shippedQuantity:'25',remainingQuantity:'75',shipments:[{id:'committed',shipmentNo:'SH-RETRY-1',submissionKey:submittedKey,quantity:'25',shippedOn:'2026-12-03'}]}}));
 await page.goto('/shipments');
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'新建出货单'}).click();
 const draft=page.getByRole('dialog',{name:'新建出货单'});
 await draft.getByRole('searchbox',{name:'搜索采购单号或 SKU'}).fill('SKU-RETRY');
 await draft.getByLabel('选择采购单号').selectOption(order.number);
 await draft.getByPlaceholder('请输入本单出货数量').fill('25');
 await draft.getByRole('button',{name:'下一步，核对出货单'}).click();
 const confirmation=page.getByRole('dialog',{name:'核对并确认出货单'});
 await expect(confirmation.getByText('75 件',{exact:true})).toBeVisible();
 await confirmation.getByRole('button',{name:'确认以上内容，正式提交出货单'}).click();
 await expect(confirmation.getByRole('button',{name:'核实并继续原批次'})).toBeVisible();
 await confirmation.getByRole('button',{name:'返回发货记录，保留原提交'}).click();
 await page.goto(`/orders/${order.id}`);
 await expect(page.getByText('上次发货已确认，未重复登记。')).toBeVisible();
 await expect(page.locator('#order-shipments')).toContainText('SH-RETRY-1');
 expect(writes).toBe(1);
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
 await expect(page.locator('td[data-range-selected="true"]')).toHaveCount(6);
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
 const sourceOrder={id:'aibj-no-number',number:'SYS-IMPORT-008',purchaseNo:null,orderSource:'aibj',category:'银',contractType:'供应商合同-银',orderType:'大货',supplierName:'军盛饰品',buyerName:'测试采购',sku:'SKU-008',material:'银',style:'戒指',specification:'',quality:'',requirements:'',unit:'件',dueDate:'',notes:'',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',status:'review',productionState:'normal',pendingCount:0,updatedAt:'2026-11-30T02:00:00.000Z'};
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-11-30'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:1,review:1,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:['军盛饰品']}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:[sourceOrder],total:1,page:1,pageSize:20}}));
 await page.route('**/api/orders/check-number**',route=>route.fulfill({json:{available:true}}));
 await page.route('**/api/orders/aibj-no-number',async route=>{
  if(route.request().method()==='PATCH'){saved=route.request().postDataJSON();return route.fulfill({json:{ok:true}});}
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
 await page.locator('tbody .order-index-col').click({button:'right'});
 await page.getByRole('menuitem',{name:'查看订单'}).click();
 const numberInput=page.getByRole('textbox',{name:/^采购单号（/});
 await expect(numberInput).toHaveValue('');
 await numberInput.fill('PO-BUYER-008');
 await page.getByRole('button',{name:'保存单号'}).click();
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
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-01'}}));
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
  return {buttonLeft:buttonRect.left,buttonRight:buttonRect.right,indexLeft:cellRect.left,indexRight:cellRect.right,numberLeft:numberRect.left,position:getComputedStyle(cell).position};
 });
 expect(hierarchyGeometry.position).toBe('sticky');
 expect(hierarchyGeometry.buttonLeft).toBeGreaterThanOrEqual(hierarchyGeometry.indexLeft);
 expect(hierarchyGeometry.buttonRight).toBeLessThanOrEqual(hierarchyGeometry.indexRight);
 expect(hierarchyGeometry.indexRight).toBeLessThanOrEqual(hierarchyGeometry.numberLeft);
 await expect(table.locator('tbody tr')).toHaveCount(10);
 await expect(row('SKU-BATCH-1').getByRole('cell').nth(batchColumn)).toContainText(batchNo);
 await expect(row('SKU-BATCH-2')).toHaveCount(0);
 await expect(row('SKU-LEGACY').getByRole('cell').nth(batchColumn)).toHaveText('');
 await expect(row('SKU-LEGACY-2').getByRole('button',{name:/展开采购批次/})).toHaveCount(0);
 await expect(toggle).toHaveAttribute('aria-expanded','false');
 await page.getByRole('checkbox',{name:'选择本页可见采购订单'}).check();
 await expect(page.locator('.selection-status')).toContainText('已选择 10 笔');
 await toggle.click();
 await expect(collapse).toHaveAttribute('aria-expanded','true');
 await expect(row('SKU-BATCH-2').getByRole('cell').nth(1)).toContainText('1.1');
 await row('SKU-BATCH-2').locator('.order-index-col').click({button:'right'});
 await expect(page.getByRole('menuitem',{name:'查看订单'})).toHaveAttribute('href','/orders/batch-peer');
 await page.keyboard.press('Escape');
 await expect(row('SKU-BATCH-2').getByRole('checkbox')).not.toBeChecked();
 await expect(row('SKU-OTHER-2')).toHaveCount(0);
 const parentCell=row('SKU-BATCH-1').locator('[data-column-id="number"]');
 const childCell=row('SKU-BATCH-2').locator('[data-column-id="number"]');
 await parentCell.focus();await page.keyboard.press('ArrowDown');await expect(childCell).toBeFocused();
 await row('SKU-BATCH-2').getByRole('checkbox').check();
 await expect(page.locator('.selection-status')).toContainText('已选择 11 笔');
 await collapse.click();
 await expect(page.locator('.selection-status')).toContainText('已选择 10 笔');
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
 await expect(page.locator('.table-foot')).toContainText('本页 12 笔订单（含收起记录），共 13 笔订单');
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
