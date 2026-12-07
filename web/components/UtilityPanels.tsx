import {useEffect,useId,useRef,useState,type RefObject} from 'react';
import {Link} from 'react-router-dom';
import {ArrowRight,CaretDown,X} from '@phosphor-icons/react';
import type {OrderNotifications} from '../../shared/order-notifications';
import {ErrorBox} from '../common';

type PanelProps={onClose:()=>void;trigger:RefObject<HTMLButtonElement|null>};

function usePanelFocus({onClose,trigger}:PanelProps){
 const panel=useRef<HTMLElement>(null),heading=useRef<HTMLHeadingElement>(null),close=useRef(onClose);
 close.current=onClose;
 useEffect(()=>{
  const element=panel.current;
  heading.current?.focus();
  function escape(event:KeyboardEvent){
   if(event.key!=='Escape'||event.defaultPrevented||document.querySelector('dialog[open]'))return;
   event.preventDefault();close.current();trigger.current?.focus();
  }
  document.addEventListener('keydown',escape);
  return()=>{document.removeEventListener('keydown',escape);if(element?.contains(document.activeElement))trigger.current?.focus();};
 },[trigger]);
 return {panel,heading};
}

type NotificationResource={data:OrderNotifications|null;error:string;errorRequestId:string;errorStatus?:number;loading:boolean;reload:()=>void};

export function NotificationPanel(props:PanelProps&{supplier:boolean;resource:NotificationResource}){
 const {panel,heading}=usePanelFocus(props),label=useId();
 const {data,error,errorRequestId,errorStatus,loading,reload}=props.resource;
 const taskList=props.supplier?'/replies':{pathname:'/orders',search:'?'+new URLSearchParams({status:'需关注'})};
 useEffect(()=>{
  function outside(event:PointerEvent){if(event.target instanceof Node&&!panel.current?.contains(event.target)&&!props.trigger.current?.contains(event.target))props.onClose();}
  document.addEventListener('pointerdown',outside);
  return()=>document.removeEventListener('pointerdown',outside);
 },[props.onClose,props.trigger,panel]);
 return <section ref={panel} id="notification-panel" className="notification-popover" role="region" aria-labelledby={label}>
  <div className="utility-panel-head"><h2 ref={heading} id={label} tabIndex={-1}>通知中心</h2><button className="icon-button" aria-label="关闭通知中心" onClick={props.onClose}><X size={20}/></button></div>
  <div className="utility-panel-body">
   {error?<ErrorBox message={errorStatus===404?'当前版本尚未接入通知。':errorStatus===401?'登录已失效，请重新登录后查看通知。':'通知读取失败，请重试。'} requestId={errorRequestId} retry={reload}/>
    :!data?<p className="hint" role="status">正在读取通知…</p>
    :data.total===0?<p className="hint" role="status">{props.supplier?'暂无待回复事项':'暂无需关注订单'}</p>
    :<>
     <p className="notification-summary" aria-live="polite">{props.supplier?'待回复':'需关注'} <strong>{data.total}</strong> 笔订单
      {data.total>data.items.length&&<span className="hint">展示最近更新的 {data.items.length} 笔</span>}
     </p>
     <ul className="notification-list" aria-label="待办订单" aria-busy={loading}>
      {data.items.map(item=><li key={item.orderId}>
       <Link to={{pathname:`/orders/${encodeURIComponent(item.orderId)}`,hash:props.supplier?'#supplier-replies':''}} onClick={props.onClose}>
        <div className="notification-item-text">
         <strong>{item.sku||item.purchaseNo||'待填写采购单号'}</strong>
         {(item.supplierName||(item.sku&&item.purchaseNo))&&<span className="hint">{[item.sku?item.purchaseNo:null,item.supplierName].filter(Boolean).join(' · ')}</span>}
         <span className="notification-reasons">{item.reasons.map(reason=><span key={reason}>{reason}</span>)}</span>
        </div>
        <ArrowRight size={16} aria-hidden="true"/>
       </Link>
      </li>)}
     </ul>
    </>}
   <Link className="button" to={taskList} onClick={props.onClose}>{props.supplier?'查看待我回复':'查看需关注订单'}<ArrowRight size={16}/></Link>
  </div>
 </section>;
}

type Topic={title:string;text:string};
const shipment:Topic={title:'如何查看分批发货记录',text:'在“发货记录”查看每批发货日期、数量、批次、说明与登记人员。右键发货记录，选择“查看订单”进入详情核对。仅保存的草稿不计入已发货，也不会显示在正式记录中。'};
function topicsFor(pathname:string,supplier:boolean):{context:string;topics:Topic[]}{
 if(pathname==='/shipments')return {context:'发货记录',topics:[{title:'如何查对每批正式发货',text:'列表默认先显示近期发货，可翻页查看历史批次。在“筛选”设置日期范围，可按订单号、SKU、供应商或备注搜索。'},shipment]};
 if(pathname==='/changes')return {context:'变更记录',topics:[
  {title:'如何跟进变更记录与协商',text:'本页集中展示全部订单变更、取消与恢复生产记录。可按“待处理”“暂停生产中”“待恢复生产”筛选，右键记录，选择“前往处理”或“查看订单”。'},
  {title:'确认收到与同意方案的区别',text:'“确认收到”只记录供应商看到了通知；只有双方核实最终数量、交期或取消方案并由供应商点击同意后，订单应交量与交期才会变更。'}
 ]};
 if(supplier)return {context:pathname==='/replies'?'待我回复':'我的订单',topics:[
  {title:'如何回复协商事项',text:'在“待我回复”打开订单，进入“协商与回复”核对调整前后内容。“我已收到通知”只表示收到提醒；核实最终数量、最晚交期和要求后，再选择“同意以上最终方案”或“不同意，继续沟通”。恢复生产需等待采购确认并通知。'},
  {title:'如何登记本批发货',text:'打开已发布订单，在“登记本批发货”填写“本批实际发货数量”和“实际发货日期”，按需填写补充说明。可点击“仅保存草稿”；实际发货后点击“下一步，核对发货”，核实数量、日期，再正式确认。草稿不计入已发。'},shipment
 ]};
 if(pathname==='/suppliers')return {context:'供应商管理',topics:[
  {title:'如何建立供应商档案',text:'由管理员点击“建立供应商档案”，填写供应商名称、尚达 PCM 供应商永久编号并选择采购负责人。永久编号使用两系统交接资料。负责人须为尚达 PCM 同步、已启用且仍在职的采购员。'},
  {title:'如何分配和管理供应商账号',text:'右键供应商记录，选择“分配账号”，也可在工具栏点击“分配供应商账号”。选择采购负责人并设置初始密码。右键具体登录账号可重置密码、停用或启用。供应商首次登录须修改初始密码。'},
  {title:'如何交接采购负责人',text:'管理员右键对应供应商记录，选择“交接负责人”，选择新的采购负责人并填写交接原因。没有可选人员时，在尚达 PCM 核对采购员角色和账号状态。读取失败时可重试。'}
 ]};
 if(pathname==='/people'||pathname==='/accounts')return {context:'内部人员权限',topics:[
  {title:'采购员和跟单员从哪里来',text:'在尚达 PCM 维护人员角色，尚达 PCM 将新增、更新及撤销结果推送到 SRM。此页可查看同步名单。公司人员使用飞书登录。'},
  {title:'如何配置系统管理员',text:'由超级管理员在“公司管理员权限”点击“配置系统管理员”，从最新飞书通讯录选择在职人员，点击“保存管理员角色”。未获有效角色的公司人员无法登录；超级管理员不能通过此页面新增。'},
  {title:'供应商账号在哪里管理',text:'供应商登录账号已合并至“供应商管理”页面，按所属供应商集中展示，支持分配账号、重置密码和停用、启用。'}
 ]};
 if(pathname==='/records'||pathname==='/integration'||pathname==='/audit')return {context:'系统记录',topics:[
  {title:'如何核对尚达 PCM 推送接入',text:'在“尚达 PCM 推送接入”页签按单据、同步次数、接收凭证和接收时间核对记录。业务状态标明接收时的状态，不代替订单当前状态；接收成功也不等于已发布给供应商。'},
  {title:'如何查看系统操作日志',text:'在“操作日志”页签按关键词检索动作、操作人、订单号或供应商，查看每条操作的关联单据、详情摘要与时间。两个页签均可翻页查看历史。重新读取失败时，会保留同一查询上次成功取得的记录。'}
 ]};
 return {context:'采购订单',topics:[
  {title:'如何打开采购订单菜单',text:'右键订单行可查看订单及当前状态允许的操作。右键点击列表空白处，或点击工具栏的「菜单」，可选择导出 Excel、上传回填采购单号或新建采购订单。触屏可点行号打开该行菜单。'},
  {title:'如何核对并发布订单',text:'打开待核对订单，在“订单资料”核对当前应交总量、最晚交期、规格、品质要求和生产要求。如有“发布前待核对”，先核实所列项目，再点击“核对并发布”。来源有新版本时，对照来源差异与当前协作安排；当前不会自动采用新来源。'},
  {title:'如何跟进变更或取消',text:'在已发布订单点击“提出订单变更”或“申请取消明细”，填写调整内容及原因，也可在“变更记录”页面集中跟进全部协商进度。变更须由供应商确认后生效；取消申请先记录暂停生产要求，最终数量须双方核实，原应交量和已发记录继续保留。'},shipment
 ]};
}

export function HelpPanel(props:PanelProps&{pathname:string;supplier:boolean}){
 const {panel,heading}=usePanelFocus(props),label=useId(),content=topicsFor(props.pathname,props.supplier);
 return <aside ref={panel} id="page-help-panel" className="help-panel" aria-labelledby={label}>
  <div className="utility-panel-head"><h2 ref={heading} id={label} tabIndex={-1}>页面帮助</h2><button className="icon-button" aria-label="收起页面帮助" onClick={props.onClose}><X size={20}/></button></div>
  <div className="utility-panel-body"><p className="help-context">{content.context}</p><p className="hint">可保持帮助展开，继续查看和操作页面。</p><div className="help-topics" key={content.context}>{content.topics.map(topic=><HelpTopic key={topic.title} topic={topic}/>)}</div></div>
 </aside>;
}
function HelpTopic({topic}:{topic:Topic}){
 const [expanded,setExpanded]=useState(false),id=useId();
 return <section className="help-topic"><h3><button type="button" aria-expanded={expanded} aria-controls={id} onClick={()=>setExpanded(value=>!value)}>{topic.title}<CaretDown size={16} className={expanded?'expanded':''}/></button></h3><div id={id} hidden={!expanded}><p>{topic.text}</p></div></section>;
}
