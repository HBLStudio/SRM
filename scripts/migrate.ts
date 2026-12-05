import {loadLocalConfig} from './local-config.js';import {bindEnvironment} from '../server/environment.js';import {Database} from '../server/db.js';
const config=loadLocalConfig();const db=new Database(config.databaseUrl);try{await db.migrate();await bindEnvironment(config,db);console.log('独立业务数据库已就绪。');}finally{await db.close();}
