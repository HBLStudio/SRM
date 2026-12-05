import {readFileSync} from 'node:fs';
import {parseArgs} from 'node:util';

const {values,positionals}=parseArgs({allowPositionals:true,options:{
 from:{type:'string'},to:{type:'string'},pid:{type:'string'},build:{type:'string'},'slow-ms':{type:'string',default:'250'},
}});
const from=Date.parse(values.from),to=Date.parse(values.to),slowMs=Number(values['slow-ms']);
const selectedPid=values.pid===undefined?undefined:Number(values.pid);
const hasTimezone=time=>/(?:Z|[+-]\d\d:\d\d)$/i.test(time??'');
if(!positionals.length||!hasTimezone(values.from)||!hasTimezone(values.to)||!Number.isFinite(from)||!Number.isFinite(to)||to<=from||!
 (selectedPid!==undefined&&Number.isInteger(selectedPid)&&selectedPid>0||selectedPid===undefined&&values.build)||
 !Number.isFinite(slowMs)||slowMs<=0){
 throw new Error('用法：node scripts/analyze-slow-sql.mjs --from <带时区时间> --to <带时区时间> (--pid <进程号> 或 --build <构建号>) [--slow-ms 250] <日志文件...>');
}

const requests=new Map(),processes=new Set();
const legacyRoutes=new Set(['/api/orders','/api/orders/summary','/api/orders/notifications','/api/orders/export','/api/readyz','/readyz','/api/health']);
const group=(map,key,create)=>{
 if(!map.has(key))map.set(key,create());
 return map.get(key);
};
let invalidLines=0;
for(const file of new Set(positionals)){
 const snapshot=readFileSync(file,'utf8');
 for(const line of snapshot.split(/\r?\n/)){
  if(!line.trim())continue;
  let entry;
  try{entry=JSON.parse(line);}catch{invalidLines++;continue;}
  if(!entry||entry.time<from||entry.time>=to||!Number.isFinite(entry.time))continue;
  if(selectedPid!==undefined&&entry.pid!==selectedPid||values.build&&entry.buildHash!==values.build)continue;
  const id=entry.traceId??entry.requestId??entry.reqId;
  if(typeof id!=='string')continue;
  const isStart=entry.event==='http.start'||entry.msg==='incoming request';
  const isFinish=entry.event==='http.finish'||entry.msg==='request completed';
  const isSql=entry.event==='db.query'||entry.event==='db.checkout';
  if(!isStart&&!isFinish&&!isSql)continue;
  processes.add(entry.pid);
  const key=JSON.stringify([entry.pid,entry.buildHash??null,id]);
  const request=group(requests,key,()=>({starts:0,finishes:0,sql:new Map()}));
  request.route=entry.route??request.route;
  request.method=entry.method??entry.req?.method??request.method;
  if(isStart){
   request.starts++;
   if(legacyRoutes.has(entry.req?.url))request.route??=entry.req.url;
  }else if(isFinish){
   request.finishes++;
   request.responseTime=entry.responseTime;
   request.status=entry.statusCode??entry.res?.statusCode;
  }else if(Number.isInteger(entry.sequence)&&['pending','ok','error'].includes(entry.outcome)){
   const sample=group(request.sql,entry.sequence,()=>({}));
   if(entry.outcome==='pending')sample.pending=entry;
   else sample.completed=entry;
  }
 }
}

function durations(samples){
 samples.sort((first,second)=>first-second);
 const percentile=ratio=>samples[Math.ceil(samples.length*ratio)-1]??null;
 return {count:samples.length,slow:samples.filter(sample=>sample>=slowMs).length,p50Ms:percentile(.5),p95Ms:percentile(.95),maxMs:samples.at(-1)??null};
}

const routes=new Map(),statements=new Map();
let ambiguousRequests=0;
for(const request of requests.values()){
 if(request.starts>1||request.finishes>1){ambiguousRequests++;continue;}
 const route=`${request.method??'-'} ${request.route??'(未识别入口)'}`;
 const stats=group(routes,route,()=>({started:0,finished:0,startedWithoutCompletion:0,completionsWithoutStart:0,clientErrors:0,serverErrors:0,times:[],successTimes:[]}));
 stats.started+=request.starts;
 stats.finished+=request.finishes;
 if(request.starts&&!request.finishes)stats.startedWithoutCompletion++;
 if(request.finishes&&!request.starts)stats.completionsWithoutStart++;
 if(request.status>=500)stats.serverErrors++;
 else if(request.status>=400)stats.clientErrors++;
 if(Number.isFinite(request.responseTime)){
  stats.times.push(request.responseTime);
  if(request.status>=200&&request.status<400)stats.successTimes.push(request.responseTime);
 }
 for(const {pending,completed} of request.sql.values()){
  const sample=completed??pending;
  const fingerprint=/^[\da-f]{24}$/.test(sample.sqlId??'')?sample.sqlId:null;
  const source=/^server\/[\w-]+\.ts:\d+$/.test(sample.source??'')?sample.source:null;
  const key=JSON.stringify([route,fingerprint,source,sample.event]);
  const query=group(statements,key,()=>({route,fingerprint,source,event:sample.event,wait:[],execution:[],errors:0,pendingOnly:0,peakQueue:null}));
  for(const snapshot of [pending,completed])if(Number.isFinite(snapshot?.pool?.waiting))query.peakQueue=Math.max(query.peakQueue??0,snapshot.pool.waiting);
  if(!completed){query.pendingOnly++;continue;}
  if(completed.outcome==='error')query.errors++;
  if(Number.isFinite(completed.connectionWaitMs))query.wait.push(completed.connectionWaitMs);
  if(Number.isFinite(completed.queryMs))query.execution.push(completed.queryMs);
 }
}

const routeStats=[...routes].map(([route,{times,successTimes,...stats}])=>({route,...stats,response:durations(times),successfulResponse:durations(successTimes)}));
const queryStats=[...statements.values()].map(({wait,execution,...query})=>({...query,wait:durations(wait),execution:durations(execution)}));
queryStats.sort((first,second)=>Math.max(second.wait.maxMs??0,second.execution.maxMs??0)-Math.max(first.wait.maxMs??0,first.execution.maxMs??0));
console.log(JSON.stringify({from:new Date(from),to:new Date(to),build:values.build??null,pids:[...processes],slowMs,invalidLines,ambiguousRequests,routes:routeStats,queries:queryStats},null,2));
