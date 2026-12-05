import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {root, stateFile, atomicJson, readJson} from './release-core.mjs';
import {productionEnv} from './release-controller.mjs';
import {rotatingLog} from './daemon-log.mjs';

const messages = {
  databaseUnavailable: '正式数据库不可用或自动启动失败',
  localUnavailable: '正式服务本机未就绪',
  publicUnavailable: '正式服务公网未就绪',
  monitorError: '巡检未能完成配置或运行状态核验',
};

export async function watchOnce({isArmed, recover, databaseReady, serviceChecks, now = Date.now}) {
  const checkedAt = new Date(now()).toISOString();
  if (!isArmed()) return {checkedAt, paused: true, alerts: []};
  const alerts = [];
  const recovery = await recover();
  if (recovery === 10 || !isArmed()) return {checkedAt, paused: true, alerts};
  const database = [0, 11].includes(recovery) && await databaseReady();
  if (!database) alerts.push('databaseUnavailable');
  const services = database ? await serviceChecks() : null;
  if (services?.local === false) alerts.push('localUnavailable');
  if (services?.public === false) alerts.push('publicUnavailable');
  if (!isArmed()) return {checkedAt, paused: true, alerts: []};
  return {checkedAt, paused: false, database, databaseRestarted: recovery === 11, services, alerts};
}

export function recordWatchStatus(file, report, writeLog) {
  if (report.paused) return;
  const previous = existsSync(file) ? readJson(file) : null;
  const previousAlerts = (previous?.alerts ?? []).filter(alert => Object.hasOwn(messages, alert));
  const retained = previousAlerts.filter(alert => (!report.services && ['localUnavailable', 'publicUnavailable'].includes(alert)) || (report.database === undefined && alert === 'databaseUnavailable'));
  const alerts = [...new Set([...report.alerts, ...retained])];
  if (report.databaseRestarted) writeLog(`${report.checkedAt} 已尝试启动本项目数据库；数据库${report.database ? '连接核验通过' : '尚未恢复连接'}\n`);
  for (const alert of alerts) if (!previousAlerts.includes(alert)) writeLog(`${report.checkedAt} 告警：${messages[alert]}\n`);
  for (const alert of previousAlerts) if (!alerts.includes(alert)) writeLog(`${report.checkedAt} 已解除：${messages[alert]}\n`);
  atomicJson(file, {...report, alerts});
}

function recoverDatabase() {
  return new Promise(resolve => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', path.join(root, 'scripts', 'db-control.ps1'), '-Action', 'recover'], {cwd: root, windowsHide: true, timeout: 95000, stdio: 'ignore'});
    child.once('error', () => resolve(null));
    child.once('exit', resolve);
  });
}

async function databaseReady(env) {
  const client = new pg.Client({connectionString: env.DATABASE_URL, connectionTimeoutMillis: 4000, statement_timeout: 4000, query_timeout: 5000});
  try {
    await client.connect();
    const {rows} = await client.query("SELECT value FROM public.app_metadata WHERE key='environment'");
    return rows[0]?.value === 'production/正式/正式业务';
  } catch { return false; }
  finally { await client.end().catch(() => {}); }
}

export async function probeService(origin, expected, request = fetch) {
  try {
    const response = await request(new URL('/api/readyz', origin), {redirect: 'error', signal: AbortSignal.timeout(4500)});
    if (!response.ok) { await response.body?.cancel(); return false; }
    const value = await response.json();
    return value.ok === true && value.db === 'ok' && value.env === 'production' && value.sourceEnv === '正式' && value.dataScope === '正式业务' && value.buildHash === expected && !!value.schemaVersion;
  } catch { return false; }
}

async function main() {
  const local = path.join(root, '.local');
  const isArmed = () => existsSync(path.join(local, 'prod-watch.armed'));
  if (!isArmed()) return;
  const status = path.join(local, 'prod-watch-status.json');
  const writeLog = rotatingLog(path.join(local, 'logs', 'prod-watch.log'));
  let report;
  try {
    const env = productionEnv();
    report = await watchOnce({
      isArmed,
      recover: recoverDatabase,
      databaseReady: () => databaseReady(env),
      serviceChecks: async () => {
        const operation = path.join(path.dirname(stateFile), 'operation.lock');
        if (existsSync(operation)) return null;
        const expected = readJson(stateFile).current.id;
        const [localReady, publicReady] = await Promise.all([probeService(`http://127.0.0.1:${Number(env.PORT)}`, expected), probeService(env.APP_ORIGIN, expected)]);
        return existsSync(operation) || readJson(stateFile).current.id !== expected ? null : {local: localReady, public: publicReady};
      },
    });
  } catch {
    report = {checkedAt: new Date().toISOString(), paused: false, alerts: ['monitorError']};
    process.exitCode = 1;
  }
  recordWatchStatus(status, report, writeLog);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); } catch { console.error('无法保存正式巡检记录。'); process.exitCode = 1; }
}
