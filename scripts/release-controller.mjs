import {readFileSync, existsSync} from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {parse} from 'dotenv';
import pg from 'pg';
import {root, readJson, stateFile, atomicJson, acquireLock, verifyRelease, packageRelease, validateProductionEnv} from './release-core.mjs';
import {control} from './daemon-control.mjs';

export function productionEnv() {
  const env = parse(readFileSync(path.join(root, '.env.production'), 'utf8'));
  return validateProductionEnv(env);
}
export async function databasePreflight(env, schemas) {
  const db = new pg.Client({connectionString: env.DATABASE_URL});
  await db.connect();
  try {
    const exists = (await db.query("SELECT to_regclass('public.app_metadata') AS metadata")).rows[0].metadata;
    if (exists) {
      const row = (await db.query("SELECT value FROM app_metadata WHERE key='environment'")).rows[0];
      if (row?.value !== 'production/正式/正式业务') throw new Error('正式数据库环境绑定不匹配，预检拒绝迁移');
    } else {
      const count = (await db.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n;
      if (count) throw new Error('未绑定环境的非空数据库不能直接发布');
    }
    const hasMigrations = (await db.query("SELECT to_regclass('public.schema_migrations') AS migrations")).rows[0].migrations;
    const applied = hasMigrations ? (await db.query('SELECT version FROM schema_migrations ORDER BY version')).rows.map(row => row.version) : [];
    if (schemas && JSON.stringify(applied) !== JSON.stringify(schemas)) throw new Error('回滚版本与当前数据库迁移版本不完全一致，需要单独审核兼容性');
    return applied;
  } finally { await db.end(); }
}
export function run(command, args, env = {}) {
  const result = spawnSync(command, args, {cwd: root, stdio: 'inherit', windowsHide: true, env: {...process.env, ...env}});
  if (result.error || result.status !== 0) throw new Error(`运维子步骤失败：${path.basename(args[0] ?? command)}（${result.error?.code ?? result.status}）`);
}
const taskName = process.env.PROD_TASK_NAME ?? 'SupplierCollabProd';
function service(action) {
  run('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts', 'prod-service.ps1'), '-Action', action, '-TaskName', taskName]);
}
export async function waitReady(env, expected, timeout = 120000) {
  const deadline = Date.now() + timeout;
  let last = '服务尚未响应';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${Number(env.PORT)}/readyz`, {signal: AbortSignal.timeout(2500)});
      const value = await response.json();
      if (!response.ok || !value.ok || value.buildHash !== expected.id || value.env !== 'production' || value.sourceEnv !== '正式' || value.dataScope !== '正式业务' || !value.schemaVersion) throw new Error('版本或环境核验不一致');
      const {manifest} = verifyRelease(expected);
      if (value.schemaVersion !== manifest.schemas.at(-1)) throw new Error('迁移版本核验不一致');
      return value;
    } catch (error) { last = error.message; }
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  throw new Error(`正式服务未通过版本核验：${last}`);
}
async function checkPort(env) {
  const status = await control('status');
  if (status.running) return;
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', () => reject(new Error('正式服务端口已被其他进程占用，请由操作者核实后处理')));
    probe.listen(Number(env.PORT), '127.0.0.1', () => probe.close(resolve));
  });
}
async function main() {
  const action = process.argv[2] ?? 'release';
  if (!['release', 'rollback', 'prepare'].includes(action)) throw new Error('无效发布操作');
  if (process.platform !== 'win32' && action !== 'prepare') throw new Error('当前发布控制仅适用于 Windows');
  const unlock = acquireLock();
  process.env.PROD_OPERATION_OWNER = unlock.owner;
  try {
    const env = productionEnv();
    let target;
    const oldState = existsSync(stateFile) ? readJson(stateFile) : null;
    if (oldState) verifyRelease(oldState.current);
    if (action === 'rollback') {
      if (!oldState?.previous) throw new Error('没有可回滚的封存版本');
      target = oldState.previous;
      const {manifest} = verifyRelease(target);
      await databasePreflight(env, manifest.schemas);
    } else {
      const loginBase = process.env.SRM_LOGIN_RELEASE_BASE;
      if (loginBase && (oldState?.current?.id !== loginBase || process.argv.includes('--skip-check'))) throw new Error('登录专项发布须匹配当前正式版本并执行完整检查');
      if (!process.argv.includes('--skip-check')) run(process.execPath, ['scripts/check-all.mjs']);
      target = packageRelease(loginBase ? oldState.current : undefined);
    }
    if (action === 'prepare') { console.log(`发布包已封存并校验：${target.id}`); return; }
    // Every local/package/permission/database check precedes backup, migration and stop.
    service('preflight');
    await checkPort(env);
    const schemas = verifyRelease(target).manifest.schemas;
    const applied = await databasePreflight(env, action === 'rollback' ? schemas : undefined);
    if (action === 'release' && applied.some(version => !schemas.includes(version))) throw new Error('当前数据库有发布包未知的迁移版本，拒绝继续');
    const wasRunning = (await control('status')).running;
    let stopped = false, stateChanged = false, stateAttempted = false;
    try {
      if (action === 'release') {
        run(process.execPath, ['scripts/release-backup.mjs', 'backup']);
        const {directory} = verifyRelease(target);
        run(process.execPath, ['--import', pathToFileURL(path.join(directory, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href, path.join(directory, 'scripts', 'bootstrap-prod.ts')], {PRODUCTION_ENV_FILE: path.join(root, '.env.production')});
      }
      const stopResult = await control('stop');
      stopped = stopResult.stopped === true;
      if (wasRunning && !stopped) throw new Error('原服务未确认完成请求排空，拒绝切换版本');
      if ((await control('status')).running) throw new Error('原服务尚未退出，拒绝切换版本');
      stateAttempted = true;
      atomicJson(stateFile, {current: target, previous: oldState?.current ?? null, history: [target, ...(oldState?.history ?? []).filter(ref => ref.id !== target.id)].slice(0, 10), updatedAt: new Date().toISOString()});
      stateChanged = true;
      service('run');
      await waitReady(env, target);
      console.log(`正式版本核验通过：${target.id}`);
    } catch (error) {
      let recoveryError;
      try {
        let stopFailure;
        if (stateChanged) { try { await control('stop'); } catch (failure) { stopFailure = failure; } }
        if (stateAttempted) {
          if (oldState) atomicJson(stateFile, oldState);
          else if (existsSync(stateFile)) { const {rmSync} = await import('node:fs'); rmSync(stateFile); }
        }
        if (stopFailure) throw new Error(`原发布状态已恢复，但新服务未确认停止：${stopFailure.message}`);
        if (oldState && stopped) {
          service('run');
          await waitReady(env, oldState.current);
        } else if (oldState && wasRunning) {
          await waitReady(env, oldState.current);
        }
      } catch (failure) { recoveryError = failure; }
      atomicJson(path.join(root, '.local', 'releases', 'last-failure.json'), {at: new Date().toISOString(), target: target.id, stateRestored: !recoveryError, oldRelease: oldState?.current?.id ?? null, recoveryError: recoveryError?.message ?? null});
      throw new Error(`${error.message}；${recoveryError ? `恢复旧版本失败：${recoveryError.message}` : '已恢复原发布状态及可用的旧服务'}。数据库迁移不会自动逆向执行。`);
    }
  } finally { unlock(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
