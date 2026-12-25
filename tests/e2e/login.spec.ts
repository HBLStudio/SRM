import {expect,test,type Page} from './e2e-test';

async function startLoggedOut(page:Page){
 await page.route('**/api/auth/me',route=>route.fulfill({status:401,json:{message:'未登录'}}));
}

test('启动检查：首个文件和主界面分别加载失败后可以从原地址恢复',async({page})=>{
 await page.setViewportSize({width:1696,height:956});
 const businessReads:string[]=[];
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/options')return route.fulfill({json:{feishuConfigured:true}});
  if(path==='/api/auth/me')return route.fulfill({status:401,json:{message:'未登录'}});
  businessReads.push(path);
  return route.abort();
 });
 await page.route('**/web/startup.ts*',route=>route.abort(),{times:1});
 await page.route('**/web/main.tsx*',route=>route.abort(),{times:1});
 await page.goto('/orders?q=CG-1215',{waitUntil:'domcontentloaded'});
 const reload=page.getByRole('link',{name:'重新加载'});
 await expect(page.locator('#startup-status')).toHaveText('正在打开页面…');
 await expect(reload).toBeHidden();
 await expect(reload).toBeVisible({timeout:11000});
 await reload.click();
 await expect(page.locator('#startup-status')).toHaveText('页面暂未打开，请重新加载。');
 await expect(reload).toBeVisible();
 await reload.focus();
 await page.keyboard.press('Enter');
 await expect(page.getByRole('textbox',{name:'公司分配的账号'})).toBeVisible();
 await expect(page.locator('#startup-status,#startup-retry')).toHaveCount(0);
 await expect(page).toHaveURL(/\/orders\?q=CG-1215$/);
 expect(businessReads).toEqual([]);
});

test('启动检查：界面和登录并行，首个请求中断时自动恢复且不提前读取业务资料',async({page})=>{
 await page.setViewportSize({width:1696,height:956});
 const reads:string[]=[];
 let checks=0;
 let openPage!:()=>void;
 const scriptGate=new Promise<void>(resolve=>{openPage=resolve;});
 let confirmUser!:()=>void;
 const userGate=new Promise<void>(resolve=>{confirmUser=resolve;});
 await page.route('**/web/main.tsx*',async route=>{await scriptGate;await route.continue();});
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/options')return route.fulfill({json:{feishuConfigured:true}});
  if(path==='/api/auth/me'){
   if(++checks===1)return route.abort('connectionreset');
   await userGate;
   return route.fulfill({json:{id:'preview-buyer',role:'buyer',name:'预览采购员',supplierId:null,mustChangePassword:false}});
  }
  reads.push(path);
  if(path==='/api/orders/summary')return route.fulfill({json:{metrics:{total:0,review:0,pendingShip:0,overdue:0,complete:0},attention:[],supplierNames:[]}});
  return route.fulfill({json:{items:[],total:0,page:1,pageSize:10}});
 });
 await page.goto('/orders?q=CG-1215',{waitUntil:'commit'});
 try{
  await expect.poll(()=>checks).toBe(1);
  await expect(page.locator('#startup-status')).toBeVisible();
  expect(reads).toEqual([]);
 }finally{openPage();}
 try{
  await expect.poll(()=>checks).toBe(2);
  await expect(page.locator('.sign-in-frame,.order-workbench')).toHaveCount(0);
  expect(reads).toEqual([]);
 }finally{confirmUser();}
 await expect(page.getByRole('searchbox',{name:'搜索订单'})).toHaveValue('CG-1215');
 await expect.poll(()=>reads.filter(path=>path==='/api/orders').length).toBe(1);
 expect(checks).toBe(2);
});

test('启动检查：首次无响应后自行恢复，未登录时停止重试',async({page})=>{
 let checks=0;
 const otherReads:string[]=[];
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/options')return route.fulfill({json:{feishuConfigured:true}});
  if(path==='/api/auth/me'){
   if(++checks===1)return;
   return route.fulfill({status:401,json:{message:'未登录'}});
  }
  otherReads.push(path);
  return route.abort();
 });
 await page.goto('/orders',{waitUntil:'domcontentloaded'});
 await expect(page.getByRole('textbox',{name:'公司分配的账号'})).toBeVisible({timeout:7500});
 expect(checks).toBe(2);
 expect(otherReads).toEqual([]);
});

for(const width of [1696,320])test(`启动检查：慢响应可原地重试，迟到的结果不覆盖新身份（${width}）`,async({page},info)=>{
 await page.setViewportSize({width,height:width===320?640:956});
 await page.clock.install({time:new Date('2026-12-15T08:00:00Z')});
 await page.clock.pauseAt(new Date('2026-12-15T08:01:00Z'));
 const buyer={id:'preview-buyer',name:'预览采购员',role:'buyer',supplierId:null,mustChangePassword:false};
 let checks=0;
 let releaseFirst!:()=>void;
 const firstCheck=new Promise<void>(resolve=>{releaseFirst=resolve;});
 const businessReads:string[]=[];
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/options')return route.fulfill({json:{feishuConfigured:true}});
  if(path==='/api/auth/me'){
   if(++checks===1){
    await firstCheck;
    return route.fulfill({status:401,json:{message:'未登录'}});
   }
   return route.fulfill({json:buyer});
  }
  businessReads.push(path);
  if(path==='/api/orders/summary')return route.fulfill({json:{metrics:{total:0,review:0,pendingShip:0,overdue:0,complete:0},attention:[],supplierNames:[]}});
  return route.fulfill({json:{items:[],total:0,page:1,pageSize:10}});
 });
 await page.goto('/orders?q=CG-1215',{waitUntil:'domcontentloaded'});
 const retry=page.getByRole('button',{name:'重试',exact:true});
 await expect(page.getByRole('status')).toContainText('正在检查登录状态');
 await expect(page).toHaveTitle('尚达 SRM | 检查登录状态');
 await expect.poll(()=>checks).toBe(1);
 await expect(page.locator('.skeleton-lines,.sign-in-frame,.app-shell')).toHaveCount(0);
 await page.clock.fastForward(2999);
 await expect(retry).toHaveCount(0);
 await page.clock.fastForward(1);
 await expect(retry).toBeInViewport();
 await expect(page.getByRole('status')).toContainText('响应较慢');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
 expect(businessReads).toEqual([]);
 await page.screenshot({path:info.outputPath(`启动慢响应-${width}.png`)});
 await retry.focus();
 await page.keyboard.press('Enter');
 await expect(page.locator('.app-shell')).toBeVisible();
 const lateResponse=page.waitForResponse(response=>response.url().endsWith('/api/auth/me')&&response.status()===401);
 releaseFirst();
 await (await lateResponse).finished();
 await page.clock.resume();
 await expect(page.locator('.order-workbench')).toBeVisible();
 await expect(page.getByRole('searchbox',{name:'搜索订单'})).toHaveValue('CG-1215');
 await expect(page).toHaveURL(/\/orders\?q=CG-1215$/);
 await expect(page.locator('.sign-in-frame,.login-check')).toHaveCount(0);
 expect(checks).toBe(2);
});

for(const width of [1696,320])test(`启动检查：超时可重试，确认未登录后进入登录页（${width}）`,async({page},info)=>{
 await page.setViewportSize({width,height:width===320?640:956});
 let checks=0;
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/auth/options')return route.fulfill({json:{feishuConfigured:true}});
  if(path==='/api/auth/me'){
   if(++checks<=2)return;
   return route.fulfill({status:401,json:{message:'未登录'}});
  }
  return route.abort();
 });
 await page.goto('/orders',{waitUntil:'domcontentloaded'});
 await expect(page.getByRole('alert')).toContainText('检查超时',{timeout:12000});
 expect(checks).toBe(2);
 await expect(page.locator('.skeleton-lines,.sign-in-frame,.app-shell')).toHaveCount(0);
 const retry=page.getByRole('button',{name:'重试',exact:true});
 await expect(retry).toBeInViewport();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
 await page.screenshot({path:info.outputPath(`启动超时-${width}.png`)});
 await retry.click();
 await expect(page.getByRole('textbox',{name:'公司分配的账号'})).toBeVisible();
 await expect(page.locator('.login-check')).toHaveCount(0);
 await expect(page).toHaveURL(/\/orders$/);
 expect(checks).toBe(3);
});

test('桌面及窄屏可以用键盘切换身份并进入飞书登录',async({page,context,baseURL},testInfo)=>{
 let signedIn=false;
 const buyer={id:'preview-buyer',name:'预览采购员',username:'preview-buyer',role:'buyer',supplierId:null,mustChangePassword:false,avatarUrl:null};
 await context.route('**/api/**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:10}}));
 await context.route('**/api/auth/me',route=>signedIn?route.fulfill({json:buyer}):route.fulfill({status:401,json:{message:'未登录'}}));
 await context.route('**/api/auth/options',route=>route.fulfill({json:{environment:'production',feishuConfigured:true,feishuLocalPreview:true}}));
 await context.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:0,review:0,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:[]}}));
 let feishuStarts=0;
 await context.route('**/api/auth/feishu/start',route=>{
  feishuStarts++;
  return route.fulfill({contentType:'text/html',body:'<meta http-equiv="refresh" content="0;url=/api/auth/feishu/callback">'});
 });
 await context.route('**/api/auth/feishu/callback',route=>{
  signedIn=true;
  return route.fulfill({status:302,headers:{location:'/orders'}});
 });

 const employee=page.getByRole('button',{name:/^公司员工/});
 const supplier=page.getByRole('button',{name:/^供应商/});
 const account=page.getByRole('textbox',{name:'公司分配的账号'});
 for(const viewport of [{width:1440,height:900},{width:320,height:640}]){
  signedIn=false;
  await page.setViewportSize(viewport);
  const orders=new URL('/orders',baseURL).href;
  await page.goto(orders);
  await expect(account).toBeVisible();
  await expect(page).toHaveURL(orders);
  await page.reload();
  await expect(supplier).toHaveAttribute('aria-pressed','true');
  await expect(account).toBeVisible();
  await expect(page).toHaveURL(orders);
  await expect(page.getByRole('button',{name:'登录系统'})).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(viewport.width);
  await page.screenshot({path:testInfo.outputPath(`supplier-${viewport.width}.png`)});

  await page.keyboard.press('Tab');
  await expect(employee).toBeFocused();
  await page.keyboard.press('Space');
  await expect(employee).toHaveAttribute('aria-pressed','true');
  await expect(account).toHaveCount(0);
  await expect(page.getByLabel('密码',{exact:true})).toHaveCount(0);
  await expect(page.getByText('采购员和跟单员由尚达 PCM 同步。管理员权限请联系超级管理员。')).toBeInViewport();
  await expect(page).toHaveURL(orders);
  const feishu=page.getByRole('link',{name:'使用飞书账号登录'});
  await expect(feishu).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(viewport.width);
  await page.screenshot({path:testInfo.outputPath(`employee-${viewport.width}.png`)});
  await expect(feishu).toHaveAttribute('href','/api/auth/feishu/start');
  expect(await feishu.getAttribute('target')).toBeNull();
  await feishu.click();
  const workbench=page.locator('.order-workbench');
  for(const reload of [false,true]){
   if(reload)await page.reload();
   await expect(workbench).toBeVisible();
   await expect(page.locator('.sign-in-frame')).toHaveCount(0);
   await expect(page.getByText('供应商履约看板')).toHaveCount(0);
   await expect(page).toHaveURL(orders);
  }
  await page.screenshot({path:testInfo.outputPath(`employee-orders-${viewport.width}.png`)});
  signedIn=false;
  await page.evaluate(()=>window.dispatchEvent(new Event('session-expired')));
  const dialog=page.getByRole('dialog',{name:'登录已过期 · 原地恢复'});
  const recover=dialog.getByRole('link',{name:'在新窗口打开飞书登录'});
  await expect(recover).toHaveAttribute('href','/api/auth/feishu/start');
  const opened=page.waitForEvent('popup');
  await recover.click();
  const popup=await opened;
  await expect(popup).toHaveURL(orders);
  await expect(popup.locator('.order-workbench')).toBeVisible();
  await popup.close();
  await dialog.getByRole('button',{name:'我已完成飞书登录，恢复当前页面',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(workbench).toBeVisible();
  await expect(page).toHaveURL(orders);
 }
 expect(feishuStarts).toBe(4);
});

test('本机连接未启用预览登录的正式服务时不引导员工登录公网',async({page})=>{
 await startLoggedOut(page);
 await page.route('**/api/auth/options',route=>route.fulfill({json:{environment:'production',feishuConfigured:true}}));
 await page.goto('/orders');
 await page.getByRole('button',{name:/^公司员工/}).click();
 await expect(page.getByRole('status')).toHaveText('本机飞书登录尚未启用。');
 await expect(page.getByRole('link')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'使用飞书账号登录'})).toBeDisabled();
 await page.getByRole('button',{name:/^供应商/}).click();
 await expect(page.getByRole('button',{name:'登录系统'})).toBeEnabled();
});

test('飞书状态区分读取中、失败并重试、未配置，供应商仍可登录',async({page})=>{
 await startLoggedOut(page);
 let reads=0;
 let releaseRead=()=>{};
 const pendingRead=new Promise<void>(resolve=>{releaseRead=resolve;});
 await page.route('**/api/auth/options',async route=>{
  reads++;
  if(reads===1){
   await pendingRead;
   return route.fulfill({status:503,json:{message:'暂不可用',requestId:'login-options-test'}});
  }
  return route.fulfill({json:{feishuConfigured:false}});
 });
 await page.goto('/');
 await page.getByRole('button',{name:/^公司员工/}).click();
 await expect(page.getByRole('button',{name:'正在检查飞书登录…'})).toBeDisabled();
 await expect(page.getByText('飞书登录尚未配置',{exact:false})).toHaveCount(0);
 releaseRead();
 await expect(page.getByRole('alert')).toContainText('暂时无法读取飞书登录状态');
 await page.getByRole('button',{name:'重试',exact:true}).click();
 await expect(page.getByRole('status')).toContainText('飞书登录尚未配置');
 await expect(page.getByRole('button',{name:'使用飞书账号登录'})).toBeDisabled();
 await page.getByRole('button',{name:/^供应商/}).click();
 await expect(page.getByRole('button',{name:'登录系统'})).toBeEnabled();
 expect(reads).toBe(2);
});

test('供应商可显示和隐藏密码，登录失败后保留输入并可重试',async({page})=>{
 await startLoggedOut(page);
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true}}));
 const submissions:unknown[]=[];
 let releaseFirst=()=>{};
 const pendingFirst=new Promise<void>(resolve=>{releaseFirst=resolve;});
 await page.route('**/api/auth/login',async route=>{
  submissions.push(route.request().postDataJSON());
  if(submissions.length===1)await pendingFirst;
  await route.fulfill({status:401,json:{message:'账号或密码错误',requestId:'supplier-login-test'}});
 });
 await page.goto('/');
 const account=page.getByRole('textbox',{name:'公司分配的账号'});
 const password=page.getByLabel('密码',{exact:true});
 await account.fill('sample-supplier');
 await password.fill('Example-password');
 await expect(password).toHaveAttribute('type','password');
 await page.getByRole('button',{name:'显示密码'}).click();
 await expect(password).toHaveAttribute('type','text');
 await expect(password).toHaveValue('Example-password');
 await page.getByRole('button',{name:'隐藏密码'}).click();
 await expect(password).toHaveAttribute('type','password');
 await password.press('Enter');
 await expect(page.getByRole('button',{name:'正在登录…'})).toBeDisabled();
 await expect(page.getByRole('button',{name:/^公司员工/})).toBeDisabled();
 releaseFirst();
 await expect(page.getByRole('alert')).toContainText('账号或密码错误');
 await expect(account).toHaveValue('sample-supplier');
 await expect(password).toHaveValue('Example-password');
 await page.getByRole('button',{name:'登录系统'}).click();
 await expect(page.getByRole('alert')).toContainText('账号或密码错误');
 expect(submissions).toEqual(Array(2).fill({username:'sample-supplier',password:'Example-password'}));
});

test('登录和两类业务页面使用同一背景，窄屏不受纹样遮挡',async({page},testInfo)=>{
 const buyer={id:'test-buyer',name:'测试采购员',username:'test-buyer',role:'buyer',supplierId:null,mustChangePassword:false,avatarUrl:null};
 const supplier={...buyer,id:'test-supplier',name:'测试供应商',username:'test-supplier',role:'supplier',supplierId:'sample-supplier'};
 let currentUser:typeof buyer|typeof supplier|null=null;
 await page.route('**/api/auth/me',route=>currentUser?route.fulfill({json:currentUser}):route.fulfill({status:401,json:{message:'未登录'}}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true}}));
 await page.route('**/api/auth/login',route=>{
  currentUser=supplier;
  return route.fulfill({json:supplier});
 });
 await page.route('**/api/dispatch-batches?**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:10}}));
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:20}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:0,review:0,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:[]}}));
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));

 await page.setViewportSize({width:320,height:640});
 await page.goto('/');
 const login=page.getByRole('main');
 await expect(login).toHaveClass(/brand-wash/);
 const background=await login.evaluate(node=>getComputedStyle(node).backgroundImage);
 expect(background).toBe('none');
 await expect(login).toHaveCSS('background-color','rgb(245, 246, 247)');
 await page.getByRole('textbox',{name:'公司分配的账号'}).fill('test-supplier');
 await page.getByLabel('密码',{exact:true}).fill('Example-password');
 await page.getByRole('button',{name:'登录系统'}).click();
 const localOrders=new URL('/orders',testInfo.project.use.baseURL).href;
 await expect(page).toHaveURL(localOrders);
 const shell=page.locator('.app-shell');
 const facets=shell.locator('.brand-facets');
 await expect(shell).toHaveCSS('background-image',background);
 await expect(facets).toHaveCSS('pointer-events','none');
 await expect(facets).toHaveAttribute('aria-hidden','true');
 await expect(page.getByRole('searchbox',{name:'搜索采购订单'})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
 await page.screenshot({path:testInfo.outputPath('workspace-supplier-320.png')});
 await page.getByRole('navigation',{name:'手机导航'}).getByRole('link',{name:'我的订单'}).click();
 await expect(page).toHaveURL(localOrders);

 currentUser=buyer;
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/orders');
 await expect(page).toHaveURL(localOrders);
 await expect(shell).toHaveCSS('background-image',background);
 await expect(page.locator('.order-workbench')).toHaveCSS('background-color','rgb(255, 255, 255)');
 await expect(page.getByRole('searchbox',{name:'搜索订单',exact:true})).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('workspace-buyer-1440.png')});
 await page.getByRole('button',{name:'帮助',exact:true}).click();
 await expect(page.getByRole('button',{name:'帮助',exact:true})).toHaveAttribute('aria-expanded','true');
});

test('开发预览入口加载新版对外登录视觉，不回退到旧登录卡片',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({status:401,json:{message:'未登录'}}));
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true}}));
 await page.goto('/');
 await expect(page.locator('.sign-in-frame')).toBeVisible();
 await expect(page.locator('.login-card')).toHaveCount(0);
 await expect(page.getByRole('heading',{name:'供应商管理平台'})).toBeVisible();
});
