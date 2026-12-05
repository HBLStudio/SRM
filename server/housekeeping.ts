import type {Database} from './db.js';

const BATCH_SIZE=500;
const MAX_BATCHES=20;

export type HousekeepingResult={
 expiredSessionsDeleted:number;
 expiredOAuthStatesDeleted:number;
 oldIdempotencyKeysDeleted:number;
 succeededOutboxDeleted:number;
};

async function runBoundedDelete(db:Database,sql:string):Promise<number>{
 let total=0;
 for(let batch=0;batch<MAX_BATCHES;batch++){
  const res=await db.query(sql);
  const count=res.rowCount??0;
  total+=count;
  if(count<BATCH_SIZE)break;
 }
 return total;
}

/**
 * Bounded periodic cleanup of expired sessions, OAuth states, aged idempotency
 * receipts, and aged succeeded outbox records. Never touches active business
 * data, pending/dead-letter tasks, or audit logs.
 */
export async function runHousekeeping(db:Database):Promise<HousekeepingResult>{
 const expiredSessionsDeleted=await runBoundedDelete(
  db,
  `WITH doomed AS (
    SELECT ctid FROM sessions WHERE expires_at < now() - interval '1 day' LIMIT ${BATCH_SIZE}
   ) DELETE FROM sessions WHERE ctid IN (SELECT ctid FROM doomed)`
 );
 const expiredOAuthStatesDeleted=await runBoundedDelete(
  db,
  `WITH doomed AS (
    SELECT ctid FROM oauth_states WHERE expires_at < now() - interval '1 hour' LIMIT ${BATCH_SIZE}
   ) DELETE FROM oauth_states WHERE ctid IN (SELECT ctid FROM doomed)`
 );
 const oldIdempotencyKeysDeleted=await runBoundedDelete(
  db,
  `WITH doomed AS (
    SELECT ctid FROM idempotency_keys WHERE created_at < now() - interval '30 days' LIMIT ${BATCH_SIZE}
   ) DELETE FROM idempotency_keys WHERE ctid IN (SELECT ctid FROM doomed)`
 );
 const succeededOutboxDeleted=await runBoundedDelete(
  db,
  `WITH doomed AS (
    SELECT ctid FROM outbox_tasks WHERE status='succeeded' AND updated_at < now() - interval '30 days' LIMIT ${BATCH_SIZE}
   ) DELETE FROM outbox_tasks WHERE ctid IN (SELECT ctid FROM doomed)`
 );
 return {expiredSessionsDeleted,expiredOAuthStatesDeleted,oldIdempotencyKeysDeleted,succeededOutboxDeleted};
}

export function startHousekeepingTimer(db:Database,intervalMs=6*60*60*1000):()=>Promise<void>{
 let stopped=false;
 let active:Promise<void>|null=null;
 const run=()=>{
  if(stopped||active)return;
  active=runHousekeeping(db).then(()=>{}).catch(()=>{
   console.error('定时清理过期会话与历史任务失败');
  }).finally(()=>{active=null;});
 };
 const timer=setInterval(run,intervalMs);
 timer.unref();
 return async()=>{
  stopped=true;
  clearInterval(timer);
  if(active)await active;
 };
}
