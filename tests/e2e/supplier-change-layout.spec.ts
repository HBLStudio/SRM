import {test,expect,type Page} from './e2e-test';

const issuedAt='2026-12-18T01:10:00Z';
const order={id:'sample-1',purchaseNo:'YS-121809',sku:'XL-109',status:'published',remainingQuantity:'32',effectiveQuantity:'32',shippedQuantity:'0',unit:'件',dueDate:'2026-12-30'};
const batch={id:'batch',supplierName:'演示供应商',orderCount:1,purchaseNos:[order.purchaseNo],dispatchedAt:issuedAt,fileName:'演示.xlsx',downloadUrl:'/api/dispatch-batches/batch/download'};

async function mockRecords(page:Page,supplier=true){
 const writes:string[]=[];
 const notices=[
  {label:'演示 · 采购数量',before:'28',after:'32'},
  {label:'演示 · 规格',before:'40 厘米',after:'45 厘米'},
  {label:'演示 · 规格',before:'54 圈口',after:'56 圈口'}
 ].map((change,index)=>({id:`notice-${index}`,orderId:`sample-${index+1}`,purchaseNo:`YS-${121809-index}`,sku:`XL-${109-index}`,supplier:batch.supplierName,issuedAt,confirmedAt:index===2?'2026-12-18T03:40:00Z':null,notifiedAt:issuedAt,changes:[change]}));
 await page.route('**/api/**',route=>{
  const request=route.request();
  const path=new URL(request.url()).pathname;
  const send=(json:unknown)=>route.fulfill({json});
  if(request.method()!=='GET')writes.push(path);
  switch(path){
   case '/api/auth/me':return send({id:'viewer',name:'演示人员',role:supplier?'supplier':'buyer',supplierId:supplier?'sample':null});
   case '/api/contract-notices':return send({items:notices,page:1,pageSize:10,total:3,pending:2});
   case '/api/orders/notifications':return send({total:1,items:[{orderId:order.id,sku:order.sku,purchaseNo:order.purchaseNo,reasons:['有待确认变更']}]});
   case '/api/dispatch-batches':return send({items:[batch],page:1,pageSize:10,total:1});
   case '/api/dispatch-batches/batch':return send({...batch,orders:[order]});
   case '/api/orders/sample-1':return send(order);
   case '/api/shipments':return send({items:[{id:'ship',orderId:order.id,shipmentNo:'SH-01',orderNumber:order.purchaseNo,sku:order.sku,createdAt:issuedAt,quantity:'1',shippedOn:'2026-12-18'}],total:1,page:1,pageSize:10});
   default:return send({items:[],total:0,page:1,pageSize:10});
  }
 });
 return writes;
}

for(const width of [1696,1366,320])test.describe(`${width} 像素`,()=>{
 test.use({hasTouch:width===320});
 test('变更前后紧凑显示，日期与时间同一行',async({page},info)=>{
 await page.setViewportSize({width,height:width===1696?956:768});
 await mockRecords(page);
 if(width===320)await page.addInitScript(()=>localStorage.setItem('srm-workbench:contract-notices:supplier:viewer',JSON.stringify({widths:{issued:90,confirmed:110}})));
 await page.goto('/changes');
 const table=page.getByRole('table',{name:'合同变更记录'});
 const times=table.locator('time');
 await expect(times).toHaveCount(7);
 await expect(table.locator('td[data-record-field="purchaseNo"]')).toHaveText(['YS-121809','YS-121808','YS-121807']);
 await expect(times.last()).toHaveText('2026-12-18 11:40:00');
 await expect(table.locator('td[data-record-field="confirmed"]')).toHaveText(['待确认','待确认','2026-12-18 11:40:00']);
 expect(await times.evaluateAll(nodes=>nodes.every(node=>{
  const cell=node.closest('td')!;
  return node.getBoundingClientRect().height<=parseFloat(getComputedStyle(node).lineHeight)+1&&node.scrollWidth<=cell.clientWidth+1;
 }))).toBe(true);
 const comparison=table.locator('.change-line').first();
 await comparison.scrollIntoViewIfNeeded();
 await expect(comparison).toBeInViewport({ratio:1});
 expect(await comparison.evaluate(line=>{
  const [label,before,after]=Array.from(line.children,child=>child.getBoundingClientRect());
  return label!.height<30&&Math.abs(before!.top-after!.top)<2&&after!.left-before!.right<48&&after!.left>before!.right;
 })).toBe(true);
 await times.last().scrollIntoViewIfNeeded();
 if(width===320){
  await page.screenshot({path:info.outputPath('comparison-320.png')});
 }
 await expect(times.last()).toBeInViewport({ratio:1});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
 await page.screenshot({path:info.outputPath(`changes-${width}.png`)});
 await expect(table.getByRole('link')).toHaveCount(0);
 const first=table.locator('tbody tr').first();
 if(width===320)await first.getByRole('button',{name:/打开.*的菜单/}).tap();
 else await first.locator('td[data-record-field="purchaseNo"]').click({button:'right'});
 await expect(page.getByRole('menuitem',{name:'定位采购订单'})).toHaveCount(0);
 await page.getByRole('menuitem',{name:'确认变更'}).click();
 await expect(page.getByRole('dialog')).toContainText('演示 · 采购数量');
 await expect(page.getByRole('button',{name:'确认已知悉'})).toBeEnabled();
 });
});

for(const width of [1696,320])test(`供应商旧地址回到我的订单，按款回复和发货记录不进入详情 ${width}`,async({page},info)=>{
 await page.setViewportSize({width,height:width===320?740:956});
 const writes=await mockRecords(page);
 await page.goto('/orders/sample-1#order-details');
 await expect(page).toHaveURL(/\/orders\?order=sample-1$/);
 await expect(page.getByRole('region',{name:'当前执行安排'})).toHaveCount(0);
 await expect(page.getByRole('heading',{name:order.sku,exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:order.purchaseNo,exact:true}).click();
 const dialog=page.getByRole('dialog',{name:/订单明细/});
 await expect(dialog.getByRole('link')).toHaveCount(0);
 await expect(dialog.getByRole('button',{name:'下载 Excel'})).toBeVisible();
 await page.screenshot({path:info.outputPath(`batch-${width}.png`)});
 await dialog.getByRole('button',{name:/更新预计出货日/}).click();
 const progress=page.getByRole('dialog',{name:/回复预计出货日/});
 await expect(progress).toContainText(order.sku);
 await progress.getByRole('button',{name:'取消'}).click();
 await expect(dialog).toBeVisible();
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'通知中心',exact:true}).click();
 await page.getByRole('link',{name:/有待确认变更/}).click();
 await expect(page.locator('.contract-notice-table tbody tr')).toHaveCount(1);
 await page.goto('/shipments');
 const row=page.locator('.shipment-table tbody tr').first();
 await expect(row.locator('td[data-record-field="orderNumber"]')).toHaveText(order.purchaseNo);
 await expect(row.getByRole('link')).toHaveCount(0);
 await row.locator('td[data-record-field="shipmentNo"]').click({button:'right'});
 await expect(page.getByRole('menuitem',{name:/打印送货单/})).toBeVisible();
 await expect(page.getByRole('menuitem',{name:'定位采购订单'})).toHaveCount(0);
 expect(writes).toEqual([]);
});

test('内部人员将采购确认与通知显示为一列',async({page})=>{
 await mockRecords(page,false);
 await page.goto('/changes');
 await expect(page.getByRole('link',{name:order.purchaseNo})).toHaveAttribute('href','/orders?order=sample-1');
 const notified=page.locator('td[data-record-field="notified"] time').first();
 await expect(notified).toHaveText('2026-12-18 09:10:00');
 await expect(page.getByText('采购通知时间',{exact:true})).toHaveCount(0);
 await expect(page.getByText('采购确认时间',{exact:true})).toHaveCount(0);
 expect(await notified.evaluate(node=>node.getBoundingClientRect().height)).toBeLessThan(25);
});
