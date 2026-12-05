import {readFileSync} from 'node:fs';
import path from 'node:path';
import {parse} from 'dotenv';
import {signAibjRequest} from '../server/aibj-client.js';
import type {Config} from '../server/config.js';

const prod=process.argv.includes('--prod');
const envFile=path.resolve(prod?'.env.production':'.env');
const raw=parse(readFileSync(envFile,'utf8'));

const config={
 env:prod?'production':'development',
 host:raw.HOST||'127.0.0.1',
 port:Number(raw.PORT||(prod?4317:4318)),
 origin:raw.APP_ORIGIN||'',
 pushKeyId:raw.AIBJ_KEY_ID||'',
 pushSecret:raw.AIBJ_PUSH_SECRET||'',
 sourceEnv:raw.AIBJ_SOURCE_ENV||(prod?'正式':'开发'),
 dataScope:raw.AIBJ_DATA_SCOPE||(prod?'正式业务':'隔离测试'),
 aibjBaseUrl:(raw.AIBJ_API_BASE_URL||'').trim().replace(/\/+$/,'')
} as Config;

async function main(){
 console.log(`[verify:aibj] 检查配置文件：${path.basename(envFile)}（${config.sourceEnv} / ${config.dataScope}）`);
 const srmUrl=`http://${config.host}:${config.port}/readyz`;
 const srmRes=await fetch(srmUrl,{signal:AbortSignal.timeout(5000)});
 const srmBody=await srmRes.json() as any;
 console.log(`[verify:aibj] 供应商系统 /readyz -> ${srmRes.status} ok=${srmBody.ok} schema=${srmBody.schemaVersion} build=${srmBody.buildHash}`);
 if(!srmRes.ok||!srmBody.ok)throw new Error('供应商系统服务未就绪');

 if(!config.aibjBaseUrl){
  console.log('[verify:aibj] 尚未配置 AIBJ_API_BASE_URL');
  process.exitCode=2;
  return;
 }

 const aibjReady=await fetch(`${config.aibjBaseUrl}/readyz`,{signal:AbortSignal.timeout(5000)});
 console.log(`[verify:aibj] AIBJ /readyz (${config.aibjBaseUrl}) -> ${aibjReady.status}`);

 const probeId='00000000-0000-0000-0000-000000000000';
 const probePath=`/api/integrations/supplier-collaboration/contracts/${probeId}`;
 const headers=signAibjRequest(config,'GET',probePath,probeId);
 const probe=await fetch(`${config.aibjBaseUrl}${probePath}`,{method:'GET',headers,signal:AbortSignal.timeout(8000)});
 const text=await probe.text();
 console.log(`[verify:aibj] 接口003签名探测 -> HTTP ${probe.status} ${text.slice(0,200)}`);

 if(probe.status===404&&text.includes('contract_not_found')){
  console.log('[verify:aibj] 双向连通与 HMAC 签名鉴权核验通过！');
  return;
 }
 if(probe.status===503&&text.includes('collaboration_not_configured')){
  console.log('[verify:aibj] 路由已连通，等待 AIBJ 侧配置 SUPPLIER_COLLABORATION_* 环境变量并重启生效。');
  return;
 }
 if(probe.status===401){
  console.log('[verify:aibj] AIBJ 返回 401：请核对双方 KEY_ID / SECRET / ENV 是否一致。');
  process.exitCode=1;
  return;
 }
 if(probe.status===404){
  console.log('[verify:aibj] AIBJ 返回通用 404：当前运行的 AIBJ 版本尚未包含接口003路由，等待 AIBJ 发布最新代码。');
  return;
 }
 console.log(`[verify:aibj] 收到状态 ${probe.status}，请核对 AIBJ 日志。`);
}

main().catch(err=>{
 console.error(`[verify:aibj] 检查失败：${err instanceof Error?err.message:String(err)}`);
 process.exitCode=1;
});
