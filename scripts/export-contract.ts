import {mkdir,writeFile} from 'node:fs/promises';import {z} from 'zod';import {createHmac} from 'node:crypto';import {eventSchema,digest} from '../server/integration.js';import {demoEvent} from './demo-event.js';import {sha} from '../server/auth.js';
const dir='docs/contracts';await mkdir(dir,{recursive:true});
const e=demoEvent(1);e.事件发生时间='2026-11-20T02:00:00Z';e.合同快照.首次成功下发时间={状态:'有值',值:e.事件发生时间};e.合同快照.来源更新时间=e.事件发生时间;e.内容摘要=digest(e.合同快照);
await writeFile(dir+'/aibj-event-v1.schema.json',JSON.stringify(z.toJSONSchema(eventSchema),null,2)+'\n');
await writeFile(dir+'/首次下发完整样例.json',JSON.stringify(e,null,2)+'\n');
const raw=JSON.stringify(e),timestamp='1795140000',path='/api/integrations/aibj/contract-events',key='example-only-key-not-for-production-20261120';
const signing=['1','开发','POST',path,timestamp,e.事件编号,sha(raw)].join('\n');
await writeFile(dir+'/签名固定向量.json',JSON.stringify({说明:'公开测试向量；时间已固定，不能直接发送到启用防重放的接口。严禁使用此公开密钥部署。',公开测试密钥:key,请求路径:path,发送时间:timestamp,原始请求正文:raw,正文摘要:sha(raw),签名原文:signing,预期签名:createHmac('sha256',key).update(signing).digest('hex')},null,2)+'\n');console.log('完整契约、成功样例和公开签名向量已导出。');
