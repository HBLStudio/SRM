import {test,expect} from './e2e-test';
import {readFile} from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import {loadConfig} from '../../server/config.js';
import {Database} from '../../server/db.js';
import {sha} from '../../server/auth.js';
import {demoEvent} from '../../scripts/demo-event.js';
import {digest,receiveEvent} from '../../server/integration.js';
import {removeBrowserFixture} from './cleanup.js';
import {createBrowserSupplier} from './supplier-account.js';

let id:string;
let accounts:any[];
let supplierAccount:Awaited<ReturnType<typeof createBrowserSupplier>>;
test.afterAll(async()=>{if(id)await removeBrowserFixture(id);await supplierAccount?.cleanup();});

test.beforeAll(async()=>{
 accounts=JSON.parse(await readFile('.local/demo-accounts.json','utf8'));
 supplierAccount=await createBrowserSupplier();
 const config=loadConfig();
 if(config.env==='production'||config.dataScope!=='隔离测试')throw new Error('禁止对正式资料执行浏览器测试');
 const db=new Database(config.databaseUrl);
 try{
  const event=demoEvent(1),suffix=randomUUID();
  event.事件编号='browser-event-'+suffix;event.合同永久编号='browser-contract-'+suffix;event.合同快照.合同永久编号=event.合同永久编号;event.合同快照.明细永久编号=event.合同永久编号+'-line';event.合同快照.合同显示编号='浏览器验收-'+suffix.slice(0,6);event.合同快照.SKU='验收产品-'+suffix.slice(0,6);event.内容摘要=digest(event.合同快照);
  await receiveEvent(db,event,config);id=(await db.query('SELECT id FROM orders WHERE source_id=$1',[event.合同永久编号])).rows[0].id;
 }finally{await db.close();}
});

async function login(page:any,username:string){
 const account=username==='demo-supplier'?{...supplierAccount,role:'supplier'}:accounts.find(a=>a.username===username);if(!account)throw new Error('本地演示身份不存在');
 if(account.role==='supplier'){
  await page.goto('/');await page.getByRole('textbox',{name:'公司分配的账号'}).fill(account.username);await page.getByLabel('密码',{exact:true}).fill(account.password);await page.getByRole('button',{name:'登录系统',exact:true}).click();
 }else{
  const config=loadConfig(),db=new Database(config.databaseUrl),token=randomBytes(32).toString('hex');
  try{
   const user=(await db.query('SELECT id FROM app_users WHERE username=$1 AND active',[username])).rows[0];if(!user)throw new Error('本地演示身份不存在');
   await db.query("INSERT INTO sessions(token_hash,user_id,auth_method,expires_at) VALUES($1,$2,'feishu',now()+($3 * interval '1 hour'))",[sha(token),user.id,config.sessionHours]);
  }finally{await db.close();}
  await page.context().addCookies([{name:'session',value:token,url:process.env.E2E_BASE_URL??'http://127.0.0.1:4327',httpOnly:true,sameSite:'Lax'}]);await page.goto('/');
 }
 await expect(page.getByRole('button',{name:'退出登录',exact:true})).toBeVisible({timeout:20000});
}

test('采购发布、手机分批发货与订单交付数量核对',async({page,browser})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await login(page,'demo-buyer');await page.goto('/orders/'+id);await page.locator('.purchase-no-field input').fill('PO-WF-'+id.slice(0,8));await page.getByRole('button',{name:'核对并发布'}).click();await expect(page.getByRole('link',{name:'查看本单合同变更'})).toBeVisible();
 await expect(page.getByRole('button',{name:'申请取消明细'})).toHaveCount(0);
 const context=await browser.newContext({viewport:{width:390,height:844}}),supplier=await context.newPage();supplier.on('pageerror',error=>errors.push(error.message));
 await login(supplier,'demo-supplier');await supplier.goto('/shipment-workbench');
 const shipDate=supplier.getByRole('textbox',{name:'第 1 行发货日期',exact:true});
 const calendarButton=supplier.getByRole('button',{name:'选择第 1 行发货日期'});
 await calendarButton.click();
 const calendar=supplier.getByRole('dialog',{name:'选择第 1 行发货日期'});
 const initialDate=await shipDate.inputValue();
 await expect(calendar.locator(`[data-date="${initialDate}"]`)).toBeFocused();
 const yesterday=await supplier.evaluate(value=>{const date=new Date(`${value}T12:00:00`);date.setDate(date.getDate()-1);return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;},initialDate);
 await supplier.keyboard.press('ArrowLeft');
 await expect(calendar.locator(`[data-date="${yesterday}"]`)).toBeFocused();
 await supplier.keyboard.press('Escape');
 await expect(calendar).toHaveCount(0);await expect(calendarButton).toBeFocused();
 await calendarButton.click();
 const tomorrow=await supplier.evaluate(value=>{const date=new Date(`${value}T12:00:00`);date.setDate(date.getDate()+1);return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;},initialDate);
 await expect(calendar.locator(`[data-date="${tomorrow}"]`)).toHaveAttribute('aria-disabled','true');
 await supplier.keyboard.press('Escape');
 await supplier.getByRole('button',{name:'第 1 行选择采购单号与 SKU'}).click();
 const picker=supplier.getByRole('dialog',{name:'选择采购单号与 SKU'});
 const purchaseNo='PO-WF-'+id.slice(0,8);
 await picker.getByRole('searchbox',{name:'搜索采购单号、SKU、供应商'}).fill(purchaseNo);
 await picker.getByRole('button',{name:new RegExp(purchaseNo)}).click();
 await picker.getByRole('checkbox',{name:/选择 验收产品-/}).check();
 await picker.getByRole('button',{name:'确认选择'}).click();
 const quantity=supplier.getByLabel('第 1 行本单出货数量');
 await expect(quantity).toHaveValue('120');await quantity.fill('20');
 await supplier.getByRole('textbox',{name:'第 1 行预计下次发货日期'}).fill(initialDate);
 await expect(supplier.getByText(/草稿已同步/)).toBeVisible();
 await supplier.getByRole('button',{name:'核对发货明细'}).click();
 const shipmentDialog=supplier.getByRole('dialog',{name:'核对发货明细'});
 const returnToEdit=supplier.getByRole('button',{name:'返回修改'});
 await expect(returnToEdit).toBeFocused();
 await supplier.keyboard.press('Enter');
 await expect(shipmentDialog).toHaveCount(0);
 await expect(quantity).toHaveValue('20');
 await supplier.getByRole('button',{name:'核对发货明细'}).click();
 await expect(returnToEdit).toBeFocused();
 await shipmentDialog.getByRole('button',{name:'确认发货',exact:true}).click();
 await supplier.getByRole('button',{name:'前往发货记录'}).click();
 await expect(supplier.locator('td[data-record-field="orderNumber"]').filter({hasText:purchaseNo})).toBeVisible();
 await page.reload();await expect(page.locator('.order-execution-summary').getByText('20 件',{exact:true})).toBeVisible();expect(errors).toEqual([]);await supplier.screenshot({path:'.local/screenshots/supplier-mobile.png',fullPage:true});await context.close();
});

test('桌面和窄屏布局不横向溢出，键盘可操作',async({page})=>{
 await login(page,'demo-buyer');
 for(const width of [320,768,1024,1440]){
  await page.setViewportSize({width,height:1000});
  await page.goto('/orders');
  await expect(page.getByRole('table',{name:'采购订单明细表格'})).toBeVisible({timeout:20000});
  if(width>=1024)await expect(page.getByRole('link',{name:'采购订单'})).toBeVisible();
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>document.body.clientWidth);
  expect(overflow,`视口${width}横向溢出`).toBe(false);
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toBeVisible();
  if(width===1440){await page.evaluate(()=>document.activeElement instanceof HTMLElement&&document.activeElement.blur());await page.screenshot({path:'.local/screenshots/internal-desktop.png',fullPage:true});}
 }
});

test('SRM规范：订单列表精简层级并可收起导航',async({page})=>{
 await login(page,'demo-buyer');
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/orders');
 await expect.poll(()=>page.locator('.topbar').evaluate(el=>Math.round(el.getBoundingClientRect().height))).toBe(56);
 await expect.poll(()=>page.locator('.sidebar').evaluate(el=>Math.round(el.getBoundingClientRect().width))).toBe(192);
 await expect(page.locator('.page-head .eyebrow')).toHaveCount(0);
 await expect(page.locator('.stats')).toHaveCount(0);
 await expect(page.locator('.page-head')).toHaveCount(0);
 await page.getByRole('button',{name:'收起侧栏'}).click();
 await expect.poll(()=>page.locator('.sidebar').evaluate(el=>Math.round(el.getBoundingClientRect().width))).toBe(72);
 await page.getByRole('button',{name:'展开侧栏'}).click();
 await expect.poll(()=>page.locator('.sidebar').evaluate(el=>Math.round(el.getBoundingClientRect().width))).toBe(192);
 await expect(page.locator('.topbar').getByRole('searchbox')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'通知中心'})).toBeVisible();
 await page.getByRole('button',{name:'通知中心'}).click();
 const notice=page.getByRole('region',{name:'通知中心'});
 await expect(notice.getByRole('link',{name:'查看需关注订单'})).toBeVisible();
 await expect(notice.getByRole('status').or(notice.getByRole('list',{name:'待办订单'})).filter({hasNotText:'正在读取通知'})).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(page.getByRole('searchbox',{name:'搜索订单',exact:true})).toBeVisible();
});

test('公司人员登录走飞书，供应商登录走公司分配账号',async({page})=>{
 await page.goto('/');
 await expect(page.getByRole('textbox',{name:'公司分配的账号'})).toBeVisible();
 await page.getByRole('button',{name:/公司员工/}).click();
 await expect(page.getByRole('link',{name:'使用飞书账号登录'})).toBeVisible();
 await expect(page.getByRole('textbox')).toHaveCount(0);
 await page.getByRole('button',{name:/^供应商/}).click();
 await expect(page.getByRole('textbox',{name:'公司分配的账号'})).toBeVisible();
 await login(page,'demo-supplier');
 await expect(page).toHaveURL(/\/orders$/);
 await expect(page.locator('.topbar').getByRole('searchbox')).toHaveCount(0);
 await expect(page.getByRole('searchbox',{name:'搜索采购订单',exact:true})).toBeVisible();
});

test('超级管理员从实际飞书通讯录查看人员与角色',async({page})=>{
 const config=loadConfig(),db=new Database(config.databaseUrl),token=randomBytes(32).toString('hex');
 try{
  const user=(await db.query("SELECT id FROM app_users WHERE role='superadmin' AND active")).rows[0];if(!user)throw new Error('超级管理员尚未初始化');
  await db.query("INSERT INTO sessions(token_hash,user_id,auth_method,expires_at) VALUES($1,$2,'feishu',now()+($3 * interval '1 hour'))",[sha(token),user.id,config.sessionHours]);
 }finally{await db.close();}
 await page.context().addCookies([{name:'session',value:token,url:process.env.E2E_BASE_URL??'http://127.0.0.1:4327',httpOnly:true,sameSite:'Lax'}]);
 await page.goto('/accounts');
 const buyers=page.getByRole('region',{name:'采购员名单',exact:true});
 await expect(buyers).toBeVisible({timeout:20000});
 await expect(buyers.getByRole('heading',{name:'林采购',exact:true})).toHaveCount(0);
 await page.getByRole('region',{name:'公司管理员权限',exact:true}).getByRole('button',{name:'菜单',exact:true}).click();
 await page.getByRole('menuitem',{name:'配置系统管理员',exact:true}).click();
 const directory=page.getByRole('dialog',{name:'配置系统管理员',exact:true});
 await expect(directory.getByRole('radio',{name:'选择黄彬琳',exact:true})).toBeVisible({timeout:30000});
 await expect(directory.getByRole('radio',{name:'选择黄彬琳',exact:true})).toBeDisabled();
 await expect(directory.getByText('超级管理员',{exact:true})).toBeVisible();
 await directory.getByRole('button',{name:'关闭弹窗'}).click();
 const avatar=page.getByRole('img',{name:'黄彬琳的头像',exact:true}).first();
 await expect(avatar).toBeVisible();await expect.poll(()=>avatar.evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBeGreaterThan(0);
 await page.goto('/suppliers');
 await page.locator('.supplier-table tbody tr').first().getByRole('cell').first().click({button:'right'});
 await page.getByRole('menuitem',{name:'交接负责人',exact:true}).click();
 await expect(page.getByRole('combobox',{name:'采购负责人',exact:true})).toBeVisible();
 await expect(page.getByRole('option',{name:'林采购',exact:true})).toHaveCount(0);
 await page.screenshot({path:'.local/screenshots/real-people-avatar.png',fullPage:false});
});
