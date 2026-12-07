import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {root, sourceHashes, fileHashes, atomicJson} from './release-core.mjs';

function run(label, command, args) {
  console.log(`\n[check] ${label}`);
  const result = spawnSync(command, args, {cwd: root, stdio: 'inherit', windowsHide: true});
  if (result.error || result.status !== 0) throw new Error(`${label}失败（${result.error?.code ?? result.status}）`);
}
function filesAt(directory) {
  return readdirSync(directory, {withFileTypes: true}).flatMap(entry => entry.isDirectory() ? filesAt(path.join(directory, entry.name)) : [path.join(directory, entry.name)]);
}
function assertUnchanged(label, before, after) {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const changed = keys.filter(key => before[key] !== after[key]);
  if (!changed.length) return;
  const shown = changed.slice(0, 20).map(key => before[key] === undefined ? `+ ${key}` : after[key] === undefined ? `- ${key}` : `~ ${key}`);
  const more = changed.length > shown.length ? `\n（另有 ${changed.length - shown.length} 个未列出）` : '';
  throw new Error(`${label}在检查期间被改动，请确认没有其他会话同时编辑后再重跑：\n${shown.join('\n')}${more}`);
}
try {
  const before = sourceHashes();
  const dependencies = fileHashes(path.join(root, 'node_modules'));
  const sources = ['scripts', 'server', 'shared', 'web', 'tests'].flatMap(name => filesAt(path.join(root, name))).filter(name => /\.(?:mjs|ts|tsx|css|ps1|sql)$/.test(name));
  // Existing compressed business code is valid. Reject whitespace corruption, conflict
  // markers and new process-permission workarounds without imposing a formatter rewrite.
  for (const file of sources) {
    const text = readFileSync(file, 'utf8');
    if (/^(?:<<<<<<< |=======\s*$|>>>>>>> )/m.test(text) || /\r(?!\n)/.test(text) || /[\t ]+$/m.test(text)) throw new Error(`源文件格式检查失败：${path.relative(root, file)}`);
    if (file.endsWith('.mjs')) run(`语法 ${path.relative(root, file)}`, process.execPath, ['--check', file]);
  }
  const scripts = filesAt(path.join(root, 'scripts')).filter(name => /(?:prod|release|daemon|rollback|backup)/.test(path.basename(name)) && /\.(?:mjs|ps1)$/.test(name));
  for (const file of scripts) {
    const text = readFileSync(file, 'utf8');
    const forbidden = new RegExp(['Invoke-' + 'CimMethod', 'Win32_' + 'Process', 'task' + 'kill', 'NODE_PATH\\s*[:=]\\s*path\\.join'].join('|'));
    if (forbidden.test(text)) throw new Error(`运维静态检查失败：${path.basename(file)}`);
  }
  const testFiles = readdirSync(path.join(root, 'tests')).filter(name => name.endsWith('.test.ts')).sort().map(name => path.join('tests', name));
  run('TypeScript 类型检查', process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit']);
  run('前端生产构建', process.execPath, ['node_modules/vite/bin/vite.js', 'build']);
  const assets = filesAt(path.join(root, 'dist'));
  if (!existsSync(path.join(root, 'dist', 'index.html')) || assets.some(file => file.endsWith('.map'))) throw new Error('前端包检查失败：缺入口或包含源码映射');
  if (assets.reduce((size, file) => size + statSync(file).size, 0) > 10 * 1024 * 1024) throw new Error('前端产物超过10MB预算');
  const js = assets.filter(file => file.endsWith('.js'));
  if (!js.length || js.some(file => statSync(file).size > 2 * 1024 * 1024)) throw new Error('脚本包检查失败：缺少脚本或单包超过2MB');
  run('代码质量与压缩包预算检查', process.execPath, ['scripts/code-quality.mjs']);
  run(`后端全量测试（${testFiles.length}个文件）`, process.execPath, ['node_modules/tsx/dist/cli.mjs', '--test', '--test-concurrency=1', ...testFiles]);
  run('发布脚本单元测试', process.execPath, ['--test', 'scripts/release-tools.test.mjs']);
  run('文档一致性检查', process.execPath, ['scripts/check-docs.mjs']);
  const wordingChecker = path.join('C:', 'Users', '28400', '.codex', 'tools', 'check_business_artifact.py');
  if (!existsSync(wordingChecker)) throw new Error('业务术语检查工具缺失，不能通过门禁');
  const docFiles = ['README.md', ...readdirSync(path.join(root, 'docs')).filter(name => name.endsWith('.md')).sort().map(name => path.join('docs', name))];
  run('业务文档术语检查', 'python', [wordingChecker, ...docFiles]);
  assertUnchanged('源文件', before, sourceHashes());
  assertUnchanged('依赖', dependencies, fileHashes(path.join(root, 'node_modules')));
  atomicJson(path.join(root, '.local', 'check-manifest.json'), {checkedAt: new Date().toISOString(), nodeVersion: process.version, sources: before, dependencies, dist: fileHashes(path.join(root, 'dist'))});
  console.log('\n[check] 全部门禁检查通过，已保存源码及全部构建产物校验记录。');
} catch (error) { console.error(`[check] ${error.message}`); process.exitCode = 1; }
