import {productionEnv, waitReady} from './release-controller.mjs';
import {stateFile, readJson} from './release-core.mjs';
try {
  const state = readJson(stateFile);
  const result = await waitReady(productionEnv(), state.current);
  console.log(`正式服务就绪：${result.buildHash}；环境与迁移版本核验通过。`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
