import {test,expect} from '@playwright/test';
const admin={id:'admin',name:'测试管理员',username:'admin',role:'superadmin',supplierId:null,mustChangePassword:false,avatarUrl:null};
const supplier={id:'supplier',name:'测试文员',username:'supplier',role:'supplier',supplierId:'supplier-company',mustChangePassword:false,avatarUrl:null};

test('权限拒绝立即隐藏上次成功内容且不自动循环请求',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:admin}));
 let calls=0,deny=false;
 await page.route('**/api/suppliers',route=>{calls++;return deny?route.fulfill({status:403,json:{message:'当前权限已撤销',requestId:'denied-resource-test'}}):route.fulfill({json:[{id:'s',name:'先前可读供应商',buyer_id:'b',buyer_name:'采购员',active:true,contact_name:'',phone:''}]});});
 await page.route('**/api/admin/users',route=>route.fulfill({json:[]}));
 await page.goto('/suppliers',{waitUntil:'domcontentloaded'});await expect(page.getByRole('heading',{name:'先前可读供应商'})).toBeVisible();
 // A failed mutation emits access-denied, invalidating all stored resource snapshots.
 deny=true;
 await page.getByRole('link',{name:'内部人员权限',exact:true}).click();
 await expect(page.getByRole('heading',{name:'内部人员权限',exact:true})).toBeVisible();
 await page.getByRole('link',{name:'供应商管理',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('当前权限已撤销');
 await expect(page.getByRole('heading',{name:'先前可读供应商'})).toHaveCount(0);
 const count=calls;
 await page.getByRole('button',{name:'帮助',exact:true}).click();
 expect(calls).toBe(count);
});

test('恢复登录遇到不同供应商身份不得解锁原页面',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:supplier}));
 await page.route('**/api/orders/draft-order',route=>route.fulfill({json:{id:'draft-order',number:'PO-1',supplierName:'甲',buyerName:'采购员',sku:'SKU',material:'银',style:'',specification:'',quality:'',requirements:'',unit:'件',dueDate:'2099-01-01',notes:'',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',status:'published',productionState:'normal',updatedAt:'2026-11-26T00:00:00Z',shipments:[],changes:[],draft:null}}));
 await page.route('**/api/orders/draft-order/draft',route=>route.fulfill({status:401,json:{message:'登录过期'}}));
 await page.route('**/api/auth/login',route=>route.fulfill({json:{...supplier,supplierId:'different-company'}}));
 await page.goto('/orders/draft-order',{waitUntil:'domcontentloaded'});await page.getByLabel('本批实际发货数量（件）').fill('2');
 await page.getByRole('button',{name:'仅保存草稿'}).click();
 const dialog=page.getByRole('dialog',{name:'登录已过期 · 原地恢复'});
 await dialog.getByLabel('密码').fill('Initial-password-123');await dialog.getByRole('button',{name:'重新登录并恢复页面'}).click();
 await expect(dialog).toBeVisible();await expect(dialog).toContainText('登录身份与原页面不一致');
 await expect(page.getByLabel('本批实际发货数量（件）')).toHaveValue('2');
});
