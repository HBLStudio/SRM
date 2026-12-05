import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Database } from '../server/db.js';
import { loadConfig } from '../server/config.js';
import { buildApp } from '../server/app.js';
import {issueSession,publicUser} from '../server/auth.js';
export async function fixture(logStream?:NodeJS.WritableStream) {
 const attachmentDir = mkdtempSync(path.join(tmpdir(), 'srm-att-'));
 const config = {...loadConfig(), env: 'test' as const, origin:'http://127.0.0.1:4317', feishuAppId:'',feishuAppSecret:'',feishuRedirect:'',sourceEnv:'开发',dataScope:'隔离测试',aibjBaseUrl:'',attachmentDir};
 const schema = 'test_' + randomUUID().replaceAll('-','');
 const root = new Database(config.databaseUrl);
 await root.query(`CREATE SCHEMA ${schema}`);
 const db = new Database(config.databaseUrl,schema); await db.migrate();
 const app=await buildApp(config,db,logStream);
 app.post('/__test/login',async(req,reply)=>{
  const body=req.body as {username?:string};const user=(await db.query('SELECT * FROM app_users WHERE username=$1 AND active',[body.username??''])).rows[0];
  if(!user) return reply.code(401).send({message:'账号不可用'});
  const token=await issueSession(db,user,config,user.role==='supplier'?'password':'feishu');
  reply.setCookie('session',token,{path:'/',httpOnly:true,sameSite:'lax'});return publicUser(user);
 });
 return {config,db,app, async close(){await app.close();await db.close(); await root.query(`DROP SCHEMA ${schema} CASCADE`); await root.close(); rmSync(attachmentDir,{recursive:true,force:true});}};
}
export function headers(cookie?: string) { return { origin:'http://127.0.0.1:4317', ...(cookie ? {cookie} : {}) }; }
