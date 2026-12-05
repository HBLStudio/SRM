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
   const publish=await f.app.inject({method:'POST',url:`/api/orders/${order.id}/publish`,headers:{...headers(`session=${cookie?.value}`),origin},payload:{}});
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
