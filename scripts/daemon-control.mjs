import net from 'node:net';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {root, readJson, sha256} from './release-core.mjs';

export const controlFile = path.join(root, '.local', 'prod-control.json');
export const pipeName = process.platform === 'win32'
  ? ['', '', '.', 'pipe', `supplier-collab-${sha256(root.toLowerCase()).slice(0, 24)}`].join(String.fromCharCode(92))
  : path.join(root, '.local', 'prod.sock');
export function control(action, timeout = 45000) {
  if (!existsSync(controlFile)) {
    if (action === 'status' || action === 'stop') return Promise.resolve({running: false});
    throw new Error('服务控制记录不存在');
  }
  const record = readJson(controlFile);
  return new Promise((resolve, reject) => {
    let data = '', settled = false;
    const socket = net.createConnection(pipeName);
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error); else resolve(value);
    };
    socket.setTimeout(timeout);
    socket.on('connect', () => socket.write(`${JSON.stringify({action, token: record.token})}\n`));
    socket.on('data', chunk => {
      data += chunk;
      if (data.length > 8192) { finish(new Error('控制响应过长')); return; }
      if (!data.includes('\n')) return;
      try {
        const result = JSON.parse(data.trim());
        finish(result.error ? new Error(result.error) : null, result);
      } catch (error) { finish(error); }
    });
    socket.on('timeout', () => finish(new Error('服务控制超时，未强制停止进程')));
    socket.on('end', () => { if (!settled) finish(new Error('服务控制响应不完整')); });
    socket.on('close', () => { if (!settled) finish(new Error('服务控制连接意外断开')); });
    socket.on('error', error => {
      if (['ENOENT', 'ECONNREFUSED'].includes(error.code) && ['status', 'stop'].includes(action)) finish(null, {running: false});
      else finish(error);
    });
  });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const action = process.argv[2] ?? 'status';
  if (!['status', 'stop'].includes(action)) throw new Error('仅支持 status 或 stop');
  try { console.log(JSON.stringify(await control(action))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
