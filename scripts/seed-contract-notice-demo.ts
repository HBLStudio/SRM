import {createHash} from 'node:crypto';
import {mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {Database} from '../server/db.js';
import {bindEnvironment} from '../server/environment.js';
import {hasValidImageMagic,MAX_MANUAL_IMAGE_BYTES} from '../server/order-manual.js';
import {loadLocalConfig} from './local-config.js';
import {createUser} from '../server/auth.js';

const schema='srm_contract_notice_demo_20261221';
const config=loadLocalConfig();
const imagePaths=process.argv.slice(2);
if(imagePaths.length!==2)throw new Error('请提供两张标注「演示」的聊天截图（PNG）');
const images=await Promise.all(imagePaths.map(file=>readFile(file)));
if(images.some(image=>image.length>MAX_MANUAL_IMAGE_BYTES||!hasValidImageMagic(image,'image/png'))){
 throw new Error('请提供两张标注「演示」的聊天截图（PNG）');
}

const root=new Database(config.databaseUrl);
await root.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
await root.close();
const db=new Database(config.databaseUrl,schema);
try{
 await db.migrate();
 await bindEnvironment(config,db);
 let retiredEvidence:string[]=[];
 await db.transaction(async client=>{
  const supplierExists=((await client.query("SELECT 1 FROM app_users WHERE id='supplier-user'")).rowCount??0)>0;
  if(!supplierExists){
   await createUser(client,{id:'buyer',username:'demo-buyer',name:'林采购 · 演示',role:'buyer',unionId:'demo-local-buyer'});
   await createUser(client,{id:'supplier-user',username:'demo-supplier',name:'星禾文员 · 演示',role:'supplier',password:'Demo-pass-123',supplierId:'supplier'});
   await client.query("INSERT INTO suppliers(id,source_id,name,buyer_id,contact_name) VALUES('supplier','demo-supplier-source','星禾饰品（演示）','buyer','李文员（演示）')");
  }
  const examples=[
   {number:'01',sku:'XL-101',label:'采购数量',before:'28',after:'32',stage:'issue'},
   {number:'02',sku:'XL-102',label:'规格',before:'40 厘米',after:'45 厘米',stage:'notify'},
   {number:'03',sku:'XL-103',label:'采购数量',before:'18',after:'24',stage:'proxy'},
   {number:'04',sku:'XL-104',label:'规格',before:'54 圈口',after:'56 圈口',stage:'supplier'},
  ];
  const noticeIds=examples.map(item=>`demo-notice-105-${item.number}`);
  const oldEvidence=(await client.query('SELECT storage_path FROM contract_notice_evidence WHERE notice_id=ANY($1::text[])', [noticeIds])).rows;
  retiredEvidence=oldEvidence.map(item=>item.storage_path);
  await client.query('DELETE FROM contract_notice_evidence WHERE notice_id=ANY($1::text[])',[noticeIds]);
  for(const item of examples){
   const id=`demo-notice-105-${item.number}`,purchaseNo=`演示-变更-${item.number}`;
   const notified=item.stage!=='issue',finished=item.stage==='proxy'||item.stage==='supplier';
   const created=await client.query(`INSERT INTO orders(id,source_id,display_no,purchase_no,order_source,supplier_id,source_supplier_id,
    source_buyer_union_id,source_seq,source_snapshot,execution,source_quantity,effective_quantity,status,published_at,latest_change_seq,pending_ack_count,data_scope)
    VALUES($1,$1,$2,$2,'manual','supplier','demo-supplier-source','demo-local-buyer',1,'{}',$3,$4,$4,'published',now()-interval '3 hours',1,$5,'隔离测试')
    ON CONFLICT(id) DO UPDATE SET display_no=EXCLUDED.display_no,purchase_no=EXCLUDED.purchase_no,
     execution=EXCLUDED.execution,effective_quantity=EXCLUDED.effective_quantity,status='published',published_at=EXCLUDED.published_at,
     latest_change_seq=1,pending_ack_count=EXCLUDED.pending_ack_count,data_scope='隔离测试',updated_at=now()`,
    [id,purchaseNo,JSON.stringify({sku:item.sku,unit:'件',specification:item.label==='规格'?item.after:'',dueDate:'',notes:'仅用于隔离测试的演示变更'}),item.label==='采购数量'?item.after:'30',finished?0:1]);
   await client.query(`INSERT INTO contract_notices(id,order_id,supplier_id,seq,issue_id,changes,issued_at,
    notified_at,notified_by,buyer_confirmed_at,buyer_confirmed_by,confirmed_at,confirmed_by,confirmation_method)
    VALUES($1,$1,'supplier',1,$1,$2,now()-interval '2 hours',
     CASE WHEN $3 THEN now()-interval '90 minutes' END,CASE WHEN $3 THEN 'buyer' END,
     CASE WHEN $3 THEN now()-interval '90 minutes' END,CASE WHEN $3 THEN 'buyer' END,
     CASE WHEN $4 THEN now()-interval '1 hour' END,$5,$6)
    ON CONFLICT(id) DO UPDATE SET changes=EXCLUDED.changes,issued_at=EXCLUDED.issued_at,
     notified_at=EXCLUDED.notified_at,notified_by=EXCLUDED.notified_by,
     buyer_confirmed_at=EXCLUDED.buyer_confirmed_at,buyer_confirmed_by=EXCLUDED.buyer_confirmed_by,
     confirmed_at=EXCLUDED.confirmed_at,confirmed_by=EXCLUDED.confirmed_by,confirmation_method=EXCLUDED.confirmation_method`,
    [id,JSON.stringify([{label:`演示 · ${item.label}`,before:item.before,after:item.after}]),notified,finished,
     item.stage==='proxy'?'buyer':finished?'supplier-user':null,
     item.stage==='proxy'?'buyer_proxy':finished?'supplier':null]);
  }
 });
 const root=path.resolve(config.attachmentDir);
 await Promise.all(retiredEvidence.map(storagePath=>{
  const file=path.resolve(root,storagePath),relative=path.relative(root,file);
  if(!relative||relative.startsWith(`..${path.sep}`)||path.isAbsolute(relative))throw new Error('演示凭证路径超出隔离演示目录');
  return rm(file,{force:true});
 }));
 const proxyId='demo-notice-105-03';
 for(const [index,bytes] of images.entries()){
  const imageId=`${proxyId}-image-${index+1}`;
  const relative=path.join('contract-notices',proxyId,`${imageId}.png`),absolute=path.resolve(config.attachmentDir,relative);
  await mkdir(path.dirname(absolute),{recursive:true});
  await writeFile(absolute,bytes);
  await db.query(`INSERT INTO contract_notice_evidence(id,notice_id,file_name,content_type,byte_size,content_digest,storage_path,uploaded_by)
   VALUES($1,$2,$3,'image/png',$4,$5,$6,'buyer')`,
   [imageId,proxyId,`演示聊天截图-${index+1}.png`,bytes.length,createHash('sha256').update(bytes).digest('hex'),relative]);
 }
 console.log('已重置隔离演示记录：演示-变更-01 至 演示-变更-04。');
}finally{await db.close();}
