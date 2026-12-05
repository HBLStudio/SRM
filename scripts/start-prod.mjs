import {existsSync, readFileSync, rmSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {root, stateFile, readJson, verifyRelease, atomicJson, tokenMatches, validateProductionEnv} from './release-core.mjs';
import {controlFile, pipeName} from './daemon-control.mjs';
import {rotatingLog} from './daemon-log.mjs';

// Production always uses a sealed release, never a mutable workspace fallback.
const state = readJson(stateFile);
const {directory: runRoot} = verifyRelease(state.current);
const localRequire = createRequire(path.join(runRoot, 'package.json'));
const prodEnv = localRequire('dotenv').parse(readFileSync(path.join(root, '.env.production'), 'utf8'));
validateProductionEnv(prodEnv);
const writeLog = rotatingLog(path.join(root, '.local', 'logs', 'prod.log'));
const token = randomBytes(32).toString('hex');
let child, stopping = false, finished = false, failed = false;
const stopWaiters = new Set();
const server = net.createServer(socket => {
  let input = '';
  socket.setTimeout(5000, () => socket.destroy());
  socket.on('error', () => {});
  socket.on('data', chunk => {
    input += chunk;
    if (input.length > 4096) { socket.destroy(); return; }
    if (!input.includes('\n')) return;
    socket.removeAllListeners('data');
    let request;
    try { request = JSON.parse(input.trim()); } catch { socket.end('{"error":"控制请求无效"}\n'); return; }
    if (!tokenMatches(request.token, token)) { socket.end('{"error":"控制身份验证失败"}\n'); return; }
    if (request.action === 'status') socket.end(`${JSON.stringify({running: true, release: state.current.id, stopping})}\n`);
    else if (request.action === 'stop') {
      socket.setTimeout(0);
      stopWaiters.add(socket);
      socket.on('close', () => stopWaiters.delete(socket));
      stop();
    } else socket.end('{"error":"未知控制动作"}\n');
  });
});
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(pipeName, resolve); });
server.on('error', error => fatal(error));
atomicJson(controlFile, {pid: process.pid, token, release: state.current.id, startedAt: new Date().toISOString()});
function finish(code) {
  if (finished) return;
  finished = true;
  if (failed) code = 1;
  try { writeLog(`服务退出：${code}\n`); } catch (error) { console.error(error.message); code = 1; }
  try { if (existsSync(controlFile) && readJson(controlFile).token === token) rmSync(controlFile); }
  catch (error) { console.error(`服务控制记录清理失败：${error.message}`); code = 1; }
  for (const socket of stopWaiters) socket.end(`${JSON.stringify(code === 0 ? {stopped: true} : {error: '服务异常退出，请检查受限日志'})}\n`);
  server.close(() => process.exit(code));
}
function requestShutdown() {
  if (!child) { finish(failed ? 1 : 0); return; }
  const reportFailure = message => {
    failed = true;
    for (const socket of stopWaiters) socket.end(`${JSON.stringify({error: message})}\n`);
    stopWaiters.clear();
  };
  if (!child.connected) reportFailure('子进程控制通道已断开，等待其真实退出，未强制终止');
  else child.send({type: 'shutdown'}, error => { if (error) reportFailure('子进程停止请求发送失败'); });
  const timer = setTimeout(() => { if (!finished) reportFailure('请求排空超时，服务未被强制终止，请人工核实'); }, 30000);
  timer.unref();
}
function stop() {
  if (stopping) return;
  stopping = true;
  requestShutdown();
}
function fatal(error) {
  failed = true;
  console.error(`正式服务监督失败：${error.message}`);
  if (!stopping) { stopping = true; requestShutdown(); }
}
const childEnv = {...process.env, ...prodEnv, DOTENV_CONFIG_PATH: path.join(root, '.env.production')};
delete childEnv.NODE_PATH;
delete childEnv.NODE_OPTIONS;
child = spawn(process.execPath, ['--import', pathToFileURL(path.join(runRoot, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href, path.join(runRoot, 'server', 'index.ts')], {
  cwd: runRoot, env: childEnv, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true
});
child.stdout.on('data', chunk => { try { writeLog(chunk); } catch (error) { fatal(error); } });
child.stderr.on('data', chunk => { try { writeLog(chunk); } catch (error) { fatal(error); } });
child.on('error', error => { failed = true; console.error(`子进程启动失败：${error.message}`); finish(1); });
child.on('close', code => finish(code ?? 1));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
