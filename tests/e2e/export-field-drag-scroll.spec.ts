import {expect,test} from './e2e-test';

const buyer={id:'buyer-drag',name:'测试采购',username:'buyer-drag',role:'buyer',supplierId:null,mustChangePassword:false,avatarUrl:null};

test('导出字段调序时鼠标滚轮可滚动列表并按新行放置',async({page})=>{
 await page.setViewportSize({width:1366,height:768});
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));
 await page.route('**/api/auth/me',route=>route.fulfill({json:buyer}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true,environment:'development',serverDate:'2026-12-22'}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:1,review:0,pendingShip:1,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:[]}}));
 await page.route('**/api/suppliers',route=>route.fulfill({json:[]}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:[{
  id:'order-drag',number:'PO-drag',purchaseNo:'PO-drag',orderSource:'manual',category:'银',orderType:'大货',supplierName:'测试供应商',
  purchaseDate:'2026-12-02',dueDate:'2026-12-17',sku:'SKU-drag',productImageUrl:null,finalConfirmImageUrl:null,
  effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',unit:'件',status:'published',productionState:'normal',
  totalSilverWeight:'20',totalAmount:'100',pendingCount:0,updatedAt:'2026-12-02T00:00:00.000Z'
 }],total:1,page:1,pageSize:20}}));

 await page.goto('/orders',{waitUntil:'domcontentloaded'});
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'导出 Excel',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'导出采购订单'});
 const list=dialog.locator('.export-order-list');
 const labels=list.locator('.export-column-label');
 const sourceRow=list.locator('.export-order-row').filter({hasText:'SKU'});
 const grip=sourceRow.locator('.export-grip');
 await expect.poll(()=>list.evaluate(element=>element.scrollHeight>element.clientHeight)).toBe(true);
 await sourceRow.scrollIntoViewIfNeeded();
 const initialOrder=await labels.allTextContents();
 const initialScroll=await list.evaluate(element=>element.scrollTop);
 const box=(await grip.boundingBox())!;
 const point={x:box.x+box.width/2,y:box.y+box.height/2};

 await page.mouse.move(point.x,point.y);
 await page.mouse.down();
 await page.mouse.move(point.x+4,point.y+4,{steps:3});
 await page.mouse.wheel(0,400);
 await expect.poll(()=>list.evaluate(element=>element.scrollTop)).toBeGreaterThan(initialScroll);
 const scrolledDown=await list.evaluate(element=>element.scrollTop);
 await page.mouse.wheel(0,-120);
 await expect.poll(()=>list.evaluate(element=>element.scrollTop)).toBeLessThan(scrolledDown);
 expect(await list.evaluate(element=>element.scrollTop)).toBeGreaterThan(initialScroll);
 expect(await labels.allTextContents()).toEqual(initialOrder);

 const target=await page.evaluate(({x,y})=>{
  const row=document.elementFromPoint(x,y)?.closest<HTMLElement>('.export-order-row');
  if(!row)throw new Error('滚动后鼠标未落在导出字段行内');
  const bounds=row.getBoundingClientRect();
  return {label:row.querySelector('.export-column-label')!.textContent!,after:y>bounds.top+bounds.height/2};
 },point);
 const expected=initialOrder.filter(label=>label!=='SKU');
 expected.splice(expected.indexOf(target.label)+Number(target.after),0,'SKU');
 await page.mouse.up();
 await expect.poll(()=>labels.allTextContents()).toEqual(expected);
});
