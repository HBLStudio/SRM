import {createHash,createHmac} from 'node:crypto';
import type {Snapshot} from '../server/integration.js';
export function canonical(value:any):string {return Array.isArray(value)?'['+value.map(canonical).join(',')+']':value&&typeof value==='object'?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':JSON.stringify(value);}
export function digest(value:any){return createHash('sha256').update(canonical(value)).digest('hex');}
export function value(v:string){return {状态:'有值' as const,值:v};}
export const empty={状态:'未填写' as const};
export const na={状态:'不提供' as const};
export function event(id='event-1',seq=1,quantity='100',contractType:Snapshot['合同类型']='供应商合同-银') {
 const isSilver=contractType==='供应商合同-银';
 const isNormal=isSilver||contractType==='供应商合同-非银';
 const isAccessory=contractType==='易发配件';
 const isGold=contractType==='金货';
 const snapshot:Snapshot={合同永久编号:'contract-1',合同显示编号:'CG-001',合同类型:contractType,关联生产单编号:'production-1',来源状态:'已下发',供应商永久编号:'source-supplier',供应商名称:isAccessory?'易发配件厂':'测试供应商',采购员飞书统一身份:'union-buyer',采购员姓名:'采购甲',明细永久编号:'contract-1-line',SKU:'S925-001',材质:value(isGold?'18K金':isSilver?'S925银':'不锈钢'),款式:value('戒指'),规格:value('12号'),品质要求:empty,生产要求:value('按确认款生产'),下单数量:value(quantity),数量单位:value('件'),数量取值来源:'合同下单数量',存在数量冲突:false,订单类型:isNormal?value('大货'):na,跟单员:isGold?na:value('跟单甲'),工费:value('10'),版费:isNormal?value('0'):na,银价:isAccessory?value('7.2'):na,石头重量:isNormal?value('0.50'):na,单个银重:isSilver?value('2.00'):na,总银重:isSilver?value('200.00'):na,金重:isGold?value('3.10'):na,总金重:isGold?value('310.00'):na,成色:isGold?value('18K'):na,金价:isGold?value('580'):na,连耗折足:isGold?value('0.81'):na,补口费:isGold?value('10'):na,单款总价:isGold?value('1800'):na,合计:isNormal?value('1000.00'):na,首次成功下发时间:value('2026-11-20T02:00:00Z'),来源最晚交期:isNormal?value('2026-12-10'):empty,货期天数:isNormal?value('20'):empty,日期计算依据:isNormal?'首次下发日期加货期':'跳过工费确认模板交货时间留空',供应商备注:{状态:'已清空'},附件清单:[],附件资料状态:'完整',来源更新时间:'2026-11-20T02:00:00Z',最近相关导出批次:'batch-1',来源核对警告:[]};
 return {协议版本:1,事件编号:id,事件类型:seq===1?'首次下发':'内容变化',来源系统:'AIBJ',运行环境:'开发',数据范围:'隔离测试',合同永久编号:'contract-1',同步序号:seq,事件发生时间:'2026-11-20T02:00:00Z',内容摘要:digest(snapshot),合同快照:snapshot};
}
export function signed(config:any,body:any,path='/api/integrations/aibj/contract-events',method='POST',time=String(Math.floor(Date.now()/1000))) {
 const raw=method==='POST'?JSON.stringify(body):''; const bodyHash=createHash('sha256').update(raw).digest('hex');
 const signature=createHmac('sha256',config.pushSecret).update(['1',config.sourceEnv,method,path,time,body.事件编号,bodyHash].join('\n')).digest('hex');
 return {'content-type':'application/json','x-aibj-key-id':config.pushKeyId,'x-aibj-timestamp':time,'x-aibj-event-id':body.事件编号,'x-aibj-signature':signature};
}
