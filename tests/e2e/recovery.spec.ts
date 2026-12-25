import {test,expect} from './e2e-test';
import {writeFile} from 'node:fs/promises';

test('匿名开发页面不能读取本地运行资料',async({request})=>{
 await writeFile('.local/anonymous-check.txt','harmless-static-access-marker');
 for(const path of ['/.local/anonymous-check.txt','/.LOCAL/anonymous-check.txt','/%2elocal/anonymous-check.txt','/@fs/D:/供应商管理/.local/anonymous-check.txt']){const response=await request.get(path);expect(response.status()).toBe(403);expect(await response.text()).not.toContain('harmless-static-access-marker');}
});

test('供应商旧订单地址回到本款批次列表',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:{id:'supplier',name:'测试文员',role:'supplier',supplierId:'supplier-1'}}));
 await page.route('**/api/orders/notifications',route=>route.fulfill({json:{total:0,items:[]}}));
 await page.route('**/api/dispatch-batches?**',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:20}}));
 await page.goto('/orders/old-order');
 await expect(page).toHaveURL(/\/orders\?order=old-order$/);
 await expect(page.getByRole('textbox',{name:'本批实际发货数量（件）'})).toHaveCount(0);
 await expect(page.getByRole('heading',{name:'订单详情'})).toHaveCount(0);
});
