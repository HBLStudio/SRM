import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createUser} from '../server/auth.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';
import {ORDER_IMPORT_FIELDS} from '../shared/order-import.js';
import {fixture,headers} from './helpers.js';
import {login,seedUsers} from './fixtures.js';

const path='/api/behavior-assessment';
const historical=path+'?from=2026-12-20&to=2026-12-20';

async function addSuperAdmin(db:Awaited<ReturnType<typeof fixture>>['db']){
 await createUser(db,{id:'superadmin',username:'superadmin',name:'超级管理员',role:'superadmin',unionId:'union-superadmin'});
}

test('行为评估仅限超级管理员，登录及办理次数按中国标准时间和采购员汇总',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  await addSuperAdmin(f.db);
  await createUser(f.db,{id:'follower',username:'follower',name:'跟单员',role:'follower',unionId:'union-follower'});
  await createUser(f.db,{id:'demo-buyer',username:'demo-buyer',name:'演示采购',role:'buyer',unionId:'demo-feishu-buyer'});
  await f.db.query("UPDATE app_users SET active=false WHERE id='buyer2'");
  assert.equal((await f.app.inject({url:historical})).statusCode,401);
  for(const name of ['admin','buyer','follower','supplier']){
   const cookie=await login(f.app,name);
   assert.equal((await f.app.inject({url:historical,headers:headers(cookie)})).statusCode,403,name);
   if(name!=='buyer'){
    const beat=await f.app.inject({method:'POST',url:path+'/heartbeat',headers:headers(cookie),payload:{activeSeconds:60}});
    assert.equal(beat.statusCode,403,name);
   }
  }
  await f.db.query(
   `INSERT INTO audit_logs(actor_id,action,created_at) VALUES
    ('buyer',$1,'2026-12-19 15:59:59+00'),('buyer',$1,'2026-12-19 16:00:00+00'),('buyer',$1,'2026-12-20 15:59:59+00'),
    ('buyer',$1,'2026-12-20 16:00:00+00'),('buyer',$2,'2026-12-20 01:00+00'),('buyer',$3,'2026-12-20 02:00+00'),
    ('buyer',$4,'2026-12-20 03:00+00'),('buyer',$5,'2026-12-20 04:00+00'),('buyer',$6,'2026-12-20 04:00+00'),
    ('buyer',$7,'2026-12-20 05:00+00'),('buyer',$8,'2026-12-20 05:00+00'),('buyer',$9,'2026-12-20 05:00+00'),
    ('supplier-user',$1,'2026-12-20 01:00+00'),('buyer2',$1,'2026-12-20 01:00+00')`,
   [AUDIT_ACTIONS.FEISHU_LOGIN,AUDIT_ACTIONS.CREATE_MANUAL_ORDER,AUDIT_ACTIONS.PUBLISH_ORDER,AUDIT_ACTIONS.UPDATE_ORDER,
    AUDIT_ACTIONS.CONFIRM_AND_NOTIFY_CONTRACT_NOTICE,AUDIT_ACTIONS.PROXY_CONFIRM_CONTRACT_NOTICE,AUDIT_ACTIONS.ADOPT_SOURCE_DETAILS,
    AUDIT_ACTIONS.RECEIVE_SOURCE_ORDER,AUDIT_ACTIONS.LOGIN]
  );
  const cookie=await login(f.app,'superadmin');
  const response=await f.app.inject({url:historical,headers:headers(cookie)});
  assert.equal(response.statusCode,200,response.body);
  assert.equal(response.headers['cache-control'],'no-store');
  const {rows,trackingStartedAt}=response.json();
  assert.deepEqual(rows.map((row:{id:string})=>row.id).sort(),['buyer','buyer2']);
  assert.deepEqual(rows.find((row:{id:string})=>row.id==='buyer'),{
   id:'buyer',display_name:'采购甲',avatar_url:null,active:true,responsible_supplier_count:1,
   login_count:2,login_days:1,last_login_at:'2026-12-20T15:59:59.000Z',
   active_seconds:0,active_days:0,created_order_count:1,published_order_count:1,
   order_update_count:1,contract_change_count:2,source_review_count:1
  });
  const disabled=rows.find((row:{id:string})=>row.id==='buyer2');
  assert.equal(disabled.active,false);
  assert.equal(disabled.login_count,1);
  assert.equal(disabled.created_order_count,0);
  assert.ok(Number.isFinite(Date.parse(trackingStartedAt)));
  for(const query of ['from=2026-12-20&to=2026-12-19','from=2025-01-01&to=2026-12-31','from=2026-02-29&to=2026-03-01']){
   assert.equal((await f.app.inject({url:path+'?'+query,headers:headers(cookie)})).statusCode,400);
  }
 }finally{await f.close();}
});

test('采购员并行登录时活跃时段只累计一次，批量新增按每笔订单计数',async()=>{
 const f=await fixture();
 try{
  await seedUsers(f.db);
  await addSuperAdmin(f.db);
  const buyer=await login(f.app,'buyer');
  const otherSession=await login(f.app,'buyer');
  const cookie=await login(f.app,'superadmin');
  // Move the isolated tracking start far enough back to measure a full first interval.
  await f.db.query("UPDATE app_metadata SET value=(now()-interval '2 minutes')::text WHERE key='behavior_assessment_tracking_started_at'");
  const beat=(session:string,activeSeconds:number)=>f.app.inject({method:'POST',url:path+'/heartbeat',headers:headers(session),payload:{activeSeconds}});
  assert.equal((await beat(buyer,91)).statusCode,400);
  for(const response of await Promise.all([beat(buyer,60),beat(otherSession,60)])){
   assert.equal(response.statusCode,200,response.body);
  }
  const format=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'});
  const date=format.format(new Date());
  const previousDate=format.format(new Date(Date.now()-86_400_000));
  const rows=[4,5].map(row=>{
   const values:Record<string,string>={number:'评估测试-'+row,sku:'评估款',orderType:'样品',category:'银',quantity:'3',singleSilverWeight:'1.25',laborFee:'2',versionFee:'0',dueDate:date};
   return {row,cells:ORDER_IMPORT_FIELDS.map(([field])=>values[field]??'')};
  });
  for(let replay=0;replay<2;replay++){
   const imported=await f.app.inject({method:'POST',url:'/api/orders/import',headers:{...headers(buyer),'x-idempotency-key':'behavior-import'},payload:{supplierId:'supplier',supplierName:'测试供应商',rows}});
   assert.equal(imported.statusCode,200,imported.body);
  }
  const stats=await f.app.inject({url:path+'?from='+previousDate+'&to='+date,headers:headers(cookie)});
  assert.equal(stats.statusCode,200,stats.body);
  const row=stats.json().rows.find((item:{id:string})=>item.id==='buyer');
  assert.ok(row.active_seconds>=60&&row.active_seconds<=62,row.active_seconds);
  assert.ok(row.active_days>=1&&row.active_days<=2,row.active_days);
  assert.equal(row.created_order_count,2);
  assert.equal(row.login_count,0);
 }finally{await f.close();}
});
