import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import pg from 'pg';
import {productionEnv} from './release-controller.mjs';
import {root, atomicJson, readJson, sha256} from './release-core.mjs';

const args = process.argv.slice(2);
const mode = args[0] ?? 'backup';
const option = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const postgresBin = option('--postgres-bin') ?? 'C:/Program Files/PostgreSQL/17/bin';
let config, uri, dbName, pgEnv, connectionArgs;
function cli(name, argv) {
  const executable = path.join(postgresBin, `${name}${process.platform === 'win32' ? '.exe' : ''}`);
  if (!existsSync(executable)) throw new Error(`缺少数据库工具：${name}`);
  const result = spawnSync(executable, argv, {env: pgEnv, encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`${name}失败（${result.error?.code ?? result.status}）；数据库工具输出已省略以避免凭据及业务内容进入操作日志`);
  return result.stdout.trim();
}
const quote = name => `"${name.replaceAll('"', '""')}"`;
async function snapshot(client) {
  const environment = (await client.query("SELECT value FROM app_metadata WHERE key='environment'")).rows[0]?.value;
  if (environment !== 'production/正式/正式业务') throw new Error('备份或恢复数据库环境绑定不符');
  const hasMigrations = (await client.query("SELECT to_regclass('public.schema_migrations') AS name")).rows[0].name;
  const migrations = hasMigrations ? (await client.query('SELECT version FROM schema_migrations ORDER BY version')).rows.map(row => row.version) : [];
  const admins = (await client.query("SELECT display_name,active FROM app_users WHERE role='superadmin' ORDER BY display_name")).rows;
  if (!config.INITIAL_SUPERADMIN_NAME?.trim() || admins.length !== 1 || admins[0].display_name !== config.INITIAL_SUPERADMIN_NAME.trim() || !admins[0].active) throw new Error('正式库须有且仅有指定的有效超级管理员');
  const tables = (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(row => row.tablename);
  const counts = {};
  for (const table of tables) counts[table] = (await client.query(`SELECT count(*)::text AS n FROM public.${quote(table)}`)).rows[0].n;
  for (const table of ['app_users', 'suppliers', 'orders', 'shipments']) if (!(table in counts)) throw new Error('备份或恢复数据库缺少关键业务表');
  return {environment, migrations, admins, counts};
}
async function backup() {
  const directory = path.join(root, '.local', 'backups');
  mkdirSync(directory, {recursive: true});
  const file = path.join(directory, `supplier_prod-${new Date().toISOString().replace(/[-:.TZ]/g, '')}-${randomUUID()}.sql`);
  const part = `${file}.part`;
  const client = new pg.Client({connectionString: config.DATABASE_URL});
  await client.connect();
  try {
    // Counts and dump share one database snapshot even if normal traffic continues.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const snapshotId = (await client.query('SELECT pg_export_snapshot() AS id')).rows[0].id;
    const source = await snapshot(client);
    const serverVersion = (await client.query('SHOW server_version')).rows[0].server_version;
    cli('pg_dump', [...connectionArgs, '-d', dbName, '--no-owner', '--no-acl', '--snapshot', snapshotId, '-f', part]);
    if (!statSync(part).size) throw new Error('备份输出为空');
    const hash = sha256(readFileSync(part));
    await client.query('COMMIT');
    renameSync(part, file);
    atomicJson(`${file}.manifest.json`, {format: 1, createdAt: new Date().toISOString(), database: dbName, serverVersion, sha256: hash, bytes: statSync(file).size, source});
    console.log(JSON.stringify({backupFile: file, sha256: hash, bytes: statSync(file).size}));
    return file;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (existsSync(part)) rmSync(part);
    if (existsSync(file) && !existsSync(`${file}.manifest.json`)) rmSync(file);
    throw error;
  } finally { await client.end(); }
}
async function restore(file) {
  const manifest = readJson(`${file}.manifest.json`);
  if (manifest.database !== dbName || manifest.format !== 1 || sha256(readFileSync(file)) !== manifest.sha256 || statSync(file).size !== manifest.bytes) throw new Error('备份清单或文件校验失败');
  const temporary = `supplier_restore_${randomUUID().replaceAll('-', '')}`;
  let created = false, primaryFailure;
  try {
    // No DROP IF EXISTS. A collision fails safely and no existing database is removed.
    cli('createdb', [...connectionArgs, '--maintenance-db', 'postgres', temporary]);
    created = true;
    cli('psql', [...connectionArgs, '-X', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-d', temporary, '-f', file]);
    const restoredUri = new URL(config.DATABASE_URL);
    restoredUri.pathname = `/${temporary}`;
    const client = new pg.Client({connectionString: restoredUri.href});
    await client.connect();
    let actual, serverVersion;
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      actual = await snapshot(client);
      serverVersion = (await client.query('SHOW server_version')).rows[0].server_version;
      await client.query('COMMIT');
    } finally { await client.end(); }
    if (JSON.stringify(actual) !== JSON.stringify(manifest.source)) throw new Error('恢复环境、迁移版本、超级管理员或业务表计数与备份源快照不一致');
    const report = {verifiedAt: new Date().toISOString(), backupFile: file, temporaryDatabase: temporary, sourceServerVersion: manifest.serverVersion, restoreServerVersion: serverVersion, source: manifest.source, restored: actual, sameHost: true, cleanup: 'pending'};
    const reportFile = path.join(root, '.local', 'backups', `restore-report-${randomUUID()}.json`);
    cli('dropdb', [...connectionArgs, '--maintenance-db', 'postgres', temporary]);
    created = false;
    report.cleanup = 'complete';
    atomicJson(reportFile, report);
    console.log(JSON.stringify({verified: true, reportFile, temporaryDatabase: temporary, sameHost: true}));
  } catch (error) { primaryFailure = error; throw error; }
  finally {
    if (created) {
      try { cli('dropdb', [...connectionArgs, '--maintenance-db', 'postgres', temporary]); }
      catch (error) { throw new Error(`${primaryFailure?.message ?? '演练结束'}；本次临时库清理失败：${temporary}；${error.message}`); }
    }
  }
}
try {
  config = productionEnv();
  uri = new URL(config.DATABASE_URL);
  dbName = decodeURIComponent(uri.pathname.slice(1));
  pgEnv = {...process.env, PGPASSWORD: decodeURIComponent(uri.password), PGCLIENTENCODING: 'UTF8'};
  connectionArgs = ['-h', uri.hostname, '-p', uri.port, '-U', decodeURIComponent(uri.username)];
  if (mode === 'backup') await backup();
  else if (mode === 'restore') await restore(option('--backup-file') ?? await backup());
  else throw new Error('仅支持 backup 或 restore');
} catch (error) { console.error(error.message); process.exitCode = 1; }
