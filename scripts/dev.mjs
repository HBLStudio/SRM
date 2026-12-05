import {spawn,spawnSync} from 'node:child_process';import {readFileSync} from 'node:fs';import {parse} from 'dotenv';import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
try{
 const local=parse(readFileSync(new URL('../.env',import.meta.url)));
 for(const key of ['FEISHU_APP_ID','FEISHU_APP_SECRET','FEISHU_REDIRECT_URI'])if(Object.hasOwn(local,key))process.env[key]=local[key];
}catch(error){if(error?.code!=='ENOENT')throw error;}
if(process.platform==='win32'){
 const db=spawnSync('powershell.exe',['-NoProfile','-File',fileURLToPath(new URL('./db-control.ps1',import.meta.url)),'start'],{cwd:root,stdio:'inherit',windowsHide:true});if(db.status!==0)process.exit(db.status??1);
}
process.env.PORT='4328';process.env.APP_ENV='development';
const tools=[['node_modules/tsx/dist/cli.mjs','watch','server/index.ts'],['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4327','--strictPort']];
const children=tools.map(args=>spawn(process.execPath,args,{cwd:root,stdio:'inherit',windowsHide:true}));let stopping=false;
function stop(code=0){if(stopping)return;stopping=true;for(const child of children){if(child.pid){if(process.platform==='win32')spawnSync('taskkill',['/PID',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else child.kill('SIGTERM');}}process.exit(code);}
for(const child of children)child.on('exit',code=>stop(code??1));process.on('SIGINT',()=>stop());process.on('SIGTERM',()=>stop());
