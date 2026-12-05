import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './helpers.js';
import {enqueueOutbox,processNextOutboxTask} from '../server/outbox.js';

async function seedTask(db:any,topic='test.task',maxAttempts=3){
 return db.transaction((c:any)=>enqueueOutbox(c,{topic,payload:{safe:true},maxAttempts}));
}

test('Outbox失败后退避重试，且异常中疑似凭据不落入last_error',async()=>{
 const f=await fixture();
 try{
  const id=await seedTask(f.db);
  assert.equal(await processNextOutboxTask(f.db,async()=>{throw new Error('authorization=secret-token');}), 'processed');
  const row=(await f.db.query('SELECT status,attempts,last_error,lease_token,lease_expires_at FROM outbox_tasks WHERE id=$1',[id])).rows[0];
  assert.equal(row.status,'pending');assert.equal(row.attempts,1);assert.equal(row.last_error,'异步任务执行失败');
  assert.equal(row.lease_token,null);assert.equal(row.lease_expires_at,null);
 }finally{await f.close();}
});

test('Outbox崩溃租约到期可回收，旧worker不能覆写新worker结果',async()=>{
 const f=await fixture();
 try{
  const id=await seedTask(f.db);
  let unblock!:()=>void;
  const blocked=new Promise<void>(resolve=>{unblock=resolve;});
  const first=processNextOutboxTask(f.db,async()=>blocked,{leaseMs:10000,handlerTimeoutMs:12000});
  for(let n=0;n<50;n++){
   const row=(await f.db.query('SELECT status,lease_token FROM outbox_tasks WHERE id=$1',[id])).rows[0];
   if(row?.status==='processing'&&row.lease_token)break;
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  await f.db.query("UPDATE outbox_tasks SET lease_expires_at=now()-interval '1 second' WHERE id=$1",[id]);
  assert.equal(await processNextOutboxTask(f.db,async()=>{}, {leaseMs:10000}), 'processed');
  const success=(await f.db.query('SELECT status,attempts FROM outbox_tasks WHERE id=$1',[id])).rows[0];
  assert.deepEqual(success,{status:'succeeded',attempts:2});
  unblock();await first;
  assert.equal((await f.db.query('SELECT status FROM outbox_tasks WHERE id=$1',[id])).rows[0].status,'succeeded');
 }finally{await f.close();}
});

test('Outbox校验最大尝试次数并对handler超时发出abort',async()=>{
 const f=await fixture();
 try{
  await assert.rejects(()=>seedTask(f.db,'invalid',0),/最大尝试次数/);
  const id=await seedTask(f.db,'timeout',1);
  let aborted=false;
  await processNextOutboxTask(f.db,async(_task,signal)=>{
   signal.addEventListener('abort',()=>{aborted=true;});
   await new Promise(()=>{});
  },{leaseMs:100,handlerTimeoutMs:50});
  const row=(await f.db.query('SELECT status,attempts,last_error FROM outbox_tasks WHERE id=$1',[id])).rows[0];
  assert.equal(aborted,true);assert.equal(row.status,'dead_letter');assert.equal(row.attempts,1);assert.equal(row.last_error,'异步任务执行超时');
 }finally{await f.close();}
});

test('Outbox回收已达上限的过期租约时直接继续认领下一条待执行任务，不误报队列为空',async()=>{
 const f=await fixture();
 try{
  const staleId=await seedTask(f.db,'stale.task',1);
  const readyId=await seedTask(f.db,'ready.task',3);
  await f.db.query("UPDATE outbox_tasks SET status='processing',attempts=1,lease_token='old-lease',lease_expires_at=now()-interval '5 seconds',created_at=now()-interval '1 minute' WHERE id=$1",[staleId]);
  const handled:string[]=[];
  const result=await processNextOutboxTask(f.db,async task=>{handled.push(task.id);});
  assert.equal(result,'processed');
  assert.deepEqual(handled,[readyId]);
  const stale=(await f.db.query('SELECT status,lease_token FROM outbox_tasks WHERE id=$1',[staleId])).rows[0];
  const ready=(await f.db.query('SELECT status FROM outbox_tasks WHERE id=$1',[readyId])).rows[0];
  assert.deepEqual(stale,{status:'dead_letter',lease_token:null});
  assert.deepEqual(ready,{status:'succeeded'});
 }finally{await f.close();}
});
