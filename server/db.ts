import {createHash} from 'node:crypto';
import {traceSql} from './sql-trace.js';
import pg from 'pg';
import {readdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

export type Queryable = {query<T extends pg.QueryResultRow = any>(text:string,values?:unknown[]):Promise<pg.QueryResult<T>>};

const MIGRATIONS_DIR=fileURLToPath(new URL('./migrations/',import.meta.url));

async function listMigrationFiles():Promise<string[]>{
 try{
  const names=await readdir(MIGRATIONS_DIR);
  const files=names.filter(name=>/^\d+_.+\.sql$/.test(name)).sort();
  if(!files.includes('008_srm_tables_and_workflow.sql'))throw new Error('数据库迁移文件不完整');
  return files;
 }catch(error:any){
  if(error?.code==='ENOENT')throw new Error('数据库迁移目录缺失');
  throw error;
 }
}

function shouldDiscardConnection(error:unknown):boolean{
 const code=typeof (error as {code?:unknown}|null)?.code==='string'?(error as {code:string}).code:'';
 // Preserve healthy connections on ordinary SQL errors (e.g. 23505/23514/22P02);
 // discard on transport failures (no 5-char PG SQLSTATE), connection errors (08*),
 // operator/admin shutdown (57P*), or resource/crash errors (53*/58*).
 if(!/^[0-9A-Z]{5}$/.test(code))return true;
 return code.startsWith('08')||code.startsWith('57P')||code.startsWith('53')||code.startsWith('58');
}

export class Database {
 private readonly pool: pg.Pool;
 constructor(url: string, schema?: string) {
  if (schema && !/^[a-z][a-z0-9_]{1,63}$/.test(schema)) throw new Error('Invalid schema');
  this.pool = new pg.Pool({
   connectionString: url,
   max: 12,
   idleTimeoutMillis: 30_000,
   connectionTimeoutMillis: 5_000,
   statement_timeout: 30_000,
   ...(schema ? { options: `-c search_path=${schema},public` } : {})
  });
  this.pool.on('error', err => console.error('数据库空闲连接异常', (err as {code?:string}|null)?.code ?? 'unknown'));
 }
 private readonly poolState=()=>({total:this.pool.totalCount,idle:this.pool.idleCount,waiting:this.pool.waitingCount,max:this.pool.options.max??12});
 poolMetrics(){return this.poolState();}
 query:Queryable['query']=<T extends pg.QueryResultRow>(text:string,values?:unknown[])=>traceSql(text,async connected=>{
  const client=await this.pool.connect();
  let discard=false;
  const onConnectionError=()=>{discard=true;};
  client.on('error',onConnectionError);
  try{
   connected();
   return await client.query<T>(text,values);
  }catch(error){
   if(shouldDiscardConnection(error))discard=true;
   throw error;
  }finally{
   client.removeListener('error',onConnectionError);
   client.release(discard);
  }
 },this.poolState);
 async transaction<T>(fn: (db:Queryable) => Promise<T>): Promise<T> {
  const client=await traceSql(null,async connected=>{
   const acquired=await this.pool.connect();
   connected();
   return acquired;
  },this.poolState);
  const query:Queryable['query']=<Row extends pg.QueryResultRow>(text:string,values?:unknown[])=>traceSql(text,connected=>{
   connected();
   return client.query<Row>(text,values);
  });
  let discard=false;
  const onConnectionError=()=>{discard=true;};
  client.on('error',onConnectionError);
  try{
   await query('BEGIN');
   const result=await fn({query});
   await query('COMMIT');
   return result;
  }catch(error){
   try{await query('ROLLBACK');}catch{discard=true;}
   throw error;
  }finally{
   client.removeListener('error',onConnectionError);
   client.release(discard);
  }
 }
 async migrate() {
  const baselineSql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  const files = await listMigrationFiles();
  await this.transaction(async client => {
   await client.query("SELECT pg_advisory_xact_lock(hashtext(current_schema() || ':schema'))");
   await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
   await client.query('ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum text');
   const recorded=(await client.query<{version:string;checksum:string|null}>('SELECT version,checksum FROM schema_migrations')).rows;
   const applied = new Set(recorded.map(r => r.version));
   const verifyChecksum=async(version:string,sql:string)=>{
    const checksum=createHash('sha256').update(sql).digest('hex');
    const existing=recorded.find(r=>r.version===version);
    if(existing?.checksum&&existing.checksum!==checksum)throw new Error(`已执行的迁移文件内容发生变化：${version}`);
    if(existing&&!existing.checksum)await client.query('UPDATE schema_migrations SET checksum=$2 WHERE version=$1',[version,checksum]);
    return checksum;
   };
   await verifyChecksum('001_baseline',baselineSql);
   // Adopt the legacy schema once; subsequent migrations never repeat baseline DDL or data cleanup.
   if (!applied.has('001_baseline')) {
    await client.query(baselineSql);
    await client.query("INSERT INTO schema_migrations(version,checksum) VALUES('001_baseline',$1) ON CONFLICT DO NOTHING",[createHash('sha256').update(baselineSql).digest('hex')]);
    applied.add('001_baseline');
   }
   for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    const checksum=await verifyChecksum(version,sql);
    if (applied.has(version)) continue;
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)', [version,checksum]);
    applied.add(version);
   }
  });
 }
 async currentSchemaVersion(): Promise<string> {
  try {
   const row = (await this.query<{version:string}>('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1')).rows[0];
   return row?.version ?? 'unmigrated';
  } catch {
   return 'unmigrated';
  }
 }
 async assertMigrated(): Promise<string> {
  const files = await listMigrationFiles();
  const expected = ['001_baseline', ...files.map(f => f.replace(/\.sql$/, ''))];
  const rows = (await this.query<{version:string;checksum:string|null}>('SELECT version,checksum FROM schema_migrations')).rows;
  const applied = new Set(rows.map(r => r.version));
  const missing = expected.filter(v => !applied.has(v));
  if (missing.length) throw new Error(`数据库尚有未执行的迁移版本：${missing.join(', ')}，请先执行迁移脚本`);
  return expected[expected.length - 1];
 }
 async close() { await this.pool.end(); }
}
