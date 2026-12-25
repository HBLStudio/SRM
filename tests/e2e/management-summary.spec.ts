import {test,expect} from './e2e-test';

const administrator={id:'test-admin',name:'测试管理员',username:'test-admin',role:'superadmin',supplierId:null,mustChangePassword:false,avatarUrl:null};

test.beforeEach(async({page})=>{
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{environment:'development'}}));
 await page.route('**/api/auth/me',route=>route.fulfill({json:administrator}));
 await page.route('**/api/suppliers',route=>route.fulfill({json:[
  {id:'supplier-1',source_id:'source-1',name:'合作中供应商',buyer_id:'buyer-1',buyer_name:'测试采购',contact_name:'联系人甲',phone:'',active:true,buyer_valid:true},
  {id:'supplier-2',source_id:'source-2',name:'已停用供应商',buyer_id:'buyer-1',buyer_name:'测试采购',contact_name:'联系人乙',phone:'',active:false,buyer_valid:true}
 ]}));
 await page.route('**/api/admin/users',route=>route.fulfill({json:[
  {id:'buyer-1',display_name:'测试采购',role:'buyer',active:true},
  {id:'supplier-user',display_name:'供应商文员',username:'supplier-login',role:'supplier',supplier_id:'supplier-1',active:true},
  {id:'admin-1',display_name:'测试管理员',role:'admin',active:true}
 ]}));
 await page.route('**/api/integration-events?**',route=>route.fulfill({json:[
  {event_id:'event-1',order_id:'order-1',display_no:'推送单据一',seq:1,result:'已接收',receipt_id:'receipt-1',received_at:'2026-11-25T01:00:00.000Z',business_status:'待业务核对'}
 ]}));
 await page.route('**/api/admin/audit?**',route=>route.fulfill({json:[
  {id:'audit-1',action:'采购负责人交接',actor_name:'测试管理员',supplier_name:'合作中供应商',detail:{toName:'测试采购',reason:'工作交接'},created_at:'2026-11-25T01:00:00.000Z'}
 ]}));
});

test('供应商管理、内部人员权限和系统记录在标题旁显示真实范围计数',async({page})=>{
 await page.goto('/suppliers');
 await expect(page.locator('.page-status')).toHaveText('共 2 家 · 合作中 1 家');
 await expect(page.getByText('supplier-login',{exact:true})).toBeVisible();
 await expect(page.getByText('显示合作中的供应商及名下登录账号',{exact:true})).toHaveCount(0);
 await expect(page.getByText('正式运行环境',{exact:true})).toHaveCount(0);
 await expect(page.getByText('正式业务资料',{exact:true})).toHaveCount(0);

 await page.goto('/people');
 const groups=page.getByRole('group',{name:'人员分区'});
 await expect(groups.getByRole('button')).toHaveText(['全部','采购员1 人','跟单员0 人','管理员1 人']);

 await page.goto('/records');
 await expect(page.locator('.page-status')).toHaveText('共 1 条 · 当前载入 1 条');
});

test('供应商列表默认显示合作中，切换全部状态后会记住选择',async({page})=>{
 await page.goto('/suppliers');
 await expect(page.getByRole('button',{name:'合作中',exact:true})).toHaveAttribute('aria-pressed','true');
 await expect(page.getByRole('heading',{name:'合作中供应商'})).toBeVisible();
 await expect(page.getByRole('heading',{name:'已停用供应商'})).toHaveCount(0);
 await page.getByRole('button',{name:'全部状态',exact:true}).click();
 await expect(page.getByRole('heading',{name:'已停用供应商'})).toBeVisible();
 await page.getByRole('link',{name:'内部人员权限',exact:true}).click();
 await page.getByRole('link',{name:'供应商管理',exact:true}).click();
 await expect(page.getByRole('heading',{name:'已停用供应商'})).toBeVisible();
});

test('供应商档案和账号同时刷新失败时只显示一处汇总提示',async({page})=>{
 await page.goto('/suppliers');
 await expect(page.getByRole('heading',{name:'合作中供应商'})).toBeVisible();
 await page.unroute('**/api/suppliers');
 await page.unroute('**/api/admin/users');
 await page.route('**/api/suppliers',route=>route.fulfill({status:503,json:{message:'操作未完成，请稍后重试',requestId:'supplier-request'}}));
 await page.route('**/api/admin/users',route=>route.fulfill({status:503,json:{message:'操作未完成，请稍后重试',requestId:'accounts-request'}}));
 await page.getByRole('link',{name:'内部人员权限',exact:true}).click();
 await page.getByRole('link',{name:'供应商管理',exact:true}).click();
 await expect(page.getByRole('alert')).toHaveCount(1);
 await expect(page.getByRole('alert')).toContainText('供应商档案');
 await expect(page.getByRole('alert')).toContainText('账号信息');
 await expect(page.locator('.read-status-reasons')).toHaveText('供应商档案、账号信息：操作未完成，请稍后重试');
 await expect(page.getByRole('alert').getByRole('button',{name:'重试'})).toHaveCount(2);
 await expect(page.getByRole('heading',{name:'合作中供应商'})).toBeVisible();
});

test('首次读取账号失败时提示重试，不显示零个账号',async({page})=>{
 let failed=true;
 await page.route('**/api/admin/users',route=>failed
  ?route.fulfill({status:503,json:{message:'暂时无法读取账号'}})
  :route.fulfill({json:[{id:'supplier-user',display_name:'供应商文员',username:'supplier-login',role:'supplier',supplier_id:'supplier-1',active:true}]}));
 await page.goto('/suppliers');
 await expect(page.getByRole('alert')).toHaveCount(1);
 await expect(page.getByRole('alert')).toContainText('账号信息');
 await expect(page.getByRole('heading',{name:'合作中供应商'})).toBeVisible();
 await expect(page.getByText('登录账号（0）')).toHaveCount(0);
 await expect(page.getByText('暂未分配供应商登录账号')).toHaveCount(0);
 failed=false;
 await page.getByRole('alert').getByRole('button',{name:'重试'}).click();
 await expect(page.getByText('supplier-login',{exact:true})).toBeVisible();
 await expect(page.getByRole('alert')).toHaveCount(0);
});

test('系统记录合并接入与操作日志页签，操作日志标明范围和详情并支持空状态',async({page})=>{
 await page.goto('/records');
 await expect(page.getByRole('tab',{name:'尚达 PCM 推送接入'})).toHaveAttribute('aria-selected','true');
 await expect(page.getByRole('link',{name:'推送单据一'})).toBeVisible();
 await page.getByRole('tab',{name:'操作日志'}).click();
 await expect(page.getByRole('tab',{name:'操作日志'})).toHaveAttribute('aria-selected','true');
 await expect(page.getByText(/工作交接/)).toBeVisible();

 await page.route('**/api/admin/audit?**',route=>route.fulfill({json:[]}));
 await page.goto('/audit');
 await expect(page.locator('.page-status')).toHaveText('共 0 条 · 当前载入 0 条');
 await expect(page.getByText('暂无操作记录。',{exact:true})).toBeVisible();
});

test('正式接入回执区分接收时状态与订单当前状态，不显示旧的附件联调警告',async({page})=>{
 await page.route('**/api/auth/options',route=>route.fulfill({json:{environment:'production'}}));
 await page.goto('/records');
 await expect(page.getByText('待业务核对（接收时）',{exact:true})).toBeVisible();
 await expect(page.getByRole('table',{name:'采购推送接入回执'})).toBeVisible();
 await expect(page.getByRole('link',{name:'推送单据一'})).toHaveAttribute('href','/orders?order=order-1');
 await expect(page.getByText('附件通道联调完成后方可发布',{exact:false})).toHaveCount(0);
});

test('接入记录刷新失败时保留上次成功读取内容',async({page})=>{
 let failed=false;
 await page.unroute('**/api/integration-events?**');
 await page.route('**/api/integration-events?**',route=>failed
  ?route.fulfill({status:503,json:{message:'接入记录暂时无法读取'}})
  :route.fulfill({json:[{event_id:'event-1',display_no:'推送单据一',seq:1,result:'已接收',receipt_id:'receipt-1',received_at:'2026-11-25T01:00:00.000Z',business_status:'待业务核对'}]}));
 await page.goto('/integration');
 await expect(page.getByRole('heading',{name:'推送单据一'})).toBeVisible();
 failed=true;
 await page.getByRole('tab',{name:'操作日志'}).click();
 await page.getByRole('tab',{name:'尚达 PCM 推送接入'}).click();
 await expect(page.getByRole('alert')).toContainText('接入记录暂时无法读取');
 await expect(page.getByRole('heading',{name:'推送单据一'})).toBeVisible();
});

test('管理页面在手机、平板和办公屏幕宽度不横向溢出',async({page})=>{
 for(const width of [375,768,1024,1440]){
  await page.setViewportSize({width,height:900});
  await page.goto('/people');
  await expect(page.getByRole('heading',{name:'内部人员权限',exact:true})).toBeVisible();
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth);
  expect(overflow,`内部人员权限页面在 ${width}px 横向溢出`).toBe(false);
  if(width===375){
   const clippedNavigation=await page.locator('.sidebar nav a').evaluateAll(links=>links.some(link=>{const rect=link.getBoundingClientRect();return rect.left<0||rect.right>window.innerWidth;}));
   expect(clippedNavigation,'手机宽度下内部导航项应全部完整可见').toBe(false);
  }
  if(width===375||width===1440)await page.screenshot({path:`.local/screenshots/management-${width}.png`,fullPage:false});
 }
});

test('供应商管理页以表格形式展示档案与登录账号，并在手机、平板和办公屏幕不横向溢出',async({page})=>{
 await page.route('**/api/suppliers',route=>route.fulfill({json:[
  {id:'supplier-1',source_id:'source-1',name:'军盛纯银',buyer_id:'buyer-1',buyer_name:'赖雪丽',contact_name:'联系人甲',phone:'13800138000',lead_days:15,active:true,buyer_valid:true},
  {id:'supplier-2',source_id:'source-2',name:'向先生',buyer_id:'buyer-1',buyer_name:'黄亚晓',contact_name:'',phone:'',lead_days:null,active:true,buyer_valid:true},
  {id:'supplier-3',source_id:'source-3',name:'易发配件（串珠款）',buyer_id:'buyer-1',buyer_name:'布青露',contact_name:'',phone:'',lead_days:null,active:true,buyer_valid:false}
 ]}));
 await page.route('**/api/admin/users',route=>route.fulfill({json:[
  {id:'supplier-user-1',display_name:'军盛纯银',username:'sup00091',role:'supplier',supplier_id:'supplier-1',active:true,must_change_password:false},
  {id:'supplier-user-2',display_name:'军盛文员',username:'sup00092',role:'supplier',supplier_id:'supplier-1',active:false,must_change_password:true},
  {id:'supplier-user-3',display_name:'向先生',username:'sup01297',role:'supplier',supplier_id:'supplier-2',active:true,must_change_password:true}
 ]}));
 for(const width of [320,375,768,1024,1440]){
  await page.setViewportSize({width,height:900});
  await page.goto('/suppliers');
  await expect(page.getByRole('heading',{name:'供应商管理',exact:true})).toBeVisible();
  const table=page.locator('table.supplier-table');
  await expect(table).toBeVisible();
  if(width===320||width===1440){
   await page.getByRole('button',{name:'菜单',exact:true}).click();
   const menu=page.getByRole('menu',{name:'列表菜单'});
   await expect(menu.getByRole('menuitem',{name:'刷新列表'})).toHaveCount(0);
   await expect(menu.getByRole('menuitem')).toHaveText(['建立供应商档案','分配供应商账号']);
   await page.keyboard.press('Escape');
  }
  if(width===1440){
   for(const header of ['#','供应商','状态','采购负责人','货期','联系方式','登录账号','账号状态']){
    await expect(table.getByRole('columnheader',{name:header,exact:true})).toBeVisible();
   }
   await expect(page.locator('.workspace-foot')).toHaveCount(0);
   await expect(page.locator('.table-foot')).toHaveCount(0);
   const tableScrollOverflow=await page.locator('.table-scroll').evaluate(el=>el.scrollWidth>el.clientWidth);
   expect(tableScrollOverflow,'1440px 桌面端供应商表格应完整展示，不遮挡登录账号列').toBe(false);
   await expect(table.locator('tbody.supplier-group')).toHaveCount(3);
   await expect(table.locator('tbody.supplier-group').nth(0)).toContainText('15 天');
   await expect(table.locator('tbody.supplier-group').nth(0)).toContainText('sup00091');
   await expect(table.locator('tbody.supplier-group').nth(0)).toContainText('sup00092');
   await expect(table.locator('tbody.supplier-group').nth(0)).toContainText('军盛文员');
   await expect(table.locator('tbody.supplier-group').nth(0).locator('tr')).toHaveCount(2);
   await expect(table.locator('tbody.supplier-group').nth(1)).toContainText('待改初始密码');
   await expect(table.getByRole('columnheader',{name:/^(账号操作|操作)$/})).toHaveCount(0);
   await table.getByText('sup00092',{exact:true}).click({button:'right'});
   const accountMenu=page.getByRole('menu',{name:'sup00092的菜单'});
   await expect(accountMenu.getByRole('menuitem',{name:'重置密码'})).toBeVisible();
   await expect(accountMenu.getByRole('menuitem',{name:'刷新列表'})).toHaveCount(0);
   await page.screenshot({path:'.local/e2e-supplier-table-20261204/supplier-menu-1440.png',fullPage:false});
   await page.keyboard.press('Escape');
   await table.locator('tbody.supplier-group').first().locator('td[rowspan="2"]').first().click({button:'right'});
   await expect(page.getByRole('menuitem',{name:'交接负责人'})).toBeVisible();
   await expect(page.getByRole('menuitem',{name:'重置密码'})).toHaveCount(0);
   await expect(page.getByRole('menuitem',{name:'刷新列表'})).toHaveCount(0);
   await page.keyboard.press('Escape');
   await expect(table.locator('tbody.supplier-group').nth(2)).toContainText('负责人待核实');
   await expect(table.locator('tbody.supplier-group').nth(2)).toContainText('未分配');
   await page.screenshot({path:'.local/e2e-supplier-table-20261204/suppliers-table-1440.png',fullPage:false});
  }
  if(width===375){
   const headerOverlap=await table.locator('thead th').evaluateAll(ths=>{
    const rects=ths.map(th=>th.getBoundingClientRect());
    return rects.some((a,i)=>rects.slice(i+1).some(b=>a.left<b.right-1&&b.left<a.right-1));
   });
   expect(headerOverlap,'375px 窄屏表头列不应相互重叠').toBe(false);
   await page.screenshot({path:'.local/e2e-supplier-table-20261204/suppliers-table-375.png',fullPage:false});
  }
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth);
  expect(overflow,`供应商管理页面在 ${width}px 横向溢出`).toBe(false);
 }
 await page.setViewportSize({width:1440,height:900});
 await page.route('**/api/auth/me',route=>route.fulfill({json:{...administrator,role:'buyer'}}));
 await page.goto('/suppliers');
 const buyerTable=page.locator('table.supplier-table');
 await expect(buyerTable).toBeVisible();
 await expect(buyerTable.getByRole('columnheader',{name:'登录账号',exact:true})).toHaveCount(0);
 await expect(buyerTable.getByRole('columnheader',{name:'账号状态',exact:true})).toHaveCount(0);
 await expect(buyerTable.getByRole('columnheader',{name:'账号操作',exact:true})).toHaveCount(0);
 await expect(buyerTable.getByRole('columnheader',{name:'操作',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'菜单',exact:true})).toHaveCount(0);
 await buyerTable.locator('tbody td[data-record-field]').first().click({button:'right'});
 await expect(page.getByRole('menu',{name:'列表菜单'})).toHaveCount(0);
});


test('接入与日志读取服务端分页总数，页签切换重置页码和搜索',async({page})=>{
 const events=Array.from({length:21},(_,i)=>({event_id:`event-${i}`,display_no:`推送单据${i}`,seq:1,result:'已接收',receipt_id:`receipt-${i}`,received_at:'2026-11-25T01:00:00.000Z',business_status:'待业务核对'}));
 const entries=Array.from({length:21},(_,i)=>({id:`audit-${i}`,action:i===20?'页外操作':'采购核对',actor_name:'测试采购',detail:{},created_at:'2026-11-25T01:00:00.000Z'}));
 await page.route('**/api/integration-events?**',route=>{
  const params=new URL(route.request().url()).searchParams,page=Number(params.get('page')),pageSize=Number(params.get('pageSize'));
  return route.fulfill({json:{items:events.slice((page-1)*pageSize,page*pageSize),total:events.length,page,pageSize}});
 });
 await page.route('**/api/admin/audit?**',route=>{
  const params=new URL(route.request().url()).searchParams,page=Number(params.get('page')),pageSize=Number(params.get('pageSize')),q=params.get('q');
  const rows=entries.filter(entry=>!q||entry.action.includes(q));
  return route.fulfill({json:{items:rows.slice((page-1)*pageSize,page*pageSize),total:rows.length,page,pageSize}});
 });
 await page.goto('/records');
 await expect(page.locator('.page-status')).toHaveText('共 21 条 · 当前载入 10 条');
 await page.getByRole('button',{name:'下一页',exact:true}).click();
 await expect(page.getByRole('heading',{name:'推送单据10',exact:true})).toBeVisible();
 await page.getByRole('tab',{name:'操作日志',exact:true}).click();
 await expect(page).not.toHaveURL(/page=2/);
 await expect(page.locator('.audit-entry')).toHaveCount(10);
 await page.getByRole('searchbox',{name:'搜索操作日志',exact:true}).fill('页外操作');
 await expect(page.locator('.audit-entry')).toHaveCount(1);
 await expect(page.locator('.page-status')).toHaveText('共 1 条 · 当前载入 1 条');
 await page.getByRole('tab',{name:'尚达 PCM 推送接入',exact:true}).click();
 await expect(page.getByRole('searchbox',{name:'搜索接入记录',exact:true})).toHaveValue('');
 await expect(page).not.toHaveURL(/q=/);
 await expect(page.locator('.page-status')).toHaveText('共 21 条 · 当前载入 10 条');
});

test('系统记录工作台支持真实拖选、列宽行高保存和窄屏列表滚动',async({page},info)=>{
 await page.setViewportSize({width:1440,height:900});
 await page.route('**/api/integration-events?**',route=>route.fulfill({json:Array.from({length:20},(_,index)=>({
  event_id:`event-${index}`,order_id:`order-${index}`,display_no:`来源单据${index}`,seq:index+1,result:'首次接收',receipt_id:`凭证-${index}`,received_at:'2026-12-04T01:00:00.000Z',business_status:'待业务核对',
 }))}));
 await page.goto('/records');
 const table=page.getByRole('table',{name:'采购推送接入回执'});
 await expect(table.locator('tbody tr')).toHaveCount(20);
 const start=table.getByRole('cell',{name:'待业务核对（接收时）',exact:true}).first();
 const finish=table.getByRole('cell',{name:'第 2 次同步',exact:true});
 const startBox=(await start.boundingBox())!,finishBox=(await finish.boundingBox())!;
 await page.mouse.move(startBox.x+12,startBox.y+20);
 await page.mouse.down();
 await page.mouse.move(finishBox.x+12,finishBox.y+20,{steps:8});
 await page.mouse.up();
 await expect(table.locator('td[data-record-range]')).toHaveCount(4);
 const copied=await start.evaluate(cell=>{
  const clipboardData=new DataTransfer();
  cell.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData}));
  return clipboardData.getData('text/plain');
 });
 expect(copied).toBe('待业务核对（接收时）\t第 1 次同步\r\n待业务核对（接收时）\t第 2 次同步');

 const columnResize=table.getByRole('separator',{name:'调整来源单号列宽'});
 await columnResize.press('ArrowRight');
 await expect(columnResize).toHaveAttribute('aria-valuenow','182');
 const rowResize=table.getByRole('separator',{name:'调整来源单据0行高'});
 await expect(rowResize).toHaveAttribute('aria-valuenow','56');
 await rowResize.press('ArrowDown');
 await expect(rowResize).toHaveAttribute('aria-valuenow','64');
 await page.getByRole('button',{name:'字段配置'}).click();
 const fields=page.getByRole('dialog',{name:'字段配置'});
 await expect(fields.getByText('固定显示')).toBeVisible();
 await fields.getByRole('button',{name:'拖动接收结果排序'}).press('ArrowUp');
 await fields.getByRole('button',{name:'隐藏接收凭证'}).click();
 await page.keyboard.press('Escape');
 await page.reload();
 await expect(columnResize).toHaveAttribute('aria-valuenow','182');
 await expect(rowResize).toHaveAttribute('aria-valuenow','64');
 await expect(table.getByRole('columnheader',{name:'接收凭证'})).toHaveCount(0);
 await expect(table.locator('thead th').nth(3)).toHaveAccessibleName('接收结果');
 await page.getByRole('button',{name:'显示设置'}).click();
 await page.getByRole('button',{name:'列表',exact:true}).click();
 await page.keyboard.press('Escape');
 await page.screenshot({path:info.outputPath('系统记录-1440.png')});

 await page.setViewportSize({width:320,height:900});
 const scroll=page.locator('[data-order-table-scroll]');
 await scroll.evaluate(node=>{node.scrollLeft=node.scrollWidth;node.scrollTop=260;});
 await expect(table.getByRole('columnheader',{name:'操作',exact:true})).toHaveCount(0);
 const header=table.locator('thead th').last();
 await expect.poll(()=>header.evaluate(cell=>Math.round(cell.getBoundingClientRect().top-cell.closest('[data-order-table-scroll]')!.getBoundingClientRect().top))).toBe(0);
 await page.getByRole('button',{name:'字段配置'}).click();
 const layout=await fields.evaluate(panel=>({width:document.documentElement.scrollWidth,viewport:innerWidth,left:panel.getBoundingClientRect().left,right:panel.getBoundingClientRect().right,background:getComputedStyle(panel).backgroundColor}));
 expect(layout.width).toBe(layout.viewport);
 expect(layout.left).toBeGreaterThanOrEqual(0);
 expect(layout.right).toBeLessThanOrEqual(320);
 expect(layout.background).toBe('rgb(255, 255, 255)');
 await page.screenshot({path:info.outputPath('系统记录-320-字段配置.png')});
 await page.keyboard.press('Escape');
 await expect(page.getByRole('button',{name:'字段配置'})).toBeFocused();
});

test('五个共用工作台在桌面和窄屏均可打开字段配置',async({page},info)=>{
 await page.route('**/api/contract-notices?**',route=>route.fulfill({json:{total:0,pending:0,items:[],page:1,pageSize:50}}));
 await page.route('**/api/shipment-exceptions**',route=>route.fulfill({json:{total:0,pending:0,items:[],page:1,pageSize:20}}));
 await page.route('**/api/auth/me',route=>route.fulfill({json:administrator}));
 await page.route('**/api/integration-events**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:20}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{supplierNames:['合作中供应商']}}));
 await page.route('**/api/changes?**',route=>route.fulfill({json:[{id:'change-1',orderId:'order-1',orderNumber:'采购单一',sku:'SKU-1',supplierName:'合作中供应商',buyerName:'测试采购',actorName:'测试采购',reason:'协商调整交期',kind:'amend',status:'pending',proposed:{quantity:'1'},unit:'件',createdAt:'2026-12-04T01:00:00.000Z'}]}));
 await page.route('**/api/shipments?**',route=>route.fulfill({json:[{id:'shipment-1',orderId:'order-1',orderNumber:'采购单一',sku:'SKU-1',supplierName:'合作中供应商',actorName:'测试文员',unit:'件',quantity:'2',orderEffectiveQuantity:'10',orderShippedQuantity:'2',batchNo:1,shippedOn:'2026-12-04',createdAt:'2026-12-04T01:00:00.000Z'}]}));
 for(const width of [1440,320]){
  await page.setViewportSize({width,height:900});
  for(const [path,title] of [['/changes','变更记录'],['/shipments','发货记录'],['/suppliers','供应商管理'],['/people','内部人员权限'],['/records','系统记录']]){
   await page.goto(path);
   await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
   const bench=page.locator('.order-workbench').first();
   await expect(bench.getByRole('table')).toBeVisible();
   const fieldsButton=bench.getByRole('button',{name:'字段配置'});
   await fieldsButton.click();
   const panel=page.getByRole('dialog',{name:'字段配置'});
   await expect(panel.getByText('固定显示')).toBeVisible();
   const placement=await panel.evaluate(element=>({screenWidth:document.body.clientWidth,documentWidth:document.documentElement.scrollWidth,bounds:element.getBoundingClientRect().toJSON(),background:getComputedStyle(element).backgroundColor}));
   expect(placement.documentWidth).toBeLessThanOrEqual(placement.screenWidth);
   expect(placement.bounds.left).toBeGreaterThanOrEqual(0);
   expect(placement.bounds.right).toBeLessThanOrEqual(placement.screenWidth);
   expect(placement.background).toBe('rgb(255, 255, 255)');
   await page.screenshot({path:info.outputPath(`${title}-${width}.png`)});
   await page.keyboard.press('Escape');
   await expect(fieldsButton).toBeFocused();
  }
 }
});
