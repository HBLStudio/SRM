import {test,expect} from './e2e-test';

const buyer={id:'buyer',name:'测试采购',username:'buyer',role:'buyer',supplierId:null,mustChangePassword:false,avatarUrl:null};
const order={id:'source-order',number:'PO-SOURCE',purchaseNo:'PO-SOURCE',orderSource:'aibj',sourceBatchNo:'SOURCE-BATCH',category:'金货',contractType:'金货',orderType:'样品',supplierName:'演示供应商',buyerName:'测试采购',sku:'SKU-SOURCE',material:'18K金',style:'项链',specification:'45 厘米',quality:'',requirements:'',unit:'件',dueDate:'2027-01-10',notes:'',effectiveQuantity:'10',shippedQuantity:'0',remainingQuantity:'10',status:'review',productionState:'normal',sourceConflict:false,sourceSequence:2,sourceQuantity:'10',sourceUnit:'件',sourceState:'已下发',warnings:[],pendingCount:0,updatedAt:'2026-12-21T00:00:00Z',canManage:true};
const source={sequence:3,orderType:'大货',orderTypeState:'有值',canAdopt:true,pendingAttachments:false,groups:[{label:'产品图',state:'不提供',files:[]},{label:'最终确认图片',state:'已清空',files:[]}]};
for(const width of [1366,320])test(`来源资料从采购订单行菜单核对（${width} 像素）`,async({page})=>{
 await page.setViewportSize({width,height:width===320?740:900});
 let adoption:{sequence:number;scope:string}|undefined;
 const detail={...order,sourceReview:source,sourceAdoption:{sequence:3,all:[],typeOnly:[]},sourceConflictDifferences:[],sourceDifferences:[],shipments:[],changes:[],attachments:[],draft:null};
 await page.route('**/api/**',async route=>{
  const request=route.request(),path=new URL(request.url()).pathname;
  const send=(json:unknown)=>route.fulfill({json});
  if(path==='/api/auth/me')return send(buyer);
  if(path==='/api/orders/notifications')return send({total:0,items:[]});
  if(path==='/api/orders/summary')return send({metrics:{total:1,review:1,pendingShip:0,replies:0,overdue:0,complete:0},attention:[],supplierNames:['演示供应商']});
  if(path==='/api/orders'&&request.method()==='GET')return send({items:[{...order,sourceAdoption:{sequence:3,all:['订单类型资料待采用'],typeOnly:[]}}],total:1,totalGroups:1,page:1,pageSize:20});
  if(path==='/api/orders/source-order'&&request.method()==='GET')return send(adoption?{...detail,sourceReview:null,sourceAdoption:null}:detail);
  if(path==='/api/orders/source-order/adopt-source-details'){
   adoption=request.postDataJSON();
   return send({ok:true});
  }
  return send({items:[],total:0,page:1,pageSize:20});
 });
 await page.goto('/orders');
 const row=page.locator('.order-table tbody tr.order-row').first();
 await row.getByText('SKU-SOURCE',{exact:true}).click({button:'right'});
 await page.getByRole('menuitem',{name:'采用来源资料'}).click();
 const dialog=page.getByRole('dialog',{name:'核对来源资料'});
 await expect(dialog.getByText('来源：已清空')).toBeVisible();
 await expect(dialog.getByRole('button',{name:'确认采用本版来源资料'})).toBeEnabled();
 await dialog.getByRole('button',{name:'确认采用本版来源资料'}).click();
 await expect(page.getByText('已采用第 3 版来源资料')).toBeVisible();
 expect(adoption).toEqual({sequence:3,scope:'all'});
 await expect(page).toHaveURL(/\/orders$/);
});
