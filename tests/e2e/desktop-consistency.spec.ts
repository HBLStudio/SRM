import {test,expect,type Page} from './e2e-test';

const routes=['orders','changes','shipments','shipment-exceptions','suppliers','receipt-workbench','receipts','return-workbench','returns','people','records'];

async function desktopData(page:Page){
 let failOwners=true;
 const buyers=Array.from({length:9},(_,index)=>({id:`buyer-${index}`,role:'buyer',display_name:`采购员${index+1}`,active:true}));
 const suppliers=Array.from({length:11},(_,index)=>({id:`supplier-${index}`,name:index===0?'星河首饰加工厂':`星河首饰加工厂${index+1}分厂`,buyer_id:`buyer-${index%5}`,buyer_name:`采购员${index%5+1}`,active:true}));
 const accounts=['甲','乙'].map((name,index)=>({id:`account-${index}`,display_name:`文员${name}`,username:`user${index}`,role:'supplier',supplier_id:suppliers[0]!.id,active:true}));
 const orders=suppliers.map((supplier,index)=>({id:`order-${index}`,number:`CG-1214-${index}`,purchaseNo:`CG-1214-${index}`,sku:`S925-${100+index}`,supplierId:supplier.id,supplierName:supplier.name,orderSource:'aibj',orderType:'大货',category:'银',status:'published',unit:'件',effectiveQuantity:'100',shippedQuantity:'8',remainingQuantity:'92',dueDate:'2026-12-24',productionState:'normal',warnings:[],updatedAt:'2026-12-14T08:22:45Z'}));
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url());
  const send=(json:unknown)=>route.fulfill({json});
  const list=(items:unknown[])=>send({items,total:items.length,page:1,pageSize:20});
  switch(url.pathname){
   case '/api/auth/me':return send({id:'test-admin',name:'测试管理员',role:'superadmin',supplierId:null,mustChangePassword:false});
   case '/api/auth/options':return send({feishuConfigured:true,serverDate:'2026-12-15'});
   case '/api/orders/summary':return send({metrics:{total:11,review:0,pendingShip:11,replies:0,complete:0,overdue:0},supplierNames:[],attention:[]});
   case '/api/orders':return list(orders);
   case '/api/admin/buyers':return send(buyers.map(person=>({id:person.id,name:person.display_name})));
   case '/api/admin/users':return send([...buyers,...accounts,{id:'admin',role:'admin',display_name:'管理员甲',active:true},{id:'follow',role:'follower',display_name:'跟单甲',active:true}]);
   case '/api/suppliers':
    if(failOwners&&new URL(page.url()).pathname==='/people')return route.fulfill({status:503,json:{message:'供应商读取失败'}});
    return send(suppliers);
   case '/api/integration-events':return list(orders.map((order,index)=>({event_id:order.id,order_id:order.id,display_no:order.number,seq:index+1,result:'首次接收',receipt_id:'12345678-1234-1234-1234-123456789012',received_at:order.updatedAt,business_status:'待业务核对'})));
   case '/api/shipments':return list(orders.map((order,index)=>({id:order.id,shipmentNo:`SH-20261211-000${index}`,orderNumber:order.number,supplierName:order.supplierName,sku:order.sku,quantity:'8',orderEffectiveQuantity:'10',orderShippedQuantity:'8',shippedOn:'2026-12-11',createdAt:order.updatedAt})));
   default:return list([]);
  }
 });
 return ()=>{failOwners=false;};
}

for(const width of [1696,1366,320])test(`十一页切换保留工具位置与真实操作（${width} 像素）`,async({page},info)=>{
 await page.setViewportSize({width,height:width===1696?956:768});
 const recover=await desktopData(page);
 const measurements=[];
 for(const route of routes){
  await page.goto(`/${route}`);
  if(route==='receipt-workbench'||route==='return-workbench'){
   const receive=route==='receipt-workbench';
   const task=page.getByRole('region',{name:receive?'收货登记':'退货登记'});
   await expect(task).toBeVisible();
   await expect(page.locator('main table,main .order-toolbar')).toHaveCount(0);
   await expect(task.getByRole('link',{name:receive?'下载收货模板':'核对收货记录'})).toBeInViewport({ratio:1});
   await expect(task.getByRole('button',{name:receive?'导入 Excel':'刷新可退明细'})).toBeInViewport({ratio:1});
   expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
   await page.screenshot({path:info.outputPath(`${route}-${width}.png`)});
   continue;
  }
  const panel=page.locator('main .order-workbench:visible').first();
  await expect(panel.locator('thead')).toBeVisible();
  if(['orders','shipments','suppliers','records'].includes(route))await expect(panel.locator('tbody tr').first()).toBeVisible();
  if(['changes','shipment-exceptions','receipts','returns'].includes(route))await expect(panel.locator('.empty')).toBeVisible();
  if(route==='people')await expect(panel.getByRole('button',{name:'重试'})).toBeVisible();
  await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
  const geometry=await panel.evaluate(root=>{
   const rect=(selector:string)=>root.querySelector(selector)?.getBoundingClientRect();
   return {panel:rect('.order-toolbar')?.top,head:rect('thead')?.top,controls:rect('.order-list-settings')?.top,right:rect('.order-list-settings')?.right,search:rect('.order-search')?.left,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,row:rect('tbody tr')?.height};
  });
  measurements.push({route,...geometry});
  await page.screenshot({path:info.outputPath(`${route}-${width}.png`)});
  expect.soft(geometry.overflow,route).toBeLessThanOrEqual(1);
  await expect.soft(page.locator('main .page-head,main .list-actions')).toHaveCount(0);
  const fields=panel.getByRole('button',{name:'字段配置',exact:true});
  const menu=panel.getByRole('button',{name:'菜单',exact:true});
  await expect(fields).toBeInViewport({ratio:1});
  const fieldBox=(await fields.boundingBox())!;
  const menuBox=(await menu.boundingBox())!;
  expect(Math.abs(fieldBox.y-menuBox.y),route).toBeLessThan(2);
  expect(fieldBox.x+fieldBox.width,route).toBeLessThanOrEqual(menuBox.x);
  await fields.click();
  const fieldPanel=page.getByRole('dialog',{name:'字段配置'});
  await expect(fieldPanel).toBeInViewport({ratio:1});
  if(width>320)expect(Math.abs((await fieldPanel.boundingBox())!.x-fieldBox.x),route).toBeLessThan(2);
  if(route==='orders')await page.screenshot({path:info.outputPath(`fields-${width}.png`)});
  await page.keyboard.press('Escape');
  await expect(fields).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu).toBeFocused();
  if(width>320){
   expect.soft(geometry.head,route).toBe(measurements[0]!.head);
   expect.soft(geometry.controls,route).toBe(measurements[0]!.controls);
   expect.soft(geometry.right,route).toBe(measurements[0]!.right);
   expect.soft(geometry.search,route).toBe(measurements[0]!.search);
   if(['records','people','suppliers'].includes(route))expect.soft(geometry.row,route).toBe(56);
  }
  const left=panel.locator('.order-left-controls');
  for(const name of ['筛选','排序','菜单'])await expect(left.getByRole('button',{name:new RegExp(`^${name}`)}).first()).toBeInViewport({ratio:1});
  await expect(panel.locator('.filter-row .workbench-choices')).toBeVisible();
  await expect(panel.locator('.filter-row .button,.supplier-actions,.receipt-tools,.notice-status-toggle')).toHaveCount(0);
  if(route==='changes'){
   const choices=panel.getByRole('group',{name:'变更确认状态'});
   await expect(choices.locator('.filter-count')).toHaveText(['0','0','0']);
   await choices.getByRole('button',{name:/待确认/}).click();
   await expect(choices.getByRole('button',{name:/待确认/})).toHaveAttribute('aria-pressed','true');
   expect(new URL(page.url()).searchParams.get('status')).toBe('待确认');
  }
  if(route==='suppliers'){
   const first=panel.locator('tbody').first();
   await expect(first.locator('tr')).toHaveCount(2);
   await expect(first.locator('td[rowspan]').first()).toHaveCSS('border-bottom-width','1px');
   await left.getByRole('button',{name:'菜单',exact:true}).click();
   for(const name of ['分配供应商账号','建立供应商档案'])await expect(page.getByRole('menuitem',{name,exact:true})).toBeInViewport({ratio:1});
   await page.screenshot({path:info.outputPath(`supplier-menu-${width}.png`)});
   await page.keyboard.press('Escape');
   await panel.getByRole('searchbox').fill('没有匹配的档案');
   await expect(panel.locator('tbody tr')).toHaveCount(0);
   for(const name of ['分配供应商账号','建立供应商档案']){
    await left.getByRole('button',{name:'菜单',exact:true}).click();
    await page.getByRole('menuitem',{name,exact:true}).click();
    await expect(page.getByRole('dialog',{name,exact:true})).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
   }
  }
  if(route==='people'){
   await expect(panel.getByText(/负责供应商数量暂未取得/)).toHaveCount(1);
   const counts=panel.locator('td[data-record-field=suppliers]');
   await expect(counts.first()).toHaveText('—');
   recover();await panel.getByRole('button',{name:'重试'}).click();
   await expect(counts.first()).toHaveText('3 家');await expect(counts.last()).toHaveText('0 家');
   const groups=page.getByRole('group',{name:'人员分区'});
   await groups.getByRole('button',{name:/管理员/}).press('Enter');
   await expect(groups.getByRole('button',{name:/管理员/})).toBeFocused();
   await left.getByRole('button',{name:'菜单',exact:true}).click();
   await expect(page.getByRole('menuitem',{name:'配置系统管理员'})).toBeInViewport({ratio:1});
   await page.keyboard.press('Escape');
  }
  if(route==='receipts'){
   await page.goto('/receipts?q=不存在&sku=AA&sort=amount_asc');
   await page.getByRole('button',{name:'清除搜索和筛选'}).click();
   await expect(panel.getByRole('searchbox')).toHaveValue('');
   await expect(panel.getByText('暂无收货记录')).toBeVisible();
   expect(new URL(page.url()).searchParams.get('sort')).toBe('amount_asc');
  }
  if(route==='records')await expect(panel.locator('td[data-record-field=received]').first()).toContainText('2026-12-14 16:22:45');
 }
 console.table(measurements);
});

for(const width of [1696,1366,320])test(`工作台办理本次收退货，记录仅查询已登记明细（${width} 像素）`,async({page},info)=>{
 await page.setViewportSize({width,height:width===1696?956:768});
 await desktopData(page);
 const receipt={id:'receipt1',shipmentId:'shipment1',shipmentNo:'SH-20261215-001',supplier:'星河首饰加工厂',sku:'S925-101',purchaseNo:'CG-1215-01',shipped:'100',quantity:'92',defective:'5',remaining:'8',reason:'划痕',actor:'陈文',recordedAt:'2026-12-15T02:03:04Z'};
 const second={...receipt,id:'receipt2',shipmentId:'shipment2',sku:'S925-102',quantity:'100',defective:'0',remaining:'0',reason:''};
 const returned={...receipt,id:'return1',quantity:'5',tracking:'SF123456',reason:'表面划痕'};
 const receipts:typeof receipt[]=[];
 const returns:typeof returned[]=[];
 const source={...receipt,id:'shipment1',received:'92',defects:'5',returned:'0',available:'97'};
 const errors:string[]=[];
 page.on('pageerror',error=>errors.push(error.message));
 let file='';
 await page.route('**/api/goods**',async route=>{
  const request=route.request();
  const url=new URL(request.url());
  const send=(json:unknown)=>route.fulfill({json});
  if(url.pathname==='/api/goods/receipt/preview'){
   file=request.postDataJSON().file;
   return send({items:[receipt,second]});
  }
  if(url.pathname==='/api/goods/receipt/commit'){
   expect(request.postDataJSON().file).toBe(file);
   receipts.push(receipt,second);
   return send({items:receipts});
  }
  if(url.pathname==='/api/goods/return'){
   expect(request.postDataJSON()).toMatchObject({shipmentId:'shipment1',quantity:'5',reason:'表面划痕',tracking:'SF123456'});
   returns.push(returned);source.available='92';source.returned='5';
   return send({ok:true});
  }
  const status=url.searchParams.get('status');
  const items=status==='receipt'?receipts:status==='return'?returns:receipts.length?[source]:[];
  return send({items,total:items.length,page:1,pageSize:20});
 });
 const capture=async(name:string)=>{
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath(`${name}-${width}.png`)});
 };
 const table=page.locator('main table');
 const checkHistoryColumns=async()=>{
  if(width<1366)return;
  await expect(table.getByRole('columnheader',{name:'登记人'})).toBeInViewport({ratio:1});
  await expect(table.locator('td[data-record-field=actor]').first()).toBeInViewport({ratio:1});
  const labels=table.locator('th[data-record-field] .record-header-label span:last-child,tbody tr:first-child :is(td[data-record-field=supplier],td[data-record-field=sku],td[data-record-field=shipmentNo],td[data-record-field=purchaseNo]) .record-cell-content');
  await expect(labels).not.toHaveCount(0);
  const wrapped=await labels.evaluateAll(elements=>elements.filter(element=>{
   const range=document.createRange();range.selectNodeContents(element);
   return range.getBoundingClientRect().height>24||element.scrollWidth>element.clientWidth+1;
  }).map(element=>element.textContent));
  expect(wrapped).toEqual([]);
 };
 const choose=page.getByRole('button',{name:'导入 Excel'});
 await page.goto('/receipts');
 await expect(page.getByText('暂无收货记录')).toBeVisible();
 await page.goto('/receipt-workbench');
 await expect(choose).toBeVisible();
 const name='今日收货.xlsx';
 if(width===1696){
  const files=await page.evaluateHandle(filename=>{
   const transfer=new DataTransfer();transfer.items.add(new File(['sample'],filename));return transfer;
  },name);
  await choose.dispatchEvent('dragover',{dataTransfer:files});
  await choose.dispatchEvent('drop',{dataTransfer:files});
  await files.dispose();
 }else{
  const chooser=page.waitForEvent('filechooser');
  await choose.click();
  await (await chooser).setFiles({name,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('sample')});
 }
 const confirm=page.getByRole('button',{name:'确认收货（2 行）'});
 await expect(confirm).toBeEnabled();
 await expect(table.locator('td[data-record-field=remaining]').first()).toHaveText('8');
 await expect(page.getByText('今日收货.xlsx')).toBeVisible();
 await capture('核对本批');
 await page.getByRole('button',{name:/未收齐/}).click();
 await expect(table.locator('tbody tr')).toHaveCount(1);
 await expect(table.locator('td[data-record-field=remaining]')).toHaveText('8');
 await expect(confirm).toBeDisabled();
 await page.getByRole('button',{name:/有次品/}).click();
 await expect(confirm).toBeDisabled();
 await page.getByRole('button',{name:/查看全部 2 行后确认/}).click();
 await page.getByLabel('选择收货文件').setInputFiles({name:'换错了.txt',mimeType:'text/plain',buffer:Buffer.from('invalid')});
 await expect(confirm).toBeDisabled();
 await page.getByRole('button',{name:'继续使用原文件'}).click();
 expect(receipts).toHaveLength(0);
 await confirm.click();
 await expect(page.getByText('已登记 2 条收货明细。')).toBeVisible();
 await expect(page.getByRole('link',{name:'查此发货单的收货记录'})).toHaveAttribute('href','/receipts?q=SH-20261215-001');
 await expect(table).toHaveCount(0);
 await page.getByRole('link',{name:'查看收货记录'}).click();
 await expect(table.locator('tbody tr')).toHaveCount(2);
 await expect(table.locator('td[data-record-field=actor]').first()).toHaveText('陈文');
 await expect(page.locator('main input[type=file],main input[type=radio],.receipt-confirm')).toHaveCount(0);
 await checkHistoryColumns();
 await capture('收货记录');
 if(width===1366){
  const handle=page.getByRole('separator',{name:'调整供应商列宽',exact:true});
  const initial=Number(await handle.getAttribute('aria-valuenow'));
  await handle.press('ArrowRight');
  await expect(handle).toHaveAttribute('aria-valuenow',String(initial+8));
  await page.reload();
  await expect(handle).toHaveAttribute('aria-valuenow',String(initial+8));
  await handle.dblclick();
  await expect(handle).toHaveAttribute('aria-valuenow',String(initial));
  await checkHistoryColumns();
 }
 await page.goto('/return-workbench');
 const register=page.getByRole('button',{name:'登记退货',exact:true});
 await expect(register).toBeDisabled();
 const select=page.getByRole('radio',{name:/SH-20261215-001/});
 await select.press('Space');
 await expect(register).toBeEnabled();
 await expect(page.locator('.return-task-bar')).toContainText('可退 97');
 await capture('选择退货款式');
 await register.click();
 const dialog=page.getByRole('dialog',{name:'登记退货',exact:true});
 await expect(dialog).toContainText('S925-101');
 const quantity=dialog.getByLabel('退货数量',{exact:false});
 const reason=dialog.getByLabel('退货原因');
 const submit=dialog.getByRole('button',{name:'确认退货'});
 await expect(quantity).toBeFocused();
 await reason.fill('表面划痕');
 for(const invalid of ['','0','-1','1e1','0.00001','1000000000000','97.0001']){
  await quantity.fill(invalid);
  await expect(submit).toBeDisabled();
  if(invalid)await expect(quantity).toHaveAttribute('aria-invalid','true');
 }
 await expect(dialog).toContainText('请减少 0.0001');
 await capture('退货超量');
 await quantity.fill('0.0001');
 await expect(dialog).toContainText('退后可退 96.9999');
 await quantity.fill('97');
 await expect(dialog).toContainText('退后可退 0');
 await expect(submit).toBeEnabled();
 await reason.fill('  ');
 await expect(submit).toBeDisabled();
 await quantity.fill('5');
 await expect(dialog).toContainText('退后可退 92');
 await reason.fill('表面划痕');
 await dialog.getByLabel('快递单号').fill('SF123456');
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'继续填写'}).click();
 await expect(dialog.getByLabel('退货原因')).toHaveValue('表面划痕');
 await capture('退货办理');
 expect(returns).toHaveLength(0);
 await dialog.getByRole('button',{name:'确认退货'}).click();
 await expect(table.locator('td[data-record-field=available]')).toHaveText('92');
 await page.getByRole('link',{name:'查看退货记录'}).click();
 await expect(page.getByLabel('搜索退货记录')).toHaveValue('SH-20261215-001');
 expect(new URL(page.url()).searchParams.get('sku')).toBe(receipt.sku);
 expect(new URL(page.url()).searchParams.get('purchaseNo')).toBe(receipt.purchaseNo);
 await expect(table.locator('td[data-record-field=tracking]')).toHaveText('SF123456');
 await expect(table.locator('td[data-record-field=quantity]')).toHaveText('5');
 await expect(page.locator('main [type=radio],main .return-task-bar,main #goods-return')).toHaveCount(0);
 await checkHistoryColumns();
 await capture('退货记录');
 await page.goto('/return-workbench');
 await page.locator('td[data-record-field=sku]').click({button:'right'});
 await page.getByRole('menuitem',{name:'登记退货'}).click();
 await expect(dialog).toContainText('可退 92');
 await page.keyboard.press('Escape');
 await page.route('**/api/auth/me',route=>route.fulfill({json:{id:'supplier-A',name:'供应商甲',role:'supplier',supplierId:'supplier-A'}}));
 await page.goto('/returns');
 await expect(table.locator('td[data-record-field=quantity]')).toHaveText('5');
 await expect(page.locator('main [data-record-field=actor],a[href="/return-workbench"],a[href="/receipt-workbench"],a[href="/receipts"]')).toHaveCount(0);
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await expect(page.getByRole('menuitem',{name:'刷新列表'})).toBeVisible();
 await expect(page.getByRole('menuitem',{name:/工作台|登记退货/})).toHaveCount(0);
 expect(returns).toHaveLength(1);
 expect(errors).toEqual([]);
});

for(const width of [1366,320])test(`收货核对保护原文件，换页查单和更换文件不会误登记（${width} 像素）`,async({page},info)=>{
 await page.setViewportSize({width,height:768});
 await desktopData(page);
 const previews:string[]=[];
 const commits:string[]=[];
 await page.route('**/api/goods/receipt/**',async route=>{
  const request=route.request();
  const file=Buffer.from(request.postDataJSON().file,'base64').toString();
  if(request.url().endsWith('/commit')){commits.push(file);return route.fulfill({json:{items:[]}});}
  previews.push(file);
  if(file==='错误')return route.fulfill({status:409,json:{message:'第17行匹配多条，请核对采购单号'}});
  return route.fulfill({json:{items:[{shipmentId:'source',shipmentNo:'FH-112',sku:file,supplier:'星河首饰加工厂',purchaseNo:'CG-15',shipped:'10',quantity:'8',defective:'0',remaining:'2'}]}});
 });
 const paste=async(...names:string[])=>page.evaluate(entries=>{
  const data=new DataTransfer();
  for(const name of entries)data.items.add(new File([name],`${name}.xlsx`));
  document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
 },names);
 await page.goto('/receipt-workbench');
 await expect(page.getByRole('button',{name:'导入 Excel'})).toBeVisible();
 await paste('原文件');
 const confirm=page.getByRole('button',{name:'确认收货（1 行）'});
 await expect(confirm).toBeEnabled();
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'查看收货记录'}).click();
 await expect(page.getByText('暂无收货记录')).toBeVisible();
 await page.goBack();
 await expect(page.getByText('原文件.xlsx')).toBeVisible();
 await expect(confirm).toBeEnabled();
 await page.route('**/api/auth/logout',route=>route.fulfill({status:503,json:{message:'退出未成功，请重试'}}));
 await page.getByRole('button',{name:'退出登录',exact:true}).click();
 const leave=page.getByRole('dialog',{name:'退出登录？'});
 await expect(leave).toContainText('原文件.xlsx');
 await expect(leave.getByRole('button',{name:'留在当前页面'})).toBeFocused();
 await leave.getByRole('button',{name:'退出登录'}).click();
 await expect(leave.getByRole('alert')).toHaveText('退出未成功，请重试');
 await leave.getByRole('button',{name:'留在当前页面'}).click();
 await expect(page.getByText('原文件.xlsx')).toBeVisible();
 await expect(confirm).toBeEnabled();
 await paste('第二份','第三份');
 await expect(confirm).toBeDisabled();
 await page.getByRole('button',{name:'继续使用原文件'}).click();
 await paste('错误');
 const retain=page.getByRole('button',{name:'保留当前文件'});
 await expect(retain).toBeFocused();
 await page.keyboard.press('Escape');
 await expect(confirm).toBeEnabled();
 expect(previews).toEqual(['原文件']);
 await paste('错误');
 await page.getByRole('button',{name:'核对新文件'}).click();
 await expect(page.getByRole('alert')).toContainText('Excel 第 17 行');
 await expect(page.getByRole('alert')).toContainText('匹配多条，请核对采购单号');
 await expect(page.getByText('原文件.xlsx')).toBeVisible();
 await expect(confirm).toBeDisabled();
 await page.screenshot({path:info.outputPath(`文件错误-${width}.png`)});
 await paste('新文件');
 await page.getByRole('button',{name:'核对新文件'}).click();
 await expect(page.getByText('新文件.xlsx')).toBeVisible();
 await expect(confirm).toBeEnabled();
 await page.getByRole('button',{name:'放弃本批'}).click();
 await retain.click();
 await expect(confirm).toBeEnabled();
 await page.getByRole('button',{name:'放弃本批'}).click();
 await page.getByRole('button',{name:'确认放弃'}).click();
 await expect(page.getByRole('button',{name:'导入 Excel'})).toBeVisible();
 await expect(page.locator('main table')).toHaveCount(0);
 expect(previews).toEqual(['原文件','错误','新文件']);
 expect(commits).toEqual([]);
});

test('变更切换状态时保留搜索和排序，统计覆盖全部页',async({page})=>{
 await desktopData(page);
 const calls:string[]=[];
 await page.route('**/api/contract-notices?**',route=>{
  const params=new URL(route.request().url()).searchParams;
  const status=params.get('status');
  const confirmed=status==='已确认';
  calls.push(status??'全部');
  return route.fulfill({json:{total:status?(confirmed?21:4):25,pending:confirmed?0:4,page:1,pageSize:Number(params.get('pageSize')),items:[{
   id:'change',orderId:'one',purchaseNo:'CG01',sku:confirmed?'已确认款':'待确认款',supplier:'测试供应商',issuedAt:'2026-12-15T01:00:00Z',confirmedAt:confirmed?'2026-12-15T02:00:00Z':null,changes:[],
  }]}});
 });
 await page.goto('/changes?q=CG01&sort=issued_asc');
 const group=page.getByRole('group',{name:'变更确认状态'});
 for(const label of ['已确认','待确认','全部']){
  await group.getByRole('button',{name:new RegExp(label)}).click();
  await expect(page.locator('td[data-record-field=sku]')).toHaveText(label==='已确认'?'已确认款':'待确认款');
  await expect(group.locator('.filter-count')).toHaveText(['25','4','21']);
  const params=new URL(page.url()).searchParams;
  expect([params.get('q'),params.get('sort'),params.get('status')]).toEqual(['CG01','issued_asc',label==='全部'?null:label]);
 }
 expect(calls).toEqual(expect.arrayContaining(['全部','待确认','已确认']));
});

test('无管理权限时不提供供应商建档、分配账号或管理员配置',async({page})=>{
 await desktopData(page);
 await page.route('**/api/auth/me',route=>route.fulfill({json:{id:'buyer-0',role:'buyer',name:'采购员'}}));
 await page.goto('/suppliers');
 const buyerTable=page.locator('table.supplier-table');
 await expect(page.getByRole('button',{name:'菜单',exact:true})).toHaveCount(0);
 await buyerTable.locator('tbody td[data-record-field]').first().click({button:'right'});
 await expect(page.getByRole('menu',{name:'列表菜单'})).toHaveCount(0);
 await expect(page.getByRole('menuitem',{name:/分配供应商账号|建立供应商档案|配置系统管理员/})).toHaveCount(0);
});
