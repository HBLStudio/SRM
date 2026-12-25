import {test,expect} from './e2e-test';

for(const width of [1366,900]){
 test(`采购订单勾选列上下拖选和回拉，区分整批和单笔 ${width}`,async({page},info)=>{
  await page.setViewportSize({width,height:960});
  const rows=Array.from({length:50},(_,index)=>({
   id:`purchase-${index}`,number:`CG-${index}`,purchaseNo:`CG-${index}`,sku:`S925-${index}`,
   sourceBatchNo:index<3?'26121501':`261215${index}`,supplierId:'supplier',supplierName:'星河首饰加工厂',
   orderSource:'aibj',orderType:'大货',category:'银',status:'published',unit:'件',effectiveQuantity:'100',
   shippedQuantity:'8',remainingQuantity:'92',dueDate:'2026-12-24',productionState:'normal',warnings:[],updatedAt:'2026-12-14T08:22:45Z'
  }));
  await page.route('**/api/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/api/auth/me')return route.fulfill({json:{role:'buyer',id:'buyer',name:'李欣',supplierId:null}});
   if(path==='/api/orders/summary')return route.fulfill({json:{metrics:{total:50,review:0,pendingShip:50,replies:0,complete:0,overdue:0},attention:[],supplierNames:[]}});
   if(path==='/api/orders')return route.fulfill({json:{items:rows,total:50,page:1,pageSize:50}});
   return route.fulfill({json:{items:[],total:0}});
  });
  await page.goto('/orders?pageSize=50');
  const checks=page.locator('tbody td.order-select-col input');
  await expect(checks.nth(3)).toBeVisible();
  const move=async(index:number,offset=0)=>{
   const box=await checks.nth(index).boundingBox();
   if(!box)throw new Error('未找到采购勾选列');
   await page.mouse.move(box.x+box.width/2+offset,box.y+box.height/2);
  };
  const count=async(number:number)=>{
   await page.getByRole('button',{name:'菜单',exact:true}).click();
   await expect(page.getByText(`已选择 ${number} 笔`,{exact:true})).toBeVisible();
   await page.keyboard.press('Escape');
  };
  await checks.nth(2).check();
  await move(0);
  await page.mouse.down();
  await move(3);
  await expect(page.locator('tbody td.order-select-col input:checked')).toHaveCount(4);
  await move(1);
  await page.mouse.up();
  await count(5);
  await expect(checks.nth(3)).not.toBeChecked();
  await page.getByRole('button',{name:/展开采购批次 26121501/}).click();
  await move(3,-11);
  await page.mouse.down();
  await move(2);
  await page.mouse.up();
  await count(3);
  await expect(checks.nth(0)).toHaveJSProperty('indeterminate',true);
  await expect(checks.nth(1)).toBeChecked();
  await expect(checks.nth(2)).not.toBeChecked();
  await move(3);
  await page.mouse.down();
  await move(0);
  await page.mouse.up();
  await count(5);
  await expect(checks.nth(0)).toBeChecked();
  await checks.nth(0).click();
  await count(2);
  await page.screenshot({path:info.outputPath('selected.png')});
  await move(0);
  await page.mouse.down();
  const box=await checks.nth(0).boundingBox();
  await page.mouse.move(box!.x+8,959);
  await expect(page.locator('tbody td.order-select-col input:checked').nth(8)).toBeAttached();
  await page.mouse.up();
 });
}
