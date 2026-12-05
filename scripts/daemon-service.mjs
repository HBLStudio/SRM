import path from 'node:path';
import {acquireLock, root, readJson, stateFile} from './release-core.mjs';
import {control} from './daemon-control.mjs';
import {productionEnv, waitReady, run} from './release-controller.mjs';
const action = process.argv[2];
if (!['start', 'stop', 'restart'].includes(action)) throw new Error('未知服务操作');
let unlock;
try {
  unlock = acquireLock();
  if (['stop', 'restart'].includes(action)) await control('stop');
  if (['start', 'restart'].includes(action)) {
    const current = await control('status');
    if (current.running && action === 'start') {
      await waitReady(productionEnv(), readJson(stateFile).current);
    } else {
      run('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts', 'prod-service.ps1'), '-Action', 'run', '-TaskName', process.env.PROD_TASK_NAME ?? 'SupplierCollabProd'], {PROD_OPERATION_OWNER: unlock.owner});
      await waitReady(productionEnv(), readJson(stateFile).current);
    }
  }
  console.log(`服务操作完成：${action}`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { if (unlock) unlock(); }
