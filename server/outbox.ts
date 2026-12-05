import {requireCurrentActor} from './actor.js';
import {randomUUID} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import type {Database,Queryable} from './db.js';
import {audit,fail,requireAdmin} from './auth.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';

export type OutboxTask={
 id:string;topic:string;dedupe_key:string|null;payload:Record<string,unknown>;
 status:'pending'|'processing'|'succeeded'|'dead_letter';
 attempts:number;max_attempts:number;next_attempt_at:string;last_error:string|null;
 lease_token:string|null;lease_expires_at:string|null;
 created_at:string;updated_at:string;
};

/**
 * Enqueue an asynchronous task inside the caller's business transaction (Outbox pattern).
 * Never runs external I/O inside a DB transaction.
 */
export async function enqueueOutbox(
 c:Queryable,
 input:{topic:string;dedupeKey?:string;payload:Record<string,unknown>;maxAttempts?:number}
):Promise<string>{
 if(!Number.isInteger(input.maxAttempts??5)||(input.maxAttempts??5)<1||(input.maxAttempts??5)>100)throw new Error('异步任务最大尝试次数必须为1到100之间的整数');
 const id=randomUUID();
 const res=await c.query(
  `INSERT INTO outbox_tasks(id,topic,dedupe_key,payload,max_attempts)
   VALUES($1,$2,$3,$4,$5)
   ON CONFLICT(dedupe_key) DO NOTHING
   RETURNING id`,
  [id,input.topic,input.dedupeKey??null,JSON.stringify(input.payload),input.maxAttempts??5]
 );
 if(res.rows[0])return res.rows[0].id as string;
 if(input.dedupeKey){
  const existing=(await c.query('SELECT id FROM outbox_tasks WHERE dedupe_key=$1',[input.dedupeKey])).rows[0];
  if(existing)return existing.id as string;
 }
 return id;
}

/**
 * Process one due pending Outbox task with SKIP LOCKED concurrency safety,
 * exponential backoff, and dead-letter transition once max_attempts is reached.
 */
export async function processNextOutboxTask(
 db:Database,
 handler:(task:OutboxTask,signal:AbortSignal)=>Promise<void>,
 options:{leaseMs?:number;handlerTimeoutMs?:number}={}
):Promise<'processed'|'empty'> {
 const leaseMs=options.leaseMs??60_000,handlerTimeoutMs=options.handlerTimeoutMs??55_000;
 if(!Number.isInteger(leaseMs)||leaseMs<1||!Number.isInteger(handlerTimeoutMs)||handlerTimeoutMs<1)throw new Error('异步任务租约和执行超时必须为正整数');
 const leaseToken=randomUUID();
 const claimed=await db.transaction(async c=>{
  for(;;){
   const row=(await c.query<OutboxTask>(
    `SELECT * FROM outbox_tasks
     WHERE (status='pending' AND next_attempt_at<=now())
        OR (status='processing' AND lease_expires_at<=now())
     ORDER BY CASE WHEN status='processing' THEN lease_expires_at ELSE next_attempt_at END ASC,created_at ASC
     LIMIT 1
     FOR UPDATE SKIP LOCKED`
   )).rows[0];
   if(!row)return null;
   if(row.status==='processing'&&row.attempts>=row.max_attempts){
    await c.query("UPDATE outbox_tasks SET status='dead_letter',lease_token=NULL,lease_expires_at=NULL,last_error='任务租约超时且已达到最大尝试次数',updated_at=now() WHERE id=$1",[row.id]);
    continue;
   }
   const updated=(await c.query<OutboxTask>(
    `UPDATE outbox_tasks SET status='processing',attempts=attempts+1,lease_token=$2,
     lease_expires_at=now()+($3 * interval '1 millisecond'),updated_at=now()
     WHERE id=$1 RETURNING *`,[row.id,leaseToken,leaseMs]
   )).rows[0];
   return updated??null;
  }
 });
 if(!claimed)return 'empty';
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),Math.min(handlerTimeoutMs,leaseMs));
 const timeout=new Promise<never>((_,reject)=>controller.signal.addEventListener('abort',()=>reject(new Error('异步任务执行超时')), {once:true}));
 let heartbeatTimer:ReturnType<typeof setInterval>|null=null;
 let renewing=false;
 if(leaseMs>=3000){
  const renewEveryMs=Math.max(1000,Math.floor(leaseMs/3));
  heartbeatTimer=setInterval(()=>{
   if(renewing||controller.signal.aborted)return;
   renewing=true;
   void db.query(
    `UPDATE outbox_tasks SET lease_expires_at=now()+($3 * interval '1 millisecond'),updated_at=now()
     WHERE id=$1 AND status='processing' AND lease_token=$2`,
    [claimed.id,leaseToken,leaseMs]
   ).then(res=>{
    if(res.rowCount===0&&heartbeatTimer){clearInterval(heartbeatTimer);heartbeatTimer=null;}
   }).catch(()=>{}).finally(()=>{renewing=false;});
  },renewEveryMs);
  heartbeatTimer.unref?.();
 }
 try{
  await Promise.race([handler(claimed,controller.signal),timeout]);
  await db.query("UPDATE outbox_tasks SET status='succeeded',last_error=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=now() WHERE id=$1 AND status='processing' AND lease_token=$2",[claimed.id,leaseToken]);
 }catch(error){
  const message=error instanceof Error&&error.message&&!/secret|token|password|authorization|bearer/i.test(error.message)?error.message.slice(0,500):'异步任务执行失败';
  const dead=claimed.attempts>=claimed.max_attempts;
  const baseDelay=Math.min(3600,Math.pow(2,claimed.attempts)*15);
  const delaySeconds=Math.max(15,Math.min(3600,Math.round(baseDelay*(0.85+Math.random()*0.3))));
  await db.query(
   `UPDATE outbox_tasks SET status=$3,last_error=$4,next_attempt_at=now()+($5 * interval '1 second'),
    lease_token=NULL,lease_expires_at=NULL,updated_at=now()
    WHERE id=$1 AND status='processing' AND lease_token=$2`,
   [claimed.id,leaseToken,dead?'dead_letter':'pending',message,delaySeconds]
  );
 }finally{
  clearTimeout(timer);
  if(heartbeatTimer){clearInterval(heartbeatTimer);heartbeatTimer=null;}
 }
 return 'processed';
}

export async function registerOutbox(app:FastifyInstance,db:Database){
 app.get('/api/admin/outbox',async req=>{
  requireAdmin(req);
  const rows=(await db.query<OutboxTask>(
   `SELECT id,topic,status,attempts,max_attempts,next_attempt_at,last_error,lease_expires_at,created_at,updated_at
    FROM outbox_tasks ORDER BY created_at DESC LIMIT 200`
  )).rows;
  return rows;
 });
 app.post<{Params:{id:string}}>('/api/admin/outbox/:id/retry',async req=>{
  const actor=requireAdmin(req);
  await db.transaction(async c=>{
   await requireCurrentActor(c,req,['superadmin','admin']);
   const row=(await c.query<OutboxTask>('SELECT id,topic,status FROM outbox_tasks WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
   if(!row)fail(404,'异步任务不存在');
   if(row.status!=='dead_letter')fail(409,'只有已进入死信队列的任务才需要手动重试');
   await c.query("UPDATE outbox_tasks SET status='pending',attempts=0,next_attempt_at=now(),last_error=NULL,updated_at=now() WHERE id=$1",[row.id]);
   await audit(c,actor.id,AUDIT_ACTIONS.RETRY_OUTBOX_TASK,null,null,{taskId:row.id,topic:row.topic});
  });
  return {ok:true};
 });
}
