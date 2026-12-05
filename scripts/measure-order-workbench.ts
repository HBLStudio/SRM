import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import ExcelJS from 'exceljs';
import {fixture,headers} from '../tests/helpers.js';
import {login,seedUsers} from '../tests/fixtures.js';
import {event} from '../tests/events.js';
import {loadLocalConfig} from './local-config.js';
import {beijingDate} from '../server/context.js';

const sampleSize=6000;
const dueDate='2026-12-20';
const showPlans=process.argv.includes('--plans');
loadLocalConfig();
const fixtureApp=await fixture();
try{
 await seedUsers(fixtureApp.db);
 const requestHeaders=headers(await login(fixtureApp.app,'buyer'));
 await fixtureApp.db.query(`INSERT INTO orders(id,source_id,display_no,purchase_no,order_source,source_batch_no,supplier_id,source_supplier_id,source_buyer_union_id,source_seq,source_snapshot,execution,source_quantity,effective_quantity,status,warnings,data_scope,updated_at,created_at)
  SELECT 'perf-order-'||n,'perf-source-'||n,'PERF-'||n,'PERF-'||n,'aibj','PERF-B'||lpad(((n-1)/10)::text,5,'0'),s.id,s.source_id,u.union_id,1,$3::jsonb,
   jsonb_build_object('sku','PERF-SKU-'||n,'contractType','供应商合同-银','orderType','大货','dueDate',$4::text),10,10,'published','[]',$2,'2026-12-01','2026-12-01'
  FROM generate_series(1,$1) n CROSS JOIN suppliers s JOIN app_users u ON u.id=s.buyer_id WHERE s.source_id='source-supplier'`,[sampleSize,fixtureApp.config.dataScope,JSON.stringify(event().合同快照),dueDate]);
 await fixtureApp.db.query('ANALYZE orders');
 const captured=new Map<string,{path:string;text:string;values:unknown[]}>();
 let route='';
 const query=fixtureApp.db.query;
 if(showPlans)fixtureApp.db.query=(text,values)=>{
  if(text.includes('FROM orders o'))captured.set(createHash('sha256').update(text).digest('hex').slice(0,24),{path:route,text,values:values??[]});
  return query(text,values);
 };
 const responseDigests:Record<string,string>={};
 const measure=async(path:string,check:(response:Awaited<ReturnType<typeof fixtureApp.app.inject>>)=>void,samples=5)=>{
  route=path.split('?')[0];
  const results:number[]=[];
  for(let round=0;round<=samples;round++){
   const start=performance.now();
   const response=await fixtureApp.app.inject({url:path,headers:requestHeaders});
   if(round)results.push(performance.now()-start);
   assert.equal(response.statusCode,200,`${path} ${response.statusCode===200?'':response.body}`);
   check(response);
   if(showPlans&&round===samples&&route!=='/api/orders/export')responseDigests[path]=createHash('sha256').update(response.body).digest('hex');
  }
  return Number(results.sort((first,second)=>first-second)[Math.floor(results.length/2)]!.toFixed(1));
 };
 const orderList='/api/orders?paged=1&groupByBatch=1&pageSize=20';
 const summary=await measure('/api/orders/summary',response=>assert.equal(response.json().metrics.total,sampleSize));
 const firstPage=await measure(orderList,response=>{
  assert.equal(response.json().items.length,200);
  assert.equal(response.json().totalGroups,sampleSize/10);
 });
 const filtered=await measure(`${orderList}&q=PERF-SKU-4321&orderType=${encodeURIComponent('大货')}&sort=due,updated`,response=>{
  assert.equal(response.json().items[0]?.sku,'PERF-SKU-4321');
  assert.equal(response.json().total,1);
 });
 const notifications=await measure('/api/orders/notifications',response=>assert.equal(response.json().total,dueDate<beijingDate()?sampleSize:0));
 let exported:Buffer|undefined;
 const exportMs=await measure('/api/orders/export?fields=sku,number,category',response=>{exported=response.rawPayload;},3);
 const workbook=new ExcelJS.Workbook();
 await workbook.xlsx.load(exported! as never);
 const sheet=workbook.getWorksheet('采购订单')!;
 assert.deepEqual([1,2,3].map(column=>sheet.getCell(1,column).value),['SKU','采购单号','品类']);
 assert.equal(sheet.rowCount,5001);
 console.log(JSON.stringify({sampleSize,summaryMs:summary,firstPageMs:firstPage,combinedFilterMs:filtered,notificationsMs:notifications,exportMs,exportedRows:sheet.rowCount-1}));
 if(showPlans){
  fixtureApp.db.query=query;
  console.log(JSON.stringify({responseDigests}));
  await fixtureApp.db.transaction(async database=>{
   await database.query('SET TRANSACTION READ ONLY');
   await database.query("SET LOCAL statement_timeout='10s'");
   for(const [fingerprint,{path,text,values}] of captured){
    assert.match(text,/^\s*(SELECT|WITH)\b/i);
    const {rows}=await database.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${text}`,values);
    console.log(JSON.stringify({path,fingerprint,plan:rows[0]['QUERY PLAN'][0]}));
   }
  });
 }
}finally{await fixtureApp.close();}
