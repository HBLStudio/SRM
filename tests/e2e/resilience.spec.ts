import {test,expect} from '@playwright/test';

const supplier={id:'sup-u1',name:'军盛文员',username:'demo-supplier',role:'supplier',supplierId:'sup-1',mustChangePassword:false,avatarUrl:null};
const emptySummary={metrics:{review:0,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:[]};
const admin={id:'admin-1',name:'测试超管',username:'admin-1',role:'superadmin',supplierId:null,mustChangePassword:false,avatarUrl:null};

test.beforeEach(async({page})=>{
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));
});

test('采购订单兼容单数地址，页面加载失败时保留导航和重试入口',async({page})=>{
 let blockOrders=true;
 await page.route(/\/(?:web\/Orders\.tsx|assets\/Orders-[^/]+\.js)(?:\?.*)?$/,route=>blockOrders?route.abort():route.continue());
 await page.route('**/api/auth/me',route=>route.fulfill({json:admin}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-02'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:emptySummary}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:20,totalGroups:0}}));
 await page.goto('/order?q=SKU');
 await expect(page).toHaveURL(/\/orders\?q=SKU$/);
 const error=page.getByRole('alert').filter({hasText:'页面加载失败'});
 await expect(error).toBeVisible();
 await expect(page.getByRole('link',{name:'采购订单',exact:true})).toBeVisible();
 blockOrders=false;
 await error.getByRole('button',{name:'重试'}).click();
 await expect(page.getByRole('searchbox',{name:'搜索订单'})).toHaveValue('SKU');
 await expect(page.getByText('没有符合条件的订单')).toBeVisible();
 await expect(error).toHaveCount(0);
});

test('登录失效(401)原地弹出恢复窗口，完整保留未提交发货草稿且不自动重放',async({page})=>{
 let expired=false,draftCalls=0;
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-11-26'}}));
 await page.route('**/api/auth/me',route=>route.fulfill({json:supplier}));
 await page.route('**/api/orders/order-lossless',route=>route.fulfill({json:{
  id:'order-lossless',number:'PO-KEEP-1',supplierName:'测试供应商',buyerName:'测试采购',sku:'KEEP-SKU',
  material:'银',style:'戒',specification:'',quality:'',requirements:'',unit:'件',dueDate:'2026-12-20',notes:'',
  effectiveQuantity:'100',shippedQuantity:'0',remainingQuantity:'100',status:'published',productionState:'normal',
  warnings:[],updatedAt:'2026-11-26T00:00:00.000Z',shipments:[],changes:[],draft:null
 }}));
 await page.route('**/api/orders/order-lossless/draft',route=>{
  draftCalls++;
  if(expired)return route.fulfill({status:401,json:{message:'请先登录',requestId:'req-expired-401'}});
  return route.fulfill({json:{ok:true}});
 });
 await page.route('**/api/auth/login',route=>{
  expired=false;
  return route.fulfill({json:supplier});
 });

 await page.goto('/orders/order-lossless');
 const qtyInput=page.getByLabel('本批实际发货数量（件）');
 await qtyInput.fill('35');
 const noteInput=page.getByLabel('补充说明（选填）');
 await noteInput.fill('保留我输入的备注草稿');

 // Trigger 401 on draft save
 expired=true;
 await page.getByRole('button',{name:'仅保存草稿'}).click();
 const dialog=page.getByRole('dialog',{name:'登录已过期 · 原地恢复'});
 await expect(dialog).toBeVisible();
 // Re-authenticate inside modal
 await dialog.getByLabel('密码').fill('Some-Valid-Pass-123');
 await dialog.getByRole('button',{name:'重新登录并恢复页面'}).click();
 await expect(dialog).toHaveCount(0);
 // Verify inputs are still 100% intact and draft was NOT auto-replayed!
 await expect(qtyInput).toHaveValue('35');
 await expect(noteInput).toHaveValue('保留我输入的备注草稿');
 expect(draftCalls).toBe(1);
});

test('报错浮层展示客户端透传的请求编号并支持复制排障信息',async({page})=>{
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-11-26'}}));
 await page.route('**/api/auth/me',route=>route.fulfill({json:admin}));
 await page.route('**/api/orders?**',route=>{
  const incoming=route.request().headers()['x-request-id'];
  expect(incoming).toBeTruthy();
  return route.fulfill({status:500,headers:{'x-request-id':incoming},json:{message:'模拟服务故障',requestId:incoming}});
 });
 await page.route('**/api/orders/summary',route=>route.fulfill({json:emptySummary}));
 await page.goto('/orders');
 const alert=page.getByRole('alert');
 await expect(alert).toHaveCount(1);
 await expect(alert).toContainText('订单明细读取失败');
 await expect(alert).toContainText('模拟服务故障');
 await expect(alert).not.toContainText('上次成功读取');
 await expect(alert).toContainText('请求编号：');
 await expect(alert.getByRole('button',{name:'复制排障信息'})).toBeVisible();
});

test('采购订单合并读取失败提示，统一复制和重试并保留上次结果',async({page,context})=>{
 let summaryFailed=false,ordersFailed=false,summaryCalls=0,ordersCalls=0;
 const timeoutMessage='读取超时，请稍后重试';
 const order={
  id:'order-read-recovery',number:'PO-READ-RECOVERY',purchaseNo:'PO-READ-RECOVERY',supplierName:'测试供应商',sku:'READ-SKU',
  effectiveQuantity:'1',shippedQuantity:'0',remainingQuantity:'1',status:'published',productionState:'normal',
  pendingCount:0,warnings:[],updatedAt:'2026-12-04T00:00:00.000Z'
 };
 await context.grantPermissions(['clipboard-read','clipboard-write']);
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-04'}}));
 await page.route('**/api/auth/me',route=>route.fulfill({json:admin}));
 await page.route('**/api/changes?**',route=>route.fulfill({json:[]}));
 await page.route('**/api/orders/summary',route=>{
  summaryCalls++;
  if(summaryFailed)return route.fulfill({status:504,json:{message:timeoutMessage,requestId:'summary-recovery-01'}});
  return route.fulfill({json:{...emptySummary,metrics:{...emptySummary.metrics,total:1}}});
 });
 await page.route('**/api/orders?**',route=>{
  ordersCalls++;
  if(ordersFailed)return route.fulfill({status:504,json:{message:timeoutMessage,requestId:'orders-recovery-01'}});
  return route.fulfill({json:{items:[order],total:1,page:1,pageSize:20,totalGroups:1}});
 });
 await page.goto('/orders');
 const orderCell=page.getByRole('cell',{name:'PO-READ-RECOVERY',exact:true});
 const totalCount=page.getByRole('button',{name:/^全部/}).locator('.filter-count');
 await expect(orderCell).toBeVisible();
 await expect(totalCount).toHaveText('1');

 await page.getByRole('link',{name:'变更记录',exact:true}).click();
 await expect(page).toHaveURL(/\/changes$/);
 summaryFailed=true;
 ordersFailed=true;
 await page.getByRole('link',{name:'采购订单',exact:true}).click();
 const alert=page.getByRole('alert');
 await expect(alert).toHaveCount(1);
 await expect(alert.getByText(`状态汇总和订单明细读取失败：${timeoutMessage}。仍显示上次成功读取的状态汇总和订单明细。`,{exact:true})).toBeVisible();
 await expect(orderCell).toBeVisible();
 await expect(totalCount).toHaveText('1');
 await page.setViewportSize({width:320,height:720});
 await alert.getByRole('button',{name:'复制排障信息'}).click();
 await expect(alert.getByRole('button',{name:'已复制排障信息'})).toBeVisible();
 const copied=await page.evaluate(()=>navigator.clipboard.readText());
 expect(copied).toContain('状态汇总请求编号：summary-recovery-01');
 expect(copied).toContain('订单明细请求编号：orders-recovery-01');

 summaryFailed=false;
 const callsBeforeRetry={summary:summaryCalls,orders:ordersCalls};
 await expect(alert.getByRole('button',{name:'重试',exact:true})).toHaveCount(1);
 await alert.getByRole('button',{name:'重试',exact:true}).click();
 await expect.poll(()=>({summary:summaryCalls,orders:ordersCalls})).toEqual({summary:callsBeforeRetry.summary+1,orders:callsBeforeRetry.orders+1});
 await expect(alert).toContainText(`订单明细读取失败：${timeoutMessage}。仍显示上次成功读取的订单明细。`);
 await expect(alert).not.toContainText('状态汇总');

 ordersFailed=false;
 await alert.getByRole('button',{name:'重试',exact:true}).click();
 await expect(alert).toHaveCount(0);
 await expect(orderCell).toBeVisible();
 expect(summaryCalls).toBe(callsBeforeRetry.summary+1);
 expect(ordersCalls).toBe(callsBeforeRetry.orders+2);
});

test('数量为 null 的订单不会被误判为已发齐，矮窗口 560px 下 Portal 选框不被裁切',async({page})=>{
 await page.setViewportSize({width:1024,height:560});
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-11-26'}}));
 await page.route('**/api/auth/me',route=>route.fulfill({json:admin}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:[{
  id:'null-qty',number:'PO-NULL-1',supplierName:'测试供应商',buyerName:'测试采购',sku:'NULL-SKU',
  material:'银',style:'戒',specification:'',quality:'',requirements:'',unit:'件',dueDate:'2026-12-20',notes:'',
  effectiveQuantity:null,shippedQuantity:'0',remainingQuantity:null,status:'published',productionState:'normal',
  pendingCount:0,warnings:[],updatedAt:'2026-11-26T00:00:00.000Z'
 }]}));
 await page.route('**/api/suppliers',route=>route.fulfill({json:[{id:'s1',source_id:'src1',name:'测试供应商',buyer_id:'b1',buyer_name:'王采购',buyer_valid:true,contact_name:'',phone:'',active:true}]}));
 await page.route('**/api/admin/users',route=>route.fulfill({json:[]}));
 await page.route('**/api/admin/buyers',route=>route.fulfill({json:[{id:'b1',name:'王采购',avatarUrl:null},{id:'b2',name:'李采购',avatarUrl:null}]}));

 await page.route('**/api/orders/summary',route=>route.fulfill({json:emptySummary}));
 await page.goto('/orders');
 await expect(page.locator('.order-status-cell')).toContainText('待核对数量');
 await expect(page.locator('.order-status-cell')).not.toContainText('已发齐');

 await page.goto('/suppliers');
 await page.getByRole('button',{name:'建立供应商档案'}).click();
 const select=page.getByRole('combobox',{name:'采购负责人',exact:true});
 await select.click();
 const option=page.getByRole('option',{name:'王采购',exact:true});
 await expect(option).toBeVisible();
 const box=await option.boundingBox();
 expect(box!.y).toBeGreaterThanOrEqual(0);
 expect(box!.y+box!.height).toBeLessThanOrEqual(560);
});
