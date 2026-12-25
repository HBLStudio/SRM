import type {Config} from './config.js';
import type {Database} from './db.js';
import {audit} from './auth.js';
import {beijingDate,formatBeijingDate} from './context.js';
import {enqueueOutbox,type OutboxTask} from './outbox.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';
import {OVERDUE_SQL} from './order-query.js';

type FeishuTokenCache={token:string;expiresAt:number}|null;
let cachedTenantToken:FeishuTokenCache=null;

async function getTenantAccessToken(config:Config,signal?:AbortSignal):Promise<string>{
 if(!config.feishuAppId||!config.feishuAppSecret){
  throw new Error('未配置飞书应用凭据');
 }
 const now=Date.now();
 if(cachedTenantToken&&cachedTenantToken.expiresAt>now+60_000){
  return cachedTenantToken.token;
 }
 const res=await fetch('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal',{
  method:'POST',
  headers:{'Content-Type':'application/json'},
  body:JSON.stringify({app_id:config.feishuAppId,app_secret:config.feishuAppSecret}),
  signal:signal??AbortSignal.timeout(10_000)
 });
 const data=await res.json().catch(()=>null) as {code?:number;tenant_access_token?:string;expire?:number;msg?:string}|null;
 if(!res.ok||data?.code!==0||!data?.tenant_access_token){
  throw new Error('获取飞书应用令牌失败');
 }
 cachedTenantToken={token:data.tenant_access_token,expiresAt:now+Math.max(300,Number(data.expire??7200))*1000};
 return cachedTenantToken.token;
}

export async function sendFeishuCardToUnionId(
 config:Config,
 unionId:string,
 title:string,
 lines:string[],
 actionUrl?:string,
 signal?:AbortSignal
):Promise<{sent:boolean;skippedReason?:string;messageId?:string}>{
 if(!config.feishuNotifyEnabled){
  return {sent:false,skippedReason:'feishu_notify_disabled'};
 }
 if(!config.feishuAppId||!config.feishuAppSecret){
  return {sent:false,skippedReason:'feishu_not_configured'};
 }
 const token=await getTenantAccessToken(config,signal);
 const elements:Array<Record<string,unknown>>=[
  {tag:'div',text:{tag:'lark_md',content:lines.join('\n')}}
 ];
 if(actionUrl){
  elements.push({
   tag:'action',
   actions:[{
    tag:'button',
    text:{tag:'plain_text',content:'打开尚达 SRM 查看'},
    type:'primary',
    url:actionUrl
   }]
  });
 }
 const card={
  config:{wide_screen_mode:true},
  header:{title:{tag:'plain_text',content:title},template:'blue'},
  elements
 };
 const res=await fetch('https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=union_id',{
  method:'POST',
  headers:{
   'Content-Type':'application/json',
   Authorization:`Bearer ${token}`
  },
  body:JSON.stringify({
   receive_id:unionId,
   msg_type:'interactive',
   content:JSON.stringify(card)
  }),
  signal:signal??AbortSignal.timeout(15_000)
 });
 const data=await res.json().catch(()=>null) as {code?:number;data?:{message_id?:string};msg?:string}|null;
 if(!res.ok||data?.code!==0){
  // Gracefully surface permission error without leaking secrets
  const errCode=data?.code??res.status;
  throw new Error(`飞书消息发送未通过（错误码 ${errCode}）`);
 }
 return {sent:true,messageId:data?.data?.message_id};
}

export function getBeijingParts(now=new Date()):{ymd:string;weekday:number;hour:number;minute:number}{
 const parts=new Intl.DateTimeFormat('en-CA',{
  timeZone:'Asia/Shanghai',
  year:'numeric',month:'2-digit',day:'2-digit',
  weekday:'short',hour:'2-digit',minute:'2-digit',hour12:false
 }).formatToParts(now);
 const byType=new Map(parts.map(p=>[p.type,p.value]));
 const weekdayMap:Record<string,number>={Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6};
 return {
  ymd:`${byType.get('year')}-${byType.get('month')}-${byType.get('day')}`,
  weekday:weekdayMap[byType.get('weekday')??'']??0,
  hour:Number(byType.get('hour')??0),
  minute:Number(byType.get('minute')??0)
 };
}

export function detectDigestSlot(now=new Date()):{ymd:string;slot:'morning'|'afternoon'}|null{
 const p=getBeijingParts(now);
 // Workdays Mon(1) - Fri(5)
 if(p.weekday===0||p.weekday===6)return null;
 const mins=p.hour*60+p.minute;
 // 09:30 - 09:59 window for morning slot
 if(mins>=9*60+30&&mins<10*60)return {ymd:p.ymd,slot:'morning'};
 // 14:30 - 14:59 window for afternoon slot
 if(mins>=14*60+30&&mins<15*60)return {ymd:p.ymd,slot:'afternoon'};
 return null;
}

/**
 * Scan overdue pending changes (24h warning / 48h supervisor escalation; 12h/24h for cancel pause)
 * and enqueue workday digest cards for buyers and followers.
 */
export async function runEscalationAndDigestScan(
 db:Database,
 config:Config,
 options?:{now?:Date;forceDigestSlot?:'morning'|'afternoon'}
):Promise<{escalated24h:number;escalated48h:number;digestsQueued:number}>{
 const now=options?.now??new Date();
 let escalated24h=0;
 let escalated48h=0;
 let digestsQueued=0;

 // 1. Scan overdue pending/resuming changes notified by buyer but unconfirmed by supplier
 const overdueChanges=(await db.query(
  `SELECT c.id,c.order_id,c.kind,c.status,c.notified_at,c.received_at,c.escalated_24h_at,c.escalated_48h_at,
    o.purchase_no,o.display_no,o.execution->>'sku' AS sku,o.supplier_id,
    s.name AS supplier_name,bu.union_id AS buyer_union_id,bu.display_name AS buyer_name,
    EXTRACT(EPOCH FROM ($1::timestamptz - c.notified_at))/3600.0 AS hours_elapsed
   FROM order_changes c
   JOIN orders o ON o.id=c.order_id
   LEFT JOIN suppliers s ON s.id=o.supplier_id
   LEFT JOIN app_users bu ON bu.id=s.buyer_id AND bu.active
   WHERE c.status IN ('pending','resuming')
     AND c.notified_at IS NOT NULL
     AND (c.escalated_24h_at IS NULL OR c.escalated_48h_at IS NULL)`,
  [now.toISOString()]
 )).rows;

 const adminUnionIds=(await db.query<{union_id:string}>(
  `SELECT union_id FROM app_users WHERE active AND role IN ('superadmin','admin') AND union_id IS NOT NULL`
 )).rows.map(r=>r.union_id);

 for(const ch of overdueChanges){
  const hours=Number(ch.hours_elapsed??0);
  const firstThreshold=ch.kind==='cancel'?12:24;
  const secondThreshold=ch.kind==='cancel'?24:48;
  const orderLabel=ch.purchase_no||ch.display_no;
  const kindLabel=ch.kind==='cancel'?'取消/停产通知':'订单变更确认';

  if(!ch.escalated_24h_at&&hours>=firstThreshold){
   await db.transaction(async c=>{
    const updated=await c.query(
     `UPDATE order_changes SET escalated_24h_at=$2 WHERE id=$1 AND escalated_24h_at IS NULL RETURNING id`,
     [ch.id,now.toISOString()]
    );
    if(!updated.rowCount)return;
    escalated24h+=1;
    await audit(c,null,AUDIT_ACTIONS.ESCALATE_OVERDUE_CHANGE,ch.order_id,ch.supplier_id,{
     changeId:ch.id,level:'24h',reason:`${kindLabel}已超过 ${firstThreshold} 小时未获供应商确认`
    });
    if(config.feishuNotifyEnabled&&ch.buyer_union_id){
     await enqueueOutbox(c,{
      topic:'feishu.change_escalation',
      dedupeKey:`feishu:esc24:${ch.id}`,
      payload:{
       unionId:ch.buyer_union_id,
       orderId:ch.order_id,
       title:`尚达 SRM 提醒：${kindLabel}超 ${firstThreshold} 小时未确认`,
       lines:[
        `**供应商**：${ch.supplier_name??'未知供应商'}`,
        `**订单 / SKU**：${orderLabel} / ${ch.sku??''}`,
        `**说明**：已通知超过 ${Math.floor(hours)} 小时，供应商尚未确认，请及时跟进。`
       ]
      }
     });
    }
   });
  }

  if(!ch.escalated_48h_at&&hours>=secondThreshold){
   await db.transaction(async c=>{
    const updated=await c.query(
     `UPDATE order_changes SET escalated_48h_at=$2, escalated_24h_at=COALESCE(escalated_24h_at,$2) WHERE id=$1 AND escalated_48h_at IS NULL RETURNING id`,
     [ch.id,now.toISOString()]
    );
    if(!updated.rowCount)return;
    escalated48h+=1;
    await audit(c,null,AUDIT_ACTIONS.ESCALATE_OVERDUE_CHANGE,ch.order_id,ch.supplier_id,{
     changeId:ch.id,level:'48h',reason:`${kindLabel}已超过 ${secondThreshold} 小时未获供应商确认，已升级提醒主管`
    });
    if(config.feishuNotifyEnabled){
     const recipients=[...new Set([...(ch.buyer_union_id?[ch.buyer_union_id]:[]),...adminUnionIds])];
     for(const unionId of recipients){
      await enqueueOutbox(c,{
       topic:'feishu.change_escalation',
       dedupeKey:`feishu:esc48:${ch.id}:${unionId}`,
       payload:{
        unionId,
        orderId:ch.order_id,
        title:`尚达 SRM 升级预警：${kindLabel}超 ${secondThreshold} 小时未确认`,
        lines:[
         `**供应商**：${ch.supplier_name??'未知供应商'}（采购：${ch.buyer_name??'待分配'}）`,
         `**订单 / SKU**：${orderLabel} / ${ch.sku??''}`,
         `**说明**：已超时 ${Math.floor(hours)} 小时未确认，已自动升级抄送管理员。`
        ]
       }
      });
     }
    }
   });
  }
 }

 // 2. Workday digest scheduling (09:30 / 14:30 Beijing time)
 const detected=options?.forceDigestSlot?{ymd:formatBeijingDate(now),slot:options.forceDigestSlot}:detectDigestSlot(now);
 if(!detected||!config.feishuNotifyEnabled){
  return {escalated24h,escalated48h,digestsQueued};
 }

 // Buyers digest
 const buyerStats=(await db.query(
  `SELECT u.id,u.union_id,u.display_name,
    count(*) FILTER (WHERE o.status='review')::int AS pending_publish,
    count(*) FILTER (WHERE ${OVERDUE_SQL})::int AS overdue_count,
    count(*) FILTER (WHERE o.status='published' AND o.effective_quantity>o.shipped_quantity AND NULLIF(o.execution->>'dueDate','')=$1)::int AS due_today,
    count(*) FILTER (WHERE o.status='published' AND o.effective_quantity>o.shipped_quantity AND o.promised_ship_date IS NOT NULL AND NULLIF(o.execution->>'dueDate','') IS NOT NULL AND o.promised_ship_date::text > o.execution->>'dueDate')::int AS promised_late,
    (SELECT count(*)::int FROM order_changes oc JOIN orders o2 ON o2.id=oc.order_id JOIN suppliers s2 ON s2.id=o2.supplier_id
      WHERE s2.buyer_id=u.id AND oc.status IN ('pending','resuming') AND oc.escalated_24h_at IS NOT NULL) AS escalated_changes,
    (SELECT count(*)::int FROM shipments sh JOIN orders o3 ON o3.id=sh.order_id JOIN suppliers s3 ON s3.id=o3.supplier_id
      WHERE s3.buyer_id=u.id AND sh.created_at >= $2::timestamptz - interval '24 hours') AS recent_shipments
   FROM app_users u
   JOIN suppliers s ON s.buyer_id=u.id AND s.active
   LEFT JOIN orders o ON o.supplier_id=s.id
   WHERE u.active AND u.union_id IS NOT NULL AND (u.role='buyer' OR u.is_buyer)
   GROUP BY u.id,u.union_id,u.display_name`,
  [detected.ymd,now.toISOString()]
 )).rows;

 for(const b of buyerStats){
  const totalAttention=Number(b.pending_publish)+Number(b.overdue_count)+Number(b.due_today)+Number(b.promised_late)+Number(b.escalated_changes);
  if(totalAttention===0&&Number(b.recent_shipments)===0)continue;
  const lines:string[]=[
   `${b.display_name}，这是你的尚达 SRM ${detected.slot==='morning'?'上午':'下午'}待办汇总（${detected.ymd}）：`
  ];
  if(Number(b.pending_publish)>0)lines.push(`• **待下发订单**：${b.pending_publish} 笔`);
  if(Number(b.overdue_count)>0)lines.push(`• **已逾期未发齐**：${b.overdue_count} 笔`);
  if(Number(b.due_today)>0)lines.push(`• **今日到期**：${b.due_today} 笔`);
  if(Number(b.promised_late)>0)lines.push(`• **供应商预计交期晚于最晚交期**：${b.promised_late} 笔`);
  if(Number(b.escalated_changes)>0)lines.push(`• **超期未确认变更/停产**：${b.escalated_changes} 笔`);
  if(Number(b.recent_shipments)>0)lines.push(`• **近 24 小时新发货**：${b.recent_shipments} 笔`);
  await db.transaction(async c=>{
   const dedupeKey=`feishu:digest:${detected.ymd}:${detected.slot}:buyer:${b.union_id}`;
   const existed=(await c.query('SELECT 1 FROM outbox_tasks WHERE dedupe_key=$1',[dedupeKey])).rowCount;
   if(existed)return;
   await enqueueOutbox(c,{
    topic:'feishu.digest_notify',
    dedupeKey,
    payload:{
     unionId:b.union_id,
     title:`尚达 SRM 采购待办汇总（${detected.ymd}）`,
     lines
    }
   });
   digestsQueued+=1;
  });
 }

 // Followers digest (only PCM-pushed orders assigned to active followers)
 const followerStats=(await db.query(
  `SELECT u.id,u.union_id,u.display_name,
    count(*) FILTER (WHERE ${OVERDUE_SQL})::int AS overdue_count,
    count(*) FILTER (WHERE o.status='published' AND o.effective_quantity>o.shipped_quantity AND o.promised_ship_date IS NOT NULL AND NULLIF(o.execution->>'dueDate','') IS NOT NULL AND o.promised_ship_date::text > o.execution->>'dueDate')::int AS promised_late,
    (SELECT count(*)::int FROM shipments sh JOIN orders o3 ON o3.id=sh.order_id
      WHERE o3.order_source='aibj' AND o3.source_snapshot->>'跟单员飞书统一身份'=u.union_id
        AND sh.created_at >= $1::timestamptz - interval '24 hours') AS recent_shipments
   FROM app_users u
   JOIN orders o ON o.order_source='aibj' AND o.source_snapshot->>'跟单员飞书统一身份'=u.union_id
   WHERE u.active AND u.union_id IS NOT NULL AND u.role='follower'
   GROUP BY u.id,u.union_id,u.display_name`,
  [now.toISOString()]
 )).rows;

 for(const f of followerStats){
  if(Number(f.overdue_count)===0&&Number(f.promised_late)===0&&Number(f.recent_shipments)===0)continue;
  const lines:string[]=[
   `${f.display_name}，你负责的尚达 PCM 订单在 SRM 的最新交付动态（${detected.ymd}）：`
  ];
  if(Number(f.overdue_count)>0)lines.push(`• **已逾期未发齐**：${f.overdue_count} 笔`);
  if(Number(f.promised_late)>0)lines.push(`• **供应商预计交期延后**：${f.promised_late} 笔`);
  if(Number(f.recent_shipments)>0)lines.push(`• **近 24 小时新发货**：${f.recent_shipments} 笔`);
  await db.transaction(async c=>{
   const dedupeKey=`feishu:digest:${detected.ymd}:${detected.slot}:follower:${f.union_id}`;
   const existed=(await c.query('SELECT 1 FROM outbox_tasks WHERE dedupe_key=$1',[dedupeKey])).rowCount;
   if(existed)return;
   await enqueueOutbox(c,{
    topic:'feishu.digest_notify',
    dedupeKey,
    payload:{
     unionId:f.union_id,
     title:`尚达 SRM 跟单交付提醒（${detected.ymd}）`,
     lines
    }
   });
   digestsQueued+=1;
  });
 }

 return {escalated24h,escalated48h,digestsQueued};
}

export async function handleFeishuOutboxTask(config:Config,task:OutboxTask,signal:AbortSignal){
 const unionId=typeof task.payload?.unionId==='string'?task.payload.unionId:'';
 const title=typeof task.payload?.title==='string'?task.payload.title:'尚达 SRM 提醒';
 const lines=Array.isArray(task.payload?.lines)?task.payload.lines.map(String):[];
 const orderId=typeof task.payload?.orderId==='string'?task.payload.orderId:'';
 if(!unionId||!lines.length)throw new Error('飞书提醒任务缺少接收人或内容');
 const actionUrl=config.origin?(orderId?`${config.origin.replace(/\/+$/,'')}/orders?${new URLSearchParams({order:orderId})}`:`${config.origin.replace(/\/+$/,'')}/orders`):undefined;
 await sendFeishuCardToUnionId(config,unionId,title,lines,actionUrl,signal);
}

export function startEscalationAndDigestTimer(db:Database,config:Config,intervalMs=5*60*1000):()=>Promise<void>{
 let stopped=false;
 let active:Promise<void>|null=null;
 const run=()=>{
  if(stopped||active)return;
  active=runEscalationAndDigestScan(db,config).then(()=>{}).catch(()=>{
   console.error('尚达 SRM 待办汇总与超期升级巡检异常');
  }).finally(()=>{active=null;});
 };
 const timer=setInterval(run,intervalMs);
 timer.unref();
 // Initial lightweight scan after startup
 const initTimer=setTimeout(run,15_000);
 initTimer.unref();
 return async()=>{
  stopped=true;
  clearTimeout(initTimer);
  clearInterval(timer);
  if(active)await active;
 };
}
