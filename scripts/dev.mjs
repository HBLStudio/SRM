import {spawn,spawnSync} from 'node:child_process';

const productionApi='http://127.0.0.1:4317/readyz';
const apiPort='4317';

async function requireProductionApi(){
 let response;
 try{
  response=await fetch(productionApi,{signal:AbortSignal.timeout(5000)});
 }catch{
  throw new Error('正式服务未就绪，开发预览不会启动。');
 }
 if(!response.ok)throw new Error('正式服务未就绪，开发预览不会启动。');

 const status=await response.json();
 if(status.ok!==true||status.db!=='ok'||status.env!=='production'||status.sourceEnv!=='正式'||status.dataScope!=='正式业务'||!status.schemaVersion){
  throw new Error('本机 4317 服务未确认连接正式业务数据库，开发预览不会启动。');
 }
 console.log(`开发预览已连接正式服务，数据库版本：${status.schemaVersion}。`);
}

await requireProductionApi();

const child=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4327','--strictPort'],{
 cwd:process.cwd(),
 env:{...process.env,DEV_API_PORT:apiPort},
 stdio:'inherit',
 windowsHide:true
});

let stopping=false;
function stop(code=0){
 if(stopping)return;
 stopping=true;
 if(child.pid){
  if(process.platform==='win32')spawnSync('taskkill',['/PID',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});
  else child.kill('SIGTERM');
 }
 process.exit(code);
}

child.on('exit',code=>stop(code??1));
process.on('SIGINT',()=>stop());
process.on('SIGTERM',()=>stop());
