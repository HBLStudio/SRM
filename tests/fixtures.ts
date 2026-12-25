import {randomUUID} from 'node:crypto';
import { createUser } from '../server/auth.js';
import type { Database } from '../server/db.js';
import type { FastifyInstance } from 'fastify';
import { headers } from './helpers.js';
export async function seedUsers(db:Database) {
 await createUser(db,{id:'admin',username:'admin',name:'管理员',role:'admin',unionId:'union-admin'});
 await createUser(db,{id:'buyer',username:'buyer',name:'采购甲',role:'buyer',unionId:'union-buyer'});
 await createUser(db,{id:'buyer2',username:'buyer2',name:'采购乙',role:'buyer',unionId:'union-buyer2'});
 await db.query("INSERT INTO suppliers(id,source_id,name,buyer_id) VALUES('supplier','source-supplier','测试供应商','buyer'),('supplier2','source-supplier2','其他供应商','buyer2')");
 await createUser(db,{id:'supplier-user',username:'supplier',name:'供应商文员',role:'supplier',password:'Test-password-123',supplierId:'supplier'});
 await createUser(db,{id:'supplier2-user',username:'supplier2',name:'其他文员',role:'supplier',password:'Test-password-123',supplierId:'supplier2'});
 await createUser(db,{id:'supplier-all-user',username:'supplier-all',name:'全供应商测试',role:'supplier',password:'Test-password-123',supplierId:'supplier',allSuppliers:true});
}
export async function login(app:FastifyInstance,username:string) {
 const r=await app.inject({method:'POST',url:'/__test/login',headers:headers(),payload:{username}});
 if(r.statusCode!==200)throw new Error(`test login ${r.statusCode}: ${r.body}`);
 return r.cookies.find(c=>c.name==='session')!.name+'='+r.cookies.find(c=>c.name==='session')!.value;
}

export async function seedLegacyCancellation(db:Database,orderId:string,actorId:string,reason:string){
 const id=randomUUID();
 await db.transaction(async client=>{
  const order=(await client.query('SELECT effective_quantity,execution FROM orders WHERE id=$1',[orderId])).rows[0];
  await client.query(`INSERT INTO order_changes(id,order_id,kind,before_value,proposed,reason,actor_id)
   VALUES($1,$2,'cancel',$3,$4,$5,$6)`,[id,orderId,JSON.stringify({quantity:order.effective_quantity,...order.execution}),JSON.stringify({kind:'cancel',reason,revision:1}),reason,actorId]);
  await client.query("UPDATE orders SET production_state='pause_requested' WHERE id=$1",[orderId]);
 });
 return {id};
}
