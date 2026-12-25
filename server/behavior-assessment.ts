import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import {isValidDateString} from '../shared/contracts.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';
import type {Database} from './db.js';
import {fail,requireSuperAdmin,requireUser,type User} from './auth.js';
import {requireCurrentActor} from './actor.js';

const date=z.string().refine(value=>!value.startsWith('0000-')&&isValidDateString(value),'请填写有效的统计日期');
const assessmentQuery=z.object({from:date,to:date});
const heartbeatBody=z.object({activeSeconds:z.number().int().min(1).max(90)}).strict();
const internalRoles=['buyer','follower','admin','superadmin'] as const;
const trackingKey='behavior_assessment_tracking_started_at';
const actions={
 login:AUDIT_ACTIONS.FEISHU_LOGIN,
 create:AUDIT_ACTIONS.CREATE_MANUAL_ORDER,
 publish:AUDIT_ACTIONS.PUBLISH_ORDER,
 update:AUDIT_ACTIONS.UPDATE_ORDER,
 change:[AUDIT_ACTIONS.CONFIRM_CONTRACT_NOTICE,AUDIT_ACTIONS.CONFIRM_AND_NOTIFY_CONTRACT_NOTICE,AUDIT_ACTIONS.PROXY_CONFIRM_CONTRACT_NOTICE],
 review:[AUDIT_ACTIONS.ADOPT_SOURCE_DETAILS,AUDIT_ACTIONS.ADOPT_SOURCE_ORDER_TYPE,AUDIT_ACTIONS.CONFIRM_SOURCE_DIFFERENCES]
};

function isPurchaser(user:User){
 return internalRoles.some(role=>role===user.role)&&(user.role==='buyer'||user.is_buyer)
  &&!!user.union_id&&!user.union_id.startsWith('demo-feishu-');
}

export async function registerBehaviorAssessment(app:FastifyInstance,db:Database){
 app.post('/api/behavior-assessment/heartbeat',async req=>{
  if(!isPurchaser(requireUser(req)))fail(403,'当前账号不具备采购员身份');
  const {activeSeconds}=heartbeatBody.parse(req.body);
  await db.transaction(async c=>{
   const actor=await requireCurrentActor(c,req);
   if(!isPurchaser(actor))fail(403,'当前账号不具备采购员身份');
   await c.query(
    `INSERT INTO behavior_activity_progress(user_id,recorded_through)
     VALUES($1,'-infinity') ON CONFLICT(user_id) DO NOTHING`,[actor.id]
   );
   await c.query('SELECT 1 FROM behavior_activity_progress WHERE user_id=$1 FOR UPDATE',[actor.id]);
   // One cursor per purchaser prevents overlapping intervals from different windows or sign-ins.
   await c.query(
    `WITH current_clock AS (
       SELECT date_trunc('second',clock_timestamp()) AS end_at
     ), active_window AS (
       SELECT end_at,GREATEST(p.recorded_through,end_at-make_interval(secs=>$2),
         date_trunc('second',m.value::timestamptz)) AS start_at
       FROM current_clock CROSS JOIN behavior_activity_progress p
       JOIN app_metadata m ON m.key=$3 WHERE p.user_id=$1
     ), days AS (
       SELECT stamp::date AS activity_date,
        EXTRACT(EPOCH FROM LEAST(end_at,(stamp+interval '1 day') AT TIME ZONE 'Asia/Shanghai')
          - GREATEST(start_at,stamp AT TIME ZONE 'Asia/Shanghai'))::int AS seconds
       FROM active_window CROSS JOIN LATERAL generate_series(
        date_trunc('day',start_at AT TIME ZONE 'Asia/Shanghai'),
        date_trunc('day',end_at AT TIME ZONE 'Asia/Shanghai'),interval '1 day'
       ) AS stamp
     ), recorded AS (
       INSERT INTO behavior_activity_daily(user_id,activity_date,active_seconds)
        SELECT $1,activity_date,seconds FROM days WHERE seconds>0
       ON CONFLICT(user_id,activity_date) DO UPDATE
        SET active_seconds=behavior_activity_daily.active_seconds+EXCLUDED.active_seconds
     )
     UPDATE behavior_activity_progress p SET recorded_through=GREATEST(p.recorded_through,w.end_at)
      FROM active_window w WHERE p.user_id=$1`,[actor.id,activeSeconds,trackingKey]
   );
  });
  return {ok:true};
 });

 app.get('/api/behavior-assessment',async req=>{
  requireSuperAdmin(req);
  const {from,to}=assessmentQuery.parse(req.query);
  if(from>to)fail(400,'开始日期不能晚于结束日期');
  if(Date.parse(to)-Date.parse(from)>365*86_400_000)fail(400,'统计区间不能超过366天');
  const [results,tracking]=await Promise.all([
   db.query(
    `WITH purchasers AS (
       SELECT id,display_name,avatar_url,active FROM app_users
       WHERE role=ANY($10::text[]) AND (role='buyer' OR is_buyer)
         AND union_id IS NOT NULL AND union_id NOT LIKE 'demo-feishu-%'
     ), audit_stats AS (
       SELECT a.actor_id,
        COUNT(*) FILTER (WHERE a.action=$3)::int AS login_count,
        COUNT(DISTINCT (a.created_at AT TIME ZONE 'Asia/Shanghai')::date)
         FILTER (WHERE a.action=$3)::int AS login_days,
        MAX(a.created_at) FILTER (WHERE a.action=$3) AS last_login_at,
        COUNT(*) FILTER (WHERE a.action=$4)::int AS created_order_count,
        COUNT(*) FILTER (WHERE a.action=$5)::int AS published_order_count,
        COUNT(*) FILTER (WHERE a.action=$6)::int AS order_update_count,
        COUNT(*) FILTER (WHERE a.action=ANY($7::text[]))::int AS contract_change_count,
        COUNT(*) FILTER (WHERE a.action=ANY($8::text[]))::int AS source_review_count
       FROM audit_logs a JOIN purchasers p ON p.id=a.actor_id
       WHERE a.created_at>=($1::date::timestamp AT TIME ZONE 'Asia/Shanghai')
         AND a.created_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
         AND a.action=ANY($9::text[])
       GROUP BY a.actor_id
     ), activity_stats AS (
       SELECT d.user_id,SUM(d.active_seconds)::int AS active_seconds,COUNT(*)::int AS active_days
       FROM behavior_activity_daily d JOIN purchasers p ON p.id=d.user_id
       WHERE d.activity_date BETWEEN $1::date AND $2::date AND d.active_seconds>0
       GROUP BY d.user_id
     ), supplier_stats AS (
       SELECT buyer_id,COUNT(*)::int AS responsible_supplier_count FROM suppliers
       WHERE active AND buyer_id IS NOT NULL GROUP BY buyer_id
     )
     SELECT p.id,p.display_name,p.avatar_url,p.active,
      COALESCE(s.responsible_supplier_count,0)::int AS responsible_supplier_count,
      COALESCE(a.login_count,0)::int AS login_count,
      COALESCE(a.login_days,0)::int AS login_days,a.last_login_at,
      COALESCE(t.active_seconds,0)::int AS active_seconds,COALESCE(t.active_days,0)::int AS active_days,
      COALESCE(a.created_order_count,0)::int AS created_order_count,
      COALESCE(a.published_order_count,0)::int AS published_order_count,
      COALESCE(a.order_update_count,0)::int AS order_update_count,
      COALESCE(a.contract_change_count,0)::int AS contract_change_count,
      COALESCE(a.source_review_count,0)::int AS source_review_count
     FROM purchasers p
     LEFT JOIN audit_stats a ON a.actor_id=p.id
     LEFT JOIN activity_stats t ON t.user_id=p.id
     LEFT JOIN supplier_stats s ON s.buyer_id=p.id
     ORDER BY p.display_name,p.id`,
    [from,to,actions.login,actions.create,actions.publish,actions.update,actions.change,actions.review,
     [actions.login,actions.create,actions.publish,actions.update,...actions.change,...actions.review],internalRoles]
   ),
   db.query<{value:string}>('SELECT value FROM app_metadata WHERE key=$1',[trackingKey])
  ]);
  return {rows:results.rows,trackingStartedAt:tracking.rows[0]?.value??null};
 });
}
