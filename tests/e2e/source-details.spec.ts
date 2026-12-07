import {test,expect,type BrowserContext} from '@playwright/test';
import fastifyStatic from '@fastify/static';
import path from 'node:path';
import {fixture,headers} from '../helpers';
import {seedUsers,login} from '../fixtures';
import {digest,event,signed,value} from '../events';

type Fixture=Awaited<ReturnType<typeof fixture>>;

async function startOrderApp(f:Fixture){
 await seedUsers(f.db);
 await f.app.register(fastifyStatic,{root:path.resolve('dist'),wildcard:false});
 f.app.get('/orders/:id',async(_req,reply)=>reply.sendFile('index.html'));
 const origin=await f.app.listen({host:'127.0.0.1',port:0});
 f.config.origin=origin;
 return origin;
}

async function signIn(f:Fixture,context:BrowserContext,username:string,origin:string){
 f.config.origin='http://127.0.0.1:4317';
 try{
  const token=(await login(f.app,username)).slice('session='.length);
  await context.addCookies([{name:'session',value:token,url:origin}]);
 }finally{f.config.origin=origin;}
}

async function push(f:Fixture,payload:ReturnType<typeof event>){
 payload.内容摘要=digest(payload.合同快照);
 const response=await f.app.inject({method:'POST',url:'/api/integrations/aibj/contract-events',headers:signed(f.config,payload),payload});
 expect(response.statusCode,response.body).toBe(200);
}

test('实际详情页面按版本核对与采纳，供应商仅看到采纳后的订单类型',async({page,browser})=>{
 const f=await fixture();
 try{
  const origin=await startOrderApp(f);
  await signIn(f,page.context(),'buyer',origin);
  const vendor=await browser.newContext();
  try{
   await signIn(f,vendor,'supplier',origin);
   await push(f,event('e2e-first',1,'100','金货'));
   const order=(await f.db.query('SELECT id FROM orders')).rows[0];
   const cookie=(await page.context().cookies(origin)).find(item=>item.name==='session');
   const publish=await f.app.inject({method:'POST',url:`/api/orders/${order.id}/publish`,headers:{...headers(`session=${cookie?.value}`),origin},payload:{purchaseNo:'PO-SOURCE-DETAILS'}});
   expect(publish.statusCode,publish.body).toBe(200);
   const updated=event('e2e-details',2,'100','金货');
   updated.合同快照.订单类型=value('样品');
   updated.合同快照.图片栏状态={产品图:'未填写',最终确认图片:'已清空'};
   await push(f,updated);
   const url=`${origin}/orders/${order.id}`;
   const vendorPage=await vendor.newPage();
   await vendorPage.goto(url);
   await expect(vendorPage.getByRole('heading',{name:'S925-001'})).toBeVisible();
   await expect(vendorPage.getByRole('region',{name:'核对来源订单类型与图片'})).toHaveCount(0);
   await expect(vendorPage.getByText('样品',{exact:true})).toHaveCount(0);
   await page.goto(url);
   const review=page.getByRole('region',{name:'核对来源订单类型与图片'});
   await expect(review.getByText('来源：样品')).toBeVisible();
   await expect(review.getByText('来源：已清空')).toBeVisible();
   await page.setViewportSize({width:900,height:560});
   const action=review.getByRole('button',{name:'确认采纳订单类型与图片'});
   await expect(action).toBeEnabled();
   await action.click();
   await expect(page.getByText('已核对第 2 版订单类型与图片')).toBeVisible();
   await expect(review).toHaveCount(0);
   await vendorPage.reload();
   await expect(vendorPage.getByText('样品',{exact:true})).toBeVisible();
  }finally{await vendor.close();}
 }finally{await f.close();}
});

test('图片待补时仅采纳订单类型，不改图片并保持订单未发布',async({page})=>{
 const f=await fixture();
 try{
  const origin=await startOrderApp(f);
  await signIn(f,page.context(),'buyer',origin);
  await push(f,event('e2e-type-first',1,'100','金货'));
  const order=(await f.db.query('SELECT id FROM orders')).rows[0];
  const updated=event('e2e-type-pending',2,'100','金货');
  updated.合同快照.订单类型=value('样品');
  updated.合同快照.图片栏状态={产品图:'待补',最终确认图片:'待补'};
  updated.合同快照.附件资料状态='待补';
  await push(f,updated);
  await page.goto(`${origin}/orders/${order.id}`);
  const review=page.getByRole('region',{name:'核对来源订单类型与图片'});
  const all=review.getByRole('button',{name:'确认采纳订单类型与图片'});
  const typeOnly=review.getByRole('button',{name:'仅采纳订单类型'});
  await expect(review.getByText('当前：未填写',{exact:true})).toBeVisible();
  await expect(all).toBeDisabled();
  await typeOnly.click();
  await expect(page.getByText('已采纳第 2 版订单类型，图片未改动')).toBeVisible();
  await page.reload();
  await expect(page.getByText('样品',{exact:true})).toBeVisible();
  await expect(review.getByText('当前：样品',{exact:true})).toBeVisible();
  await expect(review.getByText('当前：无图片',{exact:true})).toHaveCount(2);
  await expect(review.getByText('来源：待补',{exact:true})).toHaveCount(2);
  await expect(all).toBeDisabled();
  await expect(typeOnly).toHaveCount(0);
  await expect(page.getByText('待采购核对',{exact:true})).toBeVisible();
 }finally{await f.close();}
});

test('开发预览显示首版已收到但待采纳的订单类型',async({page},testInfo)=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const first=event('e2e-type-first-pending',1,'100','金货');
  first.合同快照.采购批次号='26120504';
  first.合同快照.订单类型=value('大货');
  first.合同快照.图片栏状态={产品图:'待补',最终确认图片:'待补'};
  first.合同快照.附件资料状态='待补';
  await push(f,first);
  const {id}= (await f.db.query('SELECT id FROM orders')).rows[0];
  await page.route('**/api/**',async route=>{
   const request=route.request();
   const url=new URL(request.url());
   expect(url.origin).toBe('http://127.0.0.1:4327');
   const result=await f.app.inject({method:request.method() as 'GET'|'POST',url:url.pathname+url.search,
    headers:{...headers(buyer),...(request.postData()?{'content-type':'application/json'}:{})},payload:request.postData()??undefined});
   await route.fulfill({status:result.statusCode,contentType:'application/json',body:result.body});
  });
  for(const width of [1697,320]){
   await page.setViewportSize({width,height:900});
   await page.goto('http://127.0.0.1:4327/orders?q=S925-001');
   const cell=page.locator('td[data-column-id="orderType"]');
   await expect(cell.getByText('大货',{exact:true})).toBeVisible();
   await expect(cell.getByText('待采纳',{exact:true})).toBeVisible();
   await cell.scrollIntoViewIfNeeded();
   await page.screenshot({path:testInfo.outputPath(`订单类型待采纳-${width}.png`)});
  }
  await page.goto(`http://127.0.0.1:4327/orders/${id}`);
  const review=page.getByRole('region',{name:'核对来源订单类型与图片'});
  await review.getByRole('button',{name:'仅采纳订单类型'}).click();
  await expect(page.getByText('已采纳第 1 版订单类型，图片未改动')).toBeVisible();
  await page.goto('http://127.0.0.1:4327/orders?q=S925-001');
  const cell=page.locator('td[data-column-id="orderType"]');
  await expect(cell.getByText('大货',{exact:true})).toBeVisible();
  await expect(cell.getByText('待采纳',{exact:true})).toHaveCount(0);
 }finally{await f.close();}
});

for(const width of [1697,320])test.describe(`${width} 像素采购订单`,()=>{
 test.use({hasTouch:width===320});
 test(`开发预览批量采纳和下发保留逐笔限制（${width} 像素）`,async({page},testInfo)=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  const buyer=await login(f.app,'buyer');
  const supplier=await login(f.app,'supplier');
  for(const [label,state] of [['ready','未填写'],['blocked','待补'],['stale','未填写']] as const){
   const first=event(`first-${label}`);
   first.合同永久编号=`contract-${label}`;
   Object.assign(first.合同快照,{合同永久编号:first.合同永久编号,合同显示编号:`来源-${label}`,明细永久编号:`line-${label}`,SKU:`SKU-${label}`});
   first.合同快照.图片栏状态={产品图:state,最终确认图片:state};
   if(state==='待补')first.合同快照.附件资料状态='待补';
   await push(f,first);
  }
  const orders=(await f.db.query('SELECT id, source_id FROM orders')).rows;
  for(const order of orders){
   const saved=await f.app.inject({method:'PATCH',url:`/api/orders/${order.id}`,headers:headers(buyer),payload:{number:`PO-${order.source_id}`}});
   expect(saved.statusCode,saved.body).toBe(200);
  }
  let writes=0;
  await page.route('**/api/**',async route=>{
   const request=route.request();
   const url=new URL(request.url());
   if(request.method()==='POST')writes++;
   const result=await f.app.inject({method:request.method() as 'GET'|'POST',url:url.pathname+url.search,
    headers:{...headers(buyer),...(request.postData()?{'content-type':'application/json'}:{})},payload:request.postData()??undefined});
   await route.fulfill({status:result.statusCode,contentType:'application/json',body:result.body});
  });
  await page.setViewportSize({width,height:850});
  await page.goto('/orders');
  const rows=page.locator('.order-table tbody tr.order-row');
  await expect(rows).toHaveCount(3);
  const blocked=rows.filter({hasText:'SKU-blocked'});
  if(width===320)await blocked.getByRole('button',{name:/打开.*的菜单/}).tap();
  else await blocked.getByText('SKU-blocked',{exact:true}).click({button:'right'});
  await expect(page.getByRole('menuitem',{name:'核对并采纳来源资料'})).toHaveAttribute('href',/#order-source-adoption$/);
  await page.getByRole('menuitem',{name:'下发订单',exact:true}).click();
  const single=page.getByRole('dialog',{name:'确认下发给供应商'});
  await expect(single).toContainText('产品图片、最终确认图片待尚达 PCM 补齐外发资料');
  await expect(single.getByRole('button',{name:'确认下发',exact:true})).toBeDisabled();
  await single.getByRole('button',{name:'取消',exact:true}).click();
  const chooseAll=async()=>{for(const box of await rows.getByRole('checkbox').all())await box.check();};
  const openBatch=async(name:RegExp)=>{await page.getByRole('button',{name:'菜单',exact:true}).click();await page.getByRole('menuitem',{name}).click();};
  await chooseAll();
  await openBatch(/^批量采纳来源资料/);
  const adoption=page.getByRole('dialog',{name:'批量采纳来源资料'});
  await expect(adoption).toContainText('产品图片待尚达 PCM 补齐外发资料');
  await expect(adoption).toContainText('已选 3 笔，可办理 2 笔，跳过 1 笔');
  expect(writes).toBe(0);
  await page.screenshot({path:testInfo.outputPath('批量采纳.png')});
  await adoption.getByRole('button',{name:'确认采纳 2 笔'}).click();
  await expect(adoption).toContainText('成功 2 笔，未完成 0 笔，跳过 1 笔');
  await adoption.getByRole('button',{name:'关闭',exact:true}).click();
  await openBatch(/^批量采纳来源资料/);
  await expect(adoption.getByRole('button',{name:'确认采纳 0 笔'})).toBeDisabled();
  await adoption.getByRole('radio',{name:'仅采纳订单类型'}).check();
  await adoption.getByRole('button',{name:'确认采纳 1 笔'}).click();
  await expect(adoption).toContainText('成功 1 笔，未完成 0 笔，跳过 0 笔');
  await adoption.getByRole('button',{name:'关闭',exact:true}).click();
  await chooseAll();
  await openBatch(/^批量下发给供应商/);
  const publish=page.getByRole('dialog',{name:'批量下发给供应商'});
  await expect(publish).toContainText('已选 3 笔，可办理 2 笔，跳过 1 笔');
  expect(writes).toBe(3);
  const stale=orders.find(order=>order.source_id==='contract-stale');
  await f.db.query('UPDATE orders SET purchase_no=$2 WHERE id=$1',[stale.id,'PO-changed']);
  await page.screenshot({path:testInfo.outputPath('批量下发.png')});
  await publish.getByRole('button',{name:'确认下发 2 笔'}).click();
  await expect(publish).toContainText('成功 1 笔，未完成 1 笔，跳过 1 笔');
  await expect(publish).toContainText('采购单号已变化');
  const result=await f.app.inject({url:'/api/orders',headers:headers(supplier)});
  expect(result.json().map((order:{sku:string})=>order.sku)).toEqual(['SKU-ready']);
  expect(result.json()[0].publishBlockers).toBeUndefined();
  expect(result.json()[0].sourceAdoption).toBeUndefined();
 }finally{await f.close();}
 });
});

test('来源差异显示具体变化并可确认保留当前执行安排',async({page},testInfo)=>{
 const f=await fixture();
 try{
  const origin=await startOrderApp(f);
  await signIn(f,page.context(),'buyer',origin);
  await push(f,event('e2e-conflict-first',1,'100','金货'));
  const order=(await f.db.query('SELECT id FROM orders')).rows[0];
  const next=event('e2e-conflict-batch',2,'100','金货');
  next.合同快照.采购批次号='26120504';
  await push(f,next);
  const cookie=(await page.context().cookies(origin)).find(item=>item.name==='session');
  const adopted=await f.app.inject({
   method:'POST',url:`/api/orders/${order.id}/adopt-source-details`,
   headers:{...headers(`session=${cookie?.value}`),origin},payload:{sequence:2}
  });
  expect(adopted.statusCode,adopted.body).toBe(200);
  for(const width of [1697,320]){
   await page.setViewportSize({width,height:900});
   await page.goto(`${origin}/orders/${order.id}`);
   const panel=page.getByRole('region',{name:'来源第2版需要核对的变化'});
   await expect(panel).toBeVisible();
   await expect(panel.getByText('来源版本间实际变化',{exact:true})).toBeVisible();
   await expect(panel.getByText('采购批次号',{exact:true})).toBeVisible();
   await expect(panel.getByText('原来源：未提供',{exact:true})).toBeVisible();
   await expect(panel.getByText('最新来源：26120504',{exact:true})).toBeVisible();
   await expect(panel.getByRole('button',{name:'确认已核对，保留当前执行安排'})).toBeEnabled();
   await panel.scrollIntoViewIfNeeded();
   await page.screenshot({path:testInfo.outputPath(`来源差异-${width}.png`)});
  }
  await page.getByRole('button',{name:'确认已核对，保留当前执行安排'}).click();
  await expect(page.getByText('已确认来源差异，保留当前执行安排')).toBeVisible();
  await expect(page.getByRole('region',{name:'来源第2版需要核对的变化'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'核对并发布'})).toBeEnabled();
 }finally{await page.close().catch(()=>{});await f.close();}
});
