import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './helpers.js';
import {seedUsers} from './fixtures.js';
import {runHousekeeping} from '../server/housekeeping.js';

test('定期清理只清除过期会话、过期授权状态与超期已完成记录，保留活跃会话与死信任务',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  await f.db.query("INSERT INTO sessions(token_hash,user_id,auth_method,expires_at) VALUES('expired-tok','buyer','feishu',now()-interval '2 days'),('active-tok','buyer','feishu',now()+interval '2 hours')");
  await f.db.query("INSERT INTO oauth_states(state_hash,expires_at) VALUES('expired-state',now()-interval '2 hours'),('fresh-state',now()+interval '5 minutes')");
  await f.db.query("INSERT INTO idempotency_keys(actor_id,route,request_key,request_digest,status_code,response_body,created_at) VALUES('buyer','POST:/api/orders','old-key','d1',200,'{}',now()-interval '40 days'),('buyer','POST:/api/orders','new-key','d2',200,'{}',now())");
  await f.db.query("INSERT INTO outbox_tasks(id,topic,payload,status,updated_at) VALUES('old-ok','t','{}','succeeded',now()-interval '40 days'),('old-dead','t','{}','dead_letter',now()-interval '40 days'),('recent-ok','t','{}','succeeded',now())");

  const result=await runHousekeeping(f.db);
  assert.deepEqual(result,{
   expiredSessionsDeleted:1,
   expiredOAuthStatesDeleted:1,
   oldIdempotencyKeysDeleted:1,
   succeededOutboxDeleted:1,
  });
  assert.deepEqual((await f.db.query('SELECT token_hash FROM sessions ORDER BY token_hash')).rows.map(r=>r.token_hash),['active-tok']);
  assert.deepEqual((await f.db.query('SELECT state_hash FROM oauth_states ORDER BY state_hash')).rows.map(r=>r.state_hash),['fresh-state']);
  assert.deepEqual((await f.db.query('SELECT request_key FROM idempotency_keys ORDER BY request_key')).rows.map(r=>r.request_key),['new-key']);
  assert.deepEqual((await f.db.query('SELECT id FROM outbox_tasks ORDER BY id')).rows.map(r=>r.id),['old-dead','recent-ok']);
 }finally{await f.close();}
});
