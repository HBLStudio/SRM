import {createHash} from 'node:crypto';
import {getCallSites} from 'node:util';
import {requestContext} from './context.js';

export type SqlTraceEvent={
 event:'db.query'|'db.checkout';
 requestId:string;
 sequence:number;
 sqlId?:string;
 sql?:string;
 source?:string;
 outcome:'pending'|'ok'|'error';
 connectionWaitMs:number;
 queryMs:number|null;
 pool?:{total:number;idle:number;waiting:number;max:number};
};

const MAX_SQL_LENGTH=4096;
const PENDING_AFTER_MS=1000;
const SHAPE_CACHE_MAX=512;
const shapeCache=new Map<string,{sqlId:string;sql:string}>();
const elapsed=(start:number,end:number)=>Math.round((end-start)*100)/100;

function cachedStatementIdentity(text:string):{sqlId:string;sql:string}{
 const hit=shapeCache.get(text);
 if(hit)return hit;
 const entry={sqlId:createHash('sha256').update(text).digest('hex').slice(0,24),sql:statementShape(text)};
 if(shapeCache.size>=SHAPE_CACHE_MAX){
  const oldest=shapeCache.keys().next().value;
  if(oldest!==undefined)shapeCache.delete(oldest);
 }
 shapeCache.set(text,entry);
 return entry;
}

function statementShape(text:string):string {
 const token=/\s+|--[^\r\n]*|\/\*|[eE]'(?:''|\\[\s\S]|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"|\$(?:[a-zA-Z_\u0080-\uFFFF][\w\u0080-\uFFFF]*)?\$|\$\d+|[a-zA-Z_\u0080-\uFFFF][\w$\u0080-\uFFFF]*|0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?|[.,:;()\[\]+\-*/%<>=!~&|^#?@]/gy;
 let shape='';
 while(token.lastIndex<text.length&&shape.length<MAX_SQL_LENGTH){
  const match=token.exec(text);
  if(!match)return `${shape.trim()} …`;
  const part=match[0];
  if(part==='/*'){
   const boundary=/\/\*|\*\//g;
   boundary.lastIndex=token.lastIndex;
   let depth=1;
   for(const marker of text.matchAll(boundary)){
    depth+=marker[0]==='/*'?1:-1;
    if(depth===0){token.lastIndex=marker.index+2;break;}
   }
   if(depth>0)break;
   shape+=' ';
  }else if(part.startsWith('$')&&part.endsWith('$')){
   const end=text.indexOf(part,token.lastIndex);
   if(end<0)return `${shape.trim()} …`;
   token.lastIndex=end+part.length;
   shape+='?';
  }else if(part.startsWith('--')||/^\s/.test(part)){
   shape+=' ';
  }else if(part.startsWith('"')){
   shape+='"?"';
  }else if(/^(?:[eE]?['"]|\d|\.\d)/.test(part)){
   shape+='?';
  }else{
   shape+=part;
  }
 }
 const compact=shape.trim().replace(/ +/g,' ');
 return compact.length>MAX_SQL_LENGTH||token.lastIndex<text.length?`${compact.slice(0,MAX_SQL_LENGTH)} …`:compact;
}

export async function traceSql<T>(text:string|null,execute:(connected:()=>void)=>Promise<T>,poolState?:()=>SqlTraceEvent['pool']):Promise<T>{
 const context=requestContext.getStore(),trace=context?.sqlTrace;
 if(!trace)return execute(()=>{});
 const sequence=++trace.sequence;
 const statement=text===null?{}:{...cachedStatementIdentity(text),source:querySource()};
 const started=performance.now();
 let queryStarted:number|undefined;
 let acquiredPool:SqlTraceEvent['pool'];
 const report=(outcome:SqlTraceEvent['outcome'])=>{
  const now=performance.now();
  trace.write({event:text===null?'db.checkout':'db.query',requestId:context.requestId,sequence,...statement,outcome,
   connectionWaitMs:elapsed(started,queryStarted??now),queryMs:text===null||queryStarted===undefined?null:elapsed(queryStarted,now),pool:acquiredPool??poolState?.()});
 };
 const timer=setTimeout(()=>report('pending'),PENDING_AFTER_MS).unref();
 try{
  const result=await execute(()=>{queryStarted=performance.now();acquiredPool=poolState?.();});
  report('ok');
  return result;
 }catch(error){
  report('error');
  throw error;
 }finally{
  clearTimeout(timer);
 }
}

function querySource():string|undefined {
 for(const frame of getCallSites(10,{sourceMap:true})){
  const match=frame.scriptName.match(/[\\/]server[\\/]([\w-]+\.ts)$/);
  if(match&&match[1]!=='sql-trace.ts'&&match[1]!=='db.ts')return `server/${match[1]}:${frame.lineNumber}`;
 }
}
