import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { chromium, type Page } from 'playwright';

const directory = path.resolve('data/formal-test-pack-20261223-v2');
const personalDirectory = path.join(directory, '各采购员');
const guide = await readFile(path.resolve('docs/采购员测试步骤.md'), 'utf8');
const manifest = JSON.parse(await readFile(path.join(directory, '合同建单清单.json'), 'utf8')) as {
  records: Array<{ name: string; sku: string; contract_no: string }>;
};
const names = [...new Set(manifest.records.map(record => record.name))];
assert.equal(names.length, 8);
assert.equal(manifest.records.length, 80);

const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 700, height: 450 }, deviceScaleFactor: 1 });
  for (const name of names) {
    const contracts = manifest.records.filter(record => record.name === name).sort((a, b) => a.sku.localeCompare(b.sku));
    assert.equal(contracts.length, 10);
    const supplierNo = /^测试-1223-(\d{2})-03$/u.exec(contracts[2]!.sku)?.[1];
    assert.ok(supplierNo);
    const ownDirectory = path.join(personalDirectory, name);
    const zip = new JSZip();
    zip.file('测试供应商账号.xlsx', await readFile(path.join(ownDirectory, '测试供应商账号.xlsx')));
    const firstThree = contracts.slice(0, 3).map(({ sku, contract_no }, index) =>
      `| ${sku} | ${contract_no} | T1223-${supplierNo}-0${index + 1} |`);
    const contractList = contracts.map(({ sku, contract_no }) => `| ${sku} | ${contract_no} |`);
    const personalGuide = [guide.trim(), '', '### 前三条怎么填采购单号', '',
      '| SKU | 合同编号 | 采购单号示例 |', '| --- | --- | --- |', ...firstThree,
      '', '### 本人的 10 条合同', '', '| SKU | 合同编号 |', '| --- | --- |', ...contractList, '',
    ].join('\n');
    zip.file('采购员测试步骤.md', personalGuide);
    await writeFile(path.join(ownDirectory, '采购员测试步骤.md'), personalGuide);
    const sku = contracts[2]!.sku;
    const contractNo = contracts[2]!.contract_no;
    const chats = [
      { question: `合同 ${contractNo}，SKU ${sku}，采购数量由 40 件改为 46 件。请确认。`, answer: '已核对，同意改为 46 件。' },
      { question: `请复核 ${sku} 的最新数量。`, answer: `已确认 ${sku} 按 46 件执行。` },
    ];
    for (const [index, chat] of chats.entries()) {
      zip.file(`模拟聊天截图-${index + 1}.png`, await renderChat(page, chat));
    }
    await writeFile(path.join(personalDirectory, `采购员测试资料-${name}.zip`), await zip.generateAsync({ type: 'nodebuffer' }));
  }
} finally {
  await browser.close();
}

async function renderChat(page: Page, chat: { question: string; answer: string }) {
  await page.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
    * { box-sizing: border-box; }
    body { margin: 0; background: #f2f6f4; color: #19312c; font: 19px/1.6 "Microsoft YaHei", sans-serif; }
    header { padding: 16px 26px; background: #16483b; color: white; font-weight: 600; }
    main { display: grid; gap: 18px; padding: 22px 26px; }
    article { border-radius: 12px; padding: 12px 18px; max-width: 80%; background: white; justify-self: start; }
    article:first-child { justify-self: end; background: #d7ede5; }
    small { display: block; color: #426858; }
    p { margin: 4px 0 0; }
  </style><header>模拟聊天记录 · 仅供测试</header><main>
  <article><small>采购员</small><p id="question"></p></article>
  <article><small>测试供应商</small><p id="answer"></p></article></main></html>`);
  await page.locator('#question').evaluate((node, question) => { node.textContent = question; }, chat.question);
  await page.locator('#answer').evaluate((node, answer) => { node.textContent = answer; }, chat.answer);
  return page.screenshot({ type: 'png' });
}
