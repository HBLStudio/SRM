import {digest,type SourceEvent,type Snapshot} from '../server/integration.js';
const value=(值:string)=>({状态:'有值' as const,值});const empty={状态:'未填写' as const};const na={状态:'不提供' as const};
export function demoEvent(index=1):SourceEvent{
 const products:[string,Snapshot['合同类型'],string,string,string,string,string][]=[
  ['S925-R018','供应商合同-银','S925银','戒指','12 / 14 / 16号','120','2026-12-05'],
  ['SS-E032','供应商合同-非银','不锈钢','耳钉','6mm，成对包装','300','2026-12-10'],
  ['YF-N106','易发配件','铜','项链','链长40cm + 延长链5cm','80',''],
  ['K18-R052','金货','18K金','戒指','美码6号','60',''],
  ['S925-B023','供应商合同-银','S925银','手链','17cm，可调节','200','2026-12-15'],
  ['K14-N106','供应商合同-非银','14K金','项链','正常工费流程14K','80','2026-12-18'],
 ];
 const [sku,contractType,material,style,specification,quantity,date]=products[(index-1)%products.length];
 const id=`demo-contract-${index}`,now=new Date().toISOString();
 const isSilver=contractType==='供应商合同-银';
 const isNormal=isSilver||contractType==='供应商合同-非银';
 const isAccessory=contractType==='易发配件';
 const isGold=contractType==='金货';
 const s:Snapshot={
  合同永久编号:id,采购批次号:'26120101',合同显示编号:`CG-202611-${String(index).padStart(3,'0')}`,合同类型:contractType,关联生产单编号:`demo-production-${index}`,来源状态:'已下发',
  供应商永久编号:isAccessory?'SUP-00002':'SUP-00001',供应商名称:isAccessory?'易发配件（演示）':'军盛饰品（演示）',
  采购员飞书统一身份:'demo-feishu-buyer',采购员姓名:'林采购',明细永久编号:id+'-line',SKU:sku,
  材质:value(material),款式:value(style),规格:value(specification),品质要求:value('按已确认样品验收，表面无明显划痕'),生产要求:value('请按规格分装，外袋注明产品SKU及数量。'),
  下单数量:value(quantity),数量单位:value('件'),数量取值来源:'演示合同下单数量',存在数量冲突:false,
  订单类型:isNormal?value('大货'):na,跟单员:isGold?na:value('张跟单'),工费:value('12.5'),版费:isNormal?value('0'):na,
  银价:isAccessory?value('7.2'):na,石头重量:isNormal?value('0.50'):na,
  单个银重:isSilver?value('2.50'):na,总银重:isSilver?value('300.00'):na,
  金重:isGold?value('3.20'):na,总金重:isGold?value('192.00'):na,成色:isGold?value('18K'):na,金价:isGold?value('580'):na,
  连耗折足:isGold?value('0.81'):na,补口费:isGold?value('15'):na,单款总价:isGold?value('1920'):na,
  合计:isNormal?value('1500.00'):na,
  首次成功下发时间:value(now),来源最晚交期:date?value(date):empty,货期天数:isNormal&&date?value('25'):empty,日期计算依据:isNormal?'隔离演示指定交期':'跳过工费确认模板交货时间留空',
  供应商备注:value('如交期有变化，请先联系采购沟通。'),附件清单:[],附件资料状态:'完整',来源更新时间:now,最近相关导出批次:'demo-export',来源核对警告:[],
 };
 return {协议版本:1,事件编号:`demo-event-${index}`,事件类型:'首次下发',来源系统:'AIBJ',运行环境:'开发',数据范围:'隔离测试',合同永久编号:id,同步序号:1,事件发生时间:now,内容摘要:digest(s),合同快照:s};
}
