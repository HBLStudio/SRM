import {expect,test,type Locator,type Page} from './e2e-test';

const buyer={id:'column-buyer',name:'测试采购',username:'column-buyer',role:'buyer',supplierId:null,mustChangePassword:false};
const orders=Array.from({length:12},(_,index)=>({id:`order-${index}`,purchaseNo:`PO-${index}`,sku:`SKU-${index}`,orderSource:'manual',status:'review',requirements:'按确认样制作',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',productionState:'normal'}));

async function mockOrders(page:Page,rows=orders){
 const writes:string[]=[];
 await page.route('**/api/**',route=>{
  const request=route.request(),path=new URL(request.url()).pathname;
  if(request.method()!=='GET')writes.push(path);
  if(path==='/api/auth/me')return route.fulfill({json:buyer});
  if(path==='/api/orders')return route.fulfill({json:{items:rows,total:rows.length,totalGroups:rows.length,page:1,pageSize:20}});
  if(path.endsWith('/summary'))return route.fulfill({json:{metrics:{total:rows.length,review:rows.length},attention:[],supplierNames:[]}});
  if(path==='/api/shipments')return route.fulfill({json:{items:[],total:0,page:1,pageSize:20}});
  return route.fulfill({json:{total:0,items:[]}});
 });
 return writes;
}

async function fields(page:Page,query:string){
 await page.getByRole('button',{name:'字段配置',exact:true}).click();
 const panel=page.getByRole('dialog',{name:'字段配置',exact:true});
 await panel.getByRole('searchbox',{name:'搜索字段'}).fill(query);
 return panel;
}

async function expectAligned(header:Locator){
 await expect.poll(()=>header.evaluate(node=>{
  const scroll=node.closest<HTMLElement>('[data-order-table-scroll]')!;
  const bounds=scroll.getBoundingClientRect();
  const siblings=[...node.parentElement!.children].filter(cell=>cell!==node&&getComputedStyle(cell).position==='sticky'&&getComputedStyle(cell).left!=='auto');
  const left=Math.max(bounds.left+scroll.clientLeft,...siblings.map(cell=>cell.getBoundingClientRect().right));
  const right=bounds.left+scroll.clientLeft+scroll.clientWidth;
  const target=node.getBoundingClientRect();
  return target.width>right-left-8?Math.abs(target.left-left-4)<=1:target.left>=left-1&&target.right<=right+1;
 })).toBe(true);
}

test('桌面按业务分组定位隐藏字段，跨组搜索不改变表格顺序',async({page},info)=>{
 await page.setViewportSize({width:1366,height:768});
 const writes=await mockOrders(page);
 await page.goto('/orders');
 const header=page.getByRole('columnheader',{name:'剩余数量',exact:true});
 await expect(header).toBeVisible();
 const headers=page.locator('.order-table thead th');
 const initial=await headers.allTextContents();
 const panel=await fields(page,'');
 const groups=panel.getByRole('group',{name:'按业务查找字段'});
 const labels=panel.locator('.workbench-field-name');
 const all=await labels.allTextContents();
 const grouped:string[]=[];
 for(const name of ['订单','日期','图文','费用','数量']){
  await groups.getByRole('button',{name,exact:true}).click();
  grouped.push(...await labels.allTextContents());
 }
 expect(grouped.sort()).toEqual(all.sort());
 await panel.getByRole('button',{name:'隐藏剩余数量',exact:true}).click();
 await expect(header).toHaveCount(0);
 await page.screenshot({path:info.outputPath('桌面按数量找字段.png')});
 await panel.getByRole('button',{name:'定位剩余数量列'}).press('Enter');
 await expect(panel).toBeHidden();
 await expect(header).toBeInViewport({ratio:1});
 await expect(headers).toHaveText(initial);
 await fields(page,'');
 await groups.getByRole('button',{name:'费用'}).press('Enter');
 await expect(labels).toContainText(['银价','工费','版费','样品费','合计']);
 await panel.getByRole('searchbox').fill('生产要求');
 await expect(labels).toHaveText(['生产要求']);
 await panel.getByRole('button',{name:'定位生产要求列'}).click();
 await expectAligned(page.getByRole('columnheader',{name:'生产要求',exact:true}));
 expect(writes).toEqual([]);
});

for(const width of [1697,320]){
 test(`单击隐藏字段后滚动定位，整列闪动两次（${width} 像素）`,async({page},info)=>{
  await page.setViewportSize({width,height:900});
  if(width===320)await page.emulateMedia({reducedMotion:'reduce'});
  const writes=await mockOrders(page);
  await page.goto('/orders');
  const scroller=page.locator('[data-order-table-scroll]');
  const header=page.getByRole('columnheader',{name:'最终确认图片',exact:true});
  await page.getByRole('button',{name:'显示设置',exact:true}).click();
  await page.getByRole('dialog',{name:'显示设置'}).getByRole('button',{name:'列表',exact:true}).click();
  await page.keyboard.press('Escape');
  await expect(scroller.locator('tbody tr')).toHaveCount(12);
  await scroller.evaluate(node=>{node.scrollTop=168;});
  const initialTop=await scroller.evaluate(node=>node.scrollTop);
  expect(initialTop).toBeGreaterThan(0);
  let panel=await fields(page,'');
  await expect(panel).toHaveCSS('width',`${Math.min(width-24,320)}px`);
  await expect(panel).toHaveCSS('background-color','rgb(255, 255, 255)');
  await expect(panel).toHaveCSS('opacity','1');
  await expect(page.getByRole('button',{name:'字段配置',exact:true})).toHaveCSS('color','rgb(18, 122, 95)');
  const editableField=panel.getByRole('listitem').filter({has:page.getByRole('button',{name:'定位SKU列',exact:true})});
  await expect(editableField).toHaveCSS('height','40px');
  await expect(editableField).toHaveCSS('background-color','rgb(221, 243, 235)');
  await expect(panel.locator('.workbench-fixed-field').nth(1)).toHaveCSS('background-color','rgb(237, 240, 243)');
  await page.screenshot({path:info.outputPath('字段配置.png')});
  await panel.getByRole('searchbox',{name:'搜索字段'}).fill('最终确认');
  await panel.getByRole('button',{name:'隐藏最终确认图片',exact:true}).click();
  await expect(panel).toBeVisible();
  await expect(header).toHaveCount(0);
  expect(await scroller.evaluate(node=>node.scrollLeft)).toBe(0);
  const locateButton=panel.getByRole('button',{name:'定位最终确认图片列'});
  await expect(locateButton).toHaveAttribute('title','显示并定位最终确认图片列');
  const clockStart=Date.now();
  await page.clock.install({time:clockStart});
  await page.clock.pauseAt(clockStart+60000);
  await locateButton.click();
  await expect(panel).toHaveCount(0);
  await expect(header).toBeFocused();
  await expectAligned(header);
  expect(await scroller.evaluate(node=>node.scrollTop)).toBe(initialTop);
  expect(await scroller.evaluate(node=>node.scrollLeft)).toBeGreaterThan(0);
  const flashingCells=scroller.locator('tbody td[data-workbench-column="finalImage"].workbench-column-flash');
  await expect(flashingCells).toHaveCount(12);
  const highlight=await header.evaluate(node=>{
   const flashOf=(cell:Element)=>cell.getAnimations({subtree:true}).find(item=>item instanceof CSSAnimation&&item.animationName==='workbench-column-flash')!;
   const flash=flashOf(node);
   const effect=flash.effect as KeyframeEffect;
   const cells=[...node.closest('table')!.querySelectorAll('.workbench-column-flash')];
   const backgroundsAt=(time:number)=>cells.map(cell=>{
    const animation=flashOf(cell);
    animation.pause();animation.currentTime=time;
    return getComputedStyle(cell,cell.classList.contains('workbench-column-flash-overlay')?'::after':null).backgroundColor;
   });
   const origin=backgroundsAt(0),first=backgroundsAt(680*.48),second=backgroundsAt(680*1.48);
   const {iterations,duration,fill}=effect.getTiming();
   return {iterations,duration,fill,keyframes:effect.getKeyframes().map(frame=>[frame.offset,frame.easing,frame.backgroundColor]),origin,first,second,headerBackground:getComputedStyle(node).backgroundColor};
  });
  expect(highlight).toMatchObject({iterations:2,duration:680,fill:'both'});
  expect(highlight.keyframes).toEqual([[0,0],[.24,.055],[.48,.12],[.72,.035],[1,0]].map(([offset,alpha])=>[offset,'cubic-bezier(0.4, 0, 0.2, 1)',`rgba(18, 122, 95, ${alpha})`]));
  expect(highlight.headerBackground).toBe('rgb(237, 240, 243)');
  expect(highlight.origin).toEqual(Array(13).fill('rgba(0, 0, 0, 0)'));
  expect(highlight.first).toEqual(Array(13).fill('rgba(18, 122, 95, 0.12)'));
  expect(highlight.second).toEqual(highlight.first);
  await page.screenshot({path:info.outputPath('定位并高亮.png')});
  await page.clock.fastForward(1800);
  await expect(header).toHaveClass(/workbench-column-flash/);
  await page.clock.fastForward(699);
  await expect(header).not.toHaveClass(/workbench-column-flash/);
  await page.clock.resume();
  await page.getByRole('button',{name:'字段配置',exact:true}).click();
  panel=page.getByRole('dialog',{name:'字段配置',exact:true});
  await expect(panel.getByRole('searchbox',{name:'搜索字段'})).toHaveValue('最终确认');
  await expect(panel.getByRole('button',{name:'隐藏最终确认图片',exact:true})).toBeVisible();
  await panel.getByRole('button',{name:'定位最终确认图片列'}).press('Enter');
  await expect(header).toHaveClass(/workbench-column-flash/);
  await expectAligned(header);
  panel=await fields(page,'采购单号');
  const beforeFixed=await scroller.evaluate(node=>node.scrollLeft);
  await panel.getByRole('button',{name:'定位采购单号列',exact:true}).click();
  const fixed=page.getByRole('columnheader',{name:'采购单号',exact:true});
  await expect(fixed).toHaveClass(/workbench-column-flash/);
  await expect(header).not.toHaveClass(/workbench-column-flash/);
  if(await fixed.evaluate(node=>getComputedStyle(node).position==='sticky'))expect(await scroller.evaluate(node=>node.scrollLeft)).toBe(beforeFixed);
  else await expectAligned(fixed);
  expect(writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.body.clientWidth)).toBeLessThanOrEqual(0);
 });
}

test('定位字段保留正在编辑的未保存订单资料',async({page})=>{
 const writes=await mockOrders(page,orders.slice(0,1));
 await page.goto('/orders');
 const row=page.locator('tbody tr').first();
 await row.getByRole('button',{name:/编辑生产要求/}).click();
 const editor=row.getByRole('textbox',{name:'编辑生产要求'});
 await editor.fill('暂未提交的生产要求');
 const panel=await fields(page,'剩余数量');
 await panel.getByRole('button',{name:'定位剩余数量列'}).click();
 await expect(page.getByRole('columnheader',{name:'剩余数量',exact:true})).toHaveClass(/workbench-column-flash/);
 const reopened=await fields(page,'生产要求');
 await reopened.getByRole('button',{name:'定位生产要求列'}).click();
 await expect(editor).toHaveValue('暂未提交的生产要求');
 expect(writes).toEqual([]);
});

test('空采购订单和空发货列表也可定位表头',async({page})=>{
 const writes=await mockOrders(page,[]);
 for(const {path,label} of [{path:'/orders',label:'剩余数量'},{path:'/shipments',label:'本单出货数量'}]){
  await page.goto(path);
  const panel=await fields(page,label);
  await panel.getByRole('button',{name:`定位${label}列`,exact:true}).click();
  const header=page.getByRole('columnheader',{name:label,exact:true});
  await expect(header).toHaveClass(/workbench-column-flash/);
  await expect(header).toBeFocused();
  await expectAligned(header);
 }
 expect(writes).toEqual([]);
});

test('拖动字段排序时滚轮滚动字段列表并按滚动后的行放置',async({page})=>{
 await page.setViewportSize({width:1366,height:768});
 const writes=await mockOrders(page);
 await page.goto('/orders');
 await expect(page.getByRole('columnheader',{name:'采购单号',exact:true})).toBeVisible();
 const panel=await fields(page,'');
 const list=panel.locator('.workbench-field-list');
 const rows=list.locator('li[data-column-id]');
 const source=panel.getByRole('button',{name:'拖动生产要求排序',exact:true});
 await source.evaluate(button=>button.closest('li')?.scrollIntoView({block:'center'}));
 const order=()=>rows.evaluateAll(elements=>elements.map(row=>row.getAttribute('data-column-id')));
 const initialOrder=await order();
 const initialScroll=await list.evaluate(element=>element.scrollTop);
 const box=(await source.boundingBox())!;
 const point={x:box.x+box.width/2,y:box.y+box.height/2};
 await page.mouse.move(point.x,point.y);
 await page.mouse.down();
 await page.mouse.move(point.x+2,point.y+2,{steps:2});
 await page.mouse.wheel(0,400);
 await expect.poll(()=>list.evaluate(element=>element.scrollTop)).toBeGreaterThan(initialScroll);
 const scrolledDown=await list.evaluate(element=>element.scrollTop);
 await page.mouse.wheel(0,-120);
 await expect.poll(()=>list.evaluate(element=>element.scrollTop)).toBeLessThan(scrolledDown);
 expect(await list.evaluate(element=>element.scrollTop)).toBeGreaterThan(initialScroll);
 expect(await order()).toEqual(initialOrder);

 const target=await page.evaluate(({x,y,sourceId})=>{
  const row=document.elementFromPoint(x,y)?.closest<HTMLElement>('li[data-column-id]:not(.workbench-fixed-field)');
  if(!row||row.dataset.columnId===sourceId)throw new Error('滚动后鼠标未落在可排序字段行');
  const bounds=row.getBoundingClientRect();
  return {id:row.dataset.columnId!,after:y>bounds.top+bounds.height/2};
 },{...point,sourceId:'requirements'});
 const expected=initialOrder.filter(id=>id!=='requirements');
 expected.splice(expected.indexOf(target.id)+Number(target.after),0,'requirements');
 await page.mouse.up();
 await expect.poll(order).toEqual(expected);
 expect(writes).toEqual([]);
});
