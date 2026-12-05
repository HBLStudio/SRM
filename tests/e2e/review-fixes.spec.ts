import {test,expect,type Page} from '@playwright/test';

const buyer={id:'buyer-1',name:'测试采购',username:'buyer-1',role:'buyer',supplierId:null,mustChangePassword:false,avatarUrl:null};
const administrator={id:'admin-1',name:'测试管理员',username:'admin-1',role:'superadmin',supplierId:null,mustChangePassword:false,avatarUrl:null};
const supplier={id:'supplier-user',name:'供应商文员',username:'supplier-user',role:'supplier',supplierId:'supplier-1',mustChangePassword:false,avatarUrl:null};

function makeChange(id:string,kind:'amend'|'cancel'='amend'){
 return {id,kind,status:'pending',before:{quantity:'10',dueDate:'2026-12-01',specification:'',requirements:''},proposed:{quantity:'12',dueDate:'2026-12-05',specification:'',requirements:'',revision:1},reason:'浏览器验收变更',notifiedAt:null,receivedAt:null,resolvedAt:null,resumeNotifiedAt:null,resumeReceivedAt:null,createdAt:'2026-11-25T01:00:00.000Z'};
}

function makeOrder(withChanges=true){
 return {id:'order-1',number:'PO-REVIEW-1',supplierName:'测试供应商',buyerName:'测试采购',sku:'REVIEW-SKU',material:'银',style:'戒指',specification:'',quality:'',requirements:'',unit:'件',dueDate:'2026-12-01',notes:'',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',status:'published',productionState:'normal',sourceConflict:false,warnings:[],updatedAt:'2026-11-25T01:00:00.000Z',shipments:[],changes:withChanges?[makeChange('change-1'),makeChange('change-2','cancel')]:[],draft:null};
}

async function mockOrders(page:Page,orders:ReturnType<typeof makeOrder>[]){
 await page.route('**/api/orders?**',route=>{
  const params=new URL(route.request().url()).searchParams;
  const q=(params.get('q')??'').toLocaleLowerCase();
  const rows=orders.filter(order=>!q||[order.number,order.sku,order.supplierName].some(value=>value.toLocaleLowerCase().includes(q)));
  const page=Number(params.get('page')??1),pageSize=Number(params.get('pageSize')??20);
  return route.fulfill({json:{items:rows.slice((page-1)*pageSize,page*pageSize),total:rows.length,page,pageSize}});
 });
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{
  metrics:{review:0,pendingShip:orders.length,replies:0,overdue:0,complete:0},
  attention:[],attentionTotal:0,supplierNames:[...new Set(orders.map(order=>order.supplierName))]
 }}));
}

test('同一订单刷新成功或失败时保留发货输入和已载入详情',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:supplier}));
 let reads=0,notifications=0;
 await page.route('**/api/orders/order-1',async route=>{
  reads++;
  if(reads===1)return route.fulfill({json:makeOrder()});
  await new Promise(resolve=>setTimeout(resolve,300));
  if(reads===3)return route.fulfill({status:503,json:{message:'订单刷新失败'}});
  return route.fulfill({json:makeOrder()});
 });
 await page.route('**/api/changes/change-*/received',async route=>{notifications++;await route.fulfill({json:{ok:true}});});
 await page.goto('/orders/order-1');
 const quantity=page.getByRole('textbox',{name:'本批实际发货数量（件）'});
 await quantity.fill('2');
 await page.getByRole('button',{name:'我已收到通知'}).first().click();
 await expect(quantity).toBeVisible();
 await expect(quantity).toHaveValue('2');
 await expect(page.getByRole('heading',{name:'订单资料'})).toBeVisible();
 await expect(page.locator('.change-panel .change-reason').first()).toBeVisible();
 await expect.poll(()=>reads).toBe(2);
 await expect(quantity).toHaveValue('2');

 await page.getByRole('button',{name:'我已收到通知'}).first().click();
 await expect(quantity).toBeVisible();
 await expect(quantity).toHaveValue('2');
 await expect(page.getByRole('alert')).toContainText('订单刷新失败');
 await expect(page.getByRole('heading',{name:'订单资料'})).toBeVisible();
 await expect(quantity).toHaveValue('2');
 expect(notifications).toBe(2);
});

test('供应商档案保存期间关闭受阻，失败后表单输入仍在',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:administrator}));
 await page.route('**/api/admin/users',route=>route.fulfill({json:[]}));
 await page.route('**/api/suppliers',async route=>{
  if(route.request().method()==='GET')return route.fulfill({json:[]});
  await new Promise(resolve=>setTimeout(resolve,500));
  return route.fulfill({status:503,json:{message:'供应商档案暂时无法保存'}});
 });
 await page.route('**/api/admin/buyers',route=>route.fulfill({json:[{id:'buyer-1',name:'测试采购'}]}));
 await page.goto('/suppliers');
 await page.getByRole('button',{name:'建立供应商档案'}).click();
 await page.getByRole('textbox',{name:'供应商名称'}).fill('正在保存的供应商');
 await page.getByRole('textbox',{name:'AIBJ供应商永久编号'}).fill('SOURCE-REVIEW-1');
 const buyer=page.getByRole('combobox',{name:'采购负责人'});
 await buyer.click();await page.getByRole('option',{name:'测试采购'}).click();
 await page.getByRole('button',{name:'保存更改'}).click();
 await expect(page.getByRole('button',{name:'正在保存…'})).toBeDisabled();
 const close=page.getByRole('button',{name:'关闭弹窗'});
 await expect(close).toBeDisabled();
 await page.keyboard.press('Escape');
 await expect(page.getByRole('dialog',{name:'建立供应商档案'})).toBeVisible();
 await expect(page.getByRole('textbox',{name:'供应商名称'})).toHaveValue('正在保存的供应商');
 await expect(page.getByRole('alert')).toContainText('供应商档案暂时无法保存');
 await expect(page.getByRole('textbox',{name:'AIBJ供应商永久编号'})).toHaveValue('SOURCE-REVIEW-1');
});

test('订单变更提交期间弹窗不能关闭，失败时继续显示原填写',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/orders/order-1',route=>route.fulfill({json:makeOrder(false)}));
 await mockOrders(page,[]);
 await page.route('**/api/orders/order-1/changes',async route=>{await new Promise(resolve=>setTimeout(resolve,500));await route.fulfill({status:503,json:{message:'订单变更暂时无法提交'}});});
 await page.goto('/orders/order-1');
 await page.getByRole('button',{name:'提出订单变更'}).click();
 const quantity=page.getByRole('textbox',{name:'变更后的应交总量（件）'});
 await quantity.fill('11');
 await page.getByRole('textbox',{name:'原因与协商说明'}).fill('保留这段变更原因');
 await page.getByRole('button',{name:'提交，等待供应商确认'}).click();
 await expect(page.getByRole('button',{name:'正在保存…'})).toBeDisabled();
 await expect(page.getByRole('button',{name:'关闭弹窗'})).toBeDisabled();
 await page.keyboard.press('Escape');
 await expect(page.getByRole('dialog',{name:'提出订单变更'})).toBeVisible();
 await expect(page.getByRole('alert')).toContainText('订单变更暂时无法提交');
 await expect(quantity).toHaveValue('11');
 await expect(page.getByRole('textbox',{name:'原因与协商说明'})).toHaveValue('保留这段变更原因');
});

test('订单工具栏显示菜单，窄屏操作控件达到触屏尺寸',async({page},testInfo)=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await mockOrders(page,[makeOrder()]);
 await page.goto('/orders');
 const menuButton=page.getByRole('button',{name:'菜单',exact:true});
 const listMenu=page.getByRole('menu',{name:'列表菜单'});
 for(const width of [320,375,768,1440]){
  await page.setViewportSize({width,height:900});
  await expect(menuButton).toBeVisible();
  await expect(page.getByRole('button',{name:'右键菜单',exact:true})).toHaveCount(0);
  await menuButton.click();
  await expect(listMenu).toBeInViewport({ratio:1});
  for(const name of ['导出 Excel','上传回填采购单号','新建采购订单']){
   await expect(listMenu.getByRole('menuitem',{name,exact:true})).toBeVisible();
  }
  await page.screenshot({path:testInfo.outputPath(`order-menu-${width}.png`)});
  await page.keyboard.press('Escape');
  await expect(listMenu).toHaveCount(0);
  await expect(menuButton).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 }
 await page.getByRole('searchbox',{name:'搜索订单'}).fill('PO-REVIEW');
 for(const width of [375,768]){
  await page.setViewportSize({width,height:900});
  const targets=[page.getByRole('button',{name:'帮助'}),page.getByRole('button',{name:'清空搜索'}),page.getByRole('button',{name:/^全部/}),menuButton];
  for(const target of targets){
   await expect(target).toBeVisible();
   const bounds=await target.boundingBox();
   expect(bounds?.width,`${width}px控件宽度不足`).toBeGreaterThanOrEqual(44);
   expect(bounds?.height,`${width}px控件高度不足`).toBeGreaterThanOrEqual(44);
  }
 }
});

test('供应商订单首屏提供待回复事项直达入口',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:supplier}));
 await page.route('**/api/orders/order-1',route=>route.fulfill({json:makeOrder()}));
 await page.setViewportSize({width:375,height:812});
 await page.goto('/orders/order-1');
 const jump=page.getByRole('link',{name:'查看待回复事项'});
 await expect(jump).toBeVisible();
 await expect(jump).toBeInViewport();
 await page.screenshot({path:'.local/screenshots/review-supplier-replies-375.png',fullPage:false});
 await jump.click();
 const replies=page.locator('#supplier-replies');
 await expect(replies).toBeInViewport();
 const bounds=await replies.boundingBox();
 const viewport=await page.evaluate(()=>({height:window.innerHeight,nav:document.querySelector('.mobile-nav')?.getBoundingClientRect().height??0}));
 expect(bounds?.y).toBeGreaterThanOrEqual(0);
 expect((bounds?.y??0)+36).toBeLessThan(viewport.height-viewport.nav);
});
