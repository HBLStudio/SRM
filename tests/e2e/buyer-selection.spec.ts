import {test,expect} from './e2e-test';

const admin={id:'super',name:'测试超管',role:'superadmin',supplierId:null,mustChangePassword:false,avatarUrl:null};
const buyer={id:'buyer',name:'已添加采购',avatarUrl:'https://avatar.example/buyer.svg'};
const supplier={id:'supplier',name:'测试供应商',buyer_id:'buyer',buyer_name:buyer.name,active:true};
const portrait='<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><rect width="72" height="72" fill="#17684d"/><circle cx="36" cy="28" r="12" fill="white"/><path d="M14 68c0-24 44-24 44 0" fill="white"/></svg>';

test.beforeEach(async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:admin}));
 await page.route('**/api/suppliers',route=>route.fulfill({json:[supplier]}));
 await page.route('**/api/admin/users',route=>route.fulfill({json:[]}));
 await page.route('**/api/admin/buyers',route=>route.fulfill({json:[buyer,{id:'other',name:'其他采购',avatarUrl:null}]}));
 await page.route('https://avatar.example/**',route=>route.fulfill({contentType:'image/svg+xml',body:portrait}));
});

for(const entry of ['建立供应商档案','交接负责人','分配供应商账号']){
 test(`${entry}的采购员候选与选中结果均显示飞书头像`,async({page})=>{
  await page.goto('/suppliers');
  if(entry==='交接负责人'){
   await page.getByRole('heading',{name:supplier.name,exact:true}).click({button:'right'});
   await page.getByRole('menuitem',{name:'交接负责人',exact:true}).click();
  }else{
   await page.getByRole('button',{name:'菜单',exact:true}).click();
   await page.getByRole('menuitem',{name:entry,exact:true}).click();
  }
  const dialog=page.getByRole('dialog');
  if(entry==='分配供应商账号'){
   const suppliers=dialog.getByRole('combobox',{name:'所属供应商'});
   await suppliers.click();await expect(dialog.getByRole('option')).toHaveCount(1);
   await expect(dialog.getByRole('option').locator('.avatar')).toHaveCount(0);
   await dialog.getByRole('option',{name:supplier.name,exact:true}).click();
   await expect(suppliers.locator('.avatar')).toHaveCount(0);
  }
  const select=dialog.getByRole('combobox',{name:'采购负责人',exact:true});
  await expect(select).toHaveAttribute('aria-disabled','false');await select.click();
  const option=dialog.getByRole('option',{name:buyer.name,exact:true});
  await expect(option.getByRole('img',{name:`${buyer.name}的头像`})).toHaveJSProperty('naturalWidth',72);
  await page.screenshot({path:`.local/screenshots/buyer-avatar-${entry}.png`,fullPage:true});
  await option.click();
  await expect(select.getByRole('img',{name:`${buyer.name}的头像`})).toHaveJSProperty('naturalWidth',72);
  await expect(select).toContainText(buyer.name);
 });
}

for(const state of ['未提供头像','头像加载失败']){
 test(`采购员${state}时，候选和选中结果使用姓名占位`,async({page})=>{
  await page.route('**/api/admin/buyers',route=>route.fulfill({json:[{...buyer,avatarUrl:state==='未提供头像'?null:buyer.avatarUrl}]}));
  if(state==='头像加载失败')await page.route('https://avatar.example/**',route=>route.abort());
  await page.goto('/suppliers');await page.getByRole('button',{name:'菜单',exact:true}).click();
  await page.getByRole('menuitem',{name:'建立供应商档案',exact:true}).click();
  const select=page.getByRole('combobox',{name:'采购负责人',exact:true});await select.click();
  const option=page.getByRole('option',{name:buyer.name,exact:true});
  await expect(option.locator('.avatar')).toHaveAttribute('aria-label',`${buyer.name}的姓名占位`);
  await expect(option.getByRole('img')).toHaveCount(0);await option.click();
  await expect(select.locator('.avatar')).toHaveAttribute('aria-label',`${buyer.name}的姓名占位`);
  await expect(select.getByRole('img')).toHaveCount(0);
 });
}

test('采购员头像和长姓名在手机及办公屏幕可见，键盘选择仍可用',async({page})=>{
 const name='采购负责人长姓名完整显示检查';
 await page.route('**/api/admin/buyers',route=>route.fulfill({json:[{...buyer,name}]}));
 for(const width of [375,1440]){
  await page.setViewportSize({width,height:900});await page.goto('/suppliers');
  await page.getByRole('button',{name:'菜单',exact:true}).click();
  await page.getByRole('menuitem',{name:'建立供应商档案',exact:true}).click();
  const dialog=page.getByRole('dialog'),select=dialog.getByRole('combobox',{name:'采购负责人',exact:true});
  await expect(select).toHaveAttribute('aria-disabled','false');await select.focus();await page.keyboard.press('Home');
  const option=dialog.getByRole('option',{name,exact:true});
  await expect(option.getByRole('img')).toHaveJSProperty('naturalWidth',72);
  expect(await option.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
  await page.keyboard.press('Enter');await expect(select).toBeFocused();await expect(select).toContainText(name);
  await expect(select.getByRole('img')).toHaveJSProperty('naturalWidth',72);
  expect(await select.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
  expect(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
  await page.screenshot({path:`.local/screenshots/buyer-avatar-selected-${width}.png`,fullPage:true});
 }
});

test('原负责人无效时分配账号可选择已添加采购员，保存时明确指定且不自动选择',async({page})=>{
 const legacy={...supplier,buyer_id:'legacy-demo',buyer_name:'林采购'};
 let saved:any=null;
 await page.route('**/api/suppliers',route=>route.fulfill({json:[legacy]}));
 await page.route('**/api/admin/supplier-accounts',route=>{saved=route.request().postDataJSON();return route.fulfill({json:{id:'created'}});});
 await page.goto('/suppliers');await page.getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'分配供应商账号',exact:true}).click();
 const dialog=page.getByRole('dialog');
 await dialog.getByLabel('使用人员姓名').fill('文员');await dialog.getByLabel('登录账号').fill('supplier-login');
 await dialog.getByRole('combobox',{name:'所属供应商'}).click();await dialog.getByRole('option',{name:supplier.name,exact:true}).click();
 const select=dialog.getByRole('combobox',{name:'采购负责人',exact:true});
 await expect(select).toHaveAttribute('aria-disabled','false');await expect(select).toHaveAttribute('data-value','');
 await expect(dialog.getByText('原采购负责人已不在有效采购员名单中，请重新指定；保存账号时一并更新该供应商的采购负责人。',{exact:true})).toBeVisible();
 await select.click();await expect(dialog.getByRole('option')).toHaveCount(2);
 await expect(dialog.getByRole('option',{name:'林采购',exact:true})).toHaveCount(0);
 await dialog.getByRole('option',{name:buyer.name,exact:true}).click();
 const initialPassword=dialog.getByLabel('初始密码（6 至 128 位）');
 await expect(initialPassword).toHaveAttribute('minlength','6');
 await expect(initialPassword).toHaveAttribute('maxlength','128');
 await initialPassword.fill('Initial-pass-123');
 await page.screenshot({path:'.local/screenshots/buyer-reassignment.png',fullPage:true});
 await dialog.getByRole('button',{name:'保存更改',exact:true}).click();await expect(dialog).toHaveCount(0);
 expect(saved.buyerId).toBe(buyer.id);expect(saved.supplierId).toBe(supplier.id);
});
