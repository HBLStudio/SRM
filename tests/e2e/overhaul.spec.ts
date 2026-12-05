import {test,expect,type Route} from '@playwright/test';

function pageResult(route:Route,rows:any[]){
 const query=new URL(route.request().url()).searchParams;
 const status=query.get('status'),search=(query.get('q')??'').toLocaleLowerCase();
 const matches=(row:any)=>!status||status==='暂停生产中'&&row.kind==='cancel'&&row.status==='pending'||status==='已生效'&&['accepted','resumed'].includes(row.status)||status==='待处理'&&['pending','resuming'].includes(row.status)||status==='待恢复生产'&&row.status==='resuming'||status==='未达成一致'&&row.status==='rejected'||status==='已逾期'&&row.dueDate&&row.dueDate<'2026-11-26'&&Number(row.remainingQuantity)>0;
 const items=rows.filter(row=>matches(row)&&(!search||[row.orderNumber,row.sku,row.supplierName,row.actorName,row.reason,row.note].some(v=>String(v??'').toLocaleLowerCase().includes(search))));
 const page=Number(query.get('page')??1),pageSize=Number(query.get('pageSize')??20);
 return {items:items.slice((page-1)*pageSize,page*pageSize),total:items.length,page,pageSize};
}

const admin={id:'super',name:'测试超管',username:'super',role:'superadmin',supplierId:null,mustChangePassword:false,avatarUrl:null};
const buyer={id:'buyer-1',name:'测试采购',username:'buyer-1',role:'buyer',supplierId:null,mustChangePassword:false,avatarUrl:null};
test.beforeEach(async({page})=>{
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:0,review:0,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:[]}}));
});

test('变更记录台账支持状态筛选、搜索与跳转订单详情',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/changes?**',route=>route.fulfill({json:pageResult(route,[
  {id:'c1',orderId:'o1',orderNumber:'PO-CHG-1',sku:'SKU-A',unit:'件',supplierName:'军盛饰品',buyerName:'测试采购',actorName:'测试采购',productionState:'pause_requested',orderStatus:'published',effectiveQuantity:'100',shippedQuantity:'20',kind:'cancel',status:'pending',before:{quantity:'100'},proposed:{revision:1},reason:'客户要求暂缓生产',createdAt:'2026-11-26T02:00:00.000Z',notifiedAt:null,receivedAt:null,resolvedAt:null,resumeNotifiedAt:null,resumeReceivedAt:null},
  {id:'c2',orderId:'o2',orderNumber:'PO-CHG-2',sku:'SKU-B',unit:'件',supplierName:'华兴工艺',buyerName:'测试采购',actorName:'测试采购',productionState:'normal',orderStatus:'published',effectiveQuantity:'80',shippedQuantity:'0',kind:'amend',status:'accepted',before:{quantity:'100',dueDate:'2026-12-01'},proposed:{quantity:'80',dueDate:'2026-12-10',revision:1},reason:'数量调整为80件',createdAt:'2026-11-25T02:00:00.000Z',notifiedAt:'2026-11-25T02:10:00.000Z',receivedAt:'2026-11-25T02:15:00.000Z',resolvedAt:'2026-11-25T03:00:00.000Z',resumeNotifiedAt:null,resumeReceivedAt:null}
 ])}));
 await page.goto('/changes');
 await expect(page.getByRole('heading',{name:'变更记录',exact:true})).toBeVisible();
 await expect(page.getByText(/正处于暂停生产阶段/)).toBeVisible();
 const rows=page.getByRole('table',{name:'变更记录明细表'}).locator('tbody tr');
 await expect(rows).toHaveCount(2);
 await page.getByRole('button',{name:'暂停生产中',exact:true}).click();
 await expect(rows).toHaveCount(1);
 await expect(page.getByText('客户要求暂缓生产')).toBeVisible();
 await page.getByRole('button',{name:'已生效',exact:true}).click();
 await expect(rows).toHaveCount(1);
 await expect(page.getByText('数量调整为80件')).toBeVisible();
 await page.screenshot({path:'.local/screenshots/changes-ledger-1440.png',fullPage:false});
});

test('发货记录展示真实发货批次明细并支持搜索',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/shipments?**',route=>route.fulfill({json:pageResult(route,[
  {id:'s2',orderId:'o1',orderNumber:'PO-SHIP-1',sku:'SKU-R1',unit:'件',supplierName:'军盛饰品',buyerName:'测试采购',quantity:'30',shippedOn:'2026-11-25',note:'顺丰单号SF123',actorName:'军盛文员',createdAt:'2026-11-25T08:00:00.000Z',batchNo:2,orderEffectiveQuantity:'100',orderShippedQuantity:'50'},
  {id:'s1',orderId:'o1',orderNumber:'PO-SHIP-1',sku:'SKU-R1',unit:'件',supplierName:'军盛饰品',buyerName:'测试采购',quantity:'20',shippedOn:'2026-11-20',note:'首批出货',actorName:'军盛文员',createdAt:'2026-11-20T08:00:00.000Z',batchNo:1,orderEffectiveQuantity:'100',orderShippedQuantity:'50'}
 ])}));
 await page.goto('/shipments');
 await expect(page.locator('.page-status')).toContainText('当前载入 2 批');
 await expect(page.getByText('第2批',{exact:true})).toBeVisible();
 await expect(page.getByText('顺丰单号SF123',{exact:true})).toBeVisible();
 await page.getByRole('searchbox',{name:'搜索发货批次'}).fill('顺丰');
 await expect(page.locator('.shipment-table tbody tr')).toHaveCount(1);
 await page.screenshot({path:'.local/screenshots/shipments-batches-1440.png',fullPage:false});
});

test('供应商管理合并供应商账号，切换供应商不重复拉取采购员名单',async({page})=>{
 let buyerReads=0;
 await page.route('**/api/auth/me',route=>route.fulfill({json:admin}));
 await page.route('**/api/suppliers',route=>route.fulfill({json:[
  {id:'sup-1',source_id:'s1',name:'供应商甲',buyer_id:'b1',buyer_name:'王采购',buyer_valid:true,contact_name:'张三',phone:'1380000',active:true},
  {id:'sup-2',source_id:'s2',name:'供应商乙',buyer_id:'b1',buyer_name:'王采购',buyer_valid:true,contact_name:'李四',phone:'1390000',active:true}
 ]}));
 await page.route('**/api/admin/users',route=>route.fulfill({json:[
  {id:'u1',username:'sup-a-01',display_name:'甲厂文员',role:'supplier',supplier_id:'sup-1',active:true,must_change_password:false}
 ]}));
 await page.route('**/api/admin/buyers',route=>{buyerReads++;return route.fulfill({json:[{id:'b1',name:'王采购',avatarUrl:null}]});});
 await page.goto('/suppliers');
 await expect(page.getByText('sup-a-01',{exact:true})).toBeVisible();
 await page.screenshot({path:'.local/screenshots/suppliers-merged-1440.png',fullPage:false});
 await page.getByRole('button',{name:'分配供应商账号',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'分配供应商账号',exact:true});
 const supplierSelect=dialog.getByRole('combobox',{name:'所属供应商'});
 await supplierSelect.click();await dialog.getByRole('option',{name:'供应商甲',exact:true}).click();
 await supplierSelect.click();await dialog.getByRole('option',{name:'供应商乙',exact:true}).click();
 expect(buyerReads).toBe(1);
});

test('移除工作台后内部首页直达采购订单，并展示尚达SRM名称',async({page},testInfo)=>{
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-04'}}));
 let role:'anon'|'buyer'|'supplier'='anon';
 await page.route('**/api/auth/me',route=>{
  if(role==='anon')return route.fulfill({status:401,json:{message:'未登录'}});
  if(role==='supplier')return route.fulfill({json:{...buyer,id:'sup-u1',name:'测试供应商文员',role:'supplier',supplierId:'sup-1'}});
  return route.fulfill({json:buyer});
 });
 await page.route('**/api/orders?**',route=>route.fulfill({json:pageResult(route,[
  {id:'o1',number:'PO-1',purchaseNo:'PO-1',supplierName:'甲厂',buyerName:'测试采购',sku:'SKU-1',material:'银',style:'戒',specification:'',quality:'',requirements:'',unit:'件',dueDate:'2000-01-01',notes:'',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',status:'published',productionState:'normal',pendingCount:0,updatedAt:'2026-11-26T00:00:00.000Z'},
  {id:'o2',number:'PO-2',purchaseNo:'PO-2',supplierName:'乙厂',buyerName:'测试采购',sku:'SKU-2',material:'金',style:'链',specification:'',quality:'',requirements:'',unit:'件',dueDate:'2099-12-01',notes:'',effectiveQuantity:'20',shippedQuantity:'0',remainingQuantity:'20',status:'review',productionState:'normal',pendingCount:0,updatedAt:'2026-11-26T00:00:00.000Z'}
 ])}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:2,review:1,pendingShip:1,replies:0,overdue:1,complete:0},attention:[],attentionTotal:2,supplierNames:['甲厂','乙厂']}}));

 await page.setViewportSize({width:1440,height:900});
 await page.goto('/');
 await expect(page).toHaveTitle('尚达SRM');
 await expect(page.getByRole('heading',{name:'尚达SRM',exact:true})).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('srm-login-1440.png'),fullPage:false});

 role='buyer';
 await page.goto('/');
 await expect(page).toHaveURL(/\/orders$/);
 await expect(page).toHaveTitle('尚达SRM');
 await expect(page.locator('.sidebar .brand-copy')).toHaveText('尚达SRM');
 await expect(page.locator('.sidebar')).not.toContainText('供应商协作');
 await expect(page.locator('.sidebar')).not.toContainText('工作台');
 await expect(page.getByRole('link',{name:'工作台',exact:true})).toHaveCount(0);
 await expect(page.getByRole('link',{name:'采购订单',exact:true})).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('srm-buyer-1440.png'),fullPage:false});

 await page.getByRole('button',{name:/^已逾期/}).click();
 await expect(page).toHaveURL(/status=%E5%B7%B2%E9%80%BE%E6%9C%9F/);
 await expect(page.locator('.order-row')).toHaveCount(1);
 await expect(page.locator('.order-row')).toContainText('PO-1');

 await page.setViewportSize({width:375,height:812});
 await page.screenshot({path:testInfo.outputPath('srm-buyer-375.png'),fullPage:false});

 role='supplier';
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/');
 await expect(page).toHaveURL(/\/replies$/);
 await expect(page.locator('.sidebar .brand-copy')).toHaveText('尚达SRM');
 await expect(page.locator('.sidebar')).not.toContainText('工作台');
 await expect(page.locator('.sidebar')).not.toContainText('供应商协作');
});


test('发货与变更记录按服务端总数翻页，搜索会回到第一页并读取页外结果',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 const shipments=Array.from({length:21},(_,i)=>({id:`s${i}`,orderId:`o${i}`,orderNumber:`PO-SHIP-${i}`,sku:i===20?'页外目标':'普通产品',unit:'件',supplierName:'测试供应商',buyerName:'测试采购',quantity:'1',shippedOn:'2026-11-25',note:'',actorName:'文员',createdAt:'2026-11-25T08:00:00.000Z',batchNo:1,orderEffectiveQuantity:'1',orderShippedQuantity:'1'}));
 const changes=Array.from({length:21},(_,i)=>({id:`c${i}`,orderId:`o${i}`,orderNumber:`PO-CHANGE-${i}`,sku:i===20?'页外目标':'普通产品',unit:'件',supplierName:'测试供应商',buyerName:'测试采购',actorName:'测试采购',kind:'amend',status:'pending',before:{quantity:'1'},proposed:{quantity:'2'},reason:'订单调整',createdAt:'2026-11-25T08:00:00.000Z'}));
 await page.route('**/api/shipments?**',route=>route.fulfill({json:pageResult(route,shipments)}));
 await page.route('**/api/changes?**',route=>route.fulfill({json:pageResult(route,changes)}));
 for(const [path,searchName,rowSelector] of [['/shipments','搜索发货批次','.shipment-table tbody tr'],['/changes','搜索变更记录','.record-workbench-table tbody tr']]){
  await page.goto(path);
  await expect(page.locator(rowSelector)).toHaveCount(20);
  await expect(page.locator('.page-status')).toContainText('共 21');
  await page.getByRole('button',{name:'下一页',exact:true}).click();
  await expect(page.locator(rowSelector)).toHaveCount(1);
  const input=page.getByRole('searchbox',{name:searchName,exact:true});
  await input.fill('页外目标');
  await expect(page).toHaveURL(/q=/);
  await expect(page).not.toHaveURL(/page=2/);
  await expect(page.locator(rowSelector)).toHaveCount(1);
  await expect(page.locator(rowSelector)).toContainText('页外目标');
  await expect(input).toBeFocused();
 }
});
