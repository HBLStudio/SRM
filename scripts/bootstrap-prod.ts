import {config as loadDotenv} from 'dotenv';
import {fileURLToPath} from 'node:url';
import {loadConfig} from '../server/config.js';
import {bindEnvironment} from '../server/environment.js';
import {Database} from '../server/db.js';
import {bootstrapSuperAdmin} from '../server/superadmin-bootstrap.js';

const envPath=process.env.PRODUCTION_ENV_FILE??fileURLToPath(new URL('../.env.production',import.meta.url));
const loaded=loadDotenv({path:envPath,override:true});
if(loaded.error)throw new Error('未找到正式环境配置文件 .env.production');
const config=loadConfig();
if(config.env!=='production'||config.sourceEnv!=='正式'||config.dataScope!=='正式业务'){
 throw new Error('此脚本仅用于正式环境数据库初始化');
}
const target=new URL(config.databaseUrl);
if(target.hostname!=='127.0.0.1'||target.port!=='55439'||target.pathname!=='/supplier_prod'||target.search)throw new Error('正式维护仅允许核定的独立正式数据库');
const db=new Database(config.databaseUrl);
try{
 const hasMeta=(await db.query("SELECT to_regclass('app_metadata') AS name")).rows[0]?.name;
 if(hasMeta){
  const bound=(await db.query("SELECT value FROM app_metadata WHERE key='environment'")).rows[0]?.value;
  if(bound&&bound!=='production/正式/正式业务')throw new Error('数据库已绑定其他环境，拒绝迁移');
 }else{
  const populated=(await db.query("SELECT to_regclass('app_users') AS name")).rows[0]?.name;
  if(populated)throw new Error('未绑定的既有数据库不能初始化为正式环境');
 }
 await db.migrate();
 await bindEnvironment(config,db);
 const result=await bootstrapSuperAdmin(db,config);
 console.log(result.alreadyInitialized?'正式库超级管理员已初始化，未重复创建。':'正式库超级管理员初始化完成。');
}catch(error){
 console.error(error instanceof Error?error.message:'正式库初始化未完成');
 process.exitCode=1;
}finally{
 await db.close();
}
