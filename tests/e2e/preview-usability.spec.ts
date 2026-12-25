import {test,expect} from './e2e-test';
import {shipmentWorkbenchDraftPayloadSchema,shipmentWorkbenchCommitPayloadSchema} from '../../shared/contracts';

const order={id:'order-1',number:'CG-1214-01',purchaseNo:'CG-1214-01',sku:'S925-100',supplierId:'supplier',supplierName:'星河首饰加工厂',orderSource:'aibj',orderType:'大货',category:'银',status:'published',unit:'件',effectiveQuantity:'100',shippedQuantity:'8',remainingQuantity:'92',dueDate:'2026-12-24',productionState:'normal',warnings:[],updatedAt:'2026-12-14T08:22:45Z'};
const orders=Array.from({length:8},(_,index)=>({...order,id:`order-${index}`,sku:`S925-${100+index}`,urgent:index===0}));
const batch={id:'file-1',supplierId:'supplier',supplierName:order.supplierName,purchaseNos:[order.number],fileName:'星河首饰加工厂-银-26121401.xlsx',dispatchedAt:order.updatedAt,orderCount:2,orderStatus:'待发货',actorName:'李欣',downloadUrl:'/api/dispatch-batches/file-1/download',orders:orders.slice(0,2)};

for(const width of [1366,320])test(`变更记录采购单号定位采购订单（${width} 像素）`,async({page})=>{
 await page.setViewportSize({width,height:768});
 const item={id:'change-1',orderId:'order-1',sku:order.sku,purchaseNo:order.purchaseNo,supplier:order.supplierName,issuedAt:order.updatedAt,notifiedAt:null,confirmedAt:null,seconds:null,changes:[{label:'采购数量',before:'120',after:'100'}]};
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url()),path=url.pathname;
  const send=(json:unknown)=>route.fulfill({json});
  if(path==='/api/auth/me')return send({role:'buyer',id:'buyer',name:'李欣',supplierId:null});
  if(path==='/api/contract-notices')return send({items:[item],total:1,pending:1,page:1,pageSize:20});
  if(path==='/api/orders')return send({items:[order],total:1,totalGroups:1,page:1,pageSize:20});
  if(path==='/api/orders/summary')return send({metrics:{total:1,review:0,pendingShip:1},attention:[],supplierNames:[order.supplierName]});
  return send({items:[],total:0,page:1,pageSize:20});
 });
 await page.goto('/changes');
 await page.locator('td[data-record-field="purchaseNo"]').getByRole('link').click();
 await expect(page).toHaveURL(/\/orders\?order=order-1$/);
 await expect(page.getByRole('heading',{name:order.sku,exact:true})).toHaveCount(0);
 await expect(page.locator('.order-table tbody tr.order-row')).toContainText(order.sku);
});

test('桌面采购首屏同时核对款式、三项数量、供应商和交期，行高按账号保留',async({page},info)=>{
 const rows=Array.from({length:16},(_,index)=>({...orders[index%8],id:`desktop-${index}`,sourceBatchNo:`261215${String(index+1).padStart(2,'0')}`,productImageUrl:index===10?'/api/sample.svg':null}));
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/me')return route.fulfill({json:{role:'buyer',id:'buyer',name:'李欣',supplierId:null}});
  if(path==='/api/orders/summary')return route.fulfill({json:{metrics:{total:16,review:0,pendingShip:16,replies:0,complete:0,overdue:0},attention:[],supplierNames:[order.supplierName]}});
  if(path==='/api/orders')return route.fulfill({json:{items:rows,total:16,page:1,pageSize:50}});
  if(path==='/api/sample.svg')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="16" fill="#167763"/></svg>'});
  return route.fulfill({json:{items:[],total:0}});
 });
 await page.goto('/orders?pageSize=50');
 const table=page.getByRole('table',{name:'采购订单明细表格'});
 const items=table.locator('tbody tr.order-row');
 await expect(items).toHaveCount(16);
 for(const viewport of [{width:1366,height:768},{width:1440,height:900},{width:1920,height:1080}]){
  await page.setViewportSize(viewport);
  await expect(items.first().locator('[data-column-id="dueDate"]')).toBeInViewport({ratio:1});
  await expect(items.nth(8)).toBeInViewport();
  const report=await table.evaluate(element=>({
   top:element.querySelector('thead')!.getBoundingClientRect().top,
   visible:[...element.querySelectorAll('tbody tr')].filter(row=>row.getBoundingClientRect().bottom<=innerHeight).length,
   clipped:[...element.querySelectorAll('.order-column-help-trigger')].filter(label=>label.scrollWidth>label.clientWidth+1||label.getBoundingClientRect().height>25).map(label=>label.textContent),
   width:element.parentElement!.getBoundingClientRect().width,
   availableWidth:document.body.clientWidth,
  }));
  console.log('采购桌面',viewport.width,report);
  await page.screenshot({path:info.outputPath(`采购桌面-${viewport.width}.png`)});
  expect(report.top).toBeLessThan(190);
  expect(report.visible).toBeGreaterThanOrEqual(9);
  expect(report.clipped).toEqual([]);
  expect(report.width).toBeGreaterThan(report.availableWidth-230);
 }
 const display=page.getByRole('button',{name:'显示设置',exact:true});
 const settings=page.getByRole('dialog',{name:'显示设置'});
 await display.click();
 await expect(settings.getByRole('button',{name:'自动'})).toHaveAttribute('aria-pressed','true');
 await page.screenshot({path:info.outputPath('桌面行高设置.png')});
 await settings.getByRole('button',{name:'宽松'}).click();
 await expect(items.first().getByRole('separator')).toHaveAttribute('aria-valuenow','104');
 await page.reload();
 await expect(items.first().getByRole('separator')).toHaveAttribute('aria-valuenow','104');
 await display.click();
 await settings.getByRole('button',{name:'紧凑'}).click();
 await expect(items.nth(10).getByRole('separator')).toHaveAttribute('aria-valuenow','56');
 await settings.getByRole('button',{name:'自动'}).click();
 await expect(items.nth(10).getByRole('separator')).toHaveAttribute('aria-valuenow','80');
 await expect(items.first().getByRole('separator')).toHaveAttribute('aria-valuenow','56');
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'字段配置',exact:true}).click();
 await page.getByRole('button',{name:'隐藏产品图片',exact:true}).click();
 await expect(items.nth(10).getByRole('separator')).toHaveAttribute('aria-valuenow','56');
 await page.getByRole('button',{name:'显示产品图片',exact:true}).click();
 await expect(items.nth(10).getByRole('separator')).toHaveAttribute('aria-valuenow','80');
});

test('桌面核对采购日期缺失与待下发，自动行高完整展示多项合同变更',async({page},info)=>{
 const records=[{...orders[0],status:'review',purchaseDate:null},{...orders[1],purchaseDate:null},{...orders[2],purchaseDate:'2026-12-14'}];
 const changes=[
  {label:'采购数量',before:'100',after:'80'},
  {label:'品质要求',before:'核对尺寸及电镀厚度，按原样生产',after:'按最新确认样生产，逐件检查表面及边缘'},
  {label:'材质',before:'银',after:'足银'},
 ];
 const notices=records.slice(1).map((entry,index)=>({id:`change-${index}`,orderId:entry.id,purchaseNo:entry.purchaseNo,sku:entry.sku,supplier:entry.supplierName,issuedAt:entry.updatedAt,confirmedAt:null,notifiedAt:null,seconds:null,changes:changes.slice(0,index?3:1)}));
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url()),path=url.pathname;
  if(path==='/api/auth/me')return route.fulfill({json:{role:'buyer',id:'buyer',name:'李欣',supplierId:null}});
  if(path==='/api/orders/summary')return route.fulfill({json:{metrics:{total:3,review:1,pendingShip:2},attention:[],supplierNames:[order.supplierName]}});
  const detail=records.find(row=>path===`/api/orders/${row.id}`);
  if(detail)return route.fulfill({json:{...detail,changes:[],shipments:[],attachments:[]}});
  const items=path==='/api/contract-notices'?notices:path==='/api/orders'?url.searchParams.has('order')?records.filter(row=>row.id===url.searchParams.get('order')):records:[];
  return route.fulfill({json:{items,total:items.length,page:1,pageSize:20}});
 });
 await page.setViewportSize({width:1366,height:768});
 await page.goto('/orders');
 const dates=page.locator('td[data-column-id="purchaseDate"]');
 await expect(dates).toHaveText(['待下发','未记录','2026-12-14']);
 await page.getByRole('button',{name:'字段配置',exact:true}).click();
 const panel=page.getByRole('dialog',{name:'字段配置'});
 const surface=await panel.evaluate(element=>{
  const style=getComputedStyle(element);
  return {background:style.backgroundColor,shadow:style.boxShadow,opacity:style.opacity,translucent:element.getAnimations().some(animation=>animation.effect instanceof KeyframeEffect&&animation.effect.getKeyframes().some(frame=>Number(frame.opacity)<1))};
 });
 expect(surface.background).toMatch(/^rgb\(/);
 expect(surface.shadow).not.toBe('none');
 expect(surface.opacity).toBe('1');
 expect(surface.translucent).toBe(false);
 await page.screenshot({path:info.outputPath('桌面字段配置.png')});
 await page.getByRole('button',{name:'定位采购日期列'}).click();
 await expect(dates.first()).toBeInViewport({ratio:1});
 await page.goto('/changes');
 const content=page.locator('td[data-record-field="changes"] .record-cell-content');
 await expect(content).toHaveCount(2);
 await expect(content.last()).toContainText('逐件检查表面及边缘');
 await expect(content.last().getByText('足银')).toBeInViewport({ratio:1});
 const heights=await content.evaluateAll(cells=>cells.map(cell=>({height:cell.closest('tr')!.clientHeight,overflow:cell.scrollHeight-cell.clientHeight})));
 expect(heights[1]!.height).toBeGreaterThan(heights[0]!.height);
 expect(heights[1]!.overflow).toBeLessThanOrEqual(1);
 const confirmationHeader=page.getByRole('columnheader',{name:'变更确认时间'});
 await confirmationHeader.scrollIntoViewIfNeeded();
 await expect(confirmationHeader).toBeInViewport({ratio:1});
 await page.screenshot({path:info.outputPath('桌面合同变更.png')});
 const lastRow=page.locator('tbody tr.order-row').last();
 const handle=lastRow.getByRole('separator');
 const original=await lastRow.evaluate(row=>row.getBoundingClientRect().height);
 await handle.press('ArrowDown');
 await expect.poll(()=>lastRow.evaluate(row=>Math.round(row.getBoundingClientRect().height))).toBe(Math.round(original)+8);
 await handle.dblclick();
 await expect.poll(()=>lastRow.evaluate(row=>row.getBoundingClientRect().height)).toBe(original);
 await page.getByRole('link',{name:order.purchaseNo,exact:true}).first().click();
 await expect(page).toHaveURL(new RegExp(`/orders\\?order=${records[1]!.id}$`));
 await expect(page.locator('tbody tr.order-row')).toHaveCount(1);
 await expect(page.locator('td[data-column-id="purchaseDate"]')).toHaveText('未记录');
 await expect(page.getByRole('heading',{name:records[1]!.sku,exact:true})).toHaveCount(0);
});

test('桌面长文阅读、复制与返回原格，不把阅读当成编辑',async({page},info)=>{
 const fullText='按确认样制作，保留原有标记。\n'+Array.from({length:36},(_,index)=>`第 ${index+1} 款：确认尺寸、表面处理与包装。\t注意保留“样品”标签。`).join('\n');
 const remarks='备注第一段\n\n单独包装，勿混款。\n交货前复核。';
 const rows=[{...order,requirements:fullText,notes:remarks},{...order,id:'brief',requirements:'按样制作',notes:''},{...order,id:'editable',orderSource:'manual',status:'review',requirements:fullText,notes:remarks}];
 const writes:string[]=[];
 await page.route('**/api/**',route=>{
  const request=route.request();
  const path=new URL(request.url()).pathname;
  if(request.method()!=='GET')writes.push(path);
  if(path==='/api/auth/me')return route.fulfill({json:{role:'buyer',id:'reader',name:'李欣'}});
  if(path==='/api/orders/summary')return route.fulfill({json:{metrics:{total:3,review:1,pendingShip:2},attention:[],supplierNames:[order.supplierName]}});
  const items=path==='/api/orders'?rows:[];
  return route.fulfill({json:{items,total:items.length,page:1,pageSize:10}});
 });
 await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async(text:string)=>{sessionStorage.setItem('copied',text);}}}));
 await page.setViewportSize({width:1366,height:768});
 await page.goto('/orders');
 const fields=page.getByRole('button',{name:'字段配置',exact:true});
 await fields.click();
 await page.getByRole('button',{name:'定位生产要求列'}).click();
 const requirements=page.locator('td[data-column-id="requirements"]');
 const first=requirements.first();
 const open=first.getByRole('button',{name:'查看生产要求全文'});
 await expect(open).toBeInViewport({ratio:1});
 await expect(requirements.nth(1).getByRole('button',{name:'查看生产要求全文'})).toHaveCount(0);
 await page.screenshot({path:info.outputPath('桌面长文摘要.png')});
 await open.click();
 const dialog=page.getByRole('dialog',{name:'生产要求全文'});
 await expect(dialog).toContainText(order.purchaseNo);
 await expect(dialog).toContainText(order.sku);
 await expect(dialog.locator('.order-text-body')).toBeFocused();
 await expect(dialog.getByRole('button',{name:'复制全文'})).toBeInViewport({ratio:1});
 await page.screenshot({path:info.outputPath('桌面生产要求全文.png')});
 await page.keyboard.press('End');
 await expect.poll(()=>dialog.locator('.order-text-body').evaluate(node=>node.scrollHeight-node.scrollTop-node.clientHeight)).toBeLessThanOrEqual(1);
 await dialog.getByRole('button',{name:'复制全文'}).click();
 await expect(dialog.getByRole('status')).toHaveText('已复制全文');
 expect(await page.evaluate(()=>sessionStorage.getItem('copied'))).toBe(fullText);
 await page.keyboard.press('Escape');
 await expect(first).toBeFocused();
 await first.press('Enter');
 await dialog.getByRole('button',{name:'返回表格'}).click();
 await expect(first).toBeFocused();
 const editable=requirements.nth(2);
 await editable.press('Alt+Enter');
 await expect(dialog).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(editable).toBeFocused();
 await editable.press('Enter');
 await expect(editable.getByRole('textbox',{name:'编辑生产要求'})).toHaveValue(fullText);
 await page.keyboard.press('Escape');
 await fields.click();
 await page.getByRole('button',{name:'定位供应商备注列'}).click();
 const notes=page.locator('td[data-column-id="notes"]').first();
 await notes.getByRole('button',{name:'查看供应商备注全文'}).click();
 await expect(page.getByRole('dialog',{name:'供应商备注全文'})).toContainText('交货前复核。');
 await page.keyboard.press('Escape');
 await expect(notes).toBeFocused();
 expect(writes).toEqual([]);
});

test('桌面跨年下发和首次下载保留秒数，搜索不占用筛选计数',async({page},info)=>{
 const stamps=['2025-12-31T15:59:58Z','2025-12-31T16:00:03Z','2025-12-31T16:00:47Z'];
 const expected=['2025-12-31 23:59:58','2026-01-01 00:00:03','2026-01-01 00:00:47'];
 const rows=stamps.map((downloadedAt,index)=>({...orders[index],downloadedAt}));
 const notices=rows.map((row,index)=>({id:`notice-${index}`,orderId:row.id,purchaseNo:order.purchaseNo,sku:row.sku,supplier:order.supplierName,issuedAt:row.downloadedAt,confirmedAt:index===1?stamps[2]:null,notifiedAt:null,seconds:null,changes:[{label:'采购数量',before:'100',after:'80'}]}));
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/me')return route.fulfill({json:{role:'buyer',id:'clock',name:'李欣'}});
  if(path==='/api/orders/summary')return route.fulfill({json:{metrics:{total:3,review:0,pendingShip:3},attention:[],supplierNames:[order.supplierName]}});
  const items=path==='/api/orders'?rows:path==='/api/contract-notices'?notices:[];
  return route.fulfill({json:{items,total:items.length,page:1,pageSize:10}});
 });
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/orders');
 await page.getByRole('button',{name:'字段配置',exact:true}).click();
 await page.getByRole('button',{name:'定位供应商首次下载列'}).click();
 const downloads=page.locator('td[data-column-id="downloadedAt"]');
 await expect(downloads).toHaveText(expected);
 await downloads.nth(1).click();
 await page.keyboard.press('Shift+ArrowDown');
 await expect(downloads.nth(2)).toBeFocused();
 const copied=await downloads.nth(2).evaluate(cell=>{
  const clipboardData=new DataTransfer();
  cell.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData}));
  return clipboardData.getData('text/plain');
 });
 expect(copied).toBe(expected.slice(1).join('\n'));
 await page.goto('/changes?q=CG-1214-01');
 await expect(page.locator('td[data-record-field="issued"]')).toHaveText(expected);
 await expect(page.locator('td[data-record-field="confirmed"]')).toHaveText(['待确认',expected[2]!,'待确认']);
 const trigger=page.getByRole('button',{name:'筛选',exact:true});
 await expect(trigger.locator('.workbench-count')).toHaveCount(0);
 await page.screenshot({path:info.outputPath('桌面跨年变更时间.png')});
 await trigger.click();
 const panel=page.getByRole('dialog',{name:'筛选',exact:true});
 await expect(panel.getByLabel('搜索范围关键词')).toHaveValue(order.purchaseNo);
 await panel.getByRole('button',{name:'添加条件'}).click();
 await expect(panel).toContainText('条件尚未生效');
 await expect(trigger.locator('.workbench-count')).toHaveCount(0);
 await page.screenshot({path:info.outputPath('桌面筛选待填写.png')});
 await panel.getByRole('combobox',{name:'按确认状态筛选'}).click();
 await page.getByRole('option',{name:'待确认',exact:true}).click();
 await expect(panel).not.toContainText('条件尚未生效');
 await expect(trigger.locator('.workbench-count')).toHaveText('1');
 await expect.poll(()=>new URL(page.url()).searchParams.get('status')).toBe('待确认');
 await panel.getByRole('button',{name:'删除搜索条件'}).click();
 await expect.poll(()=>new URL(page.url()).searchParams.has('q')).toBe(false);
 await expect(trigger.locator('.workbench-count')).toHaveText('1');
});

function copyCell(cell:Element){
 const clipboardData=new DataTransfer();
 cell.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData}));
 return clipboardData.getData('text/plain');
}

test('桌面加急与待确认分层，同号不同款只看本款多次变更',async({page},info)=>{
 const purchaseNo='CG-20261215-0123456789-1234567890';
 const rows=orders.slice(0,3).map((item,index)=>({...item,purchaseNo,pendingChanges:[2,1,0][index]}));
 const notices=[rows[1]!,rows[0]!,rows[0]!,rows[0]!].map((item,index)=>({id:`notice-${index}`,orderId:item.id,sku:item.sku,purchaseNo,supplier:item.supplierName,issuedAt:`2026-12-13T08:22:4${index}Z`,confirmedAt:index===3?order.updatedAt:null,seconds:index===3?'86402':null,changes:[{label:'采购数量',before:'100',after:String(90-index)}]}));
 const writes:string[]=[];
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  if(route.request().method()!=='GET')writes.push(url.pathname);
  const send=(json:unknown)=>route.fulfill({json});
  if(url.pathname==='/api/auth/me')return send({role:'buyer',name:'李欣',id:'scope'});
  if(url.pathname==='/api/orders/summary')return send({metrics:{total:3,review:0,pendingShip:3},attention:[],supplierNames:[]});
  if(url.pathname==='/api/orders')return send({items:rows,total:3,page:1,pageSize:10});
  if(url.pathname===`/api/orders/${rows[0]!.id}`)return send(rows[0]);
  if(url.pathname==='/api/contract-notices'){
   const pageNo=Number(url.searchParams.get('page'));
   const filtered=notices.filter(row=>url.searchParams.get('status')!=='待确认'||!row.confirmedAt);
   return send({items:filtered.slice(pageNo-1,pageNo),total:filtered.length,page:pageNo,pageSize:1});
  }
  return send({items:[],total:0,page:1,pageSize:10});
 });
 await page.setViewportSize({width:1366,height:768});
 await page.goto('/orders');
 const number=page.locator('td[data-column-id="number"]').first();
 const link=number.getByRole('link',{name:/有待确认变更.*2 条/});
 await expect(link).toBeInViewport({ratio:1});
 await expect(number.getByTitle(purchaseNo)).toHaveText(purchaseNo);
 await expect(number.locator('button a')).toHaveCount(0);
 await number.getByTitle(purchaseNo).click();
 expect(await number.evaluate(copyCell)).toBe(purchaseNo);
 await expect(number.locator('strong')).toHaveText('加急');
 expect(await number.evaluate(cell=>cell.scrollWidth-cell.clientWidth)).toBeLessThanOrEqual(1);
 await page.screenshot({path:info.outputPath('同号不同款-1366.png')});
 await link.click();
 const skus=page.locator('td[data-record-field="sku"]');
 await expect(skus).toHaveText([rows[0]!.sku,rows[0]!.sku]);
 const identity=page.locator('td[data-record-field="purchaseNo"] .record-cell-content').first();
 await expect(identity.getByText('待确认')).toBeInViewport({ratio:1});
 expect(await identity.evaluate(cell=>cell.scrollHeight-cell.clientHeight)).toBeLessThanOrEqual(1);
 expect(new URL(page.url()).searchParams.get('order')).toBe(rows[0]!.id);
 expect(new URL(page.url()).searchParams.has('q')).toBe(false);
 await page.getByRole('group',{name:'变更确认状态'}).getByRole('button',{name:/全部/}).click();
 await expect(skus).toHaveText(Array(3).fill(rows[0]!.sku));
 await expect(page.locator('td[data-record-field="duration"]')).toHaveText(['待确认','待确认','1天 2秒']);
 await page.getByRole('group',{name:'变更确认状态'}).getByRole('button',{name:/待确认/}).click();
 await expect(skus).toHaveCount(2);
 await expect(page.getByText('本款合同变更')).toBeVisible();
 await page.screenshot({path:info.outputPath('仅看本款待确认-1366.png')});
 expect(writes).toEqual([]);
});

test('桌面四种缺图状态和单张重试，滚动选区与查看器返回位置保留',async({page},info)=>{
 const statuses=['暂无图片','来源待补','图片待更新','图片未到'];
 const rows=orders.map((item,index)=>({...item,productImageUrl:index===0?'/api/retry.svg':null,productImageStatus:statuses[index-1],finalConfirmImageUrl:index===0?'/api/other.svg':null}));
 const calls={retry:0,other:0};
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/me')return route.fulfill({json:{role:'buyer',name:'李欣',id:'picture'}});
  if(path==='/api/orders/summary')return route.fulfill({json:{metrics:{total:8,review:0,pendingShip:8},attention:[],supplierNames:[]}});
  if(path==='/api/orders')return route.fulfill({json:{items:rows,total:8,page:1,pageSize:10}});
  if(path==='/api/retry.svg'||path==='/api/other.svg'){
   if(path==='/api/other.svg')calls.other++;
   else if(++calls.retry===1)return route.fulfill({status:503,body:'暂时无法读取'});
   return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="90" height="40"><circle cx="45" cy="20" r="15" fill="#167763"/></svg>'});
  }
  return route.fulfill({json:{items:[],total:0,page:1,pageSize:10}});
 });
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/orders');
 await page.getByRole('button',{name:'字段配置',exact:true}).click();
 await page.getByRole('button',{name:'定位产品图片列'}).click();
 const cells=page.locator('td[data-column-id="productImage"]');
 const retry=cells.first().getByRole('button',{name:/重新加载/});
 await expect(retry).toBeInViewport({ratio:1});
 await expect.poll(()=>calls.other).toBe(1);
 for(const [index,status] of statuses.entries()){
  await expect(cells.nth(index+1)).toHaveText(status);
  await expect(cells.nth(index+1).getByRole('button')).toHaveCount(0);
 }
 await cells.nth(1).click();
 const scroll=page.locator('[data-order-table-scroll]').first();
 const offset=await scroll.evaluate(element=>element.scrollLeft);
 const bounds=await cells.first().boundingBox();
 await page.screenshot({path:info.outputPath('图片读取失败-1440.png')});
 await retry.click();
 const view=cells.first().getByRole('button',{name:/查看/});
 await expect.poll(()=>view.locator('img').evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBe(90);
 expect(calls).toEqual({retry:2,other:1});
 expect(await cells.first().boundingBox()).toEqual(bounds);
 expect(await scroll.evaluate(element=>element.scrollLeft)).toBe(offset);
 await expect(cells.nth(1)).toHaveAttribute('data-active-cell','true');
 await view.click();
 await expect(page.locator('[data-image-viewer-viewport]')).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(view).toBeFocused();
});

test('桌面发货记录同屏比数、复制原值、看图行高与长说明',async({page},info)=>{
 const note='单独包装，按每箱数量分开登记，装箱后核对标签。'.repeat(9);
 const rows=Array.from({length:12},(_,index)=>({id:`record-${index}`,orderId:`order-${index}`,shipmentNo:`SH-20261215-000${Math.floor(index/3)}`,orderNumber:order.purchaseNo,sku:`S925-${100+index}`,supplierName:order.supplierName,quantity:['0','8','100','2.5'][index%4],unit:'件',orderShippedQuantity:'100',orderEffectiveQuantity:index===0?null:'120',singleSilverWeight:'0',totalSilverWeight:'',stoneWeight:'2.50',shippedOn:'2026-12-15',createdAt:`2026-12-15T01:05:${10+index}Z`,actorName:'李欣',productImageUrl:index===1?'/brand/srm-app-icon.svg':null,note:index===0?note:''}));
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/me')return route.fulfill({json:{role:'buyer',name:'李欣',id:'record'}});
  const items=path==='/api/shipments'?rows:[];
  return route.fulfill({json:{items,total:items.length,page:1,pageSize:20}});
 });
 await page.goto('/shipments');
 const cell=(field:string)=>page.locator(`td[data-record-field="${field}"]`).first();
 await expect(cell('orderQuantity')).toHaveText('待核对');
 for(const viewport of [{width:1366,height:768},{width:1440,height:900},{width:1920,height:1080}]){
  await page.setViewportSize(viewport);
  for(const field of ['shipmentNo','sku','orderNumber','quantity','orderShippedQuantity','orderQuantity','shippedOn','supplier'])await expect(cell(field)).toBeInViewport({ratio:1});
  await page.screenshot({path:info.outputPath(`发货记录核对-${viewport.width}.png`)});
 }
 const heights=await page.locator('tr.order-row').evaluateAll(items=>items.slice(0,2).map(item=>item.getBoundingClientRect().height));
 expect(heights).toEqual([56,80]);
 await cell('quantity').click();
 await page.keyboard.press('Shift+ArrowRight');
 await page.keyboard.press('Shift+ArrowRight');
 expect(await cell('orderQuantity').evaluate(copyCell)).toBe('0\t100\t');
 await cell('singleSilverWeight').click();
 await page.keyboard.press('Shift+ArrowRight');
 await page.keyboard.press('Shift+ArrowRight');
 expect(await cell('stoneWeight').evaluate(copyCell)).toBe('0\t\t2.50');
 await cell('confirmedAt').click();
 expect(await cell('confirmedAt').evaluate(copyCell)).toBe('2026-12-15 09:05:10');
 const more=cell('note').getByRole('button',{name:'查看补充说明全文'});
 await more.scrollIntoViewIfNeeded();
 await page.screenshot({path:info.outputPath('发货确认时间与重量-1920.png')});
 await more.click();
 const dialog=page.getByRole('dialog',{name:'补充说明全文'});
 await expect(dialog).toContainText(note);
 await expect(dialog).toContainText(rows[0]!.shipmentNo);
 await page.keyboard.press('Escape');
 await expect(more).toBeFocused();
});

test('桌面发货分批数量、逐行日期、跨单位汇总和草稿恢复后提交',async({page},info)=>{
 const choices=orders.slice(0,3).map((item,index)=>({...item,unit:index===1?'对':'件'}));
 let draft:ReturnType<typeof shipmentWorkbenchDraftPayloadSchema.parse>|null=null;
 const sent:ReturnType<typeof shipmentWorkbenchCommitPayloadSchema.parse>[]=[];
 const errors:string[]=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/api/**',route=>{
  const request=route.request();
  const send=(json:unknown)=>route.fulfill({json});
  switch(new URL(request.url()).pathname){
   case '/api/auth/me':return send({id:'supplier-entry',role:'supplier',name:'林文',supplierId:order.supplierId});
   case '/api/auth/options':return send({serverDate:'2026-12-15'});
   case '/api/shipments/open-orders':return send({orders:choices,supplierId:order.supplierId,supplierName:order.supplierName});
   case '/api/shipment-workbench/draft':{
    if(request.method()==='PUT')draft=shipmentWorkbenchDraftPayloadSchema.parse(request.postDataJSON());
    if(request.method()==='DELETE')draft=null;
    return send({draft:draft?{...draft,updatedAt:new Date(Date.now()+5000).toISOString()}:null});
   }
   case '/api/shipment-workbench/commit':{
    sent.push(shipmentWorkbenchCommitPayloadSchema.parse(request.postDataJSON()));
    return send({ok:true,batches:[{batchId:'sample',shipmentNo:'SH-0001',supplierName:order.supplierName,shippedOn:'2026-12-12',itemCount:1,totalQuantity:'5'},{batchId:'sample2',shipmentNo:'SH-0002',supplierName:order.supplierName,shippedOn:'2026-12-13',itemCount:1,totalQuantity:'3'}],totalItems:2,totalQuantity:'8',overShipmentRequests:[{id:'review',orderId:choices[2]!.id,orderNumber:order.number,sku:choices[2]!.sku,requestedQuantity:'93',overQuantity:'1',reason:'同批多出一件'}]});
   }
   default:return send({items:[],total:0});
  }
 });
 await page.setViewportSize({width:1366,height:768});
 await page.goto('/shipment-workbench');
 await expect(page.getByText(/默认发货日期|跟随默认|恢复跟随|行单设/)).toHaveCount(0);
 const field=(row:number,label:string)=>page.getByRole('textbox',{name:`第 ${row} 行${label}`,exact:true});
 const picker=page.getByRole('button',{name:'第 1 行选择采购单号与 SKU'});
 const summary=page.locator('.sw-summary-stats');
 const quantity=field(1,'本单出货数量');
 await expect(picker).toBeVisible();
 await expect(page.getByRole('button',{name:'清空表格'})).toBeDisabled();
 await expect(page.getByRole('button',{name:'核对发货明细'})).toBeDisabled();
 const initialDate=await field(1,'发货日期').inputValue();
 await field(1,'发货日期').fill('2026-12-12');
 await expect(field(2,'发货日期')).toHaveValue(initialDate);
 for(const width of [1696,320]){
  await page.setViewportSize({width,height:width===1696?956:768});
  await expect(page.locator('.sw-meta-bar input')).toHaveCount(1);
  await expect(page.getByRole('button',{name:'添加行',exact:true})).toBeInViewport({ratio:1});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath(`逐行发货日期-${width}.png`)});
 }
 await page.setViewportSize({width:1366,height:768});
 await picker.click();
 await page.locator('.sw-picker-order').first().click();
 await page.getByRole('button',{name:'全选当前结果'}).click();
 await page.getByRole('button',{name:'确认选择'}).click();
 await expect(quantity).toHaveValue('92');
 await expect(page.getByText('按未发量带入')).toHaveCount(3);
 const nextDate=field(1,'预计下次发货日期');
 await expect(page.getByRole('columnheader',{name:'预计下次发货日期'})).toHaveCount(1);
 await expect(nextDate).toHaveCount(0);
 await quantity.fill('91.9999');
 await expect(nextDate).toHaveValue('');
 await expect(nextDate).toHaveAttribute('required','');
 await page.getByRole('button',{name:'核对发货明细'}).click();
 await expect(nextDate).toBeFocused();
 await expect(page.getByText('本次未发齐，请填写预计下次发货日期')).toBeVisible();
 await nextDate.fill('2026-12-11');
 await page.getByRole('button',{name:'核对发货明细'}).click();
 await expect(page.getByText('预计下次发货日期不能早于本次发货日期')).toBeVisible();
 await quantity.fill('92');
 await expect(nextDate).toHaveCount(0);
 await expect(page.locator('.sw-error-summary')).toHaveCount(0);
 await quantity.fill('5');
 await expect(nextDate).toHaveValue('');
 await nextDate.fill('2026-12-25');
 await quantity.press('Enter');
 await expect(field(2,'本单出货数量')).toBeFocused();
 await page.keyboard.type('3');
 await field(2,'本单出货数量').press('Shift+Enter');
 await expect(quantity).toBeFocused();
 await field(1,'总银重').fill('111');
 await picker.click();
 await page.getByRole('button',{name:'确认选择'}).click();
 await expect(quantity).toHaveValue('5');
 await expect(page.getByText('发后余 87 件')).toBeVisible();
 await page.getByRole('button',{name:'选择第 1 行发货日期'}).click();
 await page.getByRole('button',{name:'2026-12-12',exact:true}).click();
 await expect(field(2,'发货日期')).toHaveValue(initialDate);
 await field(2,'发货日期').fill('2026-12-13');
 await field(3,'发货日期').fill('2026-12-13');
 for(const width of [1696,320]){
  await page.setViewportSize({width,height:width===1696?956:720});
  await page.getByRole('button',{name:'核对发货明细'}).click();
  await expect(field(2,'预计下次发货日期')).toBeFocused();
  await expect(field(2,'预计下次发货日期')).toBeInViewport({ratio:1});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath(`未发齐必填-${width}.png`)});
 }
 await page.setViewportSize({width:1366,height:768});
 await field(2,'预计下次发货日期').fill('2026-12-26');
 await expect(page.locator('.sw-draft-status')).toContainText('草稿已同步');
 await page.reload();
 await expect(page.locator('.sw-draft-status')).toContainText('已恢复上次草稿');
 await expect(page.getByText('按未发量带入')).toHaveCount(1);
 await expect(nextDate).toHaveValue('2026-12-25');
 await expect(field(2,'预计下次发货日期')).toHaveValue('2026-12-26');
 await expect(field(1,'发货日期')).toHaveValue('2026-12-12');
 await expect(field(2,'发货日期')).toHaveValue('2026-12-13');
 await field(2,'发货日期').fill('2026-12-11');
 await expect(field(3,'发货日期')).toHaveValue('2026-12-13');
 await field(2,'发货日期').fill('2026-12-13');
 await expect(field(2,'发货日期')).toHaveValue('2026-12-13');
 await expect(summary).toContainText('本次发货 97 件、3 对');
 await expect(field(1,'总银重')).toHaveValue('111');
 await page.screenshot({path:info.outputPath('分批发货与日期-1366.png')});
 await field(3,'本单出货数量').fill('93');
 await expect(field(3,'预计下次发货日期')).toHaveCount(0);
 await field(3,'超发原因').fill('同批多出一件');
 await expect(summary).toContainText('本次发货 5 件、3 对');
 await expect(summary).toContainText('超发申请 93 件');
 await expect(page.getByRole('columnheader',{name:'超发原因'})).toHaveCount(1);
 await expect(field(1,'超发原因')).toHaveCount(0);
 for(const viewport of [{width:1366,height:768},{width:1440,height:900},{width:1696,height:956},{width:1920,height:1080}]){
  await page.setViewportSize(viewport);
  await expect(page.getByRole('button',{name:'删除第 1 行'})).toBeInViewport({ratio:1});
  await expect(field(1,'明细备注')).toBeInViewport({ratio:1});
  const measure=await page.locator('.sw-table-wrap').evaluate(element=>({width:element.clientWidth,overflow:element.scrollWidth-element.clientWidth,clipped:[...element.querySelectorAll('th,td,input')].filter(cell=>cell.scrollWidth>cell.clientWidth+1).map(cell=>cell.getAttribute('aria-label')||cell.textContent)}));
  console.log('发货明细',viewport.width,measure);
  await page.screenshot({path:info.outputPath(`发货与超发-${viewport.width}.png`)});
  expect(measure.overflow).toBeLessThanOrEqual(1);
  expect(measure.clipped).toEqual([]);
  expect(await field(3,'超发原因').evaluate(input=>{
   const cell=input.closest('td')!;
   const header=input.closest('table')!.tHead!.rows[0].cells[cell.cellIndex];
   const reason=input.getBoundingClientRect();
   const quantity=cell.previousElementSibling!.querySelector('input')!.getBoundingClientRect();
   return header.textContent==='超发原因'&&quantity.right<reason.left&&Math.abs(quantity.top-reason.top)<1;
  })).toBe(true);
  await field(3,'超发原因').click();
  await expect(field(3,'超发原因')).toBeFocused();
 }
 expect(sent).toHaveLength(0);
 const reviewButton=page.getByRole('button',{name:'核对发货明细'});
 await reviewButton.click();
 const review=page.getByRole('dialog',{name:'核对发货明细'});
 await expect(review).toContainText('预计生成 2 份送货单');
 await expect(review).toContainText('预计下次发货日期：2026-12-25');
 await expect(review).toContainText('预计下次发货日期：2026-12-26');
 await expect(review).toContainText('超出 1 件 · 同批多出一件');
 await expect(review).toContainText('93 件');
 await expect(review).toContainText('总银重 111 g');
 await review.getByRole('button',{name:'返回修改'}).click();
 await expect(quantity).toHaveValue('5');
 await reviewButton.click();
 const confirmReview=review.getByRole('button',{name:'确认发货并申请超发'});
 for(const width of [1696,1366,320]){
  await page.setViewportSize({width,height:width===1696?956:width===320?720:768});
  await expect(confirmReview).toBeInViewport({ratio:1});
  expect(await review.locator('.modal-body').evaluate(body=>body.scrollWidth-body.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath(`发货核对-${width}.png`)});
 }
 await page.setViewportSize({width:1366,height:768});
 expect(sent).toHaveLength(0);
 await confirmReview.click();
 await expect(page.getByRole('dialog')).toContainText('超发申请已提交采购审批');
 expect(sent[0]?.items.map(item=>item.nextShipmentDate)).toEqual(['2026-12-25','2026-12-26',undefined]);
 await expect(page.getByRole('dialog')).toContainText('合计出货数量：5 件、3 对');
 await expect(page.locator('.sw-commit-batch-row').nth(0)).toContainText('合计 5 件');
 await expect(page.locator('.sw-commit-batch-row').nth(1)).toContainText('合计 3 对');
 await page.screenshot({path:info.outputPath('分单位回执.png')});
 expect(sent).toHaveLength(1);
 expect(sent[0]!.items.map(item=>[item.quantity,item.shippedOn,item.totalSilverWeight,item.overShipReason])).toEqual([
  ['5','2026-12-12','111',''],['3','2026-12-13','',''],['93','2026-12-13','','同批多出一件']
 ]);
 expect(errors).toEqual([]);
});

test('桌面发货长表横纵滚动、跨行纠错、末行键盘录入和日期草稿',async({page},info)=>{
 const choices=Array.from({length:24},(_,index)=>({...order,id:`ship-${index}`,sku:`S925-${200+index}`}));
 let draft=shipmentWorkbenchDraftPayloadSchema.parse({shippedOn:'2026-12-12',rows:choices.map((item,index)=>({rowId:`draft-${index}`,orderNumber:item.number,orderId:item.id,sku:item.sku,quantity:index===0?'':index===19?'93':'4',shippedOn:index===0?'2026-12-12':'',nextShipmentDate:index===19?undefined:'2026-12-25'}))});
 let writes=0;
 const unexpected:string[]=[];
 await page.route('**/api/**',route=>{
  const request=route.request();
  const send=(json:unknown)=>route.fulfill({json});
  const path=new URL(request.url()).pathname;
  if(path==='/api/auth/me')return send({id:'supplier-long',role:'supplier',name:'林文',supplierId:order.supplierId});
  if(path==='/api/auth/options')return send({serverDate:'2026-12-15'});
  if(path==='/api/shipments/open-orders')return send({orders:choices,supplierId:order.supplierId,supplierName:order.supplierName});
  if(path==='/api/shipment-workbench/draft'){
   if(request.method()==='PUT'){
    draft=shipmentWorkbenchDraftPayloadSchema.parse(request.postDataJSON());
    writes++;
   }
   return send({draft:{...draft,updatedAt:'2026-12-12T00:00:00Z'}});
  }
  if(path.includes('/shipment-workbench/'))unexpected.push(path);
  return send({items:[],total:0});
 });
 const wrap=page.locator('.sw-table-wrap');
 const field=(row:number,label:string)=>page.getByRole('textbox',{name:`第 ${row} 行${label}`,exact:true});
 const submit=page.locator('.sw-summary-bar .primary');
 for(const viewport of [{width:1366,height:768},{width:1696,height:956},{width:900,height:768}]){
  await page.setViewportSize(viewport);
  await page.goto('/shipment-workbench');
  await expect(field(24,'本单出货数量')).toHaveValue('4');
  await expect(submit).toBeInViewport({ratio:1});
  expect(await submit.evaluate(button=>{
   const bounds=button.getBoundingClientRect();
   const nav=document.querySelector('.mobile-nav')?.getBoundingClientRect();
   return bounds.bottom<=(nav?.height?nav.top:innerHeight)&&document.documentElement.scrollHeight<=innerHeight+1&&button.contains(document.elementFromPoint(bounds.left+10,bounds.bottom-4));
  })).toBe(true);
  await wrap.hover();
  if(viewport.width===900){
   await page.mouse.wheel(1000,0);
   await expect.poll(()=>wrap.evaluate(element=>element.scrollLeft)).toBeGreaterThan(0);
  }else expect(await wrap.evaluate(element=>element.scrollWidth-element.clientWidth)).toBeLessThanOrEqual(1);
  await page.mouse.wheel(0,4000);
  await expect(field(24,'明细备注')).toBeInViewport({ratio:1});
  const position=await wrap.evaluate(element=>{
   const rect=(selector:string)=>element.querySelector(selector)!.getBoundingClientRect();
   const header=rect('thead .sw-col-order');
   const code=rect('tr:last-child td.sw-col-order');
   const index=rect('tr:last-child td.sw-col-idx');
   const frame=element.getBoundingClientRect();
   return {scroll:element.scrollTop,header:Math.abs(header.top-frame.top),left:Math.abs(index.left-frame.left),gap:Math.abs(code.left-index.right),aligned:Math.abs(code.left-header.left),onTop:document.elementFromPoint(header.left+12,header.top+10)?.closest('th')?.classList.contains('sw-col-order')};
  });
  console.log('发货长表',viewport.width,position);
  expect(position.scroll).toBeGreaterThan(500);
  expect(Math.max(position.header,position.left,position.gap,position.aligned)).toBeLessThanOrEqual(1);
  expect(position.onTop).toBe(true);
  await expect(submit).toBeInViewport({ratio:1});
  await page.screenshot({path:info.outputPath(`发货长表-${viewport.width}.png`)});
 }
 await field(23,'总银重').click();
 await page.keyboard.press('Enter');
 await expect(field(24,'总银重')).toBeFocused();
 await page.keyboard.type('111');
 await page.keyboard.press('Shift+Enter');
 await expect(field(23,'总银重')).toBeFocused();
 await submit.click();
 await expect(field(1,'本单出货数量')).toBeFocused();
 await expect(field(1,'本单出货数量')).toBeInViewport({ratio:1});
 await field(1,'本单出货数量').fill('5');
 await page.getByRole('button',{name:'定位第 20 行'}).click();
 await expect(field(20,'超发原因')).toBeFocused();
 await expect(field(20,'超发原因')).toBeInViewport({ratio:1});
 expect(await field(20,'超发原因').evaluate(input=>{
  const area=input.getBoundingClientRect();
  return document.elementFromPoint(area.left+4,area.top+8)===input&&input.closest('td')?.dataset.label==='超发原因';
 })).toBe(true);
 await page.screenshot({path:info.outputPath('定位超发原因-900.png')});
 await field(20,'明细备注').fill('样例');
 await expect(page.getByRole('button',{name:'定位第 20 行'})).toBeVisible();
 await field(20,'超发原因').fill('同批多出一件');
 await expect(page.locator('.sw-error-summary')).toHaveCount(0);
 await expect(page.locator('.sw-draft-status')).toContainText('草稿已同步');
 expect(draft.rows[23]!.totalSilverWeight).toBe('111');
 const before=writes;
 const date=field(2,'发货日期');
 await expect(date).toHaveValue('2026-12-12');
 await date.clear();
 await expect(page.locator('.sw-draft-status')).toContainText('请修正第 2 行发货日期后同步');
 await submit.click();
 await expect(date).toBeFocused();
 await page.reload();
 await expect(date).toHaveValue('');
 await date.fill('2026-12-');
 await expect(page.locator('.sw-draft-status')).toContainText('本机已保存');
 await page.reload();
 await expect(date).toHaveValue('2026-12-');
 await expect(page.locator('.sw-draft-status')).toContainText('请修正第 2 行发货日期后同步');
 expect(writes).toBe(before);
 await date.fill('2026-12-13');
 await expect(field(1,'发货日期')).toHaveValue('2026-12-12');
 await expect(field(2,'发货日期')).toHaveValue('2026-12-13');
 await expect(page.locator('.sw-draft-status')).toContainText('草稿已同步');
 expect(draft.rows.slice(0,3).map(row=>row.shippedOn)).toEqual(['2026-12-12','2026-12-13','2026-12-12']);
 expect(unexpected).toEqual([]);
});

for(const width of [1366,900,390,320])test(`预览首屏和关键操作（${width} 像素）`,async({page},testInfo)=>{
 await page.setViewportSize({width,height:width===320?720:width===1366?768:844});
 let role='buyer';
 let offline=true;
 let cleared=0;
 let sent='';
 let release=()=>{};
 const held=new Promise<void>(resolve=>{release=resolve;});
 const errors:string[]=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/api/**',async route=>{
  const request=route.request();
  const path=new URL(request.url()).pathname;
  const send=(json:unknown,status=200)=>route.fulfill({json,status});
  const list=(items:unknown[])=>send({items,total:items.length,page:1,pageSize:10});
  switch(path){
   case '/api/auth/me':return send({role,id:role,name:role==='buyer'?'李欣':'小周',supplierId:role==='buyer'?null:'supplier'});
   case '/api/auth/options':return send({feishuConfigured:true,serverDate:'2026-12-15'});
   case '/api/orders/summary':return send({metrics:{total:8,review:0,pendingShip:8,complete:0,replies:0,overdue:0},supplierNames:[order.supplierName],attention:[]});
   case '/api/orders':return list(orders);
   case '/api/dispatch-batches':return list([batch,{...batch,id:'file-2',dispatchedAt:'2026-12-14T07:10:00Z',downloadedAt:order.updatedAt}]);
   case '/api/dispatch-batches/file-1':return send(batch);
   case '/api/dispatch-batches/file-1/download':return send({message:'模拟失败'},503);
   case '/api/shipments/open-orders':return send({supplierName:order.supplierName,supplierId:'supplier',orders});
   case '/api/shipment-workbench/draft':
    if(request.method()==='DELETE')cleared++;
    if(request.method()==='PUT'&&offline)return send({message:'模拟同步失败'},503);
    return send({draft:null});
   case '/api/shipment-workbench/commit':
    sent=request.postDataJSON().items[0].quantity;
    await held;
    return send({ok:true,totalItems:1,totalQuantity:sent,batches:[{batchId:'demo',shipmentNo:'SH-100',supplierName:order.supplierName,itemCount:1,totalQuantity:sent}]});
   default:return list([]);
  }
 });
 const capture=async(name:string)=>{
  await page.screenshot({path:testInfo.outputPath(`${name}-${width}.png`)});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(errors).toEqual([]);
 };
 await page.goto('/orders');
 const table=page.locator('.order-table').first();
 await expect(table.locator('tbody .order-row').first()).toBeVisible();
 await expect(page.locator('.breadcrumb')).toBeVisible();
 await capture('采购');
 const header=await table.locator('thead').boundingBox();
 console.log('采购表头',width,header?.y);
 if(width===1366){
  await expect(table.locator('td[data-column-id="remainingQuantity"]').first()).toBeInViewport({ratio:1});
  await expect(table.locator('td[data-column-id="sku"]').first()).toBeInViewport({ratio:1});
 }
 if(width<=390){
  expect(header!.y).toBeLessThan(300);
  await expect(table.locator('.order-mobile-identity').nth(2)).toBeInViewport();
  await page.getByLabel('展开侧栏').click();
  await expect(page.getByRole('navigation',{name:'主导航'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('navigation',{name:'主导航'})).toBeHidden();
 }
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:/导出 Excel/}).click();
 const dialog=page.getByRole('dialog');
 await dialog.getByRole('button',{name:'清空',exact:true}).click();
 await dialog.getByLabel('搜索导出字段').fill('银重');
 await dialog.getByRole('button',{name:'选中匹配的 2 列'}).click();
 await expect(dialog.getByRole('status')).toContainText('已选 2 /');
 await page.keyboard.press('Escape');
 role='supplier';
 await page.goto('/orders');
 await expect(page.locator('.dispatch-batch-table')).toBeVisible();
 await capture('我的订单');
 await page.getByRole('button',{name:order.number,exact:true}).first().click();
 await dialog.getByRole('button',{name:'下载 Excel'}).click();
 await expect(dialog.getByRole('alert')).toContainText('附件下载失败');
 await capture('订单明细');
 await page.goto('/shipment-workbench');
 const total=page.getByLabel('第 1 行总银重');
 const quantity=page.getByLabel('第 1 行本单出货数量');
 await total.fill('111');
 await expect(page.locator('.sw-draft-status')).toContainText('同步失败');
 offline=false;
 await page.getByRole('button',{name:'重试同步'}).click();
 await expect(page.locator('.sw-draft-status')).toContainText('草稿已同步');
 await page.reload();
 await expect(total).toHaveValue('111');
 await page.getByLabel('第 1 行单个银重').fill('2.5');
 await page.getByRole('button',{name:'第 1 行选择采购单号与 SKU'}).click();
 await page.locator('.sw-picker-order').first().click();
 await page.locator('.sw-picker-sku input').first().check();
 await dialog.getByRole('button',{name:'确认选择'}).click();
 await expect(total).toHaveValue('111');
 await expect(page.getByLabel('第 1 行单个银重')).toHaveValue('2.5');
 await page.evaluate(()=>window.scrollTo(0,0));
 await capture('发货');
 if(width<=390){
  await expect(quantity).toBeInViewport({ratio:1});
  expect(await page.locator('.sw-table-wrap').evaluate(element=>element.scrollWidth-element.clientWidth)).toBeLessThanOrEqual(1);
 }
 await page.getByRole('button',{name:'清空表格'}).click();
 await dialog.getByRole('button',{name:'取消'}).click();
 await expect(total).toHaveValue('111');
 await quantity.fill('5');
 await page.getByLabel('第 1 行预计下次发货日期',{exact:true}).fill('2099-12-25');
 await page.getByRole('button',{name:'核对发货明细'}).click();
 await page.getByRole('button',{name:'确认发货',exact:true}).click();
 await expect.poll(()=>sent).toBe('5');
 await expect(quantity).toBeDisabled();
 await expect(total).toBeDisabled();
 await expect(page.getByRole('button',{name:'添加行'})).toBeDisabled();
 release();
 await expect(dialog).toContainText('合计出货数量：5');
 await dialog.getByRole('button',{name:'继续录入发货'}).click();
 await total.fill('0');
 await page.getByRole('button',{name:'清空表格'}).click();
 await dialog.getByRole('button',{name:'确认清空'}).click();
 await expect(page.locator('.sw-draft-status')).toContainText('草稿已清空');
 expect(cleared).toBe(1);
 expect(errors).toEqual([]);
});
