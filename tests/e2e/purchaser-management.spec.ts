import {test,expect} from './e2e-test';

const admin={id:'super',name:'测试超管',username:'super',role:'superadmin',supplierId:null,mustChangePassword:false,avatarUrl:null};
const supplier={id:'supplier',name:'测试供应商',buyer_id:'buyer',buyer_name:'同步采购',active:true};
const buyer={id:'buyer',display_name:'同步采购',role:'buyer',active:true,avatar_url:null};
const follower={id:'follower',display_name:'同步跟单',role:'follower',active:true,avatar_url:null};

test.beforeEach(async({page})=>{
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));
 await page.route('**/api/auth/me',route=>route.fulfill({json:admin}));
 await page.route('**/api/admin/users',route=>route.fulfill({json:[buyer,follower]}));
 await page.route('**/api/suppliers',route=>route.fulfill({json:[supplier]}));
 await page.route('**/api/admin/buyers',route=>route.fulfill({json:[{id:'buyer',name:'同步采购'},{id:'buyer2',name:'其他采购'}]}));
});

for(const width of [1440,320]){
 test(`人员分区直达并保留各自查找条件（${width} 像素）`,async({page},info)=>{
  await page.setViewportSize({width,height:width===320?720:900});
  await page.route('**/api/admin/users',route=>route.fulfill({json:[buyer,follower,{id:'manager',display_name:'权限管理员',role:'admin',active:true}]}));
  await page.goto('/people');
  const groups=page.getByRole('group',{name:'人员分区'});
  const buyers=page.getByRole('region',{name:'采购员名单',exact:true});
  const admins=page.getByRole('region',{name:'公司管理员权限',exact:true});
  const search=buyers.getByRole('searchbox');
  await expect(groups.getByRole('button',{name:/管理员/})).toBeInViewport({ratio:1});
  await search.fill('同步');
  await groups.getByRole('button',{name:/管理员/}).click();
  await expect(buyers).toBeHidden();
  await expect(page.getByRole('region',{name:'跟单员名单',exact:true})).toBeHidden();
  await admins.getByRole('button',{name:'菜单',exact:true}).click();
  await expect(page.getByRole('menuitem',{name:'配置系统管理员'})).toBeInViewport({ratio:1});
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+f');
  await expect(admins.getByRole('searchbox')).toBeFocused();
  await admins.getByRole('searchbox').fill('权限');
  await expect(admins.getByText('权限管理员')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.body.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({path:info.outputPath('管理员分区.png')});
  await groups.getByRole('button',{name:/采购员/}).press('Enter');
  await expect(search).toHaveValue('同步');
  await expect(admins).toBeHidden();
  await expect(buyers.getByRole('button',{name:'配置系统管理员'})).toHaveCount(0);
  await groups.getByRole('button',{name:'全部'}).click();
  await expect(admins.getByRole('searchbox')).toHaveValue('权限');
  await expect(page.getByRole('region',{name:'跟单员名单',exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('全部分区.png')});
 });
 test(`AIBJ 人员名单与跟单只读入口（${width} 像素）`,async({page},info)=>{
  await page.setViewportSize({width,height:900});
  await page.goto('/people');
  const buyers=page.getByRole('region',{name:'采购员名单'});
  const followers=page.getByRole('region',{name:'跟单员名单'});
  await expect(buyers.getByRole('heading',{name:'同步采购',exact:true})).toBeVisible();
  await expect(followers.getByRole('heading',{name:'同步跟单',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'添加采购员',exact:true})).toHaveCount(0);
  await page.getByRole('region',{name:'公司管理员权限',exact:true}).getByRole('button',{name:'菜单',exact:true}).click();
  await expect(page.getByRole('menuitem',{name:'配置系统管理员',exact:true})).toBeVisible();
  await page.keyboard.press('Escape');
  await followers.getByRole('searchbox',{name:'查找跟单员'}).fill('不存在');
  await expect(followers.getByText('没有符合条件的跟单员。')).toBeVisible();
  await page.route('**/api/admin/users',route=>route.fulfill({json:[buyer,{...follower,display_name:'更新跟单'}]}));
  await page.reload();
  await expect(followers.getByRole('heading',{name:'更新跟单',exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('人员名单.png'),fullPage:true});

  const order={id:'own',purchaseNo:'AIBJ-001',number:'AIBJ-001',sku:'自有跟单',orderSource:'aibj',status:'review',canManage:false,supplierName:'测试供应商',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',productionState:'normal',unit:'件'};
  await page.route('**/api/auth/me',route=>route.fulfill({json:{...admin,id:'follower',role:'follower',name:'同步跟单'}}));
  await page.route('**/api/orders?*',route=>route.fulfill({json:{items:[order],total:1,totalGroups:1,page:1,pageSize:20}}));
  await page.route('**/api/orders/summary',route=>route.fulfill({json:{metrics:{total:1,review:1},attention:[],supplierNames:[]}}));
  await page.route('**/api/orders/own',route=>route.fulfill({json:{...order,shipments:[],changes:[],attachments:[]}}));
  await page.goto('/orders');
  await expect(page.locator('.user-menu')).toContainText('跟单员');
  await expect(page.getByRole('link',{name:'供应商管理'})).toHaveCount(0);
  await page.getByRole('button',{name:'菜单',exact:true}).click();
  await expect(page.getByRole('menuitem',{name:'导出 Excel',exact:true})).toBeVisible();
  await expect(page.getByRole('menuitem',{name:'新建采购订单',exact:true})).toHaveCount(0);
  await expect(page.getByRole('menuitem',{name:'上传回填采购单号',exact:true})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByText('AIBJ-001',{exact:true}).first().click({button:'right'});
  await expect(page.getByRole('menuitem',{name:'下发订单',exact:true})).toHaveCount(0);
  await expect(page.getByRole('menuitem',{name:'定位采购订单',exact:true})).toHaveCount(0);
  await expect(page.getByRole('menuitem',{name:'核对来源资料',exact:true})).toHaveCount(0);
  await expect(page.getByRole('menuitem',{name:'合同附件与图片',exact:true})).toHaveCount(0);
  await expect(page.getByRole('menuitem',{name:'历史协商记录',exact:true})).toHaveCount(0);
  await page.screenshot({path:info.outputPath('跟单订单.png'),fullPage:true});
 });
}

test('分配供应商账号继续核对当前采购负责人',async({page})=>{
 let submitted:{buyerId:string}|null=null;
 await page.route('**/api/admin/supplier-accounts',async route=>{submitted=route.request().postDataJSON();await route.fulfill({json:{id:'created'}});});
 await page.goto('/suppliers');await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'分配供应商账号',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'分配供应商账号',exact:true});
 await dialog.getByLabel('使用人员姓名').fill('供应商文员');await dialog.getByLabel('登录账号').fill('supplier-login');
 await dialog.getByRole('combobox',{name:'所属供应商'}).click();await page.getByRole('option',{name:'测试供应商',exact:true}).click();
 await dialog.getByLabel('初始密码（6 至 128 位）').fill('Initial-pass-123');
 await dialog.getByRole('button',{name:'保存更改',exact:true}).click();
 await expect(dialog.getByRole('combobox',{name:'采购负责人',exact:true})).toBeFocused();expect(submitted).toBeNull();
 await dialog.getByRole('combobox',{name:'采购负责人',exact:true}).click();
 await expect(dialog.getByRole('option')).toHaveCount(1);
 await dialog.getByRole('option',{name:'同步采购',exact:true}).click();
 await dialog.getByRole('button',{name:'保存更改',exact:true}).click();
 await expect(dialog).toHaveCount(0);expect(submitted).toMatchObject({buyerId:'buyer'});
});
