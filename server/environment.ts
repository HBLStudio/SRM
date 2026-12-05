import type {Config} from './config.js';import type {Database} from './db.js';
export async function bindEnvironment(config:Config,db:Database){
 await db.transaction(async c=>{
  await c.query("SELECT pg_advisory_xact_lock(hashtext(current_schema() || ':environment'))");
  const binding=[config.env,config.sourceEnv,config.dataScope].join('/');
  const existing=(await c.query("SELECT value FROM app_metadata WHERE key='environment'")).rows[0];
  if(existing&&existing.value!==binding)throw new Error('数据库已绑定其他环境，不能混用开发、测试和正式资料');
  if(!existing){
   if(config.env==='production'&&(await c.query('SELECT 1 FROM app_users LIMIT 1')).rowCount)throw new Error('未绑定环境的已有数据库不能直接用于正式环境');
   await c.query("INSERT INTO app_metadata(key,value) VALUES('environment',$1)",[binding]);
  }
 });
}
