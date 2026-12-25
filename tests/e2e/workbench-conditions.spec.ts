import {test,expect,type Locator} from './e2e-test';

const admin={id:'admin',username:'admin',name:'测试管理员',role:'superadmin',supplierId:null,mustChangePassword:false,avatarUrl:null};
const people=['buyer','follower','admin'].flatMap(role=>[true,false].map(active=>({id:`${role}-${active}`,display_name:`人员-${active?'在用':'停用'}`,role,active})));
const emptyPage={items:[],total:0,page:1,pageSize:20};

test.beforeEach(async({page})=>{
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));
 await page.route('**/api/contract-notices?**',route=>route.fulfill({json:{...emptyPage,pending:0}}));
 await page.route('**/api/shipment-exceptions?**',route=>route.fulfill({json:{...emptyPage,pendingCount:0}}));
});

const workbenches=[
 {path:'/orders',field:'状态',choice:'待发货',sortField:'最近更新',sortValue:'updated_asc'},
 {path:'/changes',field:'确认状态',choice:'待确认',parameter:'status',sortField:'变更下发时间',sortValue:'issued_asc'},
 {path:'/shipments',field:'发货日期',parameter:'shippedFrom',sortField:'发货日期',sortValue:'shipped_asc'},
 {path:'/suppliers?view=all',field:'合作状态',choice:'合作中',parameter:'view',sortField:'供应商名称',sortValue:'name-desc',remaining:'合作供应商'},
 {path:'/people',section:'采购员名单',field:'账号状态',choice:'已停用',sortField:'姓名',remaining:'人员-停用'},
 {path:'/people',section:'跟单员名单',field:'账号状态',choice:'已停用',sortField:'姓名',remaining:'人员-停用'},
 {path:'/people',section:'公司管理员权限',field:'账号状态',choice:'已停用',sortField:'姓名',remaining:'人员-停用'},
 {path:'/records',section:'尚达 PCM 推送接入',role:'tabpanel' as const,field:'接收时状态',choice:'待业务核对',parameter:'status',sortField:'接收时间',sortValue:'received_asc'},
 {path:'/records?tab=audit',section:'操作日志',role:'tabpanel' as const,field:'操作事项',parameter:'action',sortField:'操作时间',sortValue:'created_asc'},
];

async function checkPanel(panel:Locator){
 await expect(panel).toBeInViewport({ratio:1});
 await expect(panel).toHaveCSS('background-color','rgb(255, 255, 255)');
 await expect(panel).not.toHaveCSS('box-shadow','none');
 await expect(panel.locator('select,.record-option-panel')).toHaveCount(0);
}

for(const viewport of [{width:1697,height:956},{width:320,height:720}]){
 test(`显示设置跨工作台同步，发货导出进入共用菜单（${viewport.width} 像素）`,async({page},testInfo)=>{
  await page.setViewportSize(viewport);
  await page.route('**/api/auth/me',route=>route.fulfill({json:admin}));
  await page.route('**/api/auth/options',route=>route.fulfill({json:{environment:'development'}}));
  await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:0,review:0,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:[]}}));
  await page.route(/\/api\/(orders|changes|shipments|integration-events|admin\/audit)\?/,route=>route.fulfill({json:emptyPage}));
  await page.route('**/api/suppliers',route=>route.fulfill({json:[]}));
  await page.route('**/api/admin/users',route=>route.fulfill({json:people}));
  const openDisplay=async()=>{
   await page.getByRole('button',{name:'显示设置',exact:true}).first().click();
   return page.getByRole('dialog',{name:'显示设置',exact:true});
  };
  await page.goto('/orders');
  let display=await openDisplay();
  await display.getByRole('button',{name:'底部',exact:true}).click();
  await page.goto('/shipments');
  await expect(page.locator('[data-order-table-scroller]')).toHaveAttribute('data-h-scroll-position','bottom');
  await expect(page.locator('.order-toolbar .list-actions,.page-head-actions')).toHaveCount(0);
  const leftControls=page.locator('.order-control-row .order-left-controls');
  const settings=page.locator('.order-control-row .order-list-settings');
  await expect(settings.getByRole('button',{name:'字段配置',exact:true})).toHaveCount(0);
  const fields=leftControls.getByRole('button',{name:'字段配置',exact:true});
  await expect(fields).toBeVisible();
  await fields.press('Tab');
  await expect(leftControls.getByRole('button',{name:'菜单',exact:true})).toBeFocused();
  await expect(settings.getByRole('button',{name:'菜单',exact:true})).toHaveCount(0);
  await leftControls.getByRole('button',{name:'菜单',exact:true}).click();
  await page.getByRole('menuitem',{name:'导出 Excel'}).click();
  await expect(page.getByRole('dialog',{name:'导出出货单'})).toBeVisible();
  await page.keyboard.press('Escape');
  display=await openDisplay();
  await expect(display.getByRole('button',{name:'底部',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.screenshot({path:testInfo.outputPath('发货显示设置.png')});
  await display.getByRole('button',{name:'列表',exact:true}).click();
  await expect(page.locator('.order-workbench')).toHaveAttribute('data-scroll-mode','list');
  await page.keyboard.press('Escape');
  await page.screenshot({path:testInfo.outputPath('发货工作台.png')});
  for(const path of ['/changes','/suppliers','/people','/records','/records?tab=audit','/orders']){
   await page.goto(path);
   await expect(page.locator('.order-workbench[data-scroll-mode="list"]')).toHaveCount(path==='/people'?3:1);
  }
  display=await openDisplay();
  await display.getByRole('button',{name:'整页',exact:true}).click();
  await expect(display.getByRole('button',{name:'底部',exact:true})).toHaveAttribute('aria-pressed','true');
 });
 for(const [index,workbench] of workbenches.entries()){
  test(`列表共用筛选和排序 ${workbench.section??workbench.path}（${viewport.width} 像素）`,async({page},testInfo)=>{
   await page.setViewportSize(viewport);
   let latestRequest:URLSearchParams|undefined;
   await page.route('**/api/auth/me',route=>route.fulfill({json:admin}));
   await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-05'}}));
   await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:0,review:0,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:[]}}));
   await page.route(/\/api\/(orders|contract-notices|shipments|integration-events|admin\/audit)\?/,route=>{
    const params=new URL(route.request().url()).searchParams;
    if(params.get('pageSize')!=='1')latestRequest=params;
    return route.fulfill({json:emptyPage});
   });
   await page.route('**/api/suppliers',route=>route.fulfill({json:[{id:'active',name:'合作供应商',active:true},{id:'inactive',name:'停用供应商',active:false}]}));
   await page.route('**/api/admin/users',route=>route.fulfill({json:people}));
   await page.goto(workbench.path);
   const section=workbench.section?page.getByRole(workbench.role??'region',{name:workbench.section,exact:true}):page.locator('.order-workbench');
   const filterTrigger=section.getByRole('button',{name:'筛选',exact:true});
   await filterTrigger.click();
   const filter=page.getByRole('dialog',{name:'筛选',exact:true});
   await checkPanel(filter);
   await expect(filter.getByText('设置筛选条件',{exact:true})).toBeVisible();
   await filter.getByRole('button',{name:'添加条件'}).click();
   const firstField=filter.getByRole('combobox',{name:'第 1 条筛选字段'});
   await firstField.click();
   const fields=page.getByRole('listbox',{name:'第 1 条筛选字段'});
   await checkPanel(fields);
   await fields.getByRole('textbox',{name:'搜索字段'}).fill(workbench.field);
   await fields.getByRole('option',{name:workbench.field,exact:true}).click();
   await expect(firstField).toContainText(workbench.field);
   expect(await firstField.locator('.wb-picker-label').evaluate(label=>label.scrollWidth-label.clientWidth)).toBeLessThanOrEqual(1);
   if(workbench.choice){
    await filter.getByRole('combobox',{name:`按${workbench.field}筛选`,exact:true}).click();
    const choices=page.getByRole('listbox',{name:`按${workbench.field}筛选`,exact:true});
    await checkPanel(choices);
    await choices.getByRole('option',{name:workbench.choice,exact:true}).click();
    await expect(choices.getByRole('option',{name:workbench.choice,exact:true})).toHaveAttribute('aria-selected','true');
    await page.screenshot({path:testInfo.outputPath(`${index}-筛选选项.png`)});
    await page.keyboard.press('Escape');
    await expect(choices).toHaveCount(0);
    await expect(filter).toBeVisible();
   }else if(workbench.field==='发货日期'){
    await filter.getByLabel('发货日期开始日期',{exact:true}).fill('2026-11-01');
    expect(latestRequest?.get('shippedFrom')).toBeNull();
    await filter.getByLabel('发货日期结束日期',{exact:true}).fill('2026-11-30');
   }else{
    await filter.getByRole('textbox',{name:'按操作事项筛选内容',exact:true}).fill('确认');
   }
   if(workbench.parameter==='view')await expect(page).toHaveURL(/view=active/);
   else if(workbench.parameter){
    const value=workbench.choice??(workbench.field==='发货日期'?'2026-11-01':'确认');
    await expect.poll(()=>latestRequest?.get(workbench.parameter!)).toBe(value);
    expect(latestRequest?.get('page')).toBe('1');
   }
   if(workbench.remaining){
    await expect(section.locator('tbody tr')).toHaveCount(1);
    await expect(section.locator('tbody tr')).toContainText(workbench.remaining);
   }
   await page.screenshot({path:testInfo.outputPath(`${index}-筛选.png`)});
   await filter.getByRole('button',{name:'清除',exact:true}).click();
   await expect(filter.locator('.wb-filter-row')).toHaveCount(0);
   if(workbench.parameter&&workbench.parameter!=='view')await expect.poll(()=>latestRequest?.get(workbench.parameter!)).toBeNull();
   if(workbench.remaining)await expect(section.locator('tbody tr')).toHaveCount(2);
   await page.keyboard.press('Escape');
   await expect(filter).toHaveCount(0);
   await expect(filterTrigger).toBeFocused();

   await section.getByRole('button',{name:'排序',exact:true}).click();
   const sort=page.getByRole('dialog',{name:'排序',exact:true});
   await checkPanel(sort);
   await expect(sort.getByText('设置排序条件',{exact:true})).toBeVisible();
   await sort.getByRole('button',{name:'添加排序'}).click();
   await expect(sort.getByRole('combobox',{name:'第 1 项排序字段'})).toContainText(workbench.sortField);
   const direction=sort.getByRole('button',{name:workbench.path.startsWith('/suppliers')||workbench.path==='/people'?/^降序/:/^升序/});
   await direction.click();
   await expect(direction).toHaveAttribute('aria-pressed','true');
   if(workbench.sortValue){
    if(workbench.path.startsWith('/suppliers'))await expect(page).toHaveURL(/sort=name-desc/);
    else await expect.poll(()=>latestRequest?.get('sort')).toBe(workbench.sortValue);
   }
   await page.screenshot({path:testInfo.outputPath(`${index}-排序.png`)});
   await page.keyboard.press('Escape');
   await expect(sort).toHaveCount(0);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  });
 }
}
