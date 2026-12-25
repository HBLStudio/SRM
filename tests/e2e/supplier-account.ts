import {randomUUID,randomBytes} from 'node:crypto';
import {loadLocalConfig} from '../../scripts/local-config.js';
import {Database} from '../../server/db.js';
import {createUser} from '../../server/auth.js';

/** 独立测试账号，避免依赖用户当前使用的演示密码。 */
export async function createBrowserSupplier(){
 const config=loadLocalConfig();
 if(config.env!=='development'||config.dataScope!=='隔离测试')throw new Error('仅在本机隔离库创建测试账号');
 const db=new Database(config.databaseUrl),username=`browser-supplier-${randomUUID()}`,password=randomBytes(24).toString('base64url');
 try{
  const id=await createUser(db,{username,password,name:'浏览器验收文员',role:'supplier',supplierId:'demo-supplier'});
  return {id,username,password,async cleanup(){const cleanupDb=new Database(config.databaseUrl);try{await cleanupDb.transaction(async c=>{
   await c.query('DELETE FROM sessions WHERE user_id=$1',[id]);
   await c.query('DELETE FROM audit_logs WHERE actor_id=$1 AND order_id IS NULL',[id]);
   await c.query('DELETE FROM shipment_workbench_drafts WHERE user_id=$1',[id]);
   await c.query('DELETE FROM shipment_batches WHERE actor_id=$1 AND NOT EXISTS (SELECT 1 FROM shipments WHERE batch_id=shipment_batches.id)',[id]);
   await c.query('DELETE FROM app_users WHERE id=$1 AND username=$2',[id,username]);
  });}finally{await cleanupDb.close();}}};
 }finally{await db.close();}
}
