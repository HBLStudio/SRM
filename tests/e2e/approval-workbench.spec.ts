import {test,expect} from './e2e-test';

for(const width of [1696,320])test.describe(`独立审批 ${width}`,()=>{
 test.use({viewport:{width,height:width===320?720:956},hasTouch:width===320});
 test('供应商查阅、跨页计数、审批办理与旧入口',async({page},info)=>{
  let role='supplier';
  const writes:string[]=[];
  const rows=Array.from({length:15},(_,index)=>({
   id:`record-${index}`,orderId:`order-${index}`,orderNumber:`YS-${121804+index}`,sku:`XL-${104+index}`,supplierName:'演示供应商',unit:'件',
   kind:index%3===2?'over_shipment':'shortage_close',status:index<12?'pending':'approved',
   buyerName:'演示采购',actorName:'演示文员',productImageUrl:'/brand/srm-app-icon.svg',
   orderEffectiveQuantity:'50',orderShippedQuantity:index%3===2?'0':'48',overQuantity:'2',shortageQuantity:'2',requestedQuantity:'52',
   reason:index%3===2?'尾批多产两件，申请一并发货':'质检淘汰两件，申请短缺结单',createdAt:new Date(Date.UTC(2026,11,18-index)).toISOString()
  }));
  await page.route('**/api/**',async route=>{
   const request=route.request();
   const {pathname,searchParams:params}=new URL(request.url());
   const send=(json:unknown)=>route.fulfill({json});
   if(request.method()!=='GET'){
    writes.push(pathname);
    const row=rows.find(item=>pathname===`/api/shipment-exceptions/${item.id}/review`);
    if(role!=='buyer'||!row||row.status!=='pending')return route.abort();
    row.status=request.postDataJSON().decision==='approve'?'approved':'rejected';
    return send({ok:true,status:row.status,shortClosedQuantity:'2'});
   }
   if(pathname==='/api/auth/me')return send({id:role,role,name:'演示人员',mustChangePassword:false});
   if(pathname==='/api/auth/options')return send({feishuConfigured:true,serverDate:'2026-12-18'});
   if(pathname!=='/api/shipment-exceptions')return send({total:0,items:[]});
   const size=Number(params.get('pageSize')||10),number=Number(params.get('page')||1);
   const matched=rows.filter(row=>(!params.get('kind')||row.kind===params.get('kind'))&&(!params.get('status')||row.status===params.get('status'))&&row.sku.includes(params.get('q')||''));
   return send({page:number,pageSize:size,total:matched.length,pendingCount:rows.filter(row=>row.status==='pending').length,
    items:matched.slice((number-1)*size,number*size).map(row=>({...row,canReview:role==='buyer'&&row.status==='pending'}))});
  });
  await page.goto('/shipments?tab=exceptions&approvalKind=shortage_close&approvalStatus=pending&approvalSearch=XL&approvalPageSize=50&q=discard');
  await expect(page).toHaveURL(/\/shipment-exceptions\?kind=shortage_close&status=pending&q=XL&pageSize=50$/);
  const group=page.getByRole('group',{name:'审批状态'});
  const count=group.locator('.filter-count');
  await expect(count).toHaveText(['10','8','2','0']);
  const nav=page.getByRole('navigation',{name:width===320?'手机导航':'主导航'});
  await expect(nav.getByRole('link')).toHaveText(['我的订单','变更记录','发货记录',width===320?'发货登记':'发货工作台']);
  await expect(page.locator('.breadcrumb')).toContainText('超发与短缺审批');
  await page.goto('/shipment-exceptions');
  await expect(count).toHaveText(['15','12','3','0']);
  const table=page.locator('.approval-table');
  const row=table.locator('.order-row').first();
  await expect(table.locator('.order-row')).toHaveCount(10);
  await expect(table.locator('a[href^="/orders/"]')).toHaveCount(0);
  await expect(group.getByRole('button',{name:/已驳回/})).toBeInViewport({ratio:1});
  await expect(page.locator('.se-table,.se-panel,main [role=tab]')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await page.screenshot({path:info.outputPath('supplier.png')});
  const open=async()=>{
   if(width===320)await row.locator('.workbench-touch-menu').tap();
   else await row.locator('td[data-record-field=sku]').click({button:'right'});
  };
  await open();
  await expect(page.getByRole('menuitem',{name:/^批准$|^驳回$|定位采购订单/})).toHaveCount(0);
  await page.getByRole('menuitem',{name:'查看申请详情'}).click();
  await expect(page.getByRole('dialog')).toContainText(rows[0]!.reason);
  await page.keyboard.press('Escape');
  await group.getByRole('button',{name:/已驳回/}).click();
  await expect(page.getByText('没有符合条件的申请')).toBeVisible();
  await group.getByRole('button',{name:/全部/}).click();
  await page.getByRole('button',{name:'排序',exact:true}).click();
  const sort=page.getByRole('dialog',{name:'排序'});
  await sort.getByRole('button',{name:'添加排序'}).click();
  await sort.getByRole('button',{name:/^升序/}).click();
  await page.keyboard.press('Escape');
  await expect(row).toContainText('XL-118');
  await page.getByRole('button',{name:'下一页'}).click();
  await expect(row).toContainText('XL-108');
  await expect(count).toHaveText(['15','12','3','0']);
  expect(writes).toEqual([]);
  role='buyer';
  await page.goto('/shipment-exceptions?status=pending');
  await expect(row).toContainText('XL-104');
  await open();
  await page.getByRole('menuitem',{name:'批准',exact:true}).click();
  await page.getByRole('button',{name:'确认批准'}).click();
  await expect(count).toHaveText(['15','11','4','0']);
  await expect(row).toContainText('XL-105');
  await open();
  await page.getByRole('menuitem',{name:'驳回',exact:true}).click();
  await page.getByRole('button',{name:'确认驳回'}).click();
  expect(writes).toHaveLength(1);
  await page.locator('dialog textarea').fill('演示：请核对数量');
  await page.getByRole('button',{name:'确认驳回'}).click();
  await expect(count).toHaveText(['15','10','4','1']);
  expect(writes).toEqual(['/api/shipment-exceptions/record-0/review','/api/shipment-exceptions/record-1/review']);
 });
});
