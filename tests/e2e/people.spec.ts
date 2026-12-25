import {test,expect} from './e2e-test';

const employee={id:'internal-person',name:'测试采购',username:'internal-login',role:'superadmin',supplierId:null,mustChangePassword:false,avatarUrl:'https://avatar.example/portrait.png'};
const portrait='<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><rect width="72" height="72" fill="#17684d"/><circle cx="36" cy="28" r="12" fill="#fff"/><path d="M14 68c0-24 44-24 44 0" fill="#fff"/></svg>';

test.beforeEach(async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:employee}));
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));
 await page.route('https://avatar.example/**',route=>route.fulfill({contentType:'image/svg+xml',body:portrait}));
 await page.route('**/api/suppliers',route=>route.fulfill({json:[{id:'supplier',name:'测试供应商',buyer_name:'原负责人',contact_name:'文员',active:true}]}));
 await page.route('**/api/admin/users',route=>route.fulfill({json:[{id:'demo',display_name:'林采购',role:'buyer',active:true}]}));
});

test('交接负责人选择已授权飞书人员并显示当前用户头像',async({page},info)=>{
 await page.route('**/api/admin/buyers',route=>route.fulfill({json:[{id:'real-buyer',name:'公司真实采购',avatarUrl:null}]}));
 await page.goto('/suppliers');
 const avatar=page.getByRole('img',{name:'测试采购的头像'});
 await expect(avatar).toBeVisible();await expect(avatar).toHaveJSProperty('naturalWidth',72);
 await page.locator('.supplier-table tbody tr').first().getByRole('cell').first().click({button:'right'});
 await page.getByRole('menuitem',{name:'交接负责人',exact:true}).click();
 const select=page.getByRole('combobox',{name:'采购负责人',exact:true});
 await select.click();await expect(page.getByRole('option')).toHaveCount(1);await expect(page.getByRole('option')).toHaveAccessibleName('公司真实采购');
 await page.keyboard.press('Enter');await expect(select).toContainText('公司真实采购');
 const dialog=page.getByRole('dialog',{name:'交接采购负责人'});
 await expect(dialog.getByText('测试供应商',{exact:true})).toBeVisible();
 await expect(dialog.getByText('原采购负责人：原负责人')).toBeVisible();
 await expect(dialog.getByRole('button',{name:'确认交接'})).toBeVisible();
 await page.screenshot({path:info.outputPath('people-handover.png')});
 await page.setViewportSize({width:320,height:720});
 await expect(dialog.getByRole('button',{name:'确认交接'})).toBeInViewport({ratio:1});
 await page.screenshot({path:info.outputPath('people-handover-320.png')});
});

test('没有已授权采购人员时引导配置内部角色，不显示演示人员',async({page})=>{
 await page.route('**/api/admin/buyers',route=>route.fulfill({json:[]}));
 await page.goto('/suppliers');
 await page.locator('.supplier-table tbody tr').first().getByRole('cell').first().click({button:'right'});
 await page.getByRole('menuitem',{name:'交接负责人',exact:true}).click();
 await expect(page.getByRole('combobox',{name:'采购负责人',exact:true})).toHaveAttribute('aria-disabled','true');
 await expect(page.getByText('暂无可选采购负责人')).toBeVisible();
 await expect(page.getByRole('link',{name:'查看同步名单'})).toBeVisible();
 await expect(page.getByRole('option',{name:'林采购',exact:true})).toHaveCount(0);
});

test('建立供应商时未选采购负责人会阻止保存并聚焦负责人字段',async({page})=>{
 let submitted=false;
 await page.route('**/api/suppliers',async route=>{
  if(route.request().method()==='POST'){submitted=true;await route.fulfill({status:201,json:{id:'new-supplier'}});return;}
  await route.fallback();
 });
 await page.route('**/api/admin/buyers',route=>route.fulfill({json:[{id:'real-buyer',name:'公司真实采购',avatarUrl:null}]}));
 await page.goto('/suppliers');
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'建立供应商档案'}).click();
 await page.getByLabel('供应商名称').fill('新供应商');
 await page.getByLabel('尚达 PCM 供应商永久编号').fill('supplier-source-01');
 await page.getByRole('button',{name:'保存更改',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('请先选择必填项');
 await expect(page.getByRole('combobox',{name:'采购负责人'})).toBeFocused();
 expect(submitted).toBe(false);
});

test('头像加载失败或飞书未提供头像时显示姓名占位',async({page})=>{
 await page.route('https://avatar.example/**',route=>route.abort());
 await page.goto('/suppliers');
 await expect(page.locator('.user-menu .avatar')).toHaveText('采购');
 await expect(page.getByRole('img',{name:'测试采购的头像'})).toHaveCount(0);
 await page.route('**/api/auth/me',route=>route.fulfill({json:{...employee,avatarUrl:null}}));
 await page.reload();await expect(page.locator('.user-menu .avatar')).toHaveText('采购');
});

test('通讯录读取失败显示重试，不展示本地账号作为候选',async({page})=>{
 await page.route('**/api/admin/buyers',route=>route.fulfill({status:503,json:{message:'暂时无法读取飞书通讯录，请稍后重试'}}));
 await page.goto('/suppliers');
 await page.locator('.supplier-table tbody tr').first().getByRole('cell').first().click({button:'right'});
 await page.getByRole('menuitem',{name:'交接负责人',exact:true}).click();
 await expect(page.getByText('暂时无法读取飞书通讯录，请稍后重试',{exact:true})).toBeVisible();
 await expect(page.getByRole('combobox',{name:'采购负责人',exact:true})).toHaveAttribute('aria-disabled','true');
 await page.route('**/api/admin/buyers',route=>route.fulfill({json:[{id:'real-buyer',name:'公司真实采购',avatarUrl:null}]}));
 await page.getByRole('button',{name:'重新读取负责人'}).click();
 await expect(page.getByRole('combobox',{name:'采购负责人',exact:true})).toBeEnabled();
});
