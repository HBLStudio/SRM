import {createHash} from 'node:crypto';
import type {Config} from './config.js';

export type FeishuEmployee={unionId:string;name:string;active:boolean|null;avatarUrl:string|null};
export class FeishuDirectoryError extends Error {
 constructor(message:string,readonly retryAfterSeconds?:number){super(message);}
}

export function feishuAvatarUrl(...values:unknown[]):string|null {
 for(const value of values){
  if(typeof value!=='string'||!value||value.length>4096)continue;
  try{const url=new URL(value);if(url.protocol==='https:'&&!url.username&&!url.password)return url.href;}catch{}
 }
 return null;
}

const DIRECTORY_CONCURRENCY=8;
const EMPLOYEE_CONCURRENCY=6;
const DIRECTORY_CACHE_MS=60_000;
const EMPLOYEE_CACHE_MS=5*60_000;
const MAX_RATE_LIMIT_RETRIES=2;
const NOT_FOUND_CODES=new Set([40003,41050,99992364,99992365]);

const tokenCache=new Map<string,{value:string;expiresAt:number}>();
const inFlightToken=new Map<string,Promise<string>>();
const directoryCache=new Map<string,{value:FeishuEmployee[];expiresAt:number}>();
const employeeCache=new Map<string,{value:FeishuEmployee|null;expiresAt:number}>();
const inFlightDirectory=new Map<string,Promise<FeishuEmployee[]>>();
const cooldownByApp=new Map<string,number>();
const cacheKey=(config:Config)=>createHash('sha256').update(config.feishuAppId).digest('hex');

const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

function retryAfterMs(value:string|null,now=Date.now()):number|null {
 if(!value)return null;
 const seconds=Number(value);
 if(Number.isFinite(seconds)&&seconds>=0)return seconds*1000;
 const date=Date.parse(value);
 return Number.isFinite(date)?Math.max(0,date-now):null;
}

function rateLimitError(delayMs:number){
 return new FeishuDirectoryError('飞书接口请求过于频繁，请稍后重试',Math.ceil(delayMs/1000));
}

async function waitCooldown(appKey:string,deadline:number){
 const until=cooldownByApp.get(appKey)??0;
 const remain=until-Date.now();
 if(remain<=0)return;
 if(Date.now()+remain>=deadline)throw rateLimitError(remain);
 await sleep(remain);
}

function recordCooldown(appKey:string,retryAfterHeader:string|null,attempt:number){
 const parsed=retryAfterMs(retryAfterHeader);
 const delayMs=parsed??Math.min(400*Math.pow(2,attempt),3000);
 const nextUntil=Date.now()+delayMs;
 cooldownByApp.set(appKey,Math.max(cooldownByApp.get(appKey)??0,nextUntil));
 return Math.max(0,(cooldownByApp.get(appKey)??nextUntil)-Date.now());
}

/**
 * Performs HTTP fetch + full JSON body parsing under a single AbortController deadline,
 * with shared 429 / Retry-After cooldown across concurrent workers.
 */
async function fetchJsonWithDeadline(appKey:string,input:string|URL,init:RequestInit,timeoutMs:number,errorMessage:string):Promise<{response:Response;data:any}> {
 const deadline=Date.now()+timeoutMs;
 for(let attempt=0;attempt<=MAX_RATE_LIMIT_RETRIES;attempt++){
  await waitCooldown(appKey,deadline);
  const remaining=deadline-Date.now();
  if(remaining<=0)throw new FeishuDirectoryError(errorMessage);
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),remaining);
  let response:Response;
  let data:any;
  try{
   response=await fetch(input,{...init,signal:controller.signal});
   data=await response.json().catch(error=>{if(controller.signal.aborted)throw error;return null;});
  }catch{
   throw new FeishuDirectoryError(errorMessage);
  }finally{
   clearTimeout(timer);
  }
  if(response.status===429||data?.code===99991400){
   const delay=recordCooldown(appKey,response.headers.get('retry-after'),attempt);
   const remaining=deadline-Date.now();
   if(attempt<MAX_RATE_LIMIT_RETRIES&&delay<remaining){
    await sleep(delay);
    continue;
   }
   throw rateLimitError(delay);
  }
  return {response,data};
 }
 throw new FeishuDirectoryError(errorMessage);
}

async function mapConcurrent<T,R>(items:T[],concurrency:number,fn:(item:T)=>Promise<R>):Promise<R[]> {
 const results=new Array<R>(items.length);
 let cursor=0;
 const worker=async()=>{
  while(cursor<items.length){
   const index=cursor++;
   results[index]=await fn(items[index]);
  }
 };
 await Promise.all(Array.from({length:Math.min(concurrency,items.length)},()=>worker()));
 return results;
}

async function tenantToken(config:Config) {
 if(!config.feishuAppId||!config.feishuAppSecret)throw new FeishuDirectoryError('飞书应用尚未配置');
 const key=cacheKey(config),cached=tokenCache.get(key);
 if(cached&&cached.expiresAt>Date.now())return cached.value;
 const pending=inFlightToken.get(key);
 if(pending)return pending;
 const request=(async()=>{
  const {response,data}=await fetchJsonWithDeadline(
   key,
   'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal',
   {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({app_id:config.feishuAppId,app_secret:config.feishuAppSecret})},
   10000,
   '暂时无法连接飞书，请稍后刷新通讯录'
  );
  if(!response.ok||data?.code!==0||typeof data?.tenant_access_token!=='string')throw new FeishuDirectoryError('飞书应用暂不可用，请检查应用配置');
  const expiresIn=Number(data.expire??data.expires_in??7200);
  tokenCache.set(key,{value:data.tenant_access_token,expiresAt:Date.now()+Math.max(60,expiresIn-60)*1000});
  return data.tenant_access_token as string;
 })();
 inFlightToken.set(key,request);
 try{return await request;}finally{inFlightToken.delete(key);}
}

async function listPage<T>(appKey:string,token:string,path:string,params:Record<string,string>) {
 const items:T[]=[];let pageToken:string|undefined;const visited=new Set<string>();
 for(let page=0;page<1000;page++){
  const url=new URL(`https://open.feishu.cn/open-apis/contact/v3/${path}`);
  for(const[key,value]of Object.entries(params))url.searchParams.set(key,value);
  if(pageToken)url.searchParams.set('page_token',pageToken);
  const {response,data}=await fetchJsonWithDeadline(
   appKey,url,{headers:{Authorization:`Bearer ${token}`}},12000,'暂时无法读取飞书通讯录，请稍后重试'
  );
  if(!response.ok||data?.code!==0)throw new FeishuDirectoryError('无法读取完整飞书通讯录，请检查应用权限和通讯录范围');
  items.push(...(data.data?.items??[]));
  if(!data.data?.has_more)return items;
  pageToken=data.data?.page_token;
  if(typeof pageToken!=='string'||visited.has(pageToken))throw new FeishuDirectoryError('飞书通讯录分页结果异常，请稍后重试');
  visited.add(pageToken);
 }
 throw new FeishuDirectoryError('飞书通讯录条目过多，请联系管理员检查授权范围');
}

function employee(item:any):FeishuEmployee|null {
 if(typeof item?.union_id!=='string'||!item.union_id||typeof item?.name!=='string'||!item.name)return null;
 const status=item.status;
 const active=status&&typeof status.is_activated==='boolean'
  ? status.is_activated&&!status.is_resigned&&!status.is_frozen&&!status.is_exited
  : null;
 return {unionId:item.union_id,name:item.name,active,avatarUrl:feishuAvatarUrl(item.avatar?.avatar_240,item.avatar?.avatar_72,item.avatar?.avatar_640)};
}

export async function getFeishuDirectoryUsers(config:Config,forceRefresh=false):Promise<FeishuEmployee[]> {
 if(!config.feishuAppId||!config.feishuAppSecret)throw new FeishuDirectoryError('飞书应用尚未配置');
 const key=cacheKey(config),cached=directoryCache.get(key);
 if(!forceRefresh&&cached&&cached.expiresAt>Date.now())return cached.value.map(x=>({...x}));
 const inflightKey=`${key}:${forceRefresh?'fresh':'cached'}`;
 const existing=inFlightDirectory.get(inflightKey);
 if(existing)return (await existing).map(x=>({...x}));
 const task=(async()=>{
  const token=await tenantToken(config);
  const departments=await listPage<any>(key,token,'departments/0/children',{
   department_id_type:'open_department_id',user_id_type:'union_id',fetch_child:'true',page_size:'50'
  });
  const departmentIds=['0',...new Set(departments.map(x=>x.open_department_id).filter((x):x is string=>typeof x==='string'&&!!x&&x!=='0'))];
  const pages=await mapConcurrent(departmentIds,DIRECTORY_CONCURRENCY,departmentId=>listPage<any>(key,token,'users/find_by_department',{
   department_id:departmentId,department_id_type:'open_department_id',user_id_type:'union_id',page_size:'50'
  }));
  const people=new Map<string,FeishuEmployee>();
  for(const list of pages){
   for(const item of list){const value=employee(item);if(value)people.set(value.unionId,value);}
  }
  const result=[...people.values()].sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
  const now=Date.now();
  directoryCache.set(key,{value:result,expiresAt:now+DIRECTORY_CACHE_MS});
  for(const person of result)employeeCache.set(`${key}:${person.unionId}`,{value:person,expiresAt:now+EMPLOYEE_CACHE_MS});
  return result;
 })();
 inFlightDirectory.set(inflightKey,task);
 try{return (await task).map(x=>({...x}));}finally{inFlightDirectory.delete(inflightKey);}
}

export async function getFeishuEmployee(config:Config,unionId:string,forceRefresh=false):Promise<FeishuEmployee|null> {
 if(!config.feishuAppId||!config.feishuAppSecret)throw new FeishuDirectoryError('飞书应用尚未配置');
 if(!unionId||unionId.startsWith('demo-feishu-'))return null;
 const appKey=cacheKey(config);
 if(!forceRefresh){
  const directory=directoryCache.get(appKey);
  if(directory&&directory.expiresAt>Date.now()){
   const found=directory.value.find(e=>e.unionId===unionId);return found?{...found}:null;
  }
  const key=appKey+':'+unionId,cached=employeeCache.get(key);
  if(cached&&cached.expiresAt>Date.now())return cached.value?{...cached.value}:null;
 }
 const token=await tenantToken(config),url=new URL(`https://open.feishu.cn/open-apis/contact/v3/users/${encodeURIComponent(unionId)}`);
 url.searchParams.set('user_id_type','union_id');
 const {response,data}=await fetchJsonWithDeadline(appKey,url,{headers:{Authorization:`Bearer ${token}`}},6000,'暂时无法读取飞书通讯录，请稍后重试');
 if(response.status===404||(data&&NOT_FOUND_CODES.has(Number(data.code)))){
  employeeCache.set(appKey+':'+unionId,{value:null,expiresAt:Date.now()+DIRECTORY_CACHE_MS});
  return null;
 }
 if(!response.ok||data?.code!==0)throw new FeishuDirectoryError('暂时无法读取飞书通讯录，请稍后重试');
 const found=employee(data.data?.user),value=found?.unionId===unionId?found:null;
 employeeCache.set(appKey+':'+unionId,{value,expiresAt:Date.now()+EMPLOYEE_CACHE_MS});
 return value?{...value}:null;
}

export async function getFeishuEmployeesByUnionIds(config:Config,unionIds:string[],forceRefresh=false):Promise<Map<string,FeishuEmployee|null>> {
 await tenantToken(config);
 const unique=[...new Set(unionIds.filter((x):x is string=>typeof x==='string'&&!!x&&!x.startsWith('demo-feishu-')))];
 const entries=await mapConcurrent(unique,EMPLOYEE_CONCURRENCY,async unionId=>[unionId,await getFeishuEmployee(config,unionId,forceRefresh)] as const);
 return new Map(entries);
}

export function clearFeishuDirectoryCache() {
 tokenCache.clear();inFlightToken.clear();directoryCache.clear();employeeCache.clear();inFlightDirectory.clear();cooldownByApp.clear();
}
