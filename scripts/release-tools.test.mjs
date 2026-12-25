import test from 'node:test';
import assert from 'node:assert/strict';
import {closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {spawn, spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import net from 'node:net';
import os from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {rotatingLog} from './daemon-log.mjs';
import {probeService, recordWatchStatus, watchOnce} from './prod-watch.mjs';
import path from 'node:path';
import {root, releaseBase, atomicJson, readJson, acquireLock, fileHashes, safeRelease, tokenMatches, sha256, validateProductionEnv, verifyRelease} from './release-core.mjs';
import {pipeName} from './daemon-control.mjs';
import {checkLoginRelease} from './release-core.mjs';

test('登录专项发布保留线上网页、业务、依赖和迁移，只接受已检查的三个登录文件', () => {
  const base = {'server/auth.ts':'old','server/config.ts':'original','server/feishu.ts':'initial','dist/index.html':'web','server/orders.ts':'orders','server/migrations/001.sql':'schema','node_modules/runtime':'runtime','build-meta.json':'old-version'};
  const checked = {'server/auth.ts':'auth','server/config.ts':'config','server/feishu.ts':'feishu'};
  const candidate = {...base,...checked,'build-meta.json':'new-version'};
  checkLoginRelease(candidate,base,checked);
  for (const name of ['dist/index.html','server/orders.ts','server/migrations/001.sql','server/feishu.ts','node_modules/runtime','extra']) {
    assert.throws(() => checkLoginRelease({...candidate,[name]:'changed'},base,checked),/范围不符/);
  }
  const missing = {...candidate};
  delete missing['server/orders.ts'];
  assert.throws(() => checkLoginRelease(missing,base,checked),/范围不符/);
});

const base = path.join(root, '.local', 'release-tool-tests');
mkdirSync(base, {recursive: true});
function fixture(fn) {
  const directory = mkdtempSync(path.join(base, '隔离 目录-'));
  try { fn(directory); } finally { rmSync(directory, {recursive: true, force: true}); }
}
test('atomic JSON supports Unicode, replaces state and leaves no temporary file', () => fixture(directory => {
  const file = path.join(directory, '发布状态.json');
  atomicJson(file, {current: '一'});
  atomicJson(file, {current: '二'});
  assert.deepEqual(readJson(file), {current: '二'});
  assert.equal(readFileSync(file, 'utf8').endsWith('\n'), true);
}));
test('exclusive lock blocks a second operation and can only release owned lock', () => fixture(directory => {
  const unlock = acquireLock(directory);
  assert.throws(() => acquireLock(directory), {code: 'EEXIST'});
  unlock();
  const release = acquireLock(directory);
  release();
}));
test('file checksum covers nested code and assets and detects any changes', () => fixture(directory => {
  mkdirSync(path.join(directory, 'assets'));
  writeFileSync(path.join(directory, 'server.ts'), 'code');
  writeFileSync(path.join(directory, 'assets', '前端.js'), 'asset');
  const initial = fileHashes(directory);
  assert.equal(Object.keys(initial).length, 2);
  writeFileSync(path.join(directory, 'assets', '前端.js'), 'changed');
  assert.notDeepEqual(fileHashes(directory), initial);
}));
test('release ids reject traversal, absolute paths and Unicode separators', () => {
  for (const id of ['../escape', 'C:\\other', '/other', '', null, '.', 'a/b', 'a\\b']) assert.throws(() => safeRelease(id));
  assert.equal(path.basename(safeRelease('20261126-abc_1')), '20261126-abc_1');
});
test('control identity requires exact random token, including type and length', () => {
  assert.equal(tokenMatches('secret', 'secret'), true);
  for (const value of ['', 'secreT', 'secret0', null, 23]) assert.equal(tokenMatches(value, 'secret'), false);
});
test('Windows named pipe is a valid local pipe path', () => {
  if (process.platform === 'win32') assert.equal(pipeName, ['', '', '.', 'pipe', `supplier-collab-${sha256(root.toLowerCase()).slice(0, 24)}`].join(String.fromCharCode(92)));
});
test('log rotation handles oversized chunks, continues current file and bounds total bytes', () => fixture(directory => {
  const file = path.join(directory, '正式.log');
  const write = rotatingLog(file, 10, 2);
  write('a'.repeat(80));
  write('bc');
  const files = readdirSync(directory);
  assert.equal(files.length, 3);
  assert.ok(files.every(name => statSync(path.join(directory, name)).size <= 10));
  assert.ok(files.reduce((bytes, name) => bytes + statSync(path.join(directory, name)).size, 0) <= 30);
  assert.equal(readFileSync(file, 'utf8'), 'bc');
  assert.equal(readFileSync(`${file}.1`, 'utf8'), 'a'.repeat(10));
}));
test('direct Node tsx loader forwards IPC shutdown without a CLI wrapper', async () => {
  const directory = mkdtempSync(path.join(base, 'IPC 中文-'));
  const entry = path.join(directory, 'child.ts');
  writeFileSync(entry, "const marker:string='ready';process.send?.(marker);process.on('message',m=>{if((m as {type?:string}).type==='shutdown')process.exit(0)});");
  const child = spawn(process.execPath, ['--import', pathToFileURL(path.join(root, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href, entry], {stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true});
  let output = '';
  child.stderr.on('data', value => { output += value; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { child.kill(); reject(new Error(`IPC fixture timeout: ${output}`)); }, 10000);
      child.on('message', value => { assert.equal(value, 'ready'); child.send({type: 'shutdown'}); });
      child.on('error', reject);
      child.on('close', code => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`IPC fixture failed: ${code} ${output}`)); });
    });
  } finally { rmSync(directory, {recursive: true, force: true}); }
});
test('production configuration rejects another database, public bind and environment mismatch', () => {
  const valid = {APP_ENV: 'production', AIBJ_SOURCE_ENV: '正式', AIBJ_DATA_SCOPE: '正式业务', APP_ORIGIN: 'https://example.test', DATABASE_URL: 'postgresql://supplier_app:unused@127.0.0.1:55439/supplier_prod', HOST: '127.0.0.1', PORT: '4317'};
  assert.equal(validateProductionEnv(valid), valid);
  for (const patch of [{APP_ENV: 'development'}, {DATABASE_URL: valid.DATABASE_URL.replace('supplier_prod', 'supplier_dev')}, {DATABASE_URL: `${valid.DATABASE_URL}?options=other`}, {HOST: '0.0.0.0'}, {PORT: '22'}, {APP_ORIGIN: 'http://example.test'}, {AIBJ_DATA_SCOPE: '隔离测试'}]) assert.throws(() => validateProductionEnv({...valid, ...patch}));
});
test('sealed release verification rejects changed assets and extra files', () => {
  mkdirSync(releaseBase, {recursive: true});
  const directory = mkdtempSync(path.join(releaseBase, 'unit-'));
  const id = path.basename(directory);
  try {
    for (const name of ['dist/index.html', 'server/index.ts', 'server/migrations/002_test.sql', 'node_modules/tsx/dist/loader.mjs', 'package-lock.json']) {
      mkdirSync(path.dirname(path.join(directory, name)), {recursive: true});
      writeFileSync(path.join(directory, name), name);
    }
    atomicJson(path.join(directory, 'release-manifest.json'), {id, nodeVersion: process.version, schemas: ['001_baseline', '002_test'], files: fileHashes(directory)});
    const ref = {id, manifestHash: sha256(readFileSync(path.join(directory, 'release-manifest.json')))};
    assert.equal(verifyRelease(ref).directory, directory);
    writeFileSync(path.join(directory, 'dist', 'unreviewed.js'), 'extra');
    assert.throws(() => verifyRelease(ref));
    rmSync(path.join(directory, 'dist', 'unreviewed.js'));
    writeFileSync(path.join(directory, 'dist', 'index.html'), 'tampered');
    assert.throws(() => verifyRelease(ref));
  } finally { rmSync(directory, {recursive: true}); }
});

test('development preview watches frontend sources without locking release directories', async () => {
  mkdirSync(releaseBase, {recursive: true});
  const directory = mkdtempSync(path.join(releaseBase, 'preview-watch-'));
  if (path.dirname(directory) !== releaseBase) throw new Error('Unexpected test directory');
  const staging = path.join(directory, 'candidate.staging');
  const nested = path.join(staging, 'dist');
  mkdirSync(nested, {recursive: true});
  writeFileSync(path.join(nested, 'index.html'), '<p>isolated release fixture</p>');
  let vite;
  try {
    const {createServer} = await import('vite');
    vite = await createServer({root, server: {ws: false}, logLevel: 'silent'});
    assert.ok(vite.watcher.options.ignored.includes('**/.local/**'), 'Local outputs must be excluded from watching');
    const watched = () => Object.keys(vite.watcher.getWatched()).map(name => path.resolve(name));
    const frontend = path.join(root, 'web', 'components');
    const deadline = Date.now() + 6000;
    while (!watched().includes(frontend) && Date.now() < deadline) await delay(50);
    assert.ok(watched().includes(frontend), 'Frontend source must remain watched');
    assert.ok(!watched().includes(nested), 'Release output must not be watched');
    renameSync(staging, path.join(directory, 'candidate'));
  } finally {
    await vite?.close();
    rmSync(directory, {recursive: true, force: true});
  }
});

test('production watch drops retired backup alerts and preserves active service alerts', () => fixture(directory => {
  const file = path.join(directory, 'status.json');
  const checkedAt = '2026-11-30T04:00:00.000Z';
  const history = [];
  atomicJson(file, {checkedAt, backup: {}, alerts: ['backupTaskFailed', 'backupStale', 'publicUnavailable']});
  recordWatchStatus(file, {checkedAt, database: true, services: null, alerts: []}, line => history.push(line));
  assert.deepEqual(readJson(file).alerts, ['publicUnavailable']);
  assert.equal('backup' in readJson(file), false);
  assert.deepEqual(history, []);
}));

test('watch reports verified recovery and does not probe an unverified database', async () => {
  const now = () => Date.parse('2026-11-30T04:00:00Z');
  let databaseProbes = 0;
  let serviceProbes = 0;
  const inputs = {
    isArmed: () => true, recover: async () => 11, now,
    databaseReady: async () => {databaseProbes++; return true;},
    serviceChecks: async () => {serviceProbes++; return {local: true, public: false};},
  };
  assert.deepEqual((await watchOnce({...inputs, recover: async () => 1})).alerts, ['databaseUnavailable']);
  assert.equal(databaseProbes, 0);
  assert.equal(serviceProbes, 0);
  assert.equal((await watchOnce({...inputs, recover: async () => 10})).paused, true);
  const restarted = await watchOnce(inputs);
  assert.equal(restarted.databaseRestarted, true);
  assert.equal(restarted.database, true);
  assert.deepEqual(restarted.alerts, ['publicUnavailable']);
  const startupUnverified = await watchOnce({...inputs, databaseReady: async () => false});
  assert.equal(startupUnverified.database, false);
  assert.deepEqual(startupUnverified.alerts, ['databaseUnavailable']);
  assert.equal(serviceProbes, 1);
});

test('service probe requires the production binding and expected release', async () => {
  const value = {ok: true, db: 'ok', env: 'production', sourceEnv: '正式', dataScope: '正式业务', buildHash: 'same', schemaVersion: 'migration'};
  const service = (patch, status = 200) => async (url, options) => {
    assert.equal(url.pathname, '/api/readyz');
    assert.equal(options.redirect, 'error');
    return Response.json({...value, ...patch}, {status});
  };
  assert.equal(await probeService('https://test.example', 'same', service({})), true);
  for (const mismatch of [{db: 'unavailable'}, {env: 'development'}, {buildHash: 'old'}, {schemaVersion: ''}]) assert.equal(await probeService('https://test.example', 'same', service(mismatch)), false);
  assert.equal(await probeService('https://test.example', 'same', service({}, 502)), false);
});

test('alert log deduplicates failures and does not clear an unchecked service', () => fixture(directory => {
  const file = path.join(directory, 'status.json');
  const history = [];
  const report = {checkedAt: '2026-11-30T04:00:00Z', alerts: ['publicUnavailable'], services: {local: true, public: false}};
  const writeLog = line => history.push(line);
  recordWatchStatus(file, report, writeLog);
  recordWatchStatus(file, report, writeLog);
  recordWatchStatus(file, {...report, alerts: [], services: null}, writeLog);
  assert.deepEqual(readJson(file).alerts, ['publicUnavailable']);
  assert.equal(history.length, 1);
  recordWatchStatus(file, {...report, alerts: [], services: {local: true, public: true}}, writeLog);
  assert.match(history[1], /已解除/);
}));

test('database recovery can start a stopped temporary PostgreSQL and respects pause and occupied ports', {skip: process.platform !== 'win32' || process.env.RUN_WATCH_DB_DRILL !== '1', timeout: 180000}, async () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'supplier-watch-test-'));
  const cluster = path.join(directory, '.local', 'pgdata');
  const entry = path.join(directory, 'scripts', 'db-control.ps1');
  const binaries = 'C:/Program Files/PostgreSQL/17/bin';
  const listener = net.createServer(socket => socket.end());
  const ps = (action, port) => {
    const output = path.join(directory, `${action}.log`);
    const fd = openSync(output, 'a');
    try {
      const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', entry, '-Action', action, '-Port', String(port)], {stdio: ['ignore', fd, fd], windowsHide: true, timeout: 95000});
      const logs = [output, ...['postgres.log', 'pg-start.log', 'pg-start-error.log'].map(name => path.join(directory, '.local', name))];
      return {...result, stderr: logs.filter(file => existsSync(file)).map(file => readFileSync(file, 'utf8')).join('\n')};
    } finally { closeSync(fd); }
  };
  const resultIs = (result, code) => assert.equal(result.status, code, result.error?.message ?? `${result.stdout}\n${result.stderr}`);
  let port;
  let initialized = false;
  try {
    mkdirSync(path.dirname(entry), {recursive: true});
    mkdirSync(path.dirname(cluster));
    copyFileSync(path.join(root, 'scripts', 'db-control.ps1'), entry);
    await new Promise((resolve, reject) => listener.once('error', reject).listen(0, '127.0.0.1', resolve));
    port = listener.address().port;
    assert.notEqual(port, 55439);
    resultIs(spawnSync(path.join(binaries, 'initdb.exe'), ['-D', cluster, '-U', 'watch_drill', '--auth=trust', '--locale=C', '--encoding=UTF8'], {windowsHide: true, encoding: 'utf8', timeout: 45000}), 0);
    initialized = true;
    resultIs(ps('recover', port), 10);
    resultIs(ps('arm', port), 0);
    resultIs(ps('recover', port), 1);
    assert.equal(listener.listening, true);
    await new Promise(resolve => listener.close(resolve));
    resultIs(ps('recover', port), 11);
    const check = () => spawnSync(path.join(binaries, 'psql.exe'), ['-X', '-h', '127.0.0.1', '-p', String(port), '-U', 'watch_drill', '-d', 'postgres', '-Atc', 'SELECT pg_postmaster_start_time()'], {windowsHide: true, encoding: 'utf8', timeout: 5000});
    const first = check();
    resultIs(first, 0);
    resultIs(ps('recover', port), 0);
    assert.equal(check().stdout, first.stdout);
    resultIs(ps('stop', port), 1);
    resultIs(ps('disarm', port), 0);
    resultIs(ps('stop', port), 0);
    resultIs(ps('recover', port), 10);
    resultIs(ps('arm', port), 0);
    resultIs(ps('recover', port), 11);
    const second = check();
    resultIs(second, 0);
    assert.notEqual(second.stdout, first.stdout);
  } finally {
    if (listener.listening) await new Promise(resolve => listener.close(resolve));
    if (initialized) {
      resultIs(ps('disarm', port), 0);
      const status = ps('status', port).status;
      if (status === 0) resultIs(ps('stop', port), 0);
      else assert.equal(status, 3, '临时数据库状态不明，保留取证目录');
    }
    const relative = path.relative(os.tmpdir(), directory);
    assert.match(relative, /^supplier-watch-test-[a-zA-Z0-9]+$/);
    rmSync(directory, {recursive: true, force: true});
  }
});
