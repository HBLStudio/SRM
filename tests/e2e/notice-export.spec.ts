import ExcelJS from 'exceljs';
import {test,expect,type Page} from './e2e-test';

async function notices(page:Page,count:number,supplier=true){
 const data=Array.from({length:count},(_,index)=>({id:`change-${index}`,orderId:`order-${index}`,purchaseNo:'0012',sku:`SKU-${index}`,supplier:'样例一厂',issuedAt:'2026-12-15T01:02:03Z',confirmedAt:null,notifiedAt:null,canManageConfirmation:!supplier,seconds:null,changes:[{label:'数量',before:'5',after:'0'},{label:'备注',before:'样例',after:''}]}));
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  const send=(json:unknown)=>route.fulfill({json});
  if(url.pathname==='/api/auth/me')return send({id:'viewer',name:'核对人员',role:supplier?'supplier':'buyer',supplierId:supplier?'sample':null});
  if(url.pathname==='/api/dispatch-batches/batch')return send({orders:[{id:'order-1',purchaseNo:'0012'}]});
  if(url.pathname==='/api/contract-notices'){
   const current=Number(url.searchParams.get('page')),size=Number(url.searchParams.get('pageSize'));
   if(count===201&&size===200)expect(['q','sort','status'].map(key=>url.searchParams.get(key))).toEqual(['0012','issued_asc','待确认']);
   return send({items:data.slice((current-1)*size,current*size),total:count,pending:count,page:current,pageSize:size});
  }
  return send({items:[],total:0,attention:[],metrics:{}});
 });
}

async function openExport(page:Page){
 await page.getByRole('button',{name:'菜单',exact:true}).click();
 await expect(page.getByRole('menuitem',{name:/刷新列表/})).toHaveCount(0);
 await page.getByRole('menuitem',{name:/导出 Excel/}).click();
 return page.getByRole('dialog',{name:'导出变更记录'});
}

async function downloadSheet(page:Page,empty=false){
 const download=page.waitForEvent('download',{timeout:15000});
 await page.getByRole('button',{name:empty?'仅导出表头':'确认导出 Excel'}).click();
 const file=await download;
 expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
 const book=new ExcelJS.Workbook();
 await book.xlsx.readFile(await file.path());
 return book.getWorksheet('变更记录')!;
}

for(const width of [1696,320])test(`供应商零条变更也能导出表头 ${width}`,async({page},info)=>{
 await page.setViewportSize({width,height:width===320?720:956});
 await notices(page,0);
 await page.goto('/changes');
 await expect(page.getByText('暂无合同变更')).toBeVisible();
 const dialog=await openExport(page);
 await expect(dialog).toContainText('0 条变更记录');
 await expect(dialog.getByRole('button',{name:'仅导出表头'})).toBeInViewport({ratio:1});
 await page.screenshot({path:info.outputPath(`notice-${width}.png`)});
 const sheet=await downloadSheet(page,true);
 expect(sheet.rowCount).toBe(1);
 expect(sheet.getRow(1).values).toEqual([,'采购单号','SKU','供应商','变更前 → 变更后','变更下发时间','采购确认并通知时间','变更确认时间','确认方式']);
});

test('变更记录已有空结果时后台重新读取仍显示空表',async({page})=>{
 await notices(page,0);
 await page.goto('/changes');
 await expect(page.getByText('暂无合同变更')).toBeVisible();

 await page.getByRole('link',{name:'我的订单'}).click();
 await page.route('**/api/contract-notices?**',async route=>new Promise<void>(()=>{}));
 await page.getByRole('link',{name:'变更记录'}).click();

 await expect(page.getByText('暂无合同变更')).toBeVisible();
 await expect(page.getByRole('status',{name:'正在加载'})).toHaveCount(0);
});

test('内部变更按筛选排序跨页导出，保留列顺序、零值和前导零',async({page})=>{
 await notices(page,201,false);
 await page.goto('/changes?q=0012&sort=issued_asc&status=待确认&page=2');
 const dialog=await openExport(page);
 await expect(dialog).toContainText('201 条变更记录');
 await dialog.getByRole('checkbox',{name:'供应商',exact:true}).uncheck();
 await dialog.getByRole('button',{name:'上移SKU'}).click();
 const sheet=await downloadSheet(page);
 expect(sheet.rowCount).toBe(202);
 expect(sheet.views[0]).toMatchObject({state:'frozen',ySplit:1});
 expect(sheet.autoFilter).toBe('A1:H202');
 expect(sheet.getCell('A1').font.bold).toBe(true);
 expect(sheet.getCell('C2').alignment.wrapText).toBe(true);
 expect(sheet.getRow(1).values).toEqual([,'SKU','采购单号','变更前 → 变更后','变更下发时间','采购确认并通知时间','变更确认时间','确认方式','供应商确认周期']);
 expect(sheet.getRow(202).values).toEqual([,'SKU-200','0012','数量 5 → 0\n备注 样例 → 空','2026-12-15 09:02:03','待采购确认并通知','待确认','待采购确认并通知','待确认']);
});

test('从下发文件导出变更时排除同号的其他文件',async({page})=>{
 await notices(page,3);
 await page.goto('/changes?file=batch');
 const dialog=await openExport(page);
 await expect(dialog).toContainText('1 条变更记录');
 const sheet=await downloadSheet(page);
 expect(sheet.rowCount).toBe(2);
 expect(sheet.getCell('B2').text).toBe('SKU-1');
});
