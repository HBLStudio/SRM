import {createHash, randomUUID, timingSafeEqual} from 'node:crypto';
import {closeSync, cpSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const releaseBase = path.join(root, '.local', 'releases');
export const stateFile = path.join(releaseBase, 'state.json');
export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const readJson = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
export function atomicJson(file, value) {
  mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${randomUUID()}.tmp`;
  let fd;
  try {
    fd = openSync(temp, 'wx', 0o600);
    writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(temp, file);
  } finally {
    if (fd !== undefined) closeSync(fd);
    if (existsSync(temp)) rmSync(temp);
  }
}
export function acquireLock(base = releaseBase) {
  mkdirSync(base, {recursive: true});
  const lock = path.join(base, 'operation.lock');
  // Never reclaim a lock from a PID: PIDs can be reused, and a crashed operation needs review.
  mkdirSync(lock);
  const owner = randomUUID();
  try { atomicJson(path.join(lock, 'owner.json'), {owner, pid: process.pid, createdAt: new Date().toISOString()}); }
  catch (error) { rmSync(lock, {recursive: true}); throw error; }
  const release = () => {
    if (readJson(path.join(lock, 'owner.json')).owner !== owner) throw new Error('发布锁所有者已改变');
    rmSync(lock, {recursive: true});
  };
  release.owner = owner;
  return release;
}
export function listFiles(base, prefix = '') {
  const result = [];
  for (const name of readdirSync(path.join(base, prefix)).sort()) {
    const relative = prefix ? `${prefix}/${name}` : name;
    const info = lstatSync(path.join(base, relative));
    if (info.isSymbolicLink()) throw new Error(`发布包禁止依赖外部链接：${relative}`);
    if (info.isDirectory()) result.push(...listFiles(base, relative));
    else if (info.isFile()) result.push(relative);
    else throw new Error(`发布包中有非普通文件：${relative}`);
  }
  return result;
}
export function fileHashes(base, names = listFiles(base)) {
  return Object.fromEntries(names.map(name => [name, sha256(readFileSync(path.join(base, name)))]));
}
export const sourceDirectories = ['server', 'shared', 'web', 'scripts', 'tests', 'docs'];
export function sourceHashes(base = root) {
  const names = sourceDirectories.flatMap(dir => listFiles(path.join(base, dir)).map(name => `${dir}/${name}`));
  for (const name of readdirSync(base).sort()) {
    if (/\.(?:json|md|ts|mjs|html)$/.test(name) && lstatSync(path.join(base, name)).isFile()) names.push(name);
  }
  return fileHashes(base, names.sort());
}
export function safeRelease(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,150}$/.test(id)) throw new Error('发布版本标识无效');
  return path.join(releaseBase, id);
}
export function verifyRelease(ref) {
  const directory = safeRelease(ref?.id);
  const raw = readFileSync(path.join(directory, 'release-manifest.json'));
  if (sha256(raw) !== ref.manifestHash) throw new Error('发布包清单校验失败');
  const manifest = JSON.parse(raw);
  if (manifest.nodeVersion !== process.version) throw new Error('Node 运行时版本与封存记录不同');
  const actual = fileHashes(directory, listFiles(directory).filter(name => name !== 'release-manifest.json'));
  if (JSON.stringify(actual) !== JSON.stringify(manifest.files)) throw new Error('发布包文件缺失、增加或内容校验失败');
  for (const name of ['dist/index.html', 'server/index.ts', 'node_modules/tsx/dist/loader.mjs', 'package-lock.json']) {
    if (!actual[name]) throw new Error(`发布包缺少运行文件：${name}`);
  }
  if (manifest.id !== ref.id) throw new Error('发布包身份不一致');
  const schemas = ['001_baseline', ...readdirSync(path.join(directory, 'server', 'migrations')).filter(name => /^\d+_.+\.sql$/.test(name)).map(name => name.replace(/\.sql$/, ''))].sort();
  if (JSON.stringify(schemas) !== JSON.stringify(manifest.schemas)) throw new Error('发布包迁移清单与代码不一致');
  return {directory, manifest};
}
const loginFiles = ['server/auth.ts', 'server/config.ts', 'server/feishu.ts'];
export function checkLoginRelease(files, baseline, sources) {
  const expected = {...baseline};
  for (const name of loginFiles) {
    if (!baseline[name] || !sources[name]) throw new Error(`缺少登录文件：${name}`);
    expected[name] = sources[name];
  }
  for (const name of new Set([...Object.keys(expected), ...Object.keys(files)])) {
    if (name !== 'build-meta.json' && files[name] !== expected[name]) throw new Error(`登录专项发布范围不符：${name}`);
  }
}
export function packageRelease(loginBase) {
  const gate = readJson(path.join(root, '.local', 'check-manifest.json'));
  const before = sourceHashes();
  if (JSON.stringify(before) !== JSON.stringify(gate.sources) || JSON.stringify(fileHashes(path.join(root, 'dist'))) !== JSON.stringify(gate.dist)) {
    throw new Error('源文件或构建产物已变化，请重新执行完整门禁');
  }
  const filesBeforeDependencies = fileHashes(path.join(root, 'node_modules'));
  if (gate.nodeVersion !== process.version || JSON.stringify(filesBeforeDependencies) !== JSON.stringify(gate.dependencies)) throw new Error('运行时或依赖与门禁记录不同，请重新执行完整门禁');
  const baseline = loginBase ? verifyRelease(loginBase) : null;
  const id = `${new Date().toISOString().replace(/[-:.TZ]/g, '')}-${randomUUID()}`;
  mkdirSync(releaseBase, {recursive: true});
  const staging = path.join(releaseBase, `${id}.staging`);
  const directory = safeRelease(id);
  mkdirSync(staging);
  try {
    for (const name of ['dist', 'server', 'shared', 'scripts', 'node_modules', 'package.json', 'package-lock.json', 'tsconfig.json']) {
      cpSync(path.join(baseline?.directory ?? root, name), path.join(staging, name), {recursive: true, dereference: false, errorOnExist: true, force: false});
    }
    if (baseline) for (const name of loginFiles) cpSync(path.join(root, name), path.join(staging, name));
    const pkg = readJson(path.join(staging, 'package.json'));
    atomicJson(path.join(staging, 'build-meta.json'), {version: pkg.version, buildHash: id, releasedAt: new Date().toISOString()});
    const schemas = ['001_baseline', ...readdirSync(path.join(staging, 'server', 'migrations')).filter(n => /^\d+_.+\.sql$/.test(n)).map(n => n.replace(/\.sql$/, ''))].sort();
    const files = fileHashes(staging);
    if (JSON.stringify(before) !== JSON.stringify(sourceHashes())) throw new Error('封存时源文件发生变化，已中止');
    if (baseline) checkLoginRelease(files, baseline.manifest.files, before);
    const copied = Object.fromEntries(Object.entries(before).filter(([name]) => baseline ? loginFiles.includes(name) : ['server/', 'shared/', 'scripts/'].some(prefix => name.startsWith(prefix)) || ['package.json', 'package-lock.json', 'tsconfig.json'].includes(name)));
    if (Object.entries(copied).some(([name, hash]) => files[name] !== hash)) throw new Error('封存源码与门禁记录不一致');
    const sealedDist = Object.fromEntries(Object.entries(files).filter(([name]) => name.startsWith('dist/')).map(([name, hash]) => [name.slice('dist/'.length), hash]));
    if (!baseline && JSON.stringify(sealedDist) !== JSON.stringify(gate.dist)) throw new Error('封存构建与门禁记录不一致');
    const sealedDependencies = Object.fromEntries(Object.entries(files).filter(([name]) => name.startsWith('node_modules/')).map(([name, hash]) => [name.slice('node_modules/'.length), hash]));
    if (JSON.stringify(sealedDependencies) !== JSON.stringify(gate.dependencies)) throw new Error('封存依赖与门禁记录不一致');
    atomicJson(path.join(staging, 'release-manifest.json'), {id, nodeVersion: process.version, schemas, files});
    renameSync(staging, directory);
    const ref = {id, manifestHash: sha256(readFileSync(path.join(directory, 'release-manifest.json')))};
    verifyRelease(ref);
    return ref;
  } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code) && existsSync(staging)) {
      // Stop at the OS denial; preserve the exact failed tree for ACL/handle investigation.
      // Never retry, change ACLs, or replace rename with copy/delete after access denial.
      atomicJson(path.join(releaseBase, 'last-package-denial.json'), {
        at: new Date().toISOString(), code: error.code, syscall: error.syscall ?? null,
        source: staging, destination: directory, nodeVersion: process.version,
        phase: 'package-only', productionMigrationStarted: false, activeStateChanged: false
      });
      throw new Error(`${error.message}；已保留失败目录和 last-package-denial.json 供排查，未重试或更改权限。`);
    }
    if (existsSync(staging)) rmSync(staging, {recursive: true});
    throw error;
  }
}
export function tokenMatches(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(actual), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function validateProductionEnv(env) {
  const uri = new URL(env.DATABASE_URL);
  if (env.APP_ENV !== 'production' || env.AIBJ_SOURCE_ENV !== '正式' || env.AIBJ_DATA_SCOPE !== '正式业务' || !env.APP_ORIGIN?.startsWith('https://')) throw new Error('正式环境配置不完整');
  if (uri.hostname !== '127.0.0.1' || uri.port !== '55439' || uri.pathname !== '/supplier_prod' || uri.search || decodeURIComponent(uri.username) !== 'supplier_app') throw new Error('只允许使用本项目本机独立正式库');
  if (!Number.isInteger(Number(env.PORT)) || Number(env.PORT) < 1024 || Number(env.PORT) > 65535 || env.HOST !== '127.0.0.1') throw new Error('正式服务必须使用合法本机监听地址');
  return env;
}
