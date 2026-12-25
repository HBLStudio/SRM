import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {chromium, type Page} from 'playwright';

const dataDirectory = path.resolve('data/formal-test-pack-20261221');
const packageDirectory = path.join(dataDirectory, '各采购员资料');
const buyerGuide = await readFile(path.join(dataDirectory, '采购员测试说明.md'), 'utf8');
await mkdir(packageDirectory, {recursive: true});

const accounts = new ExcelJS.Workbook();
await accounts.xlsx.load(Buffer.from(await readFile(path.join(dataDirectory, '正式入口测试账号.xlsx'))) as never);
const sheet = accounts.worksheets[0];
if (!sheet) throw new Error('测试账号工作表缺失');

const browser = await chromium.launch({channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome'});
try {
  const page = await browser.newPage({viewport: {width: 760, height: 460}, deviceScaleFactor: 1});
  for (let row = 2; row <= sheet.rowCount; row += 1) {
    await writePersonalPack(page, row);
  }
} finally {
  await browser.close();
}

console.log(`已生成 ${sheet.rowCount - 1} 份按采购员隔离的测试资料包：${packageDirectory}`);

async function writePersonalPack(page: Page, row: number) {
  if (!sheet) throw new Error('测试账号工作表缺失');
  const name = sheet.getCell(row, 1).text.trim();
  const supplier = sheet.getCell(row, 2).text.trim();
  const username = sheet.getCell(row, 3).text.trim();
  const initialPassword = sheet.getCell(row, 4).text.trim();
  const supplierNumber = /^演示测试供应商-(\d{2})（[^）]+）$/u.exec(supplier)?.[1];
  if (!name || !supplierNumber || !username || initialPassword !== '123456') {
    throw new Error(`第${row}行测试账号不完整`);
  }
  const purchaseNo = `演示-${supplierNumber}-02`;

  const personalAccount = new ExcelJS.Workbook();
  const accountSheet = personalAccount.addWorksheet('测试账号');
  accountSheet.columns = [
    {header: '采购员', key: 'purchaser', width: 18},
    {header: '供应商', key: 'supplier', width: 34},
    {header: '供应商账号', key: 'username', width: 20},
    {header: '初始密码', key: 'password', width: 14},
  ];
  accountSheet.addRow({purchaser: name, supplier, username, password: initialPassword});

  const archive = new JSZip();
  archive.file('测试账号.xlsx', Buffer.from(await personalAccount.xlsx.writeBuffer()));
  archive.file(`采购单号回填-待下发-${name}.xlsx`, await readFile(path.join(dataDirectory, `采购单号回填-待下发-${name}.xlsx`)));
  archive.file(`收货登记-${name}.xlsx`, await readFile(path.join(dataDirectory, `收货登记-${name}.xlsx`)));
  const guide = buyerGuide
    .replace(/\r\n/gu, '\n')
    .replace('尚达 SRM 采购员测试说明', `尚达 SRM 采购员测试说明 · ${name}`)
    .replace('供应商名称含「演示测试」和自己姓名的记录', `供应商名称为「${supplier}」的记录`)
    .replace(/^#{1,2} /gmu, '')
    .replace(/\*\*/gu, '')
    .replace(/\[([^\]]+)\]\((https:\/\/[^)]+)\)/gu, '$1 $2');
  archive.file('测试步骤.txt', guide);
  const chats = [
    {label: '确认变更', buyer: `${purchaseNo}，SKU SRM-DEMO-02。采购数量由 60 件调整为 66 件，请确认。`, supplier: '已核对，确认按 66 件执行。'},
    {label: '复核结果', buyer: `请复核 ${purchaseNo} 的调整数量。`, supplier: '确认是 SRM-DEMO-02，采购数量 66 件。'},
  ];
  for (const [index, chat] of chats.entries()) {
    await page.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
      body {margin:0;background:#f1f5f4;color:#172d26;font:20px/1.55 "Microsoft YaHei",sans-serif;}
      header {background:#123d32;color:white;padding:19px 28px;font-weight:600;}
      main {display:grid;gap:14px;padding:24px 28px 8px;}
      article {padding:13px 20px;border-radius:12px;background:white;max-width:510px;}
      article:first-child {justify-self:end;background:#d3eee3;}
      small {display:block;color:#385d50;font-size:15px;margin-bottom:3px;}
      footer {text-align:center;color:#385d50;font-size:15px;padding:16px;}
      </style><header>模拟聊天截图 ${index + 1} · ${chat.label}</header><main>
      <article><small>演示采购</small>${chat.buyer}</article>
      <article><small>演示供应商</small>${chat.supplier}</article></main>
      <footer>仅供尚达 SRM 功能测试 · 模拟对话</footer></html>`);
    archive.file(`模拟聊天截图-${index + 1}.png`, await page.screenshot({type: 'png'}));
  }
  const output = await archive.generateAsync({type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: {level: 6}});
  await writeFile(path.join(packageDirectory, `采购员测试资料-${name}.zip`), output);
}
