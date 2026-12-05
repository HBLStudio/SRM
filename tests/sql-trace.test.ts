import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Writable} from 'node:stream';
import {test} from 'node:test';
import type {SqlTraceEvent} from '../server/sql-trace.js';
import {seedUsers,login} from './fixtures.js';
import {fixture,headers} from './helpers.js';

type LoggedQuery=SqlTraceEvent&{route:string;method:string};

function captureLogs(){
 let buffer='';
 const lines:string[]=[];
 const stream=new Writable({write(chunk,_encoding,done){
  buffer+=String(chunk);
  const parts=buffer.split('\n');
  buffer=parts.pop()??'';
  lines.push(...parts);
  done();
 }});
 const queries=(requestId:string):LoggedQuery[]=>lines.map(line=>JSON.parse(line)).filter(event=>event.requestId===requestId&&['db.query','db.checkout'].includes(event.event));
 return {stream,lines,queries};
}

test('订单列表和汇总分别绑定实际请求编号，且日志只记录 SQL 结构',async()=>{
 const logs=captureLogs(),environment=await fixture(logs.stream);
 try{
  await seedUsers(environment.db);
  const cookie=await login(environment.app,'buyer');
  const listId='trace-orders-list',summaryId='trace-orders-summary';
  const [list,summary]=await Promise.all([
   environment.app.inject({url:'/api/orders?paged=1&supplier=TraceSecretSupplier',headers:{...headers(cookie),'x-request-id':listId}}),
   environment.app.inject({url:'/api/orders/summary',headers:{...headers(cookie),'x-request-id':summaryId}}),
  ]);
  assert.equal(list.statusCode,200);
  assert.equal(summary.statusCode,200);
  assert.equal(list.headers['x-request-id'],listId);
  assert.equal(summary.headers['x-request-id'],summaryId);
  for(const [requestId,route] of [[listId,'/api/orders'],[summaryId,'/api/orders/summary']]){
   const queries=logs.queries(requestId);
   assert.ok(queries.length>=2);
   assert.ok(queries.every(event=>event.route===route&&event.method==='GET'&&event.outcome==='ok'&&event.queryMs!==null&&event.connectionWaitMs>=0));
   assert.deepEqual(queries.map(event=>event.sequence),queries.map((_,index)=>index+1));
   assert.ok(queries.some(event=>event.sql?.includes('FROM orders')&&/^server\/orders\.ts:\d+$/.test(event.source??'')));
  }
  assert.equal(logs.lines.some(line=>line.includes('TraceSecretSupplier')),false);
  assert.equal(logs.lines.some(line=>line.includes(cookie)),false);
 }finally{await environment.close();}
});

test('事务查询、等待提示、失败及回滚可以按请求追踪，日志屏蔽参数和 SQL 字面量',async()=>{
 const logs=captureLogs(),environment=await fixture(logs.stream);
 const requestId='trace-order-transaction';
 try{
  environment.app.get('/__test/sql-trace',async()=>environment.db.transaction(async database=>{
   await database.query(`SELECT pg_sleep($1), E'Private\\nLiteral', $private$PrivateDollar$private$, 0xBAD123, 'PrivatePlain' AS "PrivateAlias" /* PrivateComment /* nested */ end */`,[1.15]);
   await database.query('SELECT CAST($1 AS integer)',['PrivateErrorParameter']);
  }));
  const response=await environment.app.inject({url:'/__test/sql-trace',headers:{'x-request-id':requestId}});
  assert.equal(response.statusCode,500);
  const queries=logs.queries(requestId);
  assert.equal(queries[0].event,'db.checkout');
  assert.equal(queries[0].queryMs,null);
  assert.deepEqual(queries.map(event=>event.outcome),['ok','ok','pending','ok','error','ok']);
  assert.equal(queries[1].sql,'BEGIN');
  assert.equal(queries[2].sql,'SELECT pg_sleep($1), ?, ?, ?, ? AS "?"');
  assert.equal(queries[2].sequence,queries[3].sequence);
  assert.equal(queries[2].sqlId,queries[3].sqlId);
  assert.ok((queries[2].queryMs??0)>800);
  assert.ok((queries[3].queryMs??0)>=1000);
  assert.equal(queries[5].sql,'ROLLBACK');
  assert.equal(logs.lines.some(line=>/Private(?:Literal|Dollar|Plain|Alias|Comment|ErrorParameter)|BAD123/.test(line)),false);
  assert.equal((await environment.app.inject('/api/health')).statusCode,200);
 }finally{await environment.close();}
});

test('连接池满时可以按入口区分等待与执行，并保留复用请求编号的独立记录',async()=>{
 const logs=captureLogs(),environment=await fixture(logs.stream),directory=mkdtempSync(join(tmpdir(),'srm-sql-trace-'));
 const logfile=join(directory,'service.log');
 let releaseConnections!:()=>void;
 let markPoolFull!:()=>void;
 const held=new Promise<void>(resolve=>{releaseConnections=resolve;});
 const ready=new Promise<void>(resolve=>{markPoolFull=resolve;});
 let acquired=0;
 const blockers=Array.from({length:12},()=>environment.db.transaction(async()=>{
  if(++acquired===12)markPoolFull();
  await held;
 }));
 try{
  await Promise.race([ready,Promise.all(blockers)]);
  const requestId='trace-pool-queue';
  environment.app.get('/__test/wait/:value',async()=>environment.db.query('SELECT 1'));
  environment.app.get('/__test/transaction',async()=>environment.db.transaction(database=>database.query('SELECT 1')));
  const first=environment.app.inject({url:'/__test/wait/PrivatePath?foo=PrivateQuery',headers:{'x-request-id':requestId}});
  const second=environment.app.inject({url:'/__test/transaction',headers:{'x-request-id':requestId}});
  await Promise.race([Promise.all([first,second]),new Promise(resolve=>setTimeout(resolve,1150))]);
  releaseConnections();
  assert.deepEqual((await Promise.all([first,second])).map(res=>res.statusCode),[200,200]);
  const queries=logs.queries(requestId);
  const ordinary=queries.find(q=>q.route==='/__test/wait/:value'&&q.outcome==='ok');
  const checkout=queries.find(q=>q.route==='/__test/transaction'&&q.event==='db.checkout'&&q.outcome==='ok');
  assert.ok(ordinary&&ordinary.connectionWaitMs>=900&&ordinary.queryMs!==null&&ordinary.queryMs<ordinary.connectionWaitMs);
  assert.ok(checkout&&checkout.connectionWaitMs>=900&&checkout.queryMs===null);
  assert.ok(queries.some(q=>q.outcome==='pending'&&q.pool?.idle===0&&q.pool.waiting===2));
  assert.doesNotMatch(logs.lines.join('\n'),/PrivatePath|PrivateQuery/);

  const unfinished={event:'http.start',pid:process.pid,traceId:'unfinished',method:'GET',route:'/__test/unfinished',buildHash:'workspace',time:Date.now()};
  writeFileSync(logfile,[...logs.lines,JSON.stringify(unfinished),JSON.stringify({...unfinished,event:'db.query',sequence:1,outcome:'pending'}),'{incomplete'].join('\n'));
  const report=JSON.parse(execFileSync(process.execPath,['scripts/analyze-slow-sql.mjs','--from','2000-01-01T00:00:00Z','--to','2100-01-01T00:00:00Z','--pid',String(process.pid),logfile],{encoding:'utf8'}));
  assert.equal(report.ambiguousRequests,0);
  assert.equal(report.invalidLines,1);
  assert.equal(report.routes.find((item:{route:string})=>item.route==='GET /__test/unfinished').startedWithoutCompletion,1);
  assert.ok(report.queries.some((item:{pendingOnly:number})=>item.pendingOnly===1));
  for(const scenario of ['/__test/wait/:value','/__test/transaction']){
   const result=report.routes.find((item:{route:string})=>item.route===`GET ${scenario}`);
   assert.equal(result.finished,1);
   assert.equal(result.successfulResponse.count,1);
   const waits=report.queries.filter((item:{route:string;wait:{slow:number}})=>item.route===result.route&&item.wait.slow);
   assert.equal(waits.length,1);
   assert.equal(waits[0].wait.count,1);
   assert.equal(waits[0].execution.slow,0);
  }
 }finally{
  releaseConnections();
  await Promise.allSettled(blockers);
  await environment.close();
  rmSync(logfile,{force:true});
  rmdirSync(directory);
 }
});
