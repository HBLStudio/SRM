import {test,expect,type Page} from './e2e-test';

const buyer={id:'buyer-1',name:'测试采购',username:'buyer-1',role:'buyer',supplierId:null,mustChangePassword:false,avatarUrl:null};
const supplier={...buyer,id:'supplier-user',name:'供应商文员',role:'supplier',supplierId:'supplier-1'};
const order={id:'order-1',number:'PO-HELP-1',supplierName:'测试供应商',buyerName:'测试采购',sku:'HELP-SKU',material:'银',style:'戒指',specification:'',quality:'',requirements:'',unit:'件',dueDate:'2099-12-01',notes:'',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',status:'published',productionState:'normal',sourceConflict:false,pendingCount:0,warnings:[],updatedAt:'2026-11-25T01:00:00.000Z'};
const attentionOrders=[
 {...order,id:'review',number:'待核对单',purchaseNo:'待核对单',status:'review'},
 {...order,id:'reply',number:'待回复单',purchaseNo:'待回复单',pendingCount:1},
 {...order,id:'pause',number:'暂停协商单',purchaseNo:'暂停协商单',productionState:'pause_requested'},
 {...order,id:'source',number:'来源差异单',purchaseNo:'来源差异单',sourceConflict:true},
 {...order,id:'overdue',number:'逾期单',purchaseNo:'逾期单',dueDate:'2000-01-01'},
 {...order,id:'normal',number:'正常单',purchaseNo:'正常单'},
 {...order,id:'complete',number:'已发齐单',purchaseNo:'已发齐单',dueDate:'2000-01-01',remainingQuantity:'0',shippedQuantity:'10'},
 {...order,id:'no-date',number:'交期待核实单',purchaseNo:'交期待核实单',dueDate:''}
];

test('常用筛选跨刷新恢复，清除时取消尚未提交的搜索',async({page})=>{
 await mock(page);
 await page.goto('/orders?status=待发货&q=HELP-SKU');
 const search=page.getByRole('searchbox',{name:'搜索订单'});
 await expect(search).toHaveValue('HELP-SKU',{timeout:15000});
 await page.getByRole('button',{name:'保存常用筛选'}).click();
 await page.getByLabel('筛选名称').fill('本周交货');
 await page.getByRole('button',{name:'保存筛选'}).click();
 await search.fill('尚未提交的词');
 await page.getByRole('button',{name:'清除全部',exact:true}).click();
 await expect(search).toHaveValue('');
 await expect(page).toHaveURL(/\/orders$/);
 await page.reload();
 const presetTrigger=page.getByRole('combobox',{name:'常用筛选'});
 await presetTrigger.click();
 const presetListbox=page.getByRole('listbox',{name:'常用筛选'});
 await expect(presetListbox).toBeVisible();
 const presetVisual=await presetListbox.evaluate(el=>{
  const style=getComputedStyle(el);
  return {bg:style.backgroundColor,shadow:style.boxShadow};
 });
 expect(presetVisual.bg).toBe('rgb(255, 255, 255)');
 expect(presetVisual.shadow).not.toBe('none');
 await page.keyboard.press('Escape');
 await expect(presetListbox).toBeHidden();
 await expect(presetTrigger).toBeFocused();
 await presetTrigger.click();
 await page.getByRole('listbox',{name:'常用筛选'}).getByRole('option',{name:'本周交货',exact:true}).click();
 await expect(presetTrigger).toContainText('本周交货');
 const request=page.waitForRequest(value=>{const url=new URL(value.url());return url.pathname==='/api/orders'&&url.searchParams.get('status')==='待发货'&&url.searchParams.get('q')==='HELP-SKU';});
 await page.getByRole('button',{name:'应用',exact:true}).click();
 await request;
 await expect(search).toHaveValue('HELP-SKU');
 await page.getByRole('button',{name:'移除搜索条件：HELP-SKU'}).click();
 await expect(search).toHaveValue('');
 await expect(page.getByRole('button',{name:/^待发货/})).toHaveAttribute('aria-pressed','true');
});

test('供应商从通知直达对应方案，成功回复后铃铛更新',async({page},testInfo)=>{
 const pending={...order,purchaseNo:'PO-HELP-1',pendingCount:1,replyKind:'恢复生产确认',productionState:'resume_requested'};
 await mock(page,true,[pending]);
 let replied=false;
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:replied?{total:0,items:[]}:{total:1,items:[{orderId:'order-1',purchaseNo:'PO-HELP-1',sku:'HELP-SKU',reasons:['恢复生产确认']}]}}));
 await page.route('**/api/changes/active-change/resume-received',async route=>{replied=true;await route.fulfill({json:{ok:true}});});
 await page.route('**/api/orders/order-1',route=>route.fulfill({json:{...pending,shipments:[],draft:null,changes:[
  {id:'old-change',kind:'amend',status:'accepted',reason:'之前的方案',before:{quantity:'10'},proposed:{quantity:'10',dueDate:order.dueDate,revision:1}},
  {id:'active-change',kind:'cancel',status:replied?'resumed':'resuming',reason:'当前恢复生产方案',before:{quantity:'10'},proposed:{revision:1},resumeNotifiedAt:'2026-12-03T01:00:00.000Z'}
 ]}}));
 await page.setViewportSize({width:320,height:720});
 await page.goto('/orders');
 await expect(page.getByText('待我回复')).toHaveCount(0);
 const trigger=page.getByRole('button',{name:'通知中心',exact:true});
 await expect(trigger).toHaveAccessibleDescription('1 笔待办订单');
 await trigger.click();
 const notice=page.getByRole('region',{name:'通知中心'});
 await notice.getByRole('link',{name:/恢复生产确认/}).click();
 const selected=page.locator('#supplier-replies');
 await expect(page.getByRole('dialog',{name:/待办回复/})).toBeVisible();
 await expect(page.getByRole('region',{name:'当前执行安排'})).toHaveCount(0);
 await expect(selected).not.toContainText('之前的方案');
 await expect(selected).toContainText('当前恢复生产方案');
 await expect(selected.getByRole('button',{name:'我已收到，同意恢复生产'})).toBeEnabled();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
 await page.screenshot({path:testInfo.outputPath('pending-reply-320.png')});
 await page.setViewportSize({width:1440,height:900});
 await page.screenshot({path:testInfo.outputPath('pending-reply-1440.png')});
 await selected.getByRole('button',{name:'我已收到，同意恢复生产'}).click();
 await expect(page.getByRole('dialog',{name:/待办回复/})).toHaveCount(0);
 await expect(trigger.locator('.notification-count')).toHaveCount(0);
});
async function mock(page:Page,isSupplier=false,orders:typeof order[]=[order]){
 await page.route('**/api/auth/me',route=>route.fulfill({json:isSupplier?supplier:buyer}));
 if(isSupplier)await page.route('**/api/dispatch-batches?**',route=>{
  const params=new URL(route.request().url()).searchParams;
  const search=params.get('q')??'';
  const items=orders.filter(entry=>[entry.number,entry.sku,entry.supplierName].some(value=>value.includes(search))).map(entry=>({
   id:entry.id,supplierName:entry.supplierName,purchaseNos:[entry.number],orderCount:1,orderStatus:'待发货',
   fileName:`${entry.supplierName}-${entry.number}-26121401.xlsx`,downloadUrl:`/api/dispatch-batches/${entry.id}/download`,dispatchedAt:entry.updatedAt
  }));
  return route.fulfill({json:{items,total:items.length,page:1,pageSize:Number(params.get('pageSize'))}});
 });
 const overdue=(o:typeof order)=>o.status==='published'&&!!o.dueDate&&o.dueDate<'2026-11-26'&&Number(o.remainingQuantity)>0;
 const needsAttention=(o:typeof order)=>o.status==='review'||o.pendingCount>0||o.productionState!=='normal'||o.sourceConflict||overdue(o);
 const attention=orders.filter(needsAttention);
 const notifications=isSupplier?orders.filter(o=>o.pendingCount>0):attention;
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:notifications.length,items:notifications.map(o=>({
  orderId:o.id,purchaseNo:o.number,sku:o.sku,...(!isSupplier?{supplierName:o.supplierName}:{}),
  reasons:isSupplier?[('replyKind' in o?o.replyKind:'订单变更')]:[
   o.status==='review'?'待下发':'',o.pendingCount>0?'待协商回复':'',o.productionState!=='normal'?'生产协商':'',
   o.sourceConflict?'来源差异待核对':'',overdue(o)?'逾期未发齐':''
  ].filter(Boolean)
 }))}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{review:orders.filter(o=>o.status==='review').length,pendingShip:orders.filter(o=>o.status==='published'&&Number(o.remainingQuantity)>0).length,replies:orders.filter(o=>o.pendingCount>0).length,overdue:orders.filter(overdue).length,complete:orders.filter(o=>o.status==='published'&&o.remainingQuantity==='0').length},attention,attentionTotal:attention.length,supplierNames:[...new Set(orders.map(o=>o.supplierName))]}}));
 await page.route('**/api/orders?**',route=>{
  const q=new URL(route.request().url()).searchParams,status=q.get('status'),search=q.get('q')??'';
  const rows=orders.filter(o=>(!q.get('replies')||o.pendingCount>0)&&(!search||[o.number,o.sku,o.supplierName].some(v=>v.includes(search)))&&(!status||status==='需关注'&&needsAttention(o)||(status==='待下发'||status==='待核对')&&o.status==='review'||status==='已逾期'&&overdue(o)));
  const page=Number(q.get('page')??1),pageSize=Number(q.get('pageSize')??20);
  return route.fulfill({json:{items:rows.slice((page-1)*pageSize,page*pageSize),total:rows.length,page,pageSize}});
 });
}

test('首页自动进入采购订单，状态栏仅显示五个常用状态',async({page})=>{
 await mock(page,false,attentionOrders);
 await page.goto('/');
 await expect(page).toHaveURL(/\/orders$/);
 await expect(page.locator('.sidebar .brand-copy')).toHaveText('尚达 SRM');
 await expect(page).toHaveTitle('尚达 SRM | 采购订单');
 await expect(page.getByRole('link',{name:'工作台',exact:true})).toHaveCount(0);
 const statusTabs=page.getByLabel('订单筛选').getByRole('button');
 for(const width of [1697,320]){
  await page.setViewportSize({width,height:956});
  await expect(statusTabs.locator('span')).toHaveText(['全部','待下发','待发货','已逾期','已发齐']);
  await expect(page.getByText('绿色：符合条件时可编辑',{exact:true})).toHaveCount(0);
  await expect(page.getByText('单元格按每笔订单的实际状态区分',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('columnheader',{name:'采购单号',exact:true})).toHaveCSS('background-color','rgb(221, 243, 235)');
 }
});

test('共用顶栏不再提供搜索，采购与供应商仍可在订单表格搜索',async({page})=>{
 for(const isSupplier of [false,true]){
  await mock(page,isSupplier,[order,{...order,id:'other',number:'PO-OTHER',sku:'OTHER-SKU'}]);
  await page.goto('/orders');
  await expect(page.locator('.main-content h1.visually-hidden')).toHaveText(isSupplier?'我的订单':'采购订单');
  await expect(page.locator('.topbar').getByRole('searchbox')).toHaveCount(0);
  const rows=page.locator(isSupplier?'.dispatch-batch-table tbody tr':'.order-row');
  await expect(rows).toHaveCount(2);
  await page.getByRole('searchbox',{name:isSupplier?'搜索采购订单':'搜索订单',exact:true}).fill('HELP-SKU');
  await expect(rows).toHaveCount(1);
  if(isSupplier)await expect(rows.getByRole('button',{name:order.number,exact:true})).toBeVisible();
  else{
   await expect(rows).toContainText('待填写');
   await expect(rows).toContainText('HELP-SKU');
  }
 }
});

test('通知展示待办并直接打开完整的需关注范围',async({page},testInfo)=>{
 await mock(page,false,attentionOrders);
 await page.goto('/orders?q=正常单&page=2');
 const trigger=page.getByRole('button',{name:'通知中心',exact:true});
 await expect(trigger).toHaveAccessibleDescription('5 笔待办订单');
 await trigger.click();
 const panel=page.getByRole('region',{name:'通知中心',exact:true});
 await expect(panel.getByRole('listitem')).toHaveCount(5);
 const overdue=panel.getByRole('link',{name:/逾期单/});
 await expect(overdue).toHaveAttribute('href','/orders?order=overdue');
 await expect(overdue).toContainText('逾期未发齐');
 for(const width of [320,1440]){
  await page.setViewportSize({width,height:900});
  await expect(panel).toBeInViewport({ratio:1});
  expect(await panel.evaluate(element=>getComputedStyle(element).backgroundColor)).toBe('rgb(255, 255, 255)');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.body.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({path:testInfo.outputPath(`notifications-${width}.png`)});
 }
 await expect(page.locator('dialog[open]')).toHaveCount(0);
 await panel.getByRole('link',{name:'查看需关注订单'}).click();
 await expect(panel).toHaveCount(0);
 const attentionFilter=page.getByRole('button',{name:'移除状态条件：需关注'});
 await expect(attentionFilter).toBeVisible();
 await expect(page.getByRole('searchbox',{name:'搜索订单',exact:true})).toHaveValue('');
 await expect(page.locator('.order-row')).toHaveCount(5);
 for(const name of ['待核对单','待回复单','暂停协商单','来源差异单','逾期单'])await expect(page.locator('.order-row').filter({hasText:name})).toBeVisible();
 await expect(page.locator('.order-row').filter({hasText:'交期待核实单'})).toHaveCount(0);
 await attentionFilter.click();
 await expect(page.getByRole('button',{name:/^全部/})).toHaveAttribute('aria-pressed','true');
 await page.goto('/');
 await expect(page).toHaveURL(/\/orders$/);
});

test('通知区分读取中、失败和空状态，失败时可重试',async({page})=>{
 await mock(page);
 let releaseFirstResponse:()=>void=()=>{};
 const firstResponse=new Promise<void>(resolve=>{releaseFirstResponse=resolve;});
 let shouldFail=true;
 await page.route('**/api/orders/notifications',async route=>{
  if(shouldFail){
   await firstResponse;
   await route.fulfill({status:503,json:{message:'读取失败',requestId:'notice-test-503'}});
  }else await route.fulfill({json:{total:0,items:[]}});
 });
 await page.goto('/orders');
 const trigger=page.getByRole('button',{name:'通知中心',exact:true});
 await trigger.click();
 const panel=page.getByRole('region',{name:'通知中心',exact:true});
 try{await expect(panel.getByRole('status')).toHaveText('正在读取通知…');}
 finally{releaseFirstResponse();}
 await expect(panel.getByRole('alert')).toContainText('通知读取失败');
 await expect(panel.getByText('暂无需关注订单')).toHaveCount(0);
 await expect(trigger.locator('.notification-count')).toHaveCount(0);
 shouldFail=false;
 await panel.getByRole('button',{name:'重试',exact:true}).click();
 await expect(panel.getByText('暂无需关注订单',{exact:true})).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(panel).toBeHidden();
 await expect(trigger).toBeFocused();
});

test('帮助与订单并排且不阻止筛选，任务说明可展开并用Esc返回入口',async({page})=>{
 await mock(page);
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/orders');
 const trigger=page.getByRole('button',{name:'帮助',exact:true});
 await trigger.click();
 const panel=page.getByRole('complementary',{name:'页面帮助',exact:true});
 await expect(panel).toBeVisible();
 await expect(page.locator('dialog[open]')).toHaveCount(0);
 await panel.getByRole('button',{name:'如何核对并发布订单'}).click();
 await expect(panel).toContainText('发布前待核对');
 const main=await page.locator('#main').boundingBox(),help=await panel.boundingBox();
 expect(main!.x+main!.width).toBeLessThanOrEqual(help!.x);
 await page.getByLabel('订单筛选').getByRole('button',{name:/^待下发/}).click();
 await expect(page.getByLabel('订单筛选').getByRole('button',{name:/^待下发/})).toHaveAttribute('aria-pressed','true');
 await expect(panel).toBeVisible();
 await page.getByLabel('订单筛选').getByRole('button',{name:/^全部/}).click();
 await expect(page.locator('.order-row')).toHaveCount(1);
 await page.screenshot({path:'.local/screenshots/help-panel-1440.png'});
 await page.keyboard.press('Escape');
 await expect(panel).toHaveCount(0);
 await expect(trigger).toBeFocused();
});

test('通知轻量面板支持重复点击、外部点击与Esc关闭',async({page})=>{
 await mock(page);
 await page.goto('/orders');
 const trigger=page.getByRole('button',{name:'通知中心',exact:true});
 const panel=page.getByRole('region',{name:'通知中心',exact:true});
 await trigger.click();await expect(panel).toBeVisible();
 const bounds=await panel.boundingBox();
 expect(bounds!.height).toBeLessThan(360);
 await trigger.click();await expect(panel).toHaveCount(0);
 await trigger.click();
 await page.getByRole('button',{name:/^全部/}).click();
 await page.getByRole('searchbox',{name:'搜索订单',exact:true}).fill('HELP');
 await expect(panel).toHaveCount(0);
 await expect(page.getByRole('searchbox',{name:'搜索订单',exact:true})).toHaveValue('HELP');
 await trigger.click();await page.keyboard.press('Escape');
 await expect(panel).toHaveCount(0);await expect(trigger).toBeFocused();
});

test('帮助与通知在手机、平板和办公屏幕可读可关且没有页面溢出',async({page})=>{
 await mock(page);
 for(const width of [375,768,1024,1440]){
  await page.setViewportSize({width,height:900});await page.goto('/orders');
  await page.getByRole('button',{name:'帮助',exact:true}).click();
  const help=page.getByRole('complementary',{name:'页面帮助',exact:true});
  await expect(help).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  const close=help.getByRole('button',{name:'收起页面帮助'});
  await expect(close).toBeInViewport();
  if(width<1024){const bounds=await close.boundingBox();expect(bounds!.width).toBeGreaterThanOrEqual(44);expect(bounds!.height).toBeGreaterThanOrEqual(44);}
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(width===375)await page.screenshot({path:'.local/screenshots/help-panel-375.png'});
  await close.click();
  await page.getByRole('button',{name:'通知中心',exact:true}).click();
  const notice=page.getByRole('region',{name:'通知中心',exact:true});
  await expect(notice).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(width===375||width===1440)await page.screenshot({path:`.local/screenshots/notification-panel-${width}.png`});
  await notice.getByRole('button',{name:'关闭通知中心'}).click();
 }
});

test('供应商旧入口转到合同变更，刷新不再显示旧页面',async({page})=>{
 await mock(page,true);
 await page.route('**/api/contract-notices?**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:20}}));
 await page.goto('/replies');
 await expect(page).toHaveURL(/\/changes$/);
 await expect(page.getByText('暂无合同变更')).toBeVisible();
 await page.reload();
 await expect(page.getByText('暂无合同变更')).toBeVisible();
 await expect(page.getByText(/待我回复|协商与取消/)).toHaveCount(0);
});

test('供应商通知进入变更记录，帮助使用供应商任务说明',async({page})=>{
 await mock(page,true);
 await page.route('**/api/contract-notices?**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:20}}));
 await page.goto('/orders');
 await page.getByRole('button',{name:'通知中心',exact:true}).click();
 const notice=page.getByRole('region',{name:'通知中心',exact:true});
 await expect(notice.getByRole('link',{name:'查看需关注订单'})).toHaveCount(0);
 await notice.getByRole('link',{name:'查看变更记录'}).click();
 await expect(page.getByRole('heading',{name:'变更记录',exact:true})).toBeAttached();
 await page.getByRole('button',{name:'帮助',exact:true}).click();
 const help=page.getByRole('complementary',{name:'页面帮助',exact:true});
 await help.getByRole('button',{name:'如何跟进合同变更'}).click();
 await expect(help).toContainText('确认变更');
 await expect(help.getByRole('button',{name:'如何核对并发布订单'})).toHaveCount(0);
});

test('内部人员帮助说明采购员和跟单员由 AIBJ 同步',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:{...buyer,role:'superadmin'}}));
 await page.route('**/api/admin/users',route=>route.fulfill({json:[]}));
 await page.route('**/api/suppliers',route=>route.fulfill({json:[]}));
 await page.goto('/accounts');
 await expect(page.getByRole('heading',{name:'采购员名单',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'帮助',exact:true}).click();
 const help=page.getByRole('complementary',{name:'页面帮助',exact:true});
 await help.getByRole('button',{name:'采购员和跟单员从哪里来'}).click();
 await expect(help).toContainText('在尚达 PCM 维护人员角色');
 await expect(help.getByRole('button',{name:'如何核对并发布订单'})).toHaveCount(0);
});


test('订单切换每页四档并按服务端翻页及跨页搜索',async({page})=>{
 const rows=Array.from({length:41},(_,i)=>({...order,id:`order-${i}`,number:`PO-PAGE-${i}`,purchaseNo:`PO-PAGE-${i}`,sku:i===40?'跨页目标':'常规产品'}));
 await mock(page,false,rows);
 await page.goto('/orders');
 await expect(page.locator('.stats')).toHaveCount(0);
 const footer=page.locator('.table-foot');
 const pagination=footer.getByRole('navigation',{name:'订单分页'});
 const sizeControl=pagination.getByRole('combobox',{name:'每页数量'});
 const previous=pagination.getByRole('button',{name:'上一页',exact:true});
 const next=pagination.getByRole('button',{name:'下一页',exact:true});
 const visibleRows=page.locator('.order-row');
 const orderRequest=(conditions:Record<string,string>)=>page.waitForRequest(request=>{
  const url=new URL(request.url());
  return url.pathname==='/api/orders'&&Object.entries(conditions).every(([key,value])=>url.searchParams.get(key)===value);
 });
 await expect(sizeControl.getByRole('option')).toHaveText(['10','50','100','500']);
 await expect(sizeControl).toHaveValue('10');
 await expect(footer).toContainText('共 41 笔');
 await expect(visibleRows).toHaveCount(10);
 await expect(previous).toBeDisabled();
 const nextRequest=orderRequest({page:'2',pageSize:'10'});
 await next.click();await nextRequest;
 await expect(pagination).toContainText('第 2 / 5 页');
 await expect(visibleRows.first()).toContainText('PO-PAGE-10');
 await expect(footer).toContainText('共 41 笔');
 const pageInput=pagination.getByRole('textbox',{name:'页码'});
 await pageInput.fill('5');await pageInput.press('Enter');
 await expect(pagination).toContainText('第 5 / 5 页');
 await expect(visibleRows.first()).toContainText('PO-PAGE-40');
 await pageInput.fill('0');await pageInput.press('Enter');
 await expect(pagination).toContainText('第 5 / 5 页');
 await expect(pageInput).toHaveValue('5');
 await pageInput.fill('99');await pageInput.press('Enter');
 await expect(pagination).toContainText('第 5 / 5 页');
 await previous.click();
 await expect(pagination).toContainText('第 4 / 5 页');
 await expect(visibleRows.first()).toContainText('PO-PAGE-30');
 await page.getByRole('navigation',{name:'订单分页'}).getByRole('button',{name:'上一页',exact:true}).click();
 await expect(visibleRows.first()).toContainText('PO-PAGE-20');
 await page.getByRole('navigation',{name:'订单分页'}).getByRole('button',{name:'上一页',exact:true}).click();
 await expect(visibleRows.first()).toContainText('PO-PAGE-10');
 await page.getByRole('navigation',{name:'订单分页'}).getByRole('button',{name:'上一页',exact:true}).click();
 await expect(visibleRows.first()).toContainText('PO-PAGE-0');
 await next.click();
 await expect(pagination).toContainText('第 2 / 5 页');
 for(const size of ['50','100','500']){
  const request=orderRequest({page:'1',pageSize:size});
  await sizeControl.selectOption(size);
  await request;
  await expect(visibleRows).toHaveCount(41);
  await expect(pagination).toContainText('第 1 / 1 页');
  await expect(previous).toBeDisabled();
  await expect(next).toBeDisabled();
 }
 await page.reload();
 await expect(sizeControl).toHaveValue('500');
 await sizeControl.selectOption('10');
 await expect(pagination).toContainText('第 1 / 5 页');
 await next.click();
 await expect(pagination).toContainText('第 2 / 5 页');
 const input=page.getByRole('searchbox',{name:'搜索订单',exact:true});
 const searchRequest=orderRequest({q:'跨页目标',page:'1',pageSize:'10',paged:'1'});
 await input.fill('跨页目标');
 await searchRequest;
 await expect(visibleRows).toHaveCount(1);
 await expect(visibleRows).toContainText('PO-PAGE-40');
 await expect(input).toBeFocused();
});

test('订单单页和空列表在桌面与窄屏都可调整每页数量',async({page},testInfo)=>{
 const rows=attentionOrders.map(entry=>({...entry,sku:'分页样例'}));
 await mock(page,false,rows);
 await page.goto('/orders');
 const footer=page.locator('.table-foot');
 const pagination=footer.getByRole('navigation',{name:'订单分页'});
 const sizeControl=pagination.getByRole('combobox',{name:'每页数量'});
 const previous=pagination.getByRole('button',{name:'上一页',exact:true});
 const next=pagination.getByRole('button',{name:'下一页',exact:true});
 await expect(footer).toContainText('共 8 笔');
 for(const width of [1440,320]){
  await page.setViewportSize({width,height:800});
  await footer.scrollIntoViewIfNeeded();
  await expect(sizeControl).toBeInViewport({ratio:1});
  await expect(previous).toBeInViewport({ratio:1});
  await expect(next).toBeInViewport({ratio:1});
  await page.screenshot({path:testInfo.outputPath(`order-pagination-${width}.png`)});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.body.clientWidth)).toBeLessThanOrEqual(0);
 }
 await expect(previous).toBeDisabled();
 await expect(next).toBeDisabled();
 const input=page.getByRole('searchbox',{name:'搜索订单',exact:true});
 await input.fill('无符合记录');
 await expect(footer).toContainText('当前没有符合条件的记录');
 await expect(sizeControl).toBeEnabled();
 const emptyRequest=page.waitForRequest(request=>{
  const url=new URL(request.url());
  return url.pathname==='/api/orders'&&url.searchParams.get('q')==='无符合记录'&&url.searchParams.get('page')==='1'&&url.searchParams.get('pageSize')==='50';
 });
 await sizeControl.selectOption('50');
 await emptyRequest;
 await expect(footer).toContainText('当前没有符合条件的记录');
});

test('空的合同变更列表仍保留统一页脚与每页设置',async({page},testInfo)=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/contract-notices?**',route=>route.fulfill({json:{items:[],total:0,pending:0,page:1,pageSize:10}}));
 await page.goto('/changes');
 const footer=page.locator('.table-foot');
 await expect(footer).toContainText('当前没有符合条件的记录');
 const pagination=footer.getByRole('navigation',{name:'合同变更分页'});
 await expect(pagination.getByRole('textbox',{name:'页码'})).toHaveValue('1');
 await expect(pagination.getByRole('button',{name:'上一页'})).toBeDisabled();
 await expect(pagination.getByRole('button',{name:'下一页'})).toBeDisabled();
 await expect(pagination.getByRole('combobox',{name:'每页数量'}).getByRole('option')).toHaveText(['10','50','100','500']);
 for(const width of [1440,320]){
  await page.setViewportSize({width,height:800});
  await expect(footer).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:testInfo.outputPath(`empty-changes-pagination-${width}.png`)});
 }
});

test('中文输入组合结束后才防抖查询，清空恢复完整结果',async({page})=>{
 await mock(page,false,[{...order,sku:'中文目标'}]);
 const queries:string[]=[];
 page.on('request',request=>{const url=new URL(request.url());if(url.pathname==='/api/orders'&&url.searchParams.get('q'))queries.push(url.searchParams.get('q')!);});
 await page.clock.install();
 await page.goto('/orders');
 await expect(page.locator('.order-row')).toHaveCount(1);
 const input=page.getByRole('searchbox',{name:'搜索订单',exact:true});
 await input.dispatchEvent('compositionstart');
 await input.fill('zhongwen');
 await page.clock.fastForward(500);
 expect(queries).toEqual([]);
 await input.fill('中文目标');
 await input.dispatchEvent('compositionend',{data:'中文目标'});
 await page.clock.fastForward(500);
 await expect.poll(()=>queries).toEqual(['中文目标']);
 await expect(input).toHaveValue('中文目标');
 await page.getByRole('button',{name:'清空搜索',exact:true}).click();
 await expect(input).toHaveValue('');
 await expect(page.locator('.order-row')).toHaveCount(1);
 await expect(page).not.toHaveURL(/q=/);
});

test('订单页码超出真实总页数时自动回到最后一页',async({page})=>{
 await mock(page);
 await page.goto('/orders?page=99');
 await expect(page.locator('.order-row')).toHaveCount(1);
 await expect(page).not.toHaveURL(/page=99/);
 await expect(page.locator('.table-foot')).toContainText('共 1 笔');
});

test('我的订单与采购订单页脚在桌面居中对齐且在窄屏不重叠无溢出',async({page},testInfo)=>{
 const supplierUser={id:'user-sup',name:'黄彬琳',username:'ceshi',role:'supplier',supplierId:'sup-1',supplierName:'全部供应商测试',allSuppliers:true,authType:'password'};
 const dispatchItems=[
  {id:'batch-1',supplierId:'sup-1',supplierName:'易发配件',category:'供应商合同-银',purchaseNos:['100'],fileName:'20261211-1.xlsx',orderCount:2,totalQuantity:100,dispatchedAt:'2026-12-11T07:07:33.000Z',dispatchedBy:'user-1',dispatchedByName:'黄彬琳',downloadedAt:null,downloadUrl:'/api/dispatch-batches/batch-1/download'},
  {id:'batch-2',supplierId:'sup-2',supplierName:'晨晨珠宝',category:'供应商合同-银',purchaseNos:['300','400'],fileName:'20261209-1.xlsx',orderCount:2,totalQuantity:80,dispatchedAt:'2026-12-09T08:42:40.000Z',dispatchedBy:'user-2',dispatchedByName:'耿香兰',downloadedAt:'2026-12-10T02:00:00.000Z',downloadUrl:'/api/dispatch-batches/batch-2/download'}
 ];
 await page.route('**/api/auth/me',route=>route.fulfill({json:supplierUser}));
 await page.route('**/api/dispatch-batches?**',route=>route.fulfill({json:{items:dispatchItems,total:2,page:1,pageSize:10,filterOptions:{suppliers:['易发配件','晨晨珠宝'],categories:['供应商合同-银']}}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:10}}));
 await page.route('**/api/contract-notices?**',route=>route.fulfill({json:{items:[],total:0,pending:0,page:1,pageSize:10}}));
 await page.goto('/orders');
 const footer=page.locator('.table-foot');
 const summary=footer.locator('.pagination-summary');
 const pages=footer.locator('.pagination-pages');
 const size=footer.locator('.pagination-size');
 await expect(summary).toContainText('显示 1–2 份，共 2 份');

 for(const viewport of [{width:1696,height:956},{width:1366,height:768}]){
  await page.setViewportSize(viewport);
  await expect(footer).toBeInViewport();
  const box=await footer.boundingBox();
  const summaryBox=await summary.boundingBox();
  const pagesBox=await pages.boundingBox();
  const sizeBox=await size.boundingBox();
  expect(box&&summaryBox&&pagesBox&&sizeBox).toBeTruthy();
  const footCenter=box!.x+box!.width/2;
  const pagesCenter=pagesBox!.x+pagesBox!.width/2;
  expect(Math.abs(pagesCenter-footCenter)).toBeLessThanOrEqual(2);
  expect(summaryBox!.x+summaryBox!.width).toBeLessThanOrEqual(pagesBox!.x);
  expect(pagesBox!.x+pagesBox!.width).toBeLessThanOrEqual(sizeBox!.x);
  expect(Math.abs((pagesBox!.y+pagesBox!.height/2)-(sizeBox!.y+sizeBox!.height/2))).toBeLessThanOrEqual(2);
  expect(box!.x+box!.width-(sizeBox!.x+sizeBox!.width)).toBeLessThanOrEqual(24);
  await page.screenshot({path:testInfo.outputPath(`supplier-orders-pagination-${viewport.width}.png`)});
 }

 for(const width of [480,320]){
  await page.setViewportSize({width,height:800});
  await footer.scrollIntoViewIfNeeded();
  await expect(pages).toBeInViewport({ratio:1});
  await expect(size).toBeInViewport({ratio:1});
  const pagesBox=await pages.boundingBox();
  const sizeBox=await size.boundingBox();
  expect(pagesBox&&sizeBox).toBeTruthy();
  const horizontalOverlap=pagesBox!.x<sizeBox!.x+sizeBox!.width&&pagesBox!.x+pagesBox!.width>sizeBox!.x;
  const verticalOverlap=pagesBox!.y<sizeBox!.y+sizeBox!.height&&pagesBox!.y+pagesBox!.height>sizeBox!.y;
  expect(horizontalOverlap&&verticalOverlap).toBe(false);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:testInfo.outputPath(`supplier-orders-pagination-${width}.png`)});
 }
});
