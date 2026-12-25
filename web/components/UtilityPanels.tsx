import {orderListLink} from '../order-list-links';
import {useEffect,useId,useRef,useState,type RefObject} from 'react';
import {Link} from 'react-router-dom';
import {ArrowRight, BookOpen, ChevronDown as CaretDown, ExternalLink, X} from 'lucide-react';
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
 const onlyChanges=data&&data.total===data.items.length&&data.items.every(item=>item.reasons.length===1&&item.reasons[0]==='有待确认变更');
 const taskList=props.supplier?'/changes':{pathname:'/orders',search:'?'+new URLSearchParams({status:'需关注'})};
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
    :data.total===0?<p className="hint" role="status">{props.supplier?'暂无待办订单':'暂无需关注订单'}</p>
    :<>
     <p className="notification-summary" aria-live="polite">{props.supplier?(onlyChanges?'待确认变更':'待办'):'需关注'} <strong>{data.total}</strong> 笔订单
      {data.total>data.items.length&&<span className="hint">展示最近更新的 {data.items.length} 笔</span>}
     </p>
     <ul className="notification-list" aria-label="待办订单" aria-busy={loading}>
      {data.items.map(item=><li key={item.orderId}>
       <Link to={!props.supplier?orderListLink(item.orderId):item.reasons.includes('有待确认变更')
        ?{pathname:'/changes',search:'?'+new URLSearchParams({order:item.orderId,status:'待确认'})}
        :{pathname:'/orders',search:'?'+new URLSearchParams({reply:item.orderId})}} onClick={props.onClose}>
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
   <Link className="button" to={taskList} onClick={props.onClose}>{props.supplier?'查看变更记录':'查看需关注订单'}<ArrowRight size={16}/></Link>
  </div>
 </section>;
}

type Topic={title:string;text:string};
function topicsFor(pathname:string,supplier:boolean):{context:string;topics:Topic[]}{
 const shipment:Topic={title:'如何查看发货明细',text:'在“发货记录”按 SKU 查看出货单号、本单出货数量、累计出货数量、发货日期、确认时间与登记人。'+(supplier?'按采购单号或 SKU 搜索可核对各批发货。':'右键发货记录，可按本款定位采购订单。')+'仅保存的草稿不计入已发货，也不会显示在正式记录中。'};
 if(pathname==='/receipt-workbench')return {context:'收货工作台',topics:[
  {title:'如何登记本次收货',text:'下载模板后，选择、拖入或粘贴填好的 Excel 文件。可按“有次品”和“未收齐”分别核对，同一行可能同时符合两项。确认收货会登记整份文件，请先恢复全部明细。'},
  {title:'查记录时要重新导入吗',text:'在同一窗口切换页面会保留待确认文件。刷新、关闭或退出登录后需重新导入。选“放弃本批”可清空预览。'},
  {title:'实收怎么填',text:'实收只填合格数量。次品数量单独填写，不再从实收中扣减。'}
 ]};
 if(pathname==='/receipts')return {context:'收货记录',topics:[
  {title:'实收与次品如何核对',text:'实收数量不含次品，不再扣减次品数量。按发货单号、SKU 核对出货、实收、次品和剩余待收数量。'}
 ]};
 if(pathname==='/return-workbench')return {context:'退货工作台',topics:[
  {title:'如何登记退货',text:'选择可退明细，点“登记退货”，也可右键对应行办理。输入数量后核对“退后可退”，填写退货原因，快递单号选填。确认后可查看同单同款的相关退货记录。'},
  {title:'可退数量怎么核对',text:'累计实收加累计次品，再减去累计已退数量。'}
 ]};
 if(pathname==='/returns')return {context:'退货记录',topics:[
  {title:'如何核对已退明细',text:'按发货单号、采购单号或 SKU 查找已登记的退货，核对退货数量、退货原因、快递单号和登记时间。'},
  {title:'退货对发货记录有什么影响',text:'退货单独登记，保留原发货记录，不会自动增加可补发数量。'}
 ]};
 if(pathname==='/shipment-workbench')return {context:'发货工作台',topics:[
  {title:'如何表格化批量录入发货',text:'每款一行。选款时本单出货数量为空，会带入未发数量。分批发货请改成本次实际数量。数量和重量输入后按回车移到下一行同列，按住 Shift 再按回车回到上一行。单个银重、总银重与石头重量可分别填写。'},
  {title:'如何填写不同的发货日期',text:'在明细的「发货日期」列逐行填写。新增行带入今天，修改一行不影响其他行。换款保留本行日期。核对时按供应商和发货日期分别生成送货单预览。'},
  {title:'如何提交 SKU 超发审批',text:'在「选择采购单号与 SKU」弹窗勾选「包含已发齐 SKU」，即可选择已发齐的 SKU。填写超过未发数量的出货数量和超发原因，再提交采购员审批。采购员批准后计入正式发货。'},
  {title:'离开页面草稿会自动保留吗',text:'草稿不计入已发数量。“本机已保存”只表示当前浏览器留存；“草稿已同步”表示同步成功。同步失败可重试。确认清空或正式提交成功后清除草稿。'}
 ]};
 if(pathname==='/shipments')return {context:'发货记录',topics:[
  {title:'如何查对正式发货',text:'默认先显示近期发货，可翻页查看历史明细。在「筛选」设置日期范围，可按订单号、SKU、供应商或备注搜索。超发申请获批后才计入正式发货。'},
  shipment
 ]};
 if(pathname==='/shipment-exceptions')return {context:'超发与短缺审批',topics:[
  {title:'如何查找申请',text:'按审批状态切换范围，在「筛选」选择申请类型。右键一行或在手机上点行号，选择「查看申请详情」核对原因和审批意见。'},
  supplier?{title:'在哪里提交申请',text:'超发在「发货工作台」逐行填写原因后提交。短缺结单从「我的订单」相应下发文件的行菜单申请。'}:{title:'如何办理审批',text:'右键有权处理的待审批记录，或在手机上点行号，选择「批准」或「驳回」。驳回时必须填写原因。批准超发后生成正式发货记录，批准短缺结单只结清本款剩余数量。'}
 ]};
 if(pathname==='/changes')return {context:'变更记录',topics:[
  {title:'如何导出变更记录',text:'点击「菜单 → 导出 Excel」，选择字段并调整列顺序。按当前范围和排序导出，最多 5,000 条。没有记录时可仅导出表头。'},
  {title:'如何跟进合同变更',text:'尚达 PCM 正式重新下发的合同变更到达即生效。'+(supplier?'采购确认并通知后会收到站内待办，可点“确认变更”表示已知悉。采购代确认时，聊天截图也会显示在本条变更行内。':'核对本次变更后一次完成确认并通知供应商。供应商可自行确认；仍未确认时，采购可上传或粘贴聊天截图代确认。凭证显示在变更记录行内。')}
 ]};
 if(supplier)return {context:'我的订单',topics:[
  {title:'如何更新预计出货日',text:'点击“我的订单”中的采购单号，在对应款式的“预计出货日”旁点击“更新”，填写日期或进度备注后保存。'},
  {title:'如何下载采购订单 Excel',text:'在“我的订单”按采购单号或 SKU 查找，点击附件图标下载。相同采购单号可以多次下发，请按下发时间区分。'},
  {title:'如何申请 SKU 短缺结单',text:'右键订单选择“申请短缺结单”，选择剩余大于零且不超过 3 件的款式并填写原因。采购员批准后结清该款剩余数量。'},
  {title:'如何通过发货工作台录入发货',text:'在“发货工作台”选择采购单号与 SKU，核对各行数量与发货日期。草稿自动保存。提交后正常发货写入“发货记录”，超发的整行转采购审批。'},shipment
 ]};
 if(pathname==='/suppliers')return {context:'供应商管理',topics:[
  {title:'如何建立供应商档案',text:'管理员从工具栏“菜单”选择“建立供应商档案”，填写供应商名称、尚达 PCM 供应商永久编号并选择采购负责人。永久编号使用两系统交接资料。负责人须为尚达 PCM 同步、已启用且仍在职的采购员。'},
  {title:'如何分配和管理供应商账号',text:'右键供应商记录，选择“分配账号”，也可从工具栏“菜单”选择“分配供应商账号”。选择采购负责人并设置初始密码。右键具体登录账号可重置密码、停用或启用。供应商首次登录须修改初始密码。'},
  {title:'如何交接采购负责人',text:'管理员右键对应供应商记录，选择“交接负责人”，选择新的采购负责人并填写交接原因。没有可选人员时，在尚达 PCM 核对采购员角色和账号状态。读取失败时可重试。'}
 ]};
 if(pathname==='/people'||pathname==='/accounts')return {context:'内部人员权限',topics:[
  {title:'采购员和跟单员从哪里来',text:'在尚达 PCM 维护人员角色，尚达 PCM 将新增、更新及撤销结果推送到 SRM。此页可查看同步名单。公司人员使用飞书登录。'},
  {title:'如何配置系统管理员',text:'超级管理员切换到“管理员”，从该分区的“菜单”选择“配置系统管理员”，在最新飞书通讯录中选择在职人员，点击“保存管理员角色”。未获有效角色的公司人员无法登录；超级管理员不能通过此页面新增。'},
  {title:'供应商账号在哪里管理',text:'供应商登录账号已合并至“供应商管理”页面，按所属供应商集中展示，支持分配账号、重置密码和停用、启用。'}
 ]};
 if(pathname==='/records'||pathname==='/integration'||pathname==='/audit')return {context:'系统记录',topics:[
  {title:'如何核对尚达 PCM 推送接入',text:'在“尚达 PCM 推送接入”页签按单据、同步次数、接收凭证和接收时间核对记录。业务状态标明接收时的状态，不代替订单当前状态；接收成功也不等于已发布给供应商。'},
  {title:'如何查看系统操作日志',text:'在“操作日志”页签按关键词检索动作、操作人、订单号或供应商，查看每条操作的关联单据、详情摘要与时间。两个页签均可翻页查看历史。重新读取失败时，会保留同一查询上次成功取得的记录。'}
 ]};
 return {context:'采购订单',topics:[
  {title:'如何打开采购订单菜单',text:'右键订单行可按当前状态办理来源核对、附件及业务记录。右键点击列表空白处，或点击工具栏的「菜单」，可选择导出 Excel、上传回填采购单号或新建采购订单。触屏可点行号打开该行菜单。'},
  {title:'如何快速查单并回到原处',text:'按 Ctrl+F 搜索，空格分隔多个关键词。按 Esc 清空，再按一次可回到仍在列表中的原格。选中单元格后按 Shift+F10 打开行菜单。查看订单再返回时，按本款定位回到对应列表。'},
  {title:'如何在长表中移动',text:'选中单元格后，按 Home 或 End 移到本行首列或末列。按住 Ctrl 再按 Home 或 End，移到本页已展开明细的第一格或最后一格。'},
  {title:'如何核对并发布订单',text:'打开待下发订单，在“订单资料”核对当前应交总量、最晚交期、规格、品质要求和生产要求。如有“发布前待核对”，先核实所列项目，再点击“核对并发布”。来源有新版本时，对照来源差异与当前协作安排；当前不会自动采用新来源。'},
  {title:'如何跟进变更或取消',text:'尚达 PCM 正式重新下发的合同变更到达即生效，供应商确认表示已知悉。“变更记录”只展示合同变更。原单取消请在尚达 PCM 办理。'},shipment
 ]};
}

export function HelpPanel(props:PanelProps&{pathname:string;supplier:boolean}){
 const {panel,heading}=usePanelFocus(props),label=useId(),content=topicsFor(props.pathname,props.supplier);
 const manualHref=`/manual/index.html?role=${props.supplier?'supplier':'buyer'}`;
 return <aside ref={panel} id="page-help-panel" className="help-panel" aria-labelledby={label}>
  <div className="utility-panel-head"><h2 ref={heading} id={label} tabIndex={-1}>页面帮助</h2><button className="icon-button" aria-label="收起页面帮助" onClick={props.onClose}><X size={20}/></button></div>
  <div className="utility-panel-body">
   <a className="help-manual-card" href={manualHref} target="_blank" rel="noopener noreferrer">
    <BookOpen size={18} aria-hidden="true"/>
    <div><strong>全流程图文操作手册</strong><small>采购员 + 供应商真实截图与标注指南</small></div>
    <ExternalLink size={15} aria-hidden="true"/>
   </a>
   <p className="help-context">{content.context}</p><p className="hint">可保持帮助展开，继续查看和操作页面。</p><div className="help-topics" key={content.context}>{content.topics.map(topic=><HelpTopic key={topic.title} topic={topic}/>)}</div>
  </div>
 </aside>;
}
function HelpTopic({topic}:{topic:Topic}){
 const [expanded,setExpanded]=useState(false),id=useId();
 return <section className="help-topic"><h3><button type="button" aria-expanded={expanded} aria-controls={id} onClick={()=>setExpanded(value=>!value)}>{topic.title}<CaretDown size={16} className={expanded?'expanded':''}/></button></h3><div id={id} hidden={!expanded}><p>{topic.text}</p></div></section>;
}
