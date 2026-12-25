import {test,expect} from './e2e-test';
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

test('供应商旧订单地址只进入本款下发批次列表',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:supplier}));
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));
 let query='';
 await page.route('**/api/dispatch-batches?**',route=>{query=new URL(route.request().url()).searchParams.get('order')??'';return route.fulfill({json:{items:[],total:0,page:1,pageSize:20}});});
 await page.goto('/orders/draft-order#order-details',{waitUntil:'domcontentloaded'});
 await expect(page).toHaveURL(/\/orders\?order=draft-order$/);
 await expect(page.getByLabel('本批实际发货数量（件）')).toHaveCount(0);
 await expect.poll(()=>query).toBe('draft-order');
});
