import {expect,test,type Page} from '@playwright/test';

async function startLoggedOut(page:Page){
 await page.route('**/api/auth/me',route=>route.fulfill({status:401,json:{message:'未登录'}}));
}

test('桌面及窄屏可以用键盘切换身份并进入飞书登录',async({page},testInfo)=>{
 await startLoggedOut(page);
 await page.route('**/api/auth/options',route=>route.fulfill({json:{feishuConfigured:true}}));
 let feishuStarts=0;
 await page.route('**/api/auth/feishu/start',route=>{
  feishuStarts++;
  return route.fulfill({body:'飞书登录入口'});
 });

 const employee=page.getByRole('button',{name:/^公司员工/});
 const supplier=page.getByRole('button',{name:/^供应商/});
 const account=page.getByRole('textbox',{name:'公司分配的账号'});
 for(const viewport of [{width:1440,height:900},{width:320,height:640}]){
  await page.setViewportSize(viewport);
  await page.goto('/');
  await expect(supplier).toHaveAttribute('aria-pressed','true');
  await expect(account).toBeVisible();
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
  const feishu=page.getByRole('link',{name:'使用飞书账号登录'});
  await expect(feishu).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(viewport.width);
  await page.screenshot({path:testInfo.outputPath(`employee-${viewport.width}.png`)});
  await feishu.click();
  await expect(page).toHaveURL(/\/api\/auth\/feishu\/start$/);
 }
 expect(feishuStarts).toBe(2);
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
 await page.route('**/api/orders?**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:20}}));
 await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:0,review:0,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],attentionTotal:0,supplierNames:[]}}));
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));

 await page.setViewportSize({width:320,height:640});
 await page.goto('/');
 const login=page.getByRole('main');
 await expect(login).toHaveClass(/brand-wash/);
 const background=await login.evaluate(node=>getComputedStyle(node).backgroundImage);
 expect(background).toContain('radial-gradient');
 await page.getByRole('textbox',{name:'公司分配的账号'}).fill('test-supplier');
 await page.getByLabel('密码',{exact:true}).fill('Example-password');
 await page.getByRole('button',{name:'登录系统'}).click();
 await expect(page).toHaveURL(/\/replies$/);
 const shell=page.locator('.app-shell');
 const facets=shell.locator('.brand-facets');
 await expect(shell).toHaveCSS('background-image',background);
 await expect(facets).toHaveCSS('pointer-events','none');
 await expect(facets).toHaveAttribute('aria-hidden','true');
 await expect(page.getByText('暂无待回复事项',{exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
 await page.screenshot({path:testInfo.outputPath('workspace-supplier-320.png')});
 await page.getByRole('navigation',{name:'手机导航'}).getByRole('link',{name:'我的订单'}).click();
 await expect(page).toHaveURL(/\/orders$/);

 currentUser=buyer;
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/orders');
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
