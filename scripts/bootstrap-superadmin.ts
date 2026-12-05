import {loadLocalConfig} from './local-config.js';
import {bindEnvironment} from '../server/environment.js';
import {Database} from '../server/db.js';
import {bootstrapSuperAdmin} from '../server/superadmin-bootstrap.js';

const config=loadLocalConfig();
const db=new Database(config.databaseUrl);
try{
 await db.migrate();
 await bindEnvironment(config,db);
 const result=await bootstrapSuperAdmin(db,config);
 console.log(result.alreadyInitialized?'超级管理员已初始化，未重复创建。':'超级管理员初始化完成。');
}catch(error){
 console.error(error instanceof Error?error.message:'初始化未完成');
 process.exitCode=1;
}finally{
 await db.close();
}
