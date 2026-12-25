import {test,expect,type Page} from './e2e-test';

const admin={id:'admin-1',name:'测试管理员',username:'admin',role:'superadmin',supplierId:null,mustChangePassword:false,avatarUrl:null};
const supplier={id:'supplier-1',name:'供应商文员',username:'supplier',role:'supplier',supplierId:'vendor-1',mustChangePassword:false,avatarUrl:null};
const order={id:'order-1',number:'PO-1',purchaseNo:'PO-1',orderSource:'aibj',sourceBatchNo:'BATCH-1',category:'银',contractType:'供应商合同-银',orderType:'大货',supplierName:'测试供应商',buyerName:'测试采购',sku:'SKU-1',material:'银',style:'项链',specification:'45 厘米',quality:'无划痕',requirements:'按样品生产',unit:'件',purchaseDate:'2026-12-21',dueDate:'2027-01-10',notes:'',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',status:'review',productionState:'normal',sourceConflict:true,sourceSequence:2,sourceQuantity:'10',sourceUnit:'件',sourceState:'已下发',warnings:[],sourceAdoption:null,canManage:true,pendingCount:0,pendingExceptionCount:0,updatedAt:'2026-12-21T00:00:00Z',productImageUrl:null,finalConfirmImageUrl:null};
const detail={...order,shipments:[],changes:[],draft:null,attachments:[],sourceReview:{sequence:2,orderType:'大货',orderTypeState:'有值',canAdopt:true,pendingAttachments:false,groups:[]},sourceConflictDifferences:[{label:'采购数量',previous:'8 件',latest:'10 件'}],sourceDifferences:[]};
const notice={id:'change-1',orderId:order.id,purchaseNo:order.purchaseNo,sku:order.sku,supplier:'测试供应商',issuedAt:'2026-12-21T01:00:00Z',notifiedAt:null,confirmedAt:null,seconds:null,changes:[{label:'采购数量',before:'8',after:'10'}]};
const shipment={id:'shipment-1',orderId:order.id,shipmentNo:'SH-1',orderNumber:order.purchaseNo,sku:order.sku,unit:'件',quantity:'2',shippedOn:'2026-12-21',nextShipmentDate:null,supplierName:'测试供应商',createdAt:'2026-12-21T02:00:00Z',actorName:'测试文员'};

async function mock(page:Page,role:'superadmin'|'supplier'='superadmin',seenOrders?:string[]){
 await page.route('**/api/**',async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname;
  const send=(json:unknown)=>route.fulfill({json});
  if(path==='/api/auth/me')return send(role==='supplier'?supplier:admin);
  if(path==='/api/orders/notifications')return send({total:1,items:[{orderId:order.id,purchaseNo:order.purchaseNo,sku:order.sku,reasons:['有待确认变更']}]});
  if(path==='/api/orders/summary')return send({metrics:{total:1,review:1,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],supplierNames:['测试供应商']});
  if(path==='/api/orders'&&request.method()==='GET'){
   seenOrders?.push(url.search);
   const located=url.searchParams.get('order');
   const items=located===order.id?[order]:[];
   return send({items,total:items.length,totalGroups:items.length,page:1,pageSize:20});
  }
  if(path==='/api/orders/order-1')return send(detail);
  if(path==='/api/contract-notices')return send({items:[notice,{...notice,id:'change-2',orderId:'order-2'}],total:2,pending:2,page:1,pageSize:20});
  if(path==='/api/shipments'){
   const items=url.searchParams.get('order')===order.id?[shipment]:[shipment,{...shipment,id:'shipment-2',orderId:'order-2'}];
   return send({items,total:items.length,page:1,pageSize:20});
  }
  if(path==='/api/suppliers')return send([]);
  if(path==='/api/admin/users')return send([]);
  if(path==='/api/dispatch-batches'){
   seenOrders?.push(url.search);
   return send({items:[],total:0,page:1,pageSize:20});
  }
  return send({items:[],total:0,page:1,pageSize:20});
 });
}

for(const width of [1366,320])test.describe(`${width} 像素`,()=>{
 test.use({hasTouch:width===320});
 test('采购订单和业务记录均不进入订单详情',async({page},info)=>{
  const requests:string[]=[];
  await page.setViewportSize({width,height:width===320?740:900});
  await mock(page,'superadmin',requests);
  await page.goto('/orders/order-1#order-details');
  await expect(page).toHaveURL(/\/orders\?order=order-1$/);
  await expect(page.getByRole('heading',{name:'SKU-1',exact:true})).toHaveCount(0);
  await expect.poll(()=>requests.some(query=>new URLSearchParams(query).get('order')==='order-1')).toBe(true);
  const row=page.locator('.order-table tbody tr.order-row').filter({hasText:'SKU-1'});
  await expect(row).toBeVisible();
  if(width===320)await row.getByRole('button',{name:/打开.*的菜单/}).tap();
  else await row.getByText('SKU-1',{exact:true}).click({button:'right'});
  const menu=page.getByRole('menu');
  await expect(menu.getByRole('menuitem',{name:'定位采购订单'})).toHaveCount(0);
  await expect(menu.getByRole('menuitem',{name:'核对来源差异'})).toBeVisible();
  await expect(menu.getByRole('menuitem',{name:'合同附件与图片'})).toHaveCount(0);
  await expect(menu.getByRole('menuitem',{name:'历史协商记录'})).toHaveCount(0);
  await expect(menu.getByRole('menuitem',{name:'查看变更记录'})).toHaveAttribute('href','/changes?order=order-1');
  await expect(menu.getByRole('menuitem',{name:'查看发货记录'})).toHaveAttribute('href','/shipments?order=order-1');
  await expect(menu.getByRole('menuitem',{name:/详情/})).toHaveCount(0);
  await expect(menu.getByRole('menuitem',{name:'刷新列表'})).toHaveCount(0);
  await menu.getByRole('menuitem',{name:'核对来源差异'}).click();
  const source=page.getByRole('dialog',{name:'核对来源资料'});
  await expect(source.getByRole('region',{name:'来源第2版需要核对的变化'})).toContainText('8 件');
  await source.getByRole('button',{name:'关闭弹窗'}).click();
  await expect(page.getByRole('table',{name:'采购订单明细表格'})).toBeVisible();
  await page.getByRole('button',{name:'菜单',exact:true}).click();
  await expect(page.getByRole('menuitem',{name:'刷新列表'})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.goto('/changes?order=order-1');
  const changes=page.getByRole('table',{name:'合同变更记录'});
  await expect(changes.locator('tbody tr')).toHaveCount(1);
  await changes.getByRole('link',{name:'PO-1',exact:true}).click();
  await expect(page).toHaveURL(/\/orders\?order=order-1$/);
  await expect(row).toBeVisible();
  await page.screenshot({path:info.outputPath(`orders-${width}.png`)});
  await page.goto('/shipments?order=order-1');
  const shipments=page.locator('.shipment-table');
  await expect(shipments.locator('tbody tr')).toHaveCount(1);
  await shipments.getByRole('link',{name:'PO-1',exact:true}).click();
  await expect(page).toHaveURL(/\/orders\?order=order-1$/);
 });
});

test('管理员菜单和通知都不提供刷新列表或订单详情入口',async({page})=>{
 await mock(page,'superadmin');
 await page.goto('/suppliers');
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await expect(page.getByRole('menuitem',{name:'刷新列表'})).toHaveCount(0);
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'通知中心',exact:true}).click();
 await page.getByRole('link',{name:/有待确认变更/}).click();
 await expect(page).toHaveURL(/\/orders\?order=order-1$/);
});

test('供应商旧地址返回本款下发批次列表',async({page})=>{
 const requests:string[]=[];
 await page.setViewportSize({width:320,height:740});
 await mock(page,'supplier',requests);
 await page.goto('/orders/order-1');
 await expect(page).toHaveURL(/\/orders\?order=order-1$/);
 await expect(page.getByRole('heading',{name:'订单详情'})).toHaveCount(0);
 await expect.poll(()=>requests.some(query=>new URLSearchParams(query).get('order')==='order-1')).toBe(true);
});
