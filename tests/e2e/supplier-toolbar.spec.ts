import {expect,test,type Page} from '@playwright/test';

async function supplierLists(page:Page){
 const files=Array.from({length:13},(_,index)=>({
  id:`file-${index}`,purchaseNos:[index===12?'PO-200':'PO-100'],supplierName:'示例供应商',
  dispatchedAt:'2026-12-11T07:07:33Z',actorName:'采购员',fileName:`示例供应商-100-261211${index+10}.xlsx`,
  downloadedAt:index>=9?'2026-12-12T01:00:00Z':'',downloadUrl:`/api/dispatch-batches/file-${index}/download`
 }));
 let failCount=false;
 await page.route('**/api/**',route=>{
  const {pathname,searchParams}=new URL(route.request().url());
  const send=(json:unknown)=>route.fulfill({json});
  if(pathname==='/api/auth/me')return send({id:'test-supplier',role:'supplier',name:'测试供应商',supplierId:'supplier-1',mustChangePassword:false});
  if(pathname==='/api/auth/options')return send({feishuConfigured:true,serverDate:'2026-12-15'});
  if(pathname==='/api/dispatch-batches/file-0/download'){
   files[0]!.downloadedAt='2026-12-14T09:00:00Z';
   return route.fulfill({body:'sample',contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  }
  if(pathname==='/api/dispatch-batches'){
   const number=Number(searchParams.get('page')),size=Number(searchParams.get('pageSize'));
   if(size===1&&failCount)return route.fulfill({status:503,json:{message:'暂时读取失败'}});
   const status=searchParams.get('download');
   const matched=files.filter(file=>file.purchaseNos.join().includes(searchParams.get('q')??'')&&(!status||status===(file.downloadedAt?'已下载':'未下载')));
   return send({items:matched.slice((number-1)*size,number*size),total:matched.length,page:number,pageSize:size});
  }
  return send({items:[],total:0,page:1,pageSize:20,pendingCount:0,pending:0});
 });
 return (fail:boolean)=>{failCount=fail;};
}

for(const width of [1696,1366,900,320])test(`供应商四页工具栏和下发时间（${width}）`,async({page},info)=>{
 await page.setViewportSize({width,height:width===1696?956:768});
 await supplierLists(page);
 let positions:number[]|undefined;
 for(const path of ['orders','changes','shipments','returns']){
  await page.goto(`/${path}`);
  const panel=page.locator('main .order-workbench').first();
  await expect(panel.locator('.filter-row .workbench-choices')).toBeVisible();
  await expect(panel.locator('.dispatch-batch-overview')).toHaveCount(0);
  if(path==='orders'){
   await expect(panel.locator('.filter-count')).toHaveText(['13','9','4']);
   const time=panel.locator('td[data-record-field="dispatchedAt"] .business-time').first();
   await expect(time).toHaveText('2026-12-11 15:07:33');
   if(width>=900)expect(await time.evaluate(node=>node.clientHeight)).toBeLessThanOrEqual(20);
   if(width===320)await expect(panel.locator('.dispatch-mobile-time').first()).toBeInViewport();
  }else await expect(panel.locator('.empty')).toBeVisible();
  for(const name of ['筛选','排序','菜单','显示设置','字段配置'])await expect(panel.getByRole('button',{name:new RegExp(`^${name}`)}).first()).toBeInViewport({ratio:1});
  const geometry=await panel.evaluate(root=>{
   const box=(selector:string)=>root.querySelector(selector)!.getBoundingClientRect();
   return [box('.filter-row .workbench-choices').left,box('.order-left-controls').top,box('.order-search').left,box('.order-list-settings').right,box('thead').top];
  });
  await page.screenshot({path:info.outputPath(`${path}-${width}.png`)});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  if(positions&&width>320)expect(geometry).toEqual(positions);
  positions=geometry;
  await panel.getByRole('button',{name:'菜单',exact:true}).click();
  await expect(page.getByRole('menuitem').first()).toBeVisible();
  if(path==='orders')await page.getByRole('menuitem',{name:'刷新列表'}).click();
  else await page.keyboard.press('Escape');
 }
});

test('下载分类按文件跨页计数、搜索和下载联动，数量失败可重试',async({page})=>{
 const failCount=await supplierLists(page);
 await page.goto('/orders?page=2&sort=dispatched_asc');
 const group=page.getByRole('group',{name:'下载状态筛选'});
 const counts=group.locator('.filter-count');
 await expect(counts).toHaveText(['13','9','4']);
 await group.getByRole('button',{name:/未下载/}).click();
 await expect(counts).toHaveText(['13','9','4']);
 expect(new URL(page.url()).searchParams.has('page')).toBe(false);
 expect(new URL(page.url()).searchParams.get('sort')).toBe('dispatched_asc');
 const search=page.getByRole('searchbox',{name:'搜索采购订单'});
 await search.fill('PO-100');
 await expect(counts).toHaveText(['12','9','3']);
 await page.locator('.dispatch-excel-attachment').first().click();
 await expect(counts).toHaveText(['12','8','4']);
 await group.getByRole('button',{name:/已下载/}).press('Enter');
 await expect(page.locator('.dispatch-excel-attachment')).toHaveCount(4);
 await expect(counts).toHaveText(['12','8','4']);
 await group.getByRole('button',{name:/全部/}).click();
 await expect(counts).toHaveText(['12','8','4']);
 failCount(true);
 await search.fill('PO-');
 await expect(page.getByText('部分下载状态数量暂未取得')).toBeVisible();
 await expect(counts).toHaveText(['13','—','—']);
 failCount(false);
 await page.getByRole('button',{name:'重试',exact:true}).click();
 await expect(counts).toHaveText(['13','8','5']);
 await search.fill('PO-200');
 await expect(counts).toHaveText(['1','0','1']);
 await group.getByRole('button',{name:/未下载/}).click();
 await expect(page.locator('.dispatch-excel-attachment')).toHaveCount(0);
 await expect(counts).toHaveText(['1','0','1']);
});
