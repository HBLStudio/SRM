import {createHmac,randomUUID} from 'node:crypto';import {writeFile,mkdir,readFile} from 'node:fs/promises';import {loadConfig} from '../server/config.js';import {demoEvent} from './demo-event.js';import {sha} from '../server/auth.js';
const config=loadConfig();if(config.env==='production'||config.dataScope!=='隔离测试')throw new Error('此脚本只允许本地演示');
let e=demoEvent(99);e.事件编号=randomUUID();e.合同永久编号='demo-wire-contract';e.合同快照.合同永久编号=e.合同永久编号;e.合同快照.明细永久编号=e.合同永久编号+'-line';
const {digest}=await import('../server/integration.js');e.内容摘要=digest(e.合同快照);
try{e=JSON.parse(await readFile('.local/aibj-example.json','utf8'));}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
const raw=JSON.stringify(e),path='/api/integrations/aibj/contract-events',timestamp=String(Math.floor(Date.now()/1000));
const signature=createHmac('sha256',config.pushSecret).update(['1',config.sourceEnv,'POST',path,timestamp,e.事件编号,sha(raw)].join('\n')).digest('hex');
await mkdir('.local',{recursive:true});await writeFile('.local/aibj-example.json',JSON.stringify(e,null,2));
const res=await fetch(`http://127.0.0.1:${config.port}${path}`,{method:'POST',headers:{'content-type':'application/json','x-aibj-key-id':config.pushKeyId,'x-aibj-timestamp':timestamp,'x-aibj-event-id':e.事件编号,'x-aibj-signature':signature},body:raw});
console.log('本地签名推送状态：'+res.status);console.log(await res.text());if(!res.ok)process.exitCode=1;
