import {test,expect,type Page} from './e2e-test';
import type {Notice} from '../../web/notice-export';

const noticeId='notice-demo-paste';

async function createChatScreenshot(page:Page,reply:string){
 const encoded=await page.evaluate((supplierReply)=>{
  const canvas=document.createElement('canvas');
  canvas.width=560;canvas.height=320;
  const context=canvas.getContext('2d');
  if(!context)throw new Error('无法绘制演示聊天截图');
  context.fillStyle='#f2f5f3';context.fillRect(0,0,560,320);
  context.fillStyle='#145444';context.fillRect(0,0,560,58);
  context.fillStyle='#fff';context.font='600 19px sans-serif';
  context.fillText('演示聊天记录 · 合同变更确认',24,36);
  context.fillStyle='#66736f';context.font='14px sans-serif';
  context.fillText('仅供功能测试 · 模拟对话',24,84);
  context.fillStyle='#d5eee3';context.beginPath();context.roundRect(112,103,422,78,14);context.fill();
  context.fillStyle='#18332a';context.font='17px sans-serif';
  context.fillText('演示采购',128,130);context.font='18px sans-serif';
  context.fillText('XL-101 数量 28 件调整为 32 件，请确认。',128,159);
  context.fillStyle='#fff';context.beginPath();context.roundRect(24,201,400,78,14);context.fill();
  context.fillStyle='#476156';context.font='17px sans-serif';
  context.fillText('演示供应商',40,228);context.fillStyle='#18332a';context.font='18px sans-serif';
  context.fillText(supplierReply,40,257);
  return canvas.toDataURL('image/png').split(',')[1];
 },reply);
 return Buffer.from(encoded!,'base64');
}

for(const width of [1696,320])test.describe(`${width} 像素截图粘贴`,()=>{
 test.use({hasTouch:width===320});
test('采购提交前能核对粘贴和选取的图片，提交后能在变更行查看',async({page},info)=>{
 await page.setViewportSize({width,height:width===320?740:956});
 const pastedImage=await createChatScreenshot(page,'已核对，确认调整为 32 件。');
 const selectedImage=await createChatScreenshot(page,'聊天中再次确认，按 32 件执行。');
 const notice:Notice={
  id:noticeId,orderId:'order-demo',purchaseNo:'演示-变更-01',sku:'XL-101',supplier:'星禾饰品（演示）',
  issuedAt:'2026-12-21T01:00:00Z',notifiedAt:'2026-12-21T01:30:00Z',confirmedAt:null,
  confirmationMethod:null,confirmedBy:null,seconds:null,canManageConfirmation:true,
  changes:[{label:'演示 · 采购数量',before:'28',after:'32'}],
  evidence:[] as {id:string;fileName:string;contentType:string;uploadedAt:string;uploadedBy:string}[],
 };
 let submitted:any=null;
 let confirmationAttempts=0;
 await page.route('**/api/**',async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname;
  const send=(json:unknown)=>route.fulfill({json});
  if(request.method()==='POST'&&path===`/api/contract-notices/${noticeId}/proxy-confirm`){
   if(++confirmationAttempts===1)return route.fulfill({status:503,json:{message:'提交暂未完成，请重试'}});
   submitted=request.postDataJSON();
   notice.confirmedAt='2026-12-21T02:00:00Z';
   notice.confirmationMethod='buyer_proxy';
   notice.confirmedBy='林采购 · 演示';
   notice.evidence=(submitted.evidence as any[]).map((item,index)=>({id:`image-${index+1}`,fileName:item.fileName,contentType:item.contentType,uploadedAt:notice.confirmedAt!,uploadedBy:'林采购 · 演示'}));
   return send({ok:true});
  }
  if(path==='/api/auth/me')return send({id:'buyer',name:'林采购 · 演示',role:'buyer',supplierId:null,isBuyer:true});
  if(path==='/api/contract-notices')return send({items:[notice],total:1,pending:notice.confirmedAt?0:1,page:1,pageSize:10});
  if(path.startsWith(`/api/contract-notices/${noticeId}/evidence/`))return route.fulfill({status:200,contentType:'image/png',body:path.endsWith('image-2')?selectedImage:pastedImage});
  if(path==='/api/orders/notifications')return send({total:0,items:[]});
  return send({items:[],total:0,attention:[],metrics:{}});
 });

 await page.goto('/changes');
 const table=page.getByRole('table',{name:'合同变更记录'});
 const row=table.locator('tbody tr').first();
 await expect(row.locator('td[data-record-field="purchaseNo"]')).toHaveText(notice.purchaseNo);
 await expect(row.locator('td[data-record-field="confirmed"]')).toHaveText('待确认');
 if(width===320)await row.getByRole('button',{name:/打开.*的菜单/}).tap();
 else await row.locator('td[data-record-field="purchaseNo"]').click({button:'right'});
 await page.getByRole('menuitem',{name:'代供应商确认变更'}).click();
 const dialog=page.getByRole('dialog',{name:'代供应商确认变更'});
 const confirm=dialog.getByRole('button',{name:'代供应商确认变更'});
 const grid=dialog.getByRole('list',{name:'待提交聊天截图'});
 await expect(dialog.getByText(/按 Ctrl\+V 粘贴/)).toBeVisible();
 await expect(confirm).toBeDisabled();
 await dialog.evaluate((element,bytes)=>{
  const clipboard=new DataTransfer();
  clipboard.items.add(new File([new Uint8Array(bytes)],'聊天截图.png',{type:'image/png'}));
  element.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData:clipboard}));
 },[...pastedImage]);
 const chooser=page.waitForEvent('filechooser');
 await dialog.getByRole('button',{name:/选择聊天截图/}).click();
 await (await chooser).setFiles([
  {name:'选取截图.png',mimeType:'image/png',buffer:selectedImage},
  {name:'损坏的截图.png',mimeType:'image/png',buffer:Buffer.from('broken')},
 ]);
 await expect(dialog.getByText('无法读取此图片')).toBeVisible();
 await expect(confirm).toBeDisabled();
 await dialog.getByRole('button',{name:'移除 损坏的截图.png'}).click();
 await expect(grid.getByRole('img')).toHaveCount(2);
 await expect.poll(()=>grid.getByRole('img').evaluateAll(images=>images.every(image=>image instanceof HTMLImageElement&&image.complete&&image.naturalWidth>0))).toBe(true);
 await expect(dialog.getByText('2 / 10 张')).toBeVisible();
 await expect(confirm).toBeEnabled();
 await expect(confirm).toBeInViewport({ratio:1});
 expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
 await page.screenshot({path:info.outputPath(`chat-evidence-review-${width}.png`)});

 const pastedPreview=grid.getByRole('button',{name:'查看 粘贴截图-1.png'});
 await pastedPreview.click();
 const viewer=page.getByRole('dialog',{name:'粘贴截图-1.png',exact:true});
 await expect(viewer.getByRole('img')).toBeInViewport();
 await viewer.getByRole('button',{name:'下一张图片'}).click();
 await expect(page.getByRole('dialog',{name:'选取截图.png',exact:true}).getByRole('img')).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(viewer).toHaveCount(0);
 await expect(pastedPreview).toBeFocused();
 await expect(dialog).toBeVisible();

 await confirm.click();
 await expect(dialog.getByRole('alert')).toBeVisible();
 await expect(grid.getByRole('img')).toHaveCount(2);
 await confirm.click();
 const evidence=row.locator('td[data-record-field="evidence"]');
 await expect(evidence.getByRole('img')).toHaveCount(2);
 await evidence.scrollIntoViewIfNeeded();
 await expect.poll(()=>evidence.getByRole('img').evaluateAll(images=>images.every(image=>image instanceof HTMLImageElement&&image.complete&&image.naturalWidth>0))).toBe(true);
 await evidence.getByRole('button',{name:'查看全部 2 张聊天截图'}).click();
 await expect(page.getByRole('dialog',{name:'粘贴截图-1.png',exact:true}).getByRole('img')).toBeVisible();
 await page.keyboard.press('Escape');
 expect(submitted.evidence.map((image:{fileName:string})=>image.fileName)).toEqual(['粘贴截图-1.png','选取截图.png']);
 await page.screenshot({path:info.outputPath(`chat-evidence-${width}.png`)});
 });
});
