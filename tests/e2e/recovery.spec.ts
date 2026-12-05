import {test,expect} from '@playwright/test';import {writeFile,readFile} from 'node:fs/promises';import {randomUUID} from 'node:crypto';import {loadConfig} from '../../server/config.js';import {Database} from '../../server/db.js';import {demoEvent} from '../../scripts/demo-event.js';import {receiveEvent,digest} from '../../server/integration.js';
import {removeBrowserFixture} from './cleanup.js';
import {createBrowserSupplier} from './supplier-account.js';
let fixtureId:string;let account:Awaited<ReturnType<typeof createBrowserSupplier>>;test.afterAll(async()=>{if(fixtureId)await removeBrowserFixture(fixtureId);await account?.cleanup();});
test('匿名开发页面不能读取本地运行资料',async({request})=>{
 await writeFile('.local/anonymous-check.txt','harmless-static-access-marker');
 const workspace=process.cwd().replaceAll('\\','/');
 for(const path of ['/.local/anonymous-check.txt','/.LOCAL/anonymous-check.txt','/%2elocal/anonymous-check.txt',`/@fs/${workspace}/.local/anonymous-check.txt`]){const r=await request.get(path);expect(r.status()).toBe(403);expect(await r.text()).not.toContain('harmless-static-access-marker');}
});
test('发齐后响应丢失，刷新会核实原批次并阻止重复登记',async({page})=>{
 const config=loadConfig();if(config.env!=='development'||config.dataScope!=='隔离测试')throw new Error('仅本地隔离验收');const db=new Database(config.databaseUrl);let id:string;
 try{const e=demoEvent(1),suffix=randomUUID();e.事件编号='recovery-event-'+suffix;e.合同永久编号='recovery-contract-'+suffix;e.合同快照.合同永久编号=e.合同永久编号;e.合同快照.明细永久编号=e.合同永久编号+'-line';e.内容摘要=digest(e.合同快照);await receiveEvent(db,e,config);id=(await db.query('SELECT id FROM orders WHERE source_id=$1',[e.合同永久编号])).rows[0].id;await db.query("UPDATE orders SET status='published' WHERE id=$1",[id]);}finally{await db.close();}
 fixtureId=id;account=await createBrowserSupplier();await page.goto('/');await page.getByRole('textbox',{name:'公司分配的账号'}).fill(account.username);await page.getByLabel('密码',{exact:true}).fill(account.password);await page.getByRole('button',{name:'登录系统',exact:true}).click();await expect(page.getByRole('button',{name:'退出登录'})).toBeVisible();await page.goto('/orders/'+id);
 fixtureId=id;await page.route('**/api/orders/*/shipments',async route=>{await route.fetch();await route.abort('failed');});await page.getByLabel('本批实际发货数量（件）').fill('120');await page.getByRole('button',{name:'下一步，核对发货'}).click();await page.getByRole('button',{name:'确认以上内容，正式发货'}).click();await expect(page.getByRole('alert')).toBeVisible();await page.unroute('**/api/orders/*/shipments');await page.reload();await expect(page.getByText('上次发货已确认，未重复登记。',{exact:true})).toBeVisible();await expect(page.getByText('第1批',{exact:true})).toBeVisible();await expect(page.getByText('第2批',{exact:true})).toHaveCount(0);
});
