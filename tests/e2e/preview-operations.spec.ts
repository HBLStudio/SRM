import {test,expect} from './e2e-test';

const order={id:'ord1',number:'CG-1214-01',purchaseNo:'CG-1214-01',sku:'S925-100',supplierId:'sup1',supplierName:'星河首饰加工厂',buyerName:'李欣',orderSource:'aibj',orderType:'大货',category:'银',status:'published',unit:'件',effectiveQuantity:'100',shippedQuantity:'8',remainingQuantity:'92',dueDate:'2026-12-24',productionState:'normal',warnings:[],updatedAt:'2026-12-14T08:22:45Z',shipments:[],changes:[],draft:null,pendingCount:0};
const account={id:'user1',role:'supplier',supplier_id:order.supplierId,display_name:'林文',username:'supplier01',active:true,must_change_password:false};
const administrator={...account,id:'admin1',role:'admin',display_name:'杨晓',username:'admin01',supplier_id:null};

for(const width of [1366,320])test(`业务预览：审批与身份复核（${width} 像素）`,async({page},testInfo)=>{
 test.setTimeout(120000);
 await page.setViewportSize({width,height:width===320?720:768});
 const errors:string[]=[];
 const requests:URL[]=[];
 const writes:string[]=[];
 let role='superadmin';
 let fail=false;
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/api/**',async route=>{
  const request=route.request();
  const url=new URL(request.url());
  const send=(json:unknown,status=200)=>route.fulfill({json,status});
  const list=(items:unknown[],extra={})=>send({items,total:items.length,page:1,pageSize:20,...extra});
  if(request.method()!=='GET'){
   writes.push(url.pathname);
   return send({message:'模拟保存失败'},409);
  }
  switch(url.pathname){
   case '/api/auth/me':return send({id:role,role,name:role==='supplier'?'林文':'李欣',mustChangePassword:role==='supplier'});
   case '/api/auth/options':return send({feishuConfigured:true,serverDate:'2026-12-15'});
   case '/api/orders/summary':return send({metrics:{total:1},supplierNames:[order.supplierName],attention:[]});
   case '/api/orders':return list([order]);
   case '/api/orders/ord1':return send(order);
   case '/api/contract-notices':return list([{id:'change1',orderId:order.id,sku:order.sku,supplier:order.supplierName,purchaseNo:order.purchaseNo,issuedAt:order.updatedAt,confirmedAt:null,notifiedAt:null,seconds:null,changes:[{label:'采购数量',before:'120',after:'100'}]}],{pending:1});
   case '/api/shipments':return list(['S925-100','S925-101'].map((sku,index)=>({sku,id:`record${index}`,orderId:order.id,orderNumber:order.purchaseNo,shipmentNo:'SH-20261214-001',quantity:String(5+index),orderEffectiveQuantity:'100',orderShippedQuantity:'8',supplierName:order.supplierName,actorName:'林文',shippedOn:'2026-12-14',createdAt:order.updatedAt})));
   case '/api/shipment-exceptions':{
    requests.push(url);
    if(fail)return send({message:'读取审批失败'},503);
    return list([{orderId:order.id,id:'approval1',orderNumber:order.purchaseNo,sku:order.sku,status:'pending',kind:'shortage_close',shortageQuantity:'2',unit:'件',orderEffectiveQuantity:'100',orderShippedQuantity:'98',buyerName:order.buyerName,supplierName:order.supplierName,createdAt:order.updatedAt,actorName:'林文',reason:'尾数短缺',canReview:true}],{pendingCount:1});
   }
   case '/api/admin/users':return send([account,administrator]);
   case '/api/suppliers':return send([{id:order.supplierId,name:order.supplierName,active:true,buyer_id:'buyer1',buyer_name:order.buyerName,lead_days:10}]);
   case '/api/admin/buyers':return send([]);
   default:return list([]);
  }
 });
 const capture=async(name:string)=>{
  await page.screenshot({path:testInfo.outputPath(`${name}-${width}.png`),animations:'disabled'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(errors).toEqual([]);
 };
 await page.goto('/changes?status=待确认&q=CG-1214&unknown=stale');
 const numberCell=page.locator('td[data-record-field="purchaseNo"]').first();
 await expect(numberCell).toContainText('待确认');
 await numberCell.focus();
 const copied=await numberCell.evaluate(cell=>{
  const data=new DataTransfer();
  cell.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:data}));
  return data.getData('text/plain');
 });
 expect(copied).toBe(order.purchaseNo);
 await page.getByRole('link',{name:order.purchaseNo,exact:true}).click();
 await expect(page).toHaveURL(/\/orders\?order=ord1$/);
 await expect(page.locator('.order-table tbody tr.order-row')).toHaveCount(1);
 await expect(page.getByRole('heading',{name:'S925-100',exact:true})).toHaveCount(0);
 await capture('order-list');
 await page.goto('/shipments');
 await expect(page.locator('.shipment-table tbody tr.order-row')).toHaveCount(2);
 if(width===320){
  await expect(page.locator('.shipment-table .record-mobile-identity').last()).toBeHidden();
  await expect(page.locator('.shipment-table td[data-record-field="sku"] strong').last()).toBeInViewport({ratio:1});
  await expect(page.locator('.shipment-table .record-mobile-amount').last()).toBeInViewport({ratio:1});
 }
 await capture('shipments');
 await expect(page.getByRole('tab',{name:/正式发货记录|超发与短缺审批/})).toHaveCount(0);
 if(width===320)await page.getByRole('button',{name:'展开侧栏'}).click();
 const navigation=page.getByRole('navigation',{name:'主导航'});
 await expect(navigation.getByRole('link')).toHaveText(['采购订单','变更记录','发货记录','供应商管理','收货工作台','收货记录','内部人员权限','系统记录']);
 await expect(navigation.locator('.approval-count')).toHaveCount(0);
 expect(requests).toHaveLength(0);
 await capture('navigation');
 await page.goto('/shipment-exceptions');
 await expect(page).toHaveURL(/\/shipment-exceptions$/);
 await expect(page).toHaveTitle(/超发与短缺审批/);
 await expect(page.locator('.approval-table tbody')).toContainText(order.sku);
 await expect(page.locator('.se-panel,.se-table,.shipment-table')).toHaveCount(0);
 await expect(page.getByRole('columnheader',{name:'操作'})).toHaveCount(0);
 const search=page.getByLabel('搜索超发与短缺审批');
 const queries=()=>requests.filter(url=>url.searchParams.has('q'));
 await search.pressSequentially('CG123',{delay:45});
 await expect.poll(()=>queries().length).toBe(1);
 expect(queries()[0]!.searchParams.get('q')).toBe('CG123');
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'短缺结单',exact:true}).click();
 await expect.poll(()=>requests.at(-1)?.searchParams.get('kind')).toBe('shortage_close');
 await page.reload();
 await expect(search).toHaveValue('CG123');
 await expect(page).toHaveURL(/kind=shortage_close/);
 await expect(page.locator('.approval-table td[data-record-field=kind]')).toHaveText('短缺结单');
 const approvalPagination=page.getByRole('navigation',{name:'超发与短缺审批分页'});
 const pageInput=approvalPagination.getByRole('textbox',{name:'页码'});
 const pageSize=approvalPagination.getByRole('combobox',{name:'每页数量'});
 await pageSize.scrollIntoViewIfNeeded();
 await expect(pageInput).toBeInViewport({ratio:1});
 await expect(pageSize).toBeInViewport({ratio:1});
 await capture('approvals');
 const approvalUrl=page.url();
 await page.getByRole('link',{name:order.purchaseNo,exact:true}).click();
 await expect(page).toHaveURL(/\/orders\?order=ord1$/);
 await expect(page.locator('.order-table tbody tr.order-row')).toHaveCount(1);
 await expect(page.getByRole('heading',{name:order.sku,exact:true})).toHaveCount(0);
 await page.goto(approvalUrl);
 await expect(page).toHaveURL(approvalUrl);
 await expect(search).toHaveValue('CG123');
 const approvalRow=page.locator('.approval-table .order-row').first();
 if(width===320)await approvalRow.locator('.workbench-touch-menu').click();
 else await approvalRow.locator('td[data-record-field=sku]').press('Shift+F10');
 await expect(page.getByRole('menuitem',{name:'批准',exact:true})).toBeVisible();
 await page.getByRole('menuitem',{name:'驳回',exact:true}).click();
 const dialog=page.getByRole('dialog');
 await expect(dialog.getByRole('button',{name:'确认驳回'})).toBeInViewport({ratio:1});
 const reject=dialog.getByRole('radio',{name:'驳回申请'});
 await expect(reject).toBeChecked();
 await reject.press('ArrowLeft');
 await expect(dialog.getByRole('button',{name:'确认批准'})).toBeVisible();
 await page.keyboard.press('ArrowRight');
 await expect(reject).toBeChecked();
 expect(await dialog.locator('.se-decision-toggle label').evaluateAll(labels=>new Set(labels.map(label=>label.getBoundingClientRect().top)).size)).toBe(1);
 await capture('review');
 await dialog.getByRole('button',{name:'取消'}).click();
 fail=true;
 await page.reload();
 await expect(page.locator('main')).toContainText('读取审批失败');
 await expect(page.locator('main')).not.toContainText('没有符合条件');
 fail=false;
 await page.getByRole('button',{name:'重试'}).click();
 await expect(page.locator('.approval-table tbody')).toContainText(order.sku);
 await page.goto('/records');
 await page.getByRole('tab',{name:'尚达 PCM 推送接入'}).press('End');
 await expect(page.getByRole('tab',{name:'操作日志'})).toBeFocused();
 await page.getByRole('tab',{name:'操作日志'}).press('Home');
 await expect(page.getByRole('tab',{name:'尚达 PCM 推送接入'})).toBeFocused();
 await page.goto('/suppliers');
 await page.getByText(account.username,{exact:true}).first().click({button:'right'});
 await page.getByRole('menuitem',{name:'停用',exact:true}).click();
 await expect(dialog).toContainText(order.supplierName);
 await expect(dialog).toContainText(account.username);
 await capture('account');
 await dialog.getByRole('button',{name:'取消'}).click();
 expect(writes).toEqual([]);
 await page.goto('/people');
 await page.locator('h3').filter({hasText:administrator.display_name}).click({button:'right'});
 await page.getByRole('menuitem',{name:'停用',exact:true}).click();
 await expect(dialog).toContainText('系统管理员');
 await expect(dialog).toContainText(administrator.display_name);
 expect(writes).toEqual([]);
 await dialog.getByRole('button',{name:'确认停用'}).click();
 await expect(dialog).toContainText('模拟保存失败');
 await dialog.getByRole('button',{name:'取消'}).click();
 role='supplier';
 await page.goto('/orders');
 const first=page.locator('[name=new]');
 const second=page.locator('[name=repeat]');
 await first.fill('example1');await second.fill('example2');
 await page.getByRole('button',{name:'显示新密码',exact:true}).click();
 await expect(first).toHaveAttribute('type','text');
 await expect(second).toHaveAttribute('type','password');
 await page.getByRole('button',{name:'隐藏新密码',exact:true}).click();
 await page.getByRole('button',{name:'保存并进入系统'}).click();
 await expect(second).toBeFocused();
 await expect(second).toHaveAttribute('aria-invalid','true');
 await capture('password');
 expect(writes).toEqual(['/api/admin/users/admin1']);
});

for(const width of [1366,320])test(`订单变更只列出本文件或本款的记录（${width} 像素）`,async({page},testInfo)=>{
 await page.setViewportSize({width,height:width===320?720:768});
 const second={...order,id:'ord2',sku:'SKU-02',purchaseNo:'旧单号'};
 const other={...order,id:'ord3',sku:'同号其他文件'};
 const batch={id:'batch-01',supplierName:order.supplierName,dispatchedAt:order.updatedAt,purchaseNos:[order.purchaseNo,second.purchaseNo],pendingChanges:2,orders:[order,second]};
 const writes:string[]=[];
 let badFile=true;
 await page.route('**/api/**',route=>{
  const request=route.request(),url=new URL(request.url());
  if(request.method()!=='GET'){
   writes.push(url.pathname);
   return route.fulfill({status:409,json:{message:'模拟办理失败'}});
  }
  const send=(json:unknown)=>route.fulfill({json});
  switch(url.pathname){
   case '/api/auth/options':return send({serverDate:'2026-12-15'});
   case '/api/auth/me':return send({id:'supplier',name:'林文',role:'supplier',supplierId:order.supplierId});
   case '/api/orders/notifications':return send({total:1,items:[{orderId:order.id,purchaseNo:order.purchaseNo,sku:order.sku,reasons:['有待确认变更']}]});
   case '/api/orders/ord1':return send({...order,pendingChanges:1});
   case '/api/dispatch-batches':return send({items:[batch],total:1,page:1,pageSize:10});
   case '/api/dispatch-batches/batch-01':return badFile?route.fulfill({status:503,json:{message:'读取下发文件失败'}}):send(batch);
   case '/api/contract-notices':{
    const pageNo=Number(url.searchParams.get('page'));
    const rows=[other,order,second].filter(item=>!url.searchParams.get('q')||item.purchaseNo.includes(url.searchParams.get('q')!));
    const items=rows.slice(pageNo-1,pageNo).map(item=>({id:`change-${item.id}`,orderId:item.id,purchaseNo:item.purchaseNo,sku:item.sku,supplier:item.supplierName,issuedAt:item.updatedAt,notifiedAt:item.updatedAt,confirmedAt:null,changes:[{label:'采购数量',before:'102',after:'100'},{label:'品质要求',before:'',after:'哑光'},{label:'版费',before:'12',after:'0'}]}));
    return send({items,total:rows.length,pending:rows.length,page:pageNo,pageSize:1});
   }
   default:return send({items:[],total:0,page:1,pageSize:20});
  }
 });
 await page.goto('/orders');
 await page.getByRole('link',{name:'有待确认变更'}).click();
 await expect(page.getByText('读取下发文件失败',{exact:false}).first()).toBeVisible();
 const rows=page.locator('tbody .order-row');
 await expect(rows).toHaveCount(0);
 badFile=false;
 await page.getByRole('button',{name:'重试'}).click();
 await expect(rows).toHaveCount(2);
 await expect(page.getByText(other.sku,{exact:true})).toHaveCount(0);
 await expect(rows.last()).toContainText(second.purchaseNo);
 await expect(page.getByText('本文件合同变更')).toBeVisible();
 await page.screenshot({path:testInfo.outputPath(`file-changes-${width}.png`),animations:'disabled'});
 await page.goto(`/changes?order=${order.id}`);
 await expect(page.getByText('本款合同变更')).toBeVisible();
 await expect(rows).toHaveCount(1);
 await expect(rows.first()).toContainText(order.sku);
 await rows.first().getByText(order.sku,{exact:true}).click({button:'right'});
 await page.getByRole('menuitem',{name:'确认变更'}).click();
 const dialog=page.getByRole('dialog',{name:'核对合同变更'});
 await expect(dialog.locator('.change-line strong')).toHaveText(['100','哑光','0']);
 await dialog.getByRole('button',{name:'确认已知悉'}).click();
 await expect(dialog.getByRole('alert')).toContainText(order.sku);
 await expect(dialog.getByRole('alert')).toContainText('模拟办理失败');
 await dialog.getByRole('button',{name:'取消'}).click();
 expect(writes).toEqual(['/api/contract-notices/change-ord1/confirm']);
 await page.getByRole('link',{name:'全部变更'}).click();
 await expect(rows.first()).toContainText(other.sku);
 await page.getByRole('button',{name:'通知中心',exact:true}).click();
 const panel=page.getByRole('region',{name:'通知中心'});
 await expect(panel.locator('.notification-summary')).toContainText('待确认变更 1 笔订单');
 await panel.getByRole('link',{name:/有待确认变更/}).click();
 await expect(page.getByText('本款合同变更')).toBeVisible();
 await expect(rows).toHaveCount(1);
 await expect(rows.first()).toContainText(order.sku);
});
