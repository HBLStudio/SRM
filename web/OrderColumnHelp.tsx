import {useCallback,useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {AlignLeft,Calculator,CalendarDays,CircleDot,CircleHelp,Combine,Hash,Image,LockKeyhole,Pencil,UserRound,UsersRound,Workflow} from 'lucide-react';

const columnTypes={
 category:'status',orderType:'status',status:'status',unit:'status',material:'status',style:'status',
 supplier:'text',follower:'person',purchaseDate:'time',dueDate:'time',productImage:'image',finalImage:'image',
 effectiveQuantity:'number',shippedQuantity:'number',remainingQuantity:'number',silverPrice:'number',stoneWeight:'number',singleSilverWeight:'number',totalSilverWeight:'number',laborFee:'number',versionFee:'number',sampleFee:'number',totalAmount:'number',
} as const;
const typeIcons={text:AlignLeft,status:CircleDot,person:UserRound,time:CalendarDays,image:Image,number:Hash};

export function orderColumnIcon(id:string){
 const type=columnTypes[id as keyof typeof columnTypes]??'text',Icon=typeIcons[type];
 return <Icon size={14} aria-hidden="true"/>;
}

const meanings:Record<string,string>={
 number:'采购员填写的业务单号。新建时留空，不由系统生成；同一批次或按规定建立的同供应商填充组可共用。',
 sourceBatchNo:'取自尚达 PCM「合同下单」的实际下发记录。历史没有批次号时留空，后续下发缺号时保留已取得的批次号。',
 category:'订单归属的品类：银、非银、金货或易发配件。',
 orderType:'区分大货和样品。',
 supplier:'这笔订单对应的供货方。未匹配时显示「待关联供应商」。',
 purchaseDate:'下发给供应商时记录的采购日期。尚未下发时显示「待下发」，已下发但没有日期时显示「未记录」。',
 dueDate:'订单当前约定的最晚交货日期。未填写时留空。',
 sku:'用于识别订单产品的 SKU。未填写时留空。',
 productImage:'用于识别订单产品的图片。普通本地生产单取「产品图」，非本地单和历史资料取合同「产品图」；不使用最终确认图片补位。',
 requirements:'供应商执行订单所需的工艺、包装或品质等要求。尚达 PCM 来源订单显示当前采用的生产要求；缺失或清空时显示「未填写」。',
 finalImage:'供供应商确认的图片。普通本地生产单取「最终确认图片」，设计开发单或来源标记从 CAD 同步时取同步的「CAD图」，非本地单和历史资料取「CAD图」；不使用产品图片、LOGO 或包装图补位。',
 effectiveQuantity:'当前应交的采购数量。已生效的数量变更反映在这一列。缺失显示「待核对」，明确的零值保留。',
 shippedQuantity:'本订单在「发货记录」中各批次正式登记的发货数量合计。没有正式发货记录时显示 0。',
 remainingQuantity:'本订单当前仍需交付的数量。',
 unit:'计量采购数量及交付数量的单位。未填写时列表显示「件」。',
 material:'订单产品使用的材质。',
 style:'订单产品的款式。',
 silverPrice:'供应商订单资料中的银价。',
 stoneWeight:'订单产品资料中的石头重量。',
 singleSilverWeight:'单个产品的银重。',
 totalSilverWeight:'这笔订单的银重合计。',
 laborFee:'供应商订单资料中的工费。',
 versionFee:'供应商订单资料中的版费。',
 sampleFee:'供应商订单资料中的样品费。',
 totalAmount:'供应商订单的金额合计。',
 follower:'订单资料中记录的跟单员。',
 notes:'给供应商查看的订单备注。',
 status:'按采购核对、生产协商与实际发货进度展示当前状态。',
};

const formulas:Partial<Record<string,{expression:string;note?:string}>>={
 dueDate:{
  expression:'最晚交期 = 供应商首次下载日期或本款最近一次变更确认日期 + 货期天数',
  note:'未变更按首次下载日期，已变更按供应商确认最新变更的日期。未下载、变更待确认或缺少货期时留空。重复下载不顺延。',
 },
 totalSilverWeight:{
  expression:'总银重 = 采购数量 × 单个银重',
  note:'自建订单按此公式计算（最多保留 4 位小数）；尚达 PCM 来源数量未变更且有总银重时优先沿用来源值，其余情况优先按公式计算，算不出则保留已有值。',
 },
 totalAmount:{
  expression:'合计 = 采购数量 × 工费 + 版费',
  note:'自建订单按此公式计算（最多保留 4 位小数）；尚达 PCM 来源数量未变更且有合计时沿用来源值，金货有来源合计时仍沿用，其余情况优先按公式计算，算不出则保留已有值。',
 },
 remainingQuantity:{
  expression:'剩余数量 = 采购数量 − 已发数量',
  note:'采购数量缺失时显示「待核对」。已发齐时显示 0，剩余数量最低为 0。',
 },
};

const textRules:Partial<Record<string,{rules:string[];note?:string}>>={
 notes:{
  rules:[
   '基础组合：报价单供应商备注 + 工费确认单供应商备注（按创建时间先后换行拼接）',
   '条件追加：生产要求含「我们提供银胚」时，末尾另起一行追加「不消耗银库存」',
  ],
  note:'尚达 PCM 来源订单自动汇总上述两处未撤回的「供应商备注」（去除首尾空白、跳过空项），已有独立行「不消耗银库存」时不重复追加；自建订单直接显示采购员填写内容，未填写时留空。',
 },
};

let activeCloser:(()=>void)|null=null;

export function OrderColumnHelp({id,label,editable,canEditField,onSelect}:{id:string;label:string;editable:boolean;canEditField:boolean;onSelect:()=>void}){
 const tooltipId=useId();
 const trigger=useRef<HTMLButtonElement>(null),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const [position,setPosition]=useState<{left:number;top?:number;bottom?:number;maxHeight:number}|null>(null);
 const cancelTimer=useCallback(()=>clearTimeout(timer.current),[]);
 const closeRef=useRef<()=>void>(()=>{});
 const close=useCallback(()=>{cancelTimer();setPosition(null);if(activeCloser===closeRef.current)activeCloser=null;},[cancelTimer]);
 closeRef.current=close;
 const open=()=>{
  cancelTimer();
  if(position)return;
  timer.current=setTimeout(()=>{
   const rect=trigger.current?.getBoundingClientRect();if(!rect)return;
   if(activeCloser&&activeCloser!==closeRef.current)activeCloser();
   activeCloser=closeRef.current;
   const viewport=document.body.clientWidth;
   const inset=8,gap=6,width=Math.min(368,viewport-inset*2);
   const below=window.innerHeight-rect.bottom-inset-gap,above=rect.top-inset-gap;
   const minHeight=formulas[id]||textRules[id]?380:270;
   const flip=below<minHeight&&above>below;
   setPosition({left:Math.max(inset,Math.min(rect.left,viewport-width-inset)),...(flip?{bottom:window.innerHeight-rect.top+gap}:{top:rect.bottom+gap}),maxHeight:Math.max(0,flip?above:below)});
  },350);
 };
 const leave=()=>{cancelTimer();timer.current=setTimeout(close,150);};
 useEffect(()=>()=>{cancelTimer();if(activeCloser===closeRef.current)activeCloser=null;},[cancelTimer]);
 useEffect(()=>{
  if(!position)return;
  const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')close();};
  const scroll=(event:Event)=>{if(!(event.target instanceof Element&&event.target.closest('.order-column-help')))close();};
  window.addEventListener('keydown',escape);window.addEventListener('scroll',scroll,true);window.addEventListener('resize',close);window.addEventListener('pointerdown',close);
  return()=>{cancelTimer();window.removeEventListener('keydown',escape);window.removeEventListener('scroll',scroll,true);window.removeEventListener('resize',close);window.removeEventListener('pointerdown',close);};
 },[position,close,cancelTimer]);
 const AccessIcon=editable?Pencil:LockKeyhole;
 const formula=formulas[id];
 const textRule=textRules[id];
 return <>
  <button type="button" ref={trigger} aria-label={`${label}字段说明`} aria-describedby={position?tooltipId:undefined} onMouseEnter={open} onMouseLeave={leave} onFocus={open} onBlur={close} onClick={event=>{event.stopPropagation();close();onSelect();}} className="order-column-help-trigger">{label}</button>
  {position&&createPortal(<div id={tooltipId} className="order-column-help" role="tooltip" style={position} onMouseEnter={cancelTimer} onMouseLeave={leave} onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}>
   <div className="order-column-help-head" data-access={editable?'editable':'readonly'} data-field={id}><strong>{label}</strong><span><AccessIcon size={14} aria-hidden="true"/>{editable?'可编辑':'列表只读'}</span></div>
   <dl>
    <div><dt><CircleHelp size={14} aria-hidden="true"/>字段含义</dt><dd>{meanings[id]}</dd></div>
    {formula&&<div><dt><Calculator size={14} aria-hidden="true"/>计算公式</dt><dd><div className="order-help-formula">{formula.expression}</div>{formula.note&&<p>{formula.note}</p>}</dd></div>}
    {textRule&&<div><dt><Combine size={14} aria-hidden="true"/>文本组合规则</dt><dd><div className="order-help-formula order-help-rule">{textRule.rules.map(line=><span key={line}>{line}</span>)}</div>{textRule.note&&<p>{textRule.note}</p>}</dd></div>}
    <div><dt><UsersRound size={14} aria-hidden="true"/>谁可编辑</dt><dd>{canEditField?<><span className="order-help-badge">本单采购负责人</span> <span className="order-help-badge">系统管理员</span> <span className="order-help-badge">超级管理员</span></>:'不能在采购订单列表直接修改。'}</dd></div>
    <div><dt><Workflow size={14} aria-hidden="true"/>可编辑状态</dt><dd>{canEditField?<><span className="order-help-badge">待下发</span><p>{id==='number'?'自建和尚达 PCM 来源订单均可填写；下发后只读。':'仅自建订单；尚达 PCM 来源订单以及已下发订单不可在此修改。'}</p></>:'所有状态均为只读。'}</dd></div>
   </dl>
  </div>,document.body)}
 </>;
}
