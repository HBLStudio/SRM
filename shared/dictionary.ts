import {formatQty} from './contracts.js';

export const ROLE_LABELS:Record<string,string>={
 superadmin:'超级管理员',
 admin:'系统管理员',
 buyer:'采购负责人',
 unassigned:'未授权',
 supplier:'供应商'
};

export const AUDIT_ACTIONS={
 LOGIN:'登录',
 FEISHU_LOGIN:'飞书登录',
 CHANGE_PASSWORD:'修改密码',
 BOOTSTRAP_SUPERADMIN:'初始化系统超级管理员',
 SET_SUPERADMIN:'设置系统超级管理员',
 GRANT_INTERNAL:'开通内部人员权限',
 UPDATE_INTERNAL_ROLE:'调整内部人员角色',
 SYNC_AIBJ_PERSONNEL:'同步尚达 PCM 采购员和跟单员',
 REVOKE_INTERNAL:'取消内部人员系统权限',
 REMOVE_BUYER:'移除采购员',
 ASSIGN_SUPPLIER_BUYER:'指定供应商采购员',
 CREATE_SUPPLIER_ACCOUNT:'公司分配供应商账号',
 ENABLE_ACCOUNT:'启用账号',
 DISABLE_ACCOUNT:'停用账号',
 RESET_SUPPLIER_PASSWORD:'重置供应商密码',
 CREATE_SUPPLIER:'建立供应商档案',
 UPDATE_SUPPLIER:'维护供应商档案与货期',
 HANDOVER_BUYER:'采购负责人交接',
 RECEIVE_SOURCE_ORDER:'接收来源订单',
 CREATE_MANUAL_ORDER:'采购自建订单',
 UPDATE_ORDER:'维护待下发订单信息',
 UPLOAD_ORDER_IMAGE:'上传订单图片',
 RECONCILE_SOURCE_ORDER:'补查尚达 PCM 来源合同',
 SYNC_ORDER_ATTACHMENTS:'拉取并校验合同附件',
 RESOLVE_SUPPLIER_LINK:'重新核对来源供应商关联',
 ADOPT_SOURCE_DETAILS:'采用来源订单类型与图片',
 ADOPT_SOURCE_ORDER_TYPE:'仅采用来源订单类型',
 CONFIRM_SOURCE_DIFFERENCES:'确认来源差异并保留当前执行安排',
 PUBLISH_ORDER:'核对并发布订单',
 DEMO_PUBLISH_ORDER:'演示：核对并发布订单',
 LINK_SWITCH_SUPPLIER_ORDER:'核实换供应商并关联原单',
 PROPOSE_AMEND:'提出订单变更',
 PROPOSE_CANCEL:'提出取消并要求暂停生产',
 MARK_NOTIFIED:'登记采购已通知',
 CONFIRM_CONTRACT_NOTICE:'采购确认合同变更',
 CONFIRM_AND_NOTIFY_CONTRACT_NOTICE:'采购确认变更并通知供应商',
 CONFIRM_SUPPLIER_CONTRACT_NOTICE:'供应商确认变更知悉',
 PROXY_CONFIRM_CONTRACT_NOTICE:'采购代供应商确认合同变更',
 MARK_RECEIVED:'供应商确认收到',
 SET_CANCEL_SETTLEMENT:'核对最终取消数量',
 ACCEPT_CHANGE:'供应商同意最终方案',
 REJECT_CHANGE:'供应商不同意方案',
 RESUME_NOTIFIED:'采购确认恢复生产并登记已通知',
 RESUME_RECEIVED:'供应商确认恢复生产',
 CONFIRM_SHIPMENT:'确认本批发货',
 CONFIRM_SHIPMENT_BATCH:'批量合并发货',
 REQUEST_OVER_SHIPMENT:'申请SKU超发',
 APPROVE_OVER_SHIPMENT:'批准SKU超发并入账发货',
 REJECT_OVER_SHIPMENT:'驳回SKU超发申请',
 REQUEST_SHORTAGE_CLOSE:'申请SKU短缺结单',
 APPROVE_SHORTAGE_CLOSE:'批准SKU短缺结单',
 REJECT_SHORTAGE_CLOSE:'驳回SKU短缺结单',
 UPDATE_DELIVERY_PROGRESS:'更新预计出货日与进度备注',
 CREATE_CHANGE_FROM_SOURCE:'由尚达 PCM 来源差异生成变更确认单',
 ESCALATE_OVERDUE_CHANGE:'变更超期未确认自动升级',
 SEND_FEISHU_DIGEST:'发送飞书待办汇总提醒',
 RETRY_OUTBOX_TASK:'手动重试异步任务'
} as const;

export type AuditActionName=(typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];
export const KNOWN_AUDIT_ACTIONS:ReadonlySet<string>=new Set(Object.values(AUDIT_ACTIONS));

export const AUDIT_DETAIL_LABELS:Record<string,string>={
 quantity:'本批数量',
 name:'涉及人员/名称',
 toName:'新负责人',
 role:'配置角色',
 reason:'说明原因',
 eventId:'来源事件编号',
 previousOrderId:'关联原单编号',
 topic:'异步任务类型',
 taskId:'任务编号'
};

export function changeStatusLabel(change:{kind:string;status:string}):string{
 if(change.status==='pending')return change.kind==='cancel'?'要求暂停生产':'等待回复';
 if(change.status==='accepted')return '双方已确认';
 if(change.status==='rejected')return '未达成一致';
 if(change.status==='resuming')return '待确认恢复生产';
 if(change.status==='resumed')return '已确认恢复生产';
 return change.status;
}

export function formatAuditSummary(detail:Record<string,unknown>|null|undefined):string{
 if(!detail||typeof detail!=='object')return '';
 const parts:string[]=[];
 if(detail.quantity!==undefined&&detail.quantity!==null)parts.push(`${AUDIT_DETAIL_LABELS.quantity}：${formatQty(String(detail.quantity))}`);
 if(typeof detail.name==='string'&&detail.name)parts.push(`${AUDIT_DETAIL_LABELS.name}：${detail.name}`);
 if(typeof detail.toName==='string'&&detail.toName)parts.push(typeof detail.fromName==='string'&&detail.fromName?`采购负责人：${detail.fromName} → ${detail.toName}`:`${AUDIT_DETAIL_LABELS.toName}：${detail.toName}`);
 const text=(value:unknown)=>typeof value==='string'&&value?value:'未填写';
 const quantity=(value:unknown)=>value===null||value===undefined?'待核对':formatQty(String(value));
 for(const [label,before,after,format] of [
  ['采购单号','previousNumber','name',text],
  ['最晚交期','previousDueDate','dueDate',text],
  ['应交总量','previousEffectiveQuantity','effectiveQuantity',quantity],
  ['累计已发','previousShippedQuantity','shippedQuantity',quantity]
 ] as const){
  if(Object.hasOwn(detail,before)&&Object.hasOwn(detail,after)&&detail[before]!==detail[after])parts.push(`${label}：${format(detail[before])} → ${format(detail[after])}`);
 }
 if(!Object.hasOwn(detail,'previousDueDate')&&typeof detail.dueDate==='string'&&detail.dueDate)parts.push(`最晚交期：${detail.dueDate}`);
 if(typeof detail.purchaseDate==='string'&&detail.purchaseDate)parts.push(`采购日期：${detail.purchaseDate}`);
 if(typeof detail.shippedOn==='string'&&detail.shippedOn)parts.push(`发货日期：${detail.shippedOn}`);
 if(typeof detail.promisedShipDate==='string'&&detail.promisedShipDate)parts.push(`预计出货日：${detail.promisedShipDate}`);
 if(typeof detail.itemCount==='number'&&detail.itemCount>0)parts.push(`合并款数：${detail.itemCount} 款`);
 if(typeof detail.role==='string'&&detail.role)parts.push(`${AUDIT_DETAIL_LABELS.role}：${ROLE_LABELS[detail.role]??detail.role}`);
 if(typeof detail.reason==='string'&&detail.reason)parts.push(`${AUDIT_DETAIL_LABELS.reason}：${detail.reason}`);
 if(typeof detail.topic==='string'&&detail.topic)parts.push(`${AUDIT_DETAIL_LABELS.topic}：${detail.topic}`);
 return parts.join(' · ');
}
