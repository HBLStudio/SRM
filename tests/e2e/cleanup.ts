import {loadLocalConfig} from '../../scripts/local-config.js';import {Database} from '../../server/db.js';import {bindEnvironment} from '../../server/environment.js';
// Only the exact isolated fixture created by the current browser test is removed.
export async function removeBrowserFixture(id:string){
 const config=loadLocalConfig(),db=new Database(config.databaseUrl);try{await bindEnvironment(config,db);await db.transaction(async c=>{
  const o=(await c.query('SELECT source_id FROM orders WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!o)return;
  if(!/^(browser-contract-|recovery-contract-)/.test(o.source_id))throw new Error('只能清理浏览器测试创建的隔离订单');
  for(const table of ['audit_logs','shipment_drafts','shipments','order_changes'])await c.query(`DELETE FROM ${table} WHERE order_id=$1`,[id]);
  await c.query('DELETE FROM orders WHERE id=$1',[id]);await c.query('DELETE FROM source_versions WHERE contract_id=$1',[o.source_id]);await c.query('DELETE FROM integration_receipts WHERE contract_id=$1',[o.source_id]);
 });}finally{await db.close();}
}
