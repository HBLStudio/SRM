import {useEffect,useState} from 'react';
import {Activity,ClipboardPlus,Clock3,LogIn,RefreshCw,Send,UsersRound} from 'lucide-react';
import {isValidDateString} from '../shared/contracts';
import {api,today} from './api';
import {Avatar} from './Avatar';
import {ErrorBox,Loading} from './common';

type BehaviorRow={
 id:string;display_name:string;avatar_url:string|null;active:boolean;responsible_supplier_count:number;
 login_count:number;login_days:number;last_login_at:string|null;active_seconds:number;active_days:number;
 created_order_count:number;published_order_count:number;order_update_count:number;
 contract_change_count:number;source_review_count:number;
};
type AssessmentResponse={rows:BehaviorRow[];trackingStartedAt:string|null};
type DateRange={from:string;to:string};
type AssessmentLoad={key:string;result?:AssessmentResponse;error?:string};

const dateFormatter=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'});
const timeFormatter=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

function presetRange(days:number):DateRange{
 const to=today();
 const from=new Date(Date.parse(to)-(days-1)*86_400_000).toISOString().slice(0,10);
 return {from,to};
}
function duration(seconds:number){
 const hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60);
 if(hours)return hours+'小时'+minutes+'分';
 if(minutes)return minutes+'分';
 return seconds+'秒';
}
function useAssessment(range:DateRange,retry:number){
 const {from,to}=range;
 const key=[from,to,retry].join('/');
 const [load,setLoad]=useState<AssessmentLoad|null>(null);
 useEffect(()=>{
  let current=true;
  const query=new URLSearchParams({from,to});
  void api<AssessmentResponse>('/behavior-assessment?'+query)
   .then(result=>{if(current)setLoad({key,result});})
   .catch(reason=>{if(current)setLoad({key,error:(reason as Error).message||'行为评估读取失败，请重试。'});});
  return()=>{current=false;};
 },[from,to,key]);
 return load?.key===key?load:null;
}

export function BehaviorAssessmentPage(){
 const [range,setRange]=useState(()=>presetRange(30));
 const [draft,setDraft]=useState(range);
 const [rangeError,setRangeError]=useState('');
 const [search,setSearch]=useState('');
 const [retry,setRetry]=useState(0);
 const load=useAssessment(range,retry);
 const response=load?.result;
 const nameQuery=search.trim().toLocaleLowerCase('zh-CN');
 const rows=(response?.rows??[]).filter(row=>row.display_name.toLocaleLowerCase('zh-CN').includes(nameQuery));
 const trackingDate=response?.trackingStartedAt?dateFormatter.format(new Date(response.trackingStartedAt)):null;
 const hasActivityCoverage=!!trackingDate&&range.to>=trackingDate;
 const totals=rows.reduce((sum,row)=>({
  logins:sum.logins+row.login_count,loginDays:sum.loginDays+row.login_days,activeSeconds:sum.activeSeconds+row.active_seconds,
  created:sum.created+row.created_order_count,published:sum.published+row.published_order_count,
  people:sum.people+Number(!!(row.login_count||row.active_seconds||row.created_order_count||row.published_order_count||row.order_update_count||row.contract_change_count||row.source_review_count))
 }),{logins:0,loginDays:0,activeSeconds:0,created:0,published:0,people:0});
 const summary=[
  {label:'有使用记录的采购员',value:totals.people+' 人',icon:<UsersRound size={18}/>},
  {label:'登录次数',value:totals.logins,icon:<LogIn size={18}/>},
  {label:'登录天数合计',value:totals.loginDays+' 人日',icon:<Activity size={18}/>},
  {label:'活跃时长合计',value:hasActivityCoverage?duration(totals.activeSeconds):'—',icon:<Clock3 size={18}/>},
  {label:'新建采购订单',value:totals.created,icon:<ClipboardPlus size={18}/>},
  {label:'下发订单',value:totals.published,icon:<Send size={18}/>}
 ];
 const metrics:[string,(row:BehaviorRow)=>number|string][]=[
  ['登录次数',row=>row.login_count],['登录天数',row=>row.login_days],
  ['活跃时长',row=>hasActivityCoverage?duration(row.active_seconds):'—'],['活跃天数',row=>hasActivityCoverage?row.active_days:'—'],
  ['新建采购订单',row=>row.created_order_count],['下发订单',row=>row.published_order_count],
  ['订单维护',row=>row.order_update_count],['变更办理',row=>row.contract_change_count],
  ['来源核对',row=>row.source_review_count],['当前负责供应商',row=>row.responsible_supplier_count],
  ['区间内最近登录',row=>row.last_login_at?timeFormatter.format(new Date(row.last_login_at)):'—']
 ];
 const refresh=()=>setRetry(value=>value+1);
 function selectRange(next:DateRange){
  setRangeError('');
  setDraft(next);
  setRange(next);
 }
 function applyDates(){
  if(!isValidDateString(draft.from)||!isValidDateString(draft.to))return setRangeError('请填写开始和结束日期。');
  if(draft.from>draft.to)return setRangeError('开始日期不能晚于结束日期。');
  if(draft.to>today())return setRangeError('结束日期不能晚于今天。');
  if(Date.parse(draft.to)-Date.parse(draft.from)>365*86_400_000)return setRangeError('统计区间不能超过366天。');
  selectRange(draft);
 }
 return <section className="behavior-assessment" aria-labelledby="behavior-assessment-title">
  <div className="behavior-heading">
   <h1 id="behavior-assessment-title">行为评估</h1>
   <button type="button" className="button" onClick={refresh} disabled={!load}><RefreshCw size={16}/>刷新数据</button>
  </div>
  <form className="behavior-filters" aria-label="统计范围" noValidate onSubmit={event=>{event.preventDefault();applyDates();}}>
   <div className="behavior-presets" role="group" aria-label="常用统计区间">
    {[7,30,90].map(days=>{
     const preset=presetRange(days);
     return <button type="button" key={days} className="button button-small" aria-pressed={range.from===preset.from&&range.to===preset.to} onClick={()=>selectRange(preset)}>近{days}天</button>;
    })}
   </div>
   <label>开始日期<input type="date" value={draft.from} max={draft.to||today()} onChange={event=>{setDraft({...draft,from:event.target.value});setRangeError('');}}/></label>
   <label>结束日期<input type="date" value={draft.to} min={draft.from} max={today()} onChange={event=>{setDraft({...draft,to:event.target.value});setRangeError('');}}/></label>
   <button type="submit" className="button">应用日期</button>
   <label className="behavior-search">查找采购员<input type="search" placeholder="输入姓名" value={search} onChange={event=>setSearch(event.target.value)}/></label>
   {rangeError&&<p className="behavior-range-error field-err" role="alert">{rangeError}</p>}
  </form>
  {!load&&<Loading/>}
  {load?.error&&<ErrorBox message={load.error} retry={refresh}/>}
  {response&&<>
   <div className="behavior-summary" aria-label="区间统计汇总">{summary.map(item=><article key={item.label} className="behavior-summary-card"><span>{item.icon}{item.label}</span><strong>{item.value}</strong></article>)}</div>
   <div className="behavior-scope-note">
    <p>{range.from} 至 {range.to} · {rows.length} 位采购员{trackingDate&&' · 活跃时长自 '+trackingDate+' 起估算'}</p>
    {!hasActivityCoverage&&<p>所选日期暂无活跃时长统计。</p>}
    <details><summary>统计口径</summary><ul>
     <li>登录次数来自成功的飞书登录记录，登录天数按中国标准时间的自然日去重。</li>
     <li>活跃时长按前台使用估算，离开页面或连续 5 分钟无操作后暂停。同一账号的重叠时段只计一次，活跃天数按有累计时长的日期计算。</li>
     <li>新建采购订单统计在尚达 SRM 成功创建的订单，Excel 批量新增按每笔计一次。尚达 PCM 推送单从下发等采购员实际办理环节计入。</li>
     <li>订单维护、变更办理和来源核对按系统记录中的已保存操作计数。当前负责供应商取供应商管理中当前启用的档案。</li>
    </ul></details>
   </div>
   {rows.length===0?<div className="behavior-empty">{nameQuery?'没有找到匹配的采购员。':'当前没有可统计的采购员。'}</div>:<>
    <div className="behavior-table-wrap" tabIndex={0} role="region" aria-label="采购员行为统计表">
     <table className="behavior-table">
      <thead><tr><th scope="col">采购员</th><th scope="col">账号状态</th>{metrics.map(([label])=><th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.id}>
       <th scope="row"><span className="behavior-person"><Avatar name={row.display_name} url={row.avatar_url}/><span>{row.display_name}</span></span></th>
       <td><span className={row.active?'behavior-state is-active':'behavior-state'}>{row.active?'已启用':'已停用'}</span></td>
       {metrics.map(([label,value])=><td key={label}>{value(row)}</td>)}
      </tr>)}</tbody>
     </table>
    </div>
    <div className="behavior-mobile-list">{rows.map(row=><article className="behavior-mobile-card" key={row.id}>
     <header><span className="behavior-person"><Avatar name={row.display_name} url={row.avatar_url}/><strong>{row.display_name}</strong></span><span className={row.active?'behavior-state is-active':'behavior-state'}>{row.active?'已启用':'已停用'}</span></header>
     <dl>{metrics.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value(row)}</dd></div>)}</dl>
    </article>)}</div>
   </>}
  </>}
 </section>;
}
