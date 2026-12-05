import {loadConfig} from '../server/config.js';
export function loadLocalConfig(){
 const c=loadConfig(),url=new URL(c.databaseUrl);
 if(c.env!=='development'||c.sourceEnv!=='开发'||c.dataScope!=='隔离测试'||url.hostname!=='127.0.0.1'||url.port!=='55439'||url.pathname!=='/supplier_dev'||url.search)throw new Error('本地维护脚本只允许已核定的开发隔离数据库，不操作其他数据库');
 return c;
}
