import {test,expect,type Page} from './e2e-test';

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
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'建立供应商档案'}).click();
 await page.getByRole('textbox',{name:'供应商名称'}).fill('正在保存的供应商');
 await page.getByRole('textbox',{name:'尚达 PCM 供应商永久编号'}).fill('SOURCE-REVIEW-1');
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
 await expect(page.getByRole('textbox',{name:'尚达 PCM 供应商永久编号'})).toHaveValue('SOURCE-REVIEW-1');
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

test('供应商通知直达待办回复弹窗，不打开订单详情',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:supplier}));
 await page.route('**/api/orders/order-1',route=>route.fulfill({json:makeOrder()}));
 await page.route('**/api/dispatch-batches?**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:20}}));
 await page.setViewportSize({width:320,height:812});
 await page.goto('/orders?reply=order-1');
 await expect(page.getByRole('dialog',{name:/待办回复/})).toBeVisible();
 await expect(page.getByRole('region',{name:'当前执行安排'})).toHaveCount(0);
 await expect(page.getByLabel('本批实际发货数量（件）')).toHaveCount(0);
});
