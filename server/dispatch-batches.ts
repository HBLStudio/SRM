import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import type {FastifyInstance} from 'fastify';
import type {Config} from './config.js';
import type {Database,Queryable} from './db.js';
import {fail,requireUser,type User} from './auth.js';
import {parseListQuery} from './access.js';
import {readVerifiedAttachmentFile} from './aibj-client.js';
import {orderDto} from './order-query.js';
import {recordDownload} from './contract-notices.js';
import {dateStringSchema} from '../shared/contracts.js';
import {categoryFromContractType,type OrderCategory} from '../shared/order-fields.js';

const SHANGHAI='Asia/Shanghai';
const ASSETS_DIR=fileURLToPath(new URL('./assets/',import.meta.url));
const CONTRACT_TEMPLATE_PATH=path.join(ASSETS_DIR,'发单模板.xlsx');
const PURCHASE_TEMPLATE_PATH=path.join(ASSETS_DIR,'采购导出模板.xlsx');

const CONTRACT_EXPORT_FONT_NAME='微软雅黑';
const CONTRACT_EXPORT_FONT_CHARSET=134;
const CONTRACT_EXPORT_TITLE_FONT_SIZE=14;
const CONTRACT_EXPORT_BODY_FONT_SIZE=12;
const CONTRACT_EXPORT_TITLE_ROW_COUNT=3;
const CONTRACT_EXPORT_PRINT_ROWS_PER_PAGE=6;
const SUPPLIER_NOTES_EXPORT_HEADER='供应商备注汇总';
const SAMPLE_FEE_EXPORT_HEADER='样品费';
const CONTRACT_EXPORT_WEIGHT_HEADERS=new Set(['石头重量','单个银重','总银重']);
const MAX_ROW_HEIGHT=409.5;
const VERTICAL_PADDING=4;
const CJK_FONT_RE=/微软雅黑|宋体|黑体|楷体|仿宋|等线|Microsoft YaHei|SimSun|SimHei|DengXian/i;
const EMU_PER_PIXEL=9525;
const TILE_PAD=0.04;
const MIN_TILE_PX=36;
const MAX_TILE_COLUMNS=3;
const SKU_COLLATOR=new Intl.Collator('en',{numeric:true,sensitivity:'base'});

type ExcelImageExtension=NonNullable<ExcelJS.Image['extension']>;
type LoadedImage={buffer:Buffer;extension:ExcelImageExtension};

function chinaDateParts(value:Date=new Date()){
 const parts=new Intl.DateTimeFormat('en-CA',{
  timeZone:SHANGHAI,year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
 }).formatToParts(value);
 return Object.fromEntries(parts.map(p=>[p.type,p.value])) as Record<string,string>;
}

export function formatChinaTimestamp(value:Date=new Date()):string{
 const p=chinaDateParts(value);
 return `${p.year}${p.month}${p.day}${p.hour}${p.minute}${p.second}`;
}

function formatChinaDateSlash(value:Date=new Date()):string{
 const p=chinaDateParts(value);
 return `${p.year}/${p.month}/${p.day}`;
}

function formatChinaShortDate(value:Date=new Date()):string{
 const p=chinaDateParts(value);
 return `${p.year}-${Number(p.month)}-${Number(p.day)}`;
}

import {dispatchBatchFileName,needsDispatchName,resolveDispatchNames} from '../shared/dispatch-file.js';

function sanitizeSheetNamePart(value:string):string{
 return value.replace(/[\\/:?*[\]]/g,'-').replace(/-+/g,'-').replace(/^-|-$/g,'').trim();
}

async function downloadNames(db:Database,rows:Parameters<typeof resolveDispatchNames>[0]){
 const ids=rows.filter(needsDispatchName).map(row=>row.id);
 if(!ids.length)return new Map<string,string>();
 const all=await db.query(`SELECT b.id,b.batch_no AS "batchNo",b.supplier_id AS "supplierId",b.supplier_name AS "supplierName",
   b.purchase_nos AS "purchaseNos",b.dispatched_at AS "dispatchedAt",b.file_name AS "fileName"
  FROM supplier_dispatch_batches b JOIN (
   SELECT DISTINCT supplier_id,(dispatched_at AT TIME ZONE 'Asia/Shanghai')::date AS day
   FROM supplier_dispatch_batches WHERE id=ANY($1::text[])
  ) target ON b.supplier_id=target.supplier_id AND (b.dispatched_at AT TIME ZONE 'Asia/Shanghai')::date=target.day`,[ids]);
 return resolveDispatchNames(all.rows);
}

export function resolveDispatchCategory(contractType:unknown,material:unknown,supplierName?:unknown):OrderCategory{
 const fromType=categoryFromContractType(typeof contractType==='string'?contractType:'');
 if(fromType)return fromType;
 const sup=typeof supplierName==='string'?supplierName.trim():'';
 if(sup.includes('易发配件'))return '易发配件';
 const mat=typeof material==='string'?material.trim():'';
 if(/银/.test(mat)||/^S925/i.test(mat))return '银';
 return '非银';
}

function compareSkus(left:string,right:string):number{
 const a=left.trim(),b=right.trim();
 if(!a||!b)return Number(!a)-Number(!b);
 return SKU_COLLATOR.compare(a,b);
}

function parseNumeric(raw:unknown):number|''{
 if(typeof raw==='number'&&Number.isFinite(raw))return raw;
 if(typeof raw!=='string')return '';
 const s=raw.trim();
 if(!s||!/^-?\d+(\.\d+)?$/.test(s))return '';
 const n=Number(s);
 return Number.isFinite(n)?n:'';
}

function cellText(value:unknown):string{
 if(value==null)return '';
 if(typeof value==='string'||typeof value==='number'||typeof value==='boolean')return String(value).trim();
 if(Array.isArray(value))return value.map(cellText).filter(Boolean).join('、');
 if(typeof value==='object'){
  const r=value as Record<string,unknown>;
  return cellText(r.text??r.name??r.value??r.result??r.richText);
 }
 return String(value).trim();
}

function deepCopy<T>(value:T):T{
 return value===undefined?value:JSON.parse(JSON.stringify(value)) as T;
}

function excelMediaBuffer(buffer:Uint8Array):NonNullable<ExcelJS.Image['buffer']>{
 return Buffer.from(buffer) as unknown as NonNullable<ExcelJS.Image['buffer']>;
}

function detectImageExtension(contentType?:string,filename?:string,buffer?:Buffer):ExcelImageExtension|null{
 const type=(contentType??'').toLowerCase();
 if(type.includes('png'))return 'png';
 if(type.includes('jpeg')||type.includes('jpg'))return 'jpeg';
 if(type.includes('gif'))return 'gif';
 const name=(filename??'').toLowerCase();
 if(name.endsWith('.png'))return 'png';
 if(name.endsWith('.jpg')||name.endsWith('.jpeg'))return 'jpeg';
 if(name.endsWith('.gif'))return 'gif';
 if(buffer&&buffer.length>=4){
  if(buffer[0]===0x89&&buffer[1]===0x50)return 'png';
  if(buffer[0]===0xff&&buffer[1]===0xd8)return 'jpeg';
  if(buffer[0]===0x47&&buffer[1]===0x49)return 'gif';
 }
 return null;
}

function preserveRowMerges(worksheet:ExcelJS.Worksheet,firstShiftedRow:number,delta:number,resizeRows:()=>void){
 const merges=(worksheet.model.merges??[]).flatMap(range=>{
  const match=/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(range);
  if(!match||Number(match[2])<firstShiftedRow)return [];
  return [{range,shifted:`${match[1]}${Number(match[2])+delta}:${match[3]}${Number(match[4])+delta}`}];
 });
 for(const {range} of merges)worksheet.unMergeCells(range);
 resizeRows();
 for(const {shifted} of merges)worksheet.mergeCells(shifted);
}

function cloneTemplateSheet(workbook:ExcelJS.Workbook,source:ExcelJS.Worksheet,name:string){
 const target=workbook.addWorksheet(name,{properties:deepCopy(source.properties),pageSetup:deepCopy(source.pageSetup),views:deepCopy(source.views)});
 for(let col=1;col<=source.columnCount;col+=1){
  const sc=source.getColumn(col),tc=target.getColumn(col);
  tc.width=sc.width;tc.hidden=sc.hidden;
 }
 for(let r=1;r<=source.rowCount;r+=1){
  const sr=source.getRow(r),tr=target.getRow(r);
  tr.height=sr.height;tr.hidden=sr.hidden;
  for(let col=1;col<=source.columnCount;col+=1){
   const sc=sr.getCell(col),tc=tr.getCell(col);
   tc.value=deepCopy(sc.value);tc.style=deepCopy(sc.style);
  }
 }
 const merges=(source.model as {merges?:string[]}|undefined)?.merges??[];
 for(const range of merges)target.mergeCells(range);
 return target;
}

function templateLayout(worksheet:ExcelJS.Worksheet){
 let headerRow=0;
 for(let r=1;r<=worksheet.rowCount;r+=1){
  const vals=worksheet.getRow(r).values;
  if(Array.isArray(vals)&&vals.some(v=>cellText(v)==='序号')){headerRow=r;break;}
 }
 if(!headerRow)throw new Error('发单模板缺少表头行');
 const dataRow=headerRow+1;
 let totalRow=0;
 for(let r=dataRow;r<=worksheet.rowCount;r+=1){
  let found=false;
  worksheet.getRow(r).eachCell({includeEmpty:false},cell=>{
   if(cellText(cell.value).startsWith('合计'))found=true;
  });
  if(found){totalRow=r;break;}
 }
 const templateDataRows=totalRow>dataRow?totalRow-dataRow:1;
 return {headerRow,dataRow,templateDataRows};
}

function headerColumns(worksheet:ExcelJS.Worksheet,headerRow:number){
 const columns=new Map<string,number>();
 worksheet.getRow(headerRow).eachCell({includeEmpty:true},(cell,col)=>{
  const text=cellText(cell.value);
  if(text==='备注'){
   cell.value=SUPPLIER_NOTES_EXPORT_HEADER;
   columns.set(SUPPLIER_NOTES_EXPORT_HEADER,col);
  }else if(text==='供应商截图'){
   cell.value=SAMPLE_FEE_EXPORT_HEADER;
   columns.set(SAMPLE_FEE_EXPORT_HEADER,col);
  }else if(text){
   columns.set(text,col);
  }
 });
 return columns;
}

function columnPixels(worksheet:ExcelJS.Worksheet,column:number){
 const width=Number(worksheet.getColumn(column).width);
 return Math.max(1,Math.round((Number.isFinite(width)?width:8.43)*7+5));
}

function rowPixels(worksheet:ExcelJS.Worksheet,rowNumber:number){
 const height=Number(worksheet.getRow(rowNumber).height);
 return Math.max(1,Math.round((Number.isFinite(height)?height:15)*4/3));
}

function charWidth(ch:string,fontPx:number){
 if(ch==='\t')return fontPx*2.4;
 if(ch===' ')return fontPx*0.34;
 if(/[ilIjtfr1.,:;!'|\-\\/()[\]]/u.test(ch))return fontPx*0.42;
 if(/[MW@%]/u.test(ch))return fontPx*0.92;
 return fontPx*(ch.codePointAt(0)!<=0x7f?0.6:1.01);
}

function wrappedLines(text:string,width:number,fontPx:number){
 const lines=[''];
 let used=0;
 const tokens=text.match(/\r\n|\r|\n|[A-Za-z0-9_./@+-]+|[ \t]+|./gu)??[];
 const append=(t:string,px:number)=>{
  if(used>0&&used+px>width){lines.push('');used=0;}
  lines[lines.length-1]+=t;
  used+=px;
 };
 for(const token of tokens){
  if(/^[\r\n]+$/u.test(token)){lines[lines.length-1]+=token;lines.push('');used=0;continue;}
  const px=[...token].reduce((s,c)=>s+charWidth(c,fontPx),0);
  if(px<=width)append(token,px);
  else for(const c of token)append(c,charWidth(c,fontPx));
 }
 return lines;
}

function writeSupplierNotes(sheet:ExcelJS.Worksheet,row:number,columns:Map<string,number>,exec:Record<string,unknown>){
 const notes=String(exec.notes??'').trim();
 const column=columns.get(SUPPLIER_NOTES_EXPORT_HEADER);
 if(!column)return;
 const cell=sheet.getCell(row,column);
 cell.value=exec.urgent?{richText:[...(notes?[{text:`${notes}\n`}]:[]),{text:'加急',font:{bold:true,color:{argb:'FFFF0000'}}}]}:notes;
}

function fitDataRow(worksheet:ExcelJS.Worksheet,rowNumber:number,fontSize?:number){
 const row=worksheet.getRow(rowNumber);
 const minHeight=Math.min(MAX_ROW_HEIGHT,row.height??worksheet.properties.defaultRowHeight??15);
 let required=minHeight;
 row.eachCell((cell,col)=>{
  if(worksheet.getColumn(col).hidden)return;
  if((typeof cell.value!=='string'&&cell.type!==ExcelJS.ValueType.RichText)||!cell.text)return;
  const size=fontSize??cell.font?.size??12;
  const fontPx=size*4/3*(cell.font?.bold?1.05:1);
  const colW=Number(worksheet.getColumn(col).width);
  const resolved=Number.isFinite(colW)?colW:8.43;
  const isCjk=cell.font?.charset===134||CJK_FONT_RE.test(cell.font?.name??'')||worksheet.properties.defaultColWidth===9;
  const textColPx=isCjk?Math.max(1,Math.round(resolved*8)):columnPixels(worksheet,col);
  const width=Math.max(fontPx,textColPx-10-(cell.alignment?.indent??0)*fontPx*3);
  const lineH=Math.ceil((size*1.3125+1.5)*4)/4;
  const lines=wrappedLines(cell.text,width,fontPx);
  required=Math.max(required,lines.length*lineH+VERTICAL_PADDING);
  cell.alignment={...cell.alignment,wrapText:true,shrinkToFit:false};
 });
 const rowCount=Math.max(1,Math.ceil(required/MAX_ROW_HEIGHT));
 if(rowCount>1){
  preserveRowMerges(worksheet,rowNumber+1,rowCount-1,()=>{
   worksheet.duplicateRow(rowNumber,rowCount-1,true);
  });
  for(let offset=1;offset<rowCount;offset+=1){
   worksheet.getRow(rowNumber+offset).eachCell(cell=>{cell.value=null;});
  }
  for(let col=1;col<=worksheet.columnCount;col+=1){
   worksheet.mergeCells(rowNumber,col,rowNumber+rowCount-1,col);
  }
 }
 for(let offset=0;offset<rowCount;offset+=1){
  worksheet.getRow(rowNumber+offset).height=Math.min(MAX_ROW_HEIGHT,required-offset*MAX_ROW_HEIGHT);
 }
 return rowCount;
}

function imageGrid(count:number,cellW:number,cellH:number){
 if(count<=1)return {columns:1,rows:1};
 const maxCols=Math.max(1,Math.min(MAX_TILE_COLUMNS,count,Math.floor(cellW/MIN_TILE_PX)||1));
 let best={columns:1,rows:count},bestScore=Number.POSITIVE_INFINITY;
 for(let cols=1;cols<=maxCols;cols+=1){
  const rows=Math.ceil(count/cols);
  const tileW=cellW/cols,tileH=cellH/rows;
  const score=Math.abs(Math.log((tileW+0.01)/(tileH+0.01)))+(cols*rows-count)*0.2+(count>=2&&maxCols>=2&&cols===1?1:0)-cols*0.05;
  if(score<bestScore){bestScore=score;best={columns:cols,rows};}
 }
 return best;
}

function addImagesToCell(workbook:ExcelJS.Workbook,worksheet:ExcelJS.Worksheet,images:LoadedImage[],column:number|undefined,rowNumber:number,rowCount=1){
 if(!images.length||!column)return;
 const rowPxs=Array.from({length:rowCount},(_,i)=>rowPixels(worksheet,rowNumber+i));
 const cellW=columnPixels(worksheet,column);
 const cellH=rowPxs.reduce((s,h)=>s+h,0);
 const grid=imageGrid(images.length,cellW,cellH);
 const colEmu=Math.max(1,cellW)*EMU_PER_PIXEL;
 const rowEmu=Math.max(1,cellH)*EMU_PER_PIXEL;
 const padX=TILE_PAD/grid.columns,padY=TILE_PAD/grid.rows;
 images.forEach((img,idx)=>{
  const gc=idx%grid.columns,gr=Math.floor(idx/grid.columns);
  const x0=gc/grid.columns+padX,y0=gr/grid.rows+padY;
  const x1=(gc+1)/grid.columns-padX,y1=(gr+1)/grid.rows-padY;
  const range={
   tl:{nativeCol:column-1,nativeColOff:Math.round(x0*colEmu),nativeRow:rowNumber-1,nativeRowOff:Math.round(y0*rowEmu)},
   br:{nativeCol:column-1,nativeColOff:Math.round(x1*colEmu),nativeRow:rowNumber-1,nativeRowOff:Math.round(y1*rowEmu)},
   editAs:'twoCell' as const
  };
  for(const anchor of [range.tl,range.br]){
   for(let offset=0;offset<rowPxs.length-1;offset+=1){
    const hEmu=rowPxs[offset]!*EMU_PER_PIXEL;
    if(anchor.nativeRowOff<hEmu)break;
    anchor.nativeRow+=1;anchor.nativeRowOff-=hEmu;
   }
  }
  const imageId=workbook.addImage({buffer:excelMediaBuffer(img.buffer),extension:img.extension});
  worksheet.addImage(imageId,range as unknown as Parameters<ExcelJS.Worksheet['addImage']>[1]);
 });
}

function columnLetter(col:number){
 let v=col,letter='';
 while(v>0){
  const rem=(v-1)%26;
  letter=String.fromCharCode(65+rem)+letter;
  v=Math.floor((v-1)/26);
 }
 return letter;
}

function applyPrintSetup(worksheet:ExcelJS.Worksheet,headerRow:number,lastRow:number,dataRowCount:number){
 let lastCol=1;
 worksheet.getRow(headerRow).eachCell({includeEmpty:false},(_c,col)=>{
  if(!worksheet.getColumn(col).hidden)lastCol=Math.max(lastCol,col);
 });
 worksheet.pageSetup.printArea=`A1:${columnLetter(lastCol)}${lastRow}`;
 worksheet.pageSetup.printTitlesRow=`1:${headerRow}`;
 worksheet.pageSetup.orientation='portrait';
 worksheet.pageSetup.paperSize=9;
 worksheet.pageSetup.fitToPage=true;
 worksheet.pageSetup.fitToWidth=1;
 worksheet.pageSetup.fitToHeight=Math.max(1,Math.ceil(Math.max(1,dataRowCount)/CONTRACT_EXPORT_PRINT_ROWS_PER_PAGE));
}

function applyExportFont(worksheet:ExcelJS.Worksheet){
 worksheet.eachRow({includeEmpty:true},row=>{
  const size=row.number<=CONTRACT_EXPORT_TITLE_ROW_COUNT?CONTRACT_EXPORT_TITLE_FONT_SIZE:CONTRACT_EXPORT_BODY_FONT_SIZE;
  const withFont=(font:Partial<ExcelJS.Font>|undefined)=>{
   const next:Partial<ExcelJS.Font>={...(font??{}),name:CONTRACT_EXPORT_FONT_NAME,charset:CONTRACT_EXPORT_FONT_CHARSET,size};
   delete (next as any).scheme;
   return next;
  };
  if(row.font)row.font=withFont(row.font);
  row.eachCell({includeEmpty:true},cell=>{cell.font=withFont(cell.font);});
 });
}

function applyThemeFont(workbook:ExcelJS.Workbook){
 const themes=(workbook.model as unknown as {themes?:Record<string,string>}).themes;
 if(!themes)return;
 for(const [key,xml] of Object.entries(themes)){
  if(typeof xml!=='string')continue;
  themes[key]=xml
   .replace(/<a:latin typeface="[^"]*"/g,`<a:latin typeface="${CONTRACT_EXPORT_FONT_NAME}"`)
   .replace(/<a:ea typeface="[^"]*"/g,`<a:ea typeface="${CONTRACT_EXPORT_FONT_NAME}"`)
   .replace(/<a:cs typeface="[^"]*"/g,`<a:cs typeface="${CONTRACT_EXPORT_FONT_NAME}"`);
 }
}

type DispatchOrderRow={
 id:string;
 supplier_id:string;
 supplier_name:string;
 purchase_no:string|null;
 display_no:string;
 effective_quantity:string|null;
 execution:Record<string,any>;
 follower_name:string|null;
 attachments:Array<{category:string;file_name:string;content_type:string;storage_path:string}>;
};

async function loadOrderImages(config:Config,attachments:DispatchOrderRow['attachments']):Promise<LoadedImage[]>{
 // Prefer final/CAD images (matching PCM contract export), fall back to product images if no CAD/final image exists.
 const primary=attachments.filter(a=>a.category==='最终确认'||a.category==='CAD'||a.category==='LOGO');
 const fallback=primary.length?primary:attachments.filter(a=>a.category==='产品'||a.category==='包装');
 const loaded:LoadedImage[]=[];
 for(const a of fallback){
  try{
   const buf=await readVerifiedAttachmentFile(config,a.storage_path);
   if(!buf.length)continue;
   const ext=detectImageExtension(a.content_type,a.file_name,buf);
   if(ext)loaded.push({buffer:buf,extension:ext});
  }catch{
   // Missing/unreadable attachment must not block Excel generation.
  }
 }
 return loaded;
}

function setCellValue(worksheet:ExcelJS.Worksheet,rowNumber:number,columns:Map<string,number>,header:string,value:ExcelJS.CellValue){
 const col=columns.get(header);
 if(!col)return;
 const cell=worksheet.getCell(rowNumber,col);
 cell.value=value;
 if(header==='工费'){
  cell.style={...cell.style,numFmt:cell.numFmt&&cell.numFmt!=='General'?cell.numFmt.replace(/0\.00(?!0)/g,'0.000'):'#,##0.000'};
 }
 if(CONTRACT_EXPORT_WEIGHT_HEADERS.has(header))cell.numFmt='General';
}

function ensureDataRows(worksheet:ExcelJS.Worksheet,count:number,dataRow:number,templateDataRows:number){
 if(count<templateDataRows)worksheet.spliceRows(dataRow+count,templateDataRows-count);
 if(count>templateDataRows){
  const sourceIdx=dataRow+templateDataRows-1;
  const height=worksheet.getRow(sourceIdx).height;
  preserveRowMerges(worksheet,dataRow+templateDataRows,count-templateDataRows,()=>{
   worksheet.duplicateRow(sourceIdx,count-templateDataRows,true);
  });
  if(height!=null){
   for(let i=0;i<count-templateDataRows;i+=1){
    worksheet.getRow(dataRow+templateDataRows+i).height=height;
   }
  }
 }
 return dataRow+count;
}

function findTotalRowNumber(worksheet:ExcelJS.Worksheet,dataRow:number,fallback:number){
 for(let r=dataRow;r<=worksheet.rowCount;r+=1){
  let found=false;
  worksheet.getRow(r).eachCell({includeEmpty:false},cell=>{
   if(cellText(cell.value).startsWith('合计'))found=true;
  });
  if(found)return r;
 }
 return fallback;
}

function earliestDueDate(orders:DispatchOrderRow[]):string{
 const dates=orders.map(o=>String(o.execution?.dueDate??'').trim()).filter(Boolean).sort();
 return dates[0]??'';
}

async function generateSupplierContractExcel(
 config:Config,
 supplierName:string,
 category:'银'|'非银',
 orders:DispatchOrderRow[],
 dispatchedAt:Date
):Promise<Buffer>{
 if(!fs.existsSync(CONTRACT_TEMPLATE_PATH))throw new Error('缺少发单模板文件');
 const workbook=new ExcelJS.Workbook();
 await workbook.xlsx.load(excelMediaBuffer(await readFile(CONTRACT_TEMPLATE_PATH)));
 workbook.creator='尚达 SRM';
 workbook.created=dispatchedAt;
 applyThemeFont(workbook);
 const template=workbook.getWorksheet('模板')||workbook.worksheets[0];
 if(!template)throw new Error('发单模板工作表缺失');
 const suffix=`-${category}`;
 const sheetName=`${(sanitizeSheetNamePart(supplierName)||'未命名供应商').slice(0,31-suffix.length)}${suffix}`;
 const worksheet=cloneTemplateSheet(workbook,template,sheetName);
 for(const ws of [...workbook.worksheets]){
  if(ws.id!==worksheet.id)workbook.removeWorksheet(ws.id);
 }
 const sorted=[...orders].sort((a,b)=>compareSkus(String(a.execution?.sku??''),String(b.execution?.sku??'')));
 const layout=templateLayout(worksheet);
 let totalRowNumber=ensureDataRows(worksheet,sorted.length,layout.dataRow,layout.templateDataRows);
 const columns=headerColumns(worksheet,layout.headerRow);
 (worksheet as ExcelJS.Worksheet&{_media?:unknown[]})._media=[];

 const dueDate=earliestDueDate(sorted);
 const infoVal=`下单时间：${formatChinaShortDate(dispatchedAt)}\n最晚交期：${dueDate}\n供应商:${supplierName||'未命名供应商'}`;
 for(let r=1;r<layout.headerRow;r+=1){
  const row=worksheet.getRow(r);
  let replaced=false;
  for(let c=1;c<=Math.max(worksheet.columnCount,1);c+=1){
   const cur=cellText(row.getCell(c).value);
   if(cur.includes('下单时间')&&cur.includes('最晚交期')){
    row.getCell(c).value=infoVal;
    replaced=true;break;
   }
  }
  if(replaced)break;
 }

 const orderDateStr=formatChinaDateSlash(dispatchedAt);
 let nextRow=layout.dataRow;
 for(const [idx,o] of sorted.entries()){
  const rowNum=nextRow;
  const exec=o.execution??{};
  const qtyNum=parseNumeric(o.effective_quantity);
  const laborNum=parseNumeric(exec.laborFee);
  const versionNum=parseNumeric(exec.versionFee);
  const sampleNum=parseNumeric(exec.sampleFee);
  const stoneNum=parseNumeric(exec.stoneWeight);
  const singleSilverNum=parseNumeric(exec.singleSilverWeight);
  const totalSilverNum=parseNumeric(exec.totalSilverWeight)||(typeof qtyNum==='number'&&typeof singleSilverNum==='number'?Number(new Decimal(qtyNum).times(singleSilverNum).toDecimalPlaces(4)):'' as const);
  const silverPriceRaw=String(exec.silverPrice??'').trim();
  const silverPriceVal=parseNumeric(silverPriceRaw)!==''?parseNumeric(silverPriceRaw):silverPriceRaw;
  const images=await loadOrderImages(config,o.attachments);

  setCellValue(worksheet,rowNum,columns,'序号',idx+1);
  setCellValue(worksheet,rowNum,columns,'采购单号',o.purchase_no||o.display_no||'');
  setCellValue(worksheet,rowNum,columns,'下单时间',orderDateStr);
  setCellValue(worksheet,rowNum,columns,'最晚交期',String(exec.dueDate??'').trim()||dueDate);
  setCellValue(worksheet,rowNum,columns,'供应商',supplierName);
  setCellValue(worksheet,rowNum,columns,'SKU',String(exec.sku??'').trim());
  setCellValue(worksheet,rowNum,columns,'规格',String(exec.requirements||exec.specification||'').trim());
  setCellValue(worksheet,rowNum,columns,'数量',qtyNum);
  setCellValue(worksheet,rowNum,columns,'工费',laborNum===''?0:laborNum);
  setCellValue(worksheet,rowNum,columns,'版费',versionNum===''?0:versionNum);
  setCellValue(worksheet,rowNum,columns,'银价',silverPriceVal);
  setCellValue(worksheet,rowNum,columns,'石头重量',stoneNum);
  setCellValue(worksheet,rowNum,columns,'总银重',totalSilverNum);

  const qtyCol=columns.get('数量'),totSilverCol=columns.get('总银重'),singleSilverCol=columns.get('单个银重');
  if(qtyCol&&totSilverCol&&singleSilverCol){
   const cell=worksheet.getCell(rowNum,singleSilverCol);
   if(typeof totalSilverNum==='number'&&typeof qtyNum==='number'&&qtyNum>0){
    cell.value={formula:`${worksheet.getCell(rowNum,totSilverCol).address}/${worksheet.getCell(rowNum,qtyCol).address}`,result:totalSilverNum/qtyNum};
   }else{
    cell.value=singleSilverNum;
   }
   cell.numFmt='General';
  }

  setCellValue(worksheet,rowNum,columns,'类型',String(exec.orderType??'').trim());
  setCellValue(worksheet,rowNum,columns,'跟单',o.follower_name||String(exec.follower??'').trim());
  writeSupplierNotes(worksheet,rowNum,columns,exec);
  setCellValue(worksheet,rowNum,columns,SAMPLE_FEE_EXPORT_HEADER,sampleNum);

  const laborCol=columns.get('工费'),verCol=columns.get('版费'),sampleCol=columns.get(SAMPLE_FEE_EXPORT_HEADER),totCol=columns.get('合计');
  if(qtyCol&&laborCol&&verCol&&totCol&&typeof qtyNum==='number'){
   const lVal=laborNum===''?0:laborNum,vVal=versionNum===''?0:versionNum,sVal=sampleNum===''?0:sampleNum;
   const totalFormula=[
    `${worksheet.getCell(rowNum,qtyCol).address}*${worksheet.getCell(rowNum,laborCol).address}`,
    worksheet.getCell(rowNum,verCol).address,
    ...(sampleCol?[worksheet.getCell(rowNum,sampleCol).address]:[]),
   ].join('+');
   worksheet.getCell(rowNum,totCol).value={
    formula:totalFormula,
    result:qtyNum*lVal+vVal+sVal
   };
  }else if(totCol){
   worksheet.getCell(rowNum,totCol).value='';
  }

  const rowCount=fitDataRow(worksheet,rowNum,CONTRACT_EXPORT_BODY_FONT_SIZE);
  nextRow+=rowCount;
  totalRowNumber+=rowCount-1;
  addImagesToCell(workbook,worksheet,images,columns.get('图片'),rowNum,rowCount);
 }

 const qtyCol=columns.get('数量'),totCol=columns.get('合计'),totSilverCol=columns.get('总银重');
 const hasCompleteQty=sorted.every(o=>typeof parseNumeric(o.effective_quantity)==='number');
 if(qtyCol){
  worksheet.getCell(totalRowNumber,qtyCol).value=hasCompleteQty
   ?{formula:`SUM(${worksheet.getCell(layout.dataRow,qtyCol).address}:${worksheet.getCell(totalRowNumber-1,qtyCol).address})`}
   :'';
 }
 if(totCol){
  worksheet.getCell(totalRowNumber,totCol).value=hasCompleteQty
   ?{formula:`SUM(${worksheet.getCell(layout.dataRow,totCol).address}:${worksheet.getCell(totalRowNumber-1,totCol).address})`}
   :'';
 }
 for(const h of ['银价','石头重量','单个银重'])setCellValue(worksheet,totalRowNumber,columns,h,'');
 const hasTotalSilver=sorted.some(o=>parseNumeric(o.execution?.totalSilverWeight)!==''||parseNumeric(o.execution?.singleSilverWeight)!=='');
 if(totSilverCol&&hasCompleteQty&&hasTotalSilver){
  const cell=worksheet.getCell(totalRowNumber,totSilverCol);
  cell.value={formula:`SUM(${worksheet.getCell(layout.dataRow,totSilverCol).address}:${worksheet.getCell(totalRowNumber-1,totSilverCol).address})`};
  cell.numFmt='General';
 }else{
  setCellValue(worksheet,totalRowNumber,columns,'总银重','');
 }

 const printedLastRow=findTotalRowNumber(worksheet,layout.dataRow,totalRowNumber);
 applyPrintSetup(worksheet,layout.headerRow,printedLastRow,sorted.length);
 applyExportFont(worksheet);
 return Buffer.from(await workbook.xlsx.writeBuffer());
}

async function generatePurchaseTemplateExcel(
 config:Config,
 supplierName:string,
 kind:'金货'|'易发配件',
 orders:DispatchOrderRow[],
 dispatchedAt:Date
):Promise<Buffer>{
 if(!fs.existsSync(PURCHASE_TEMPLATE_PATH))throw new Error('缺少采购导出模板文件');
 const workbook=new ExcelJS.Workbook();
 await workbook.xlsx.load(excelMediaBuffer(await readFile(PURCHASE_TEMPLATE_PATH)));
 workbook.creator='尚达 SRM';
 workbook.created=dispatchedAt;
 for(const ws of [...workbook.worksheets]){
  if(ws.name!==kind)workbook.removeWorksheet(ws.id);
 }
 const worksheet=workbook.getWorksheet(kind);
 if(!worksheet)throw new Error(`采购导出模板缺少工作表：${kind}`);

 const sorted=[...orders].sort((a,b)=>compareSkus(String(a.execution?.sku??''),String(b.execution?.sku??'')));
 const layout=templateLayout(worksheet);
 ensureDataRows(worksheet,sorted.length,layout.dataRow,layout.templateDataRows);
 const columns=headerColumns(worksheet,layout.headerRow);
 (worksheet as ExcelJS.Worksheet&{_media?:unknown[]})._media=[];
 const dueDate=earliestDueDate(sorted);
 worksheet.getCell(kind==='易发配件'?2:1,1).value=`下单时间：${formatChinaDateSlash(dispatchedAt)}  交货时间:${dueDate}`;

 let nextRow=layout.dataRow;
 for(const [idx,o] of sorted.entries()){
  const rowNum=nextRow;
  for(let col=1;col<=worksheet.columnCount;col+=1)worksheet.getCell(rowNum,col).value=null;
  const exec=o.execution??{};
  const qtyNum=parseNumeric(o.effective_quantity);
  const images=await loadOrderImages(config,o.attachments);

  setCellValue(worksheet,rowNum,columns,'序号',idx+1);
  setCellValue(worksheet,rowNum,columns,'采购单号',o.purchase_no||o.display_no||'');
  setCellValue(worksheet,rowNum,columns,'CAD图','');
  setCellValue(worksheet,rowNum,columns,'SKU',String(exec.sku??'').trim());
  setCellValue(worksheet,rowNum,columns,'生产要求',String(exec.requirements||exec.specification||'').trim());

  if(kind==='易发配件'){
   const silverRaw=String(exec.silverPrice??'').trim();
   setCellValue(worksheet,rowNum,columns,'银价',parseNumeric(silverRaw)!==''?parseNumeric(silverRaw):silverRaw);
   setCellValue(worksheet,rowNum,columns,'数量',qtyNum);
   setCellValue(worksheet,rowNum,columns,'工费',parseNumeric(exec.laborFee));
   setCellValue(worksheet,rowNum,columns,'跟单员',o.follower_name||String(exec.follower??'').trim());
  }else{
   setCellValue(worksheet,rowNum,columns,'数量',qtyNum);
   setCellValue(worksheet,rowNum,columns,'金重（g）',parseNumeric(exec.goldWeight));
   setCellValue(worksheet,rowNum,columns,'总金重（g）',parseNumeric(exec.totalGoldWeight));
   setCellValue(worksheet,rowNum,columns,'成色',String(exec.fineness??'').trim());
   setCellValue(worksheet,rowNum,columns,'金价',parseNumeric(exec.goldPrice));
   setCellValue(worksheet,rowNum,columns,'工费',parseNumeric(exec.laborFee));
   setCellValue(worksheet,rowNum,columns,'连耗折足',parseNumeric(exec.chainLossToGold));
   setCellValue(worksheet,rowNum,columns,'补口费',parseNumeric(exec.supplementFee));
   setCellValue(worksheet,rowNum,columns,'单款总价',parseNumeric(exec.singleTotalPrice));
  }
  writeSupplierNotes(worksheet,rowNum,columns,exec);
  setCellValue(worksheet,rowNum,columns,SAMPLE_FEE_EXPORT_HEADER,parseNumeric(exec.sampleFee));

  const rowCount=fitDataRow(worksheet,rowNum);
  nextRow+=rowCount;
  addImagesToCell(workbook,worksheet,images,columns.get('CAD图'),rowNum,rowCount);
 }

 const totalRow=nextRow;
 const dataRowCount=totalRow-layout.dataRow;
 const hasCompleteQty=sorted.every(o=>typeof parseNumeric(o.effective_quantity)==='number');
 const setSum=(header:string)=>{
  const col=columns.get(header);
  if(!col||dataRowCount<=0)return;
  worksheet.getCell(totalRow,col).value={
   formula:`SUM(${worksheet.getCell(layout.dataRow,col).address}:${worksheet.getCell(totalRow-1,col).address})`
  };
 };
 for(const h of kind==='金货'?['数量','总金重（g）']:['数量']){
  if(hasCompleteQty)setSum(h);
  else setCellValue(worksheet,totalRow,columns,h,'');
 }
 if(kind==='金货'){
  if(sorted.every(o=>typeof parseNumeric(o.execution?.singleTotalPrice)==='number'))setSum('单款总价');
  else setCellValue(worksheet,totalRow,columns,'单款总价','待确认');
 }

 applyPrintSetup(worksheet,layout.headerRow,totalRow,sorted.length);
 return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildDispatchBatchWorkbook(
 config:Config,
 supplierName:string,
 category:OrderCategory,
 orders:DispatchOrderRow[],
 dispatchedAt:Date
):Promise<Buffer>{
 if(category==='金货'||category==='易发配件'){
  return generatePurchaseTemplateExcel(config,supplierName,category,orders,dispatchedAt);
 }
 return generateSupplierContractExcel(config,supplierName,category,orders,dispatchedAt);
}

async function persistDispatchExcel(config:Config,batchId:string,buffer:Buffer){
 const dir=path.join(config.attachmentDir,'dispatch-batches');
 await mkdir(dir,{recursive:true});
 const relative=`dispatch-batches/${batchId}.xlsx`;
 const target=path.join(config.attachmentDir,relative);
 const temp=`${target}.${randomUUID()}.tmp`;
 await writeFile(temp,buffer);
 try{
  await rename(temp,target);
 }catch(err){
  await rm(temp,{force:true}).catch(()=>{});
  throw err;
 }
 const fileDigest=createHash('sha256').update(buffer).digest('hex');
 return {storagePath:relative,fileSize:buffer.length,fileDigest};
}

async function loadOrdersForDispatch(c:Queryable,orderIds:string[]):Promise<DispatchOrderRow[]>{
 if(!orderIds.length)return [];
 const rows=(await c.query(
  `SELECT o.id,o.supplier_id,COALESCE(NULLIF(btrim(s.name),''),'未命名供应商') AS supplier_name,
    o.purchase_no,o.display_no,o.effective_quantity,o.execution,
    (CASE WHEN o.order_source='aibj' AND o.source_snapshot ? '跟单员飞书统一身份' THEN
      CASE WHEN o.source_snapshot->>'跟单员飞书统一身份' IS NOT NULL THEN
       COALESCE((SELECT fu.display_name FROM app_users fu WHERE fu.role<>'supplier' AND fu.union_id=o.source_snapshot->>'跟单员飞书统一身份'),
        o.source_snapshot #>> '{跟单员,值}') END
     ELSE NULLIF(btrim(o.execution->>'follower'),'') END) AS follower_name,
    COALESCE((
     SELECT json_agg(json_build_object('category',oa.category,'file_name',oa.file_name,'content_type',oa.content_type,'storage_path',oa.storage_path)
      ORDER BY oa.source_import,oa.display_order,oa.created_at DESC,oa.id)
     FROM order_attachments oa
     WHERE oa.order_id=o.id AND oa.adopted AND oa.status='verified' AND oa.content_type LIKE 'image/%'
       AND oa.actual_digest=oa.expected_digest AND oa.storage_path IS NOT NULL
    ),'[]'::json) AS attachments
   FROM orders o
   LEFT JOIN suppliers s ON s.id=o.supplier_id
   WHERE o.id=ANY($1::text[])
   ORDER BY o.id`,
  [orderIds]
 )).rows;
 return rows.map(r=>({
  id:r.id,
  supplier_id:r.supplier_id,
  supplier_name:r.supplier_name,
  purchase_no:r.purchase_no??null,
  display_no:r.display_no??'',
  effective_quantity:r.effective_quantity!==null&&r.effective_quantity!==undefined?String(r.effective_quantity):null,
  execution:r.execution??{},
  follower_name:r.follower_name??null,
  attachments:Array.isArray(r.attachments)?r.attachments:[]
 }));
}

export type CreatedDispatchBatch={
 id:string;
 batchNo:string;
 supplierId:string;
 supplierName:string;
 category:OrderCategory;
 dispatchedAt:string;
 orderCount:number;
 fileName:string;
};

export async function createSupplierDispatchBatches(
 c:Queryable,
 config:Config,
 actorId:string,
 orderIds:string[],
 dispatchedAt:Date=new Date()
):Promise<CreatedDispatchBatch[]>{
 const uniqueIds=[...new Set(orderIds)].filter(Boolean);
 if(!uniqueIds.length)return [];
 const orders=await loadOrdersForDispatch(c,uniqueIds);
 if(!orders.length)return [];

 const groups=new Map<string,{supplierId:string;supplierName:string;category:OrderCategory;orders:DispatchOrderRow[]}>();
 for(const o of orders){
  if(!o.supplier_id)continue;
  const category=resolveDispatchCategory(o.execution?.contractType,o.execution?.material,o.supplier_name);
  const key=JSON.stringify([o.supplier_id,o.purchase_no,category]);
  const existing=groups.get(key);
  if(existing)existing.orders.push(o);
  else groups.set(key,{supplierId:o.supplier_id,supplierName:o.supplier_name,category,orders:[o]});
 }

 const dispatchGroupId=randomUUID();
 const datePrefix=formatChinaTimestamp(dispatchedAt).slice(0,8);
 const created:CreatedDispatchBatch[]=[];

 for(const group of [...groups.values()].sort((left,right)=>left.supplierId.localeCompare(right.supplierId))){
  const batchId=randomUUID();
  const seq=Number((await c.query<{seq:string}>("SELECT nextval('supplier_dispatch_batch_seq')::text AS seq")).rows[0].seq);
  const batchNo=`XF-${datePrefix}-${String(seq).padStart(4,'0')}`;
  const purchaseNos=[...new Set(group.orders.map(o=>(o.purchase_no||o.display_no||'').trim()).filter(Boolean))];
  if(purchaseNos.length!==1)fail(409,'每份合同必须对应一个采购单号');
  const number=(await c.query(`INSERT INTO supplier_dispatch_days(supplier_id,business_day,last_number)
    SELECT $1,($2::timestamptz AT TIME ZONE 'Asia/Shanghai')::date,count(*)::int+1 FROM supplier_dispatch_batches
    WHERE supplier_id=$1 AND (dispatched_at AT TIME ZONE 'Asia/Shanghai')::date=($2::timestamptz AT TIME ZONE 'Asia/Shanghai')::date
    ON CONFLICT(supplier_id,business_day) DO UPDATE SET last_number=greatest(supplier_dispatch_days.last_number+1,excluded.last_number) RETURNING last_number`,
   [group.supplierId,dispatchedAt])).rows[0].last_number;
  const fileName=dispatchBatchFileName(group.supplierName,purchaseNos,dispatchedAt,number);
  const skus=[...new Set(group.orders.map(o=>String(o.execution?.sku??'').trim()).filter(Boolean))];
  let totalQty=new Decimal(0);
  let hasQty=false;
  for(const o of group.orders){
   if(o.effective_quantity!==null&&/^-?\d+(\.\d+)?$/.test(o.effective_quantity)){
    totalQty=totalQty.plus(o.effective_quantity);
    hasQty=true;
   }
  }

  let storagePath:string|null=null;
  let fileSize:number|null=null;
  let fileDigest:string|null=null;
  try{
   const buffer=await buildDispatchBatchWorkbook(config,group.supplierName,group.category,group.orders,dispatchedAt);
   const saved=await persistDispatchExcel(config,batchId,buffer);
   storagePath=saved.storagePath;
   fileSize=saved.fileSize;
   fileDigest=saved.fileDigest;
  }catch{
   // If template/disk temporarily fails, allow lazy regeneration on download.
  }

  await c.query(
   `INSERT INTO supplier_dispatch_batches(
     id,batch_no,dispatch_group_id,supplier_id,supplier_name,category,dispatched_at,actor_id,
     order_count,total_quantity,purchase_nos,skus,file_name,storage_path,file_size,file_digest
    ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
   [
    batchId,batchNo,dispatchGroupId,group.supplierId,group.supplierName,group.category,dispatchedAt.toISOString(),actorId,
    group.orders.length,hasQty?totalQty.toFixed(4):null,JSON.stringify(purchaseNos),JSON.stringify(skus),
    fileName,storagePath,fileSize,fileDigest
   ]
  );

  for(const o of group.orders){
   await c.query(
    'INSERT INTO supplier_dispatch_batch_orders(batch_id,order_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
    [batchId,o.id]
   );
  }

  created.push({
   id:batchId,
   batchNo,
   supplierId:group.supplierId,
   supplierName:group.supplierName,
   category:group.category,
   dispatchedAt:dispatchedAt.toISOString(),
   orderCount:group.orders.length,
   fileName
  });
 }

 return created;
}

function dispatchBatchVisibilityFilter(u:User){
 if(u.role==='supplier'){
  if(u.all_suppliers)return {clause:'TRUE',params:[] as unknown[]};
  return {clause:'b.supplier_id=$1',params:[u.supplier_id] as unknown[]};
 }
 if(u.role==='buyer')return {clause:'s.buyer_id=$1',params:[u.id] as unknown[]};
 if(u.role==='admin'||u.role==='superadmin')return {clause:'TRUE',params:[] as unknown[]};
 fail(403,'当前角色无权查看下发批次');
}

function resolveBatchFile(config:Config,storagePath:string){
 const root=path.resolve(config.attachmentDir);
 const target=path.resolve(root,storagePath);
 const rel=path.relative(root,target);
 if(!rel||rel.startsWith('..')||path.isAbsolute(rel))return null;
 return target;
}

export async function registerDispatchBatches(app:FastifyInstance,db:Database,config:Config){
 app.get('/api/dispatch-batches',async(req,reply)=>{
  const u=requireUser(req);
  const vis=dispatchBatchVisibilityFilter(u);
  const rawQuery=req.query as Record<string,unknown>;
  const query=parseListQuery(rawQuery,50,200);
  const params:unknown[]=[...vis.params];
  const conditions=[vis.clause];
  if(typeof rawQuery.order==='string'&&rawQuery.order){
   params.push(rawQuery.order);
   conditions.push(`EXISTS(SELECT 1 FROM supplier_dispatch_batch_orders link WHERE link.batch_id=b.id AND link.order_id=$${params.length})`);
  }

  if(query.q){
   params.push(`%${query.q}%`);
   const idx=params.length;
   conditions.push(`(b.batch_no ILIKE $${idx} OR b.supplier_name ILIKE $${idx} OR b.category ILIKE $${idx} OR b.file_name ILIKE $${idx} OR b.purchase_nos::text ILIKE $${idx} OR b.skus::text ILIKE $${idx} OR COALESCE(u.display_name,'') ILIKE $${idx})`);
  }
  const category=typeof rawQuery?.category==='string'?rawQuery.category.trim():'';
  if(category){
   params.push(category);
   conditions.push(`b.category=$${params.length}`);
  }
  const supplier=typeof rawQuery?.supplier==='string'?rawQuery.supplier.trim():'';
  if(supplier){
   params.push(supplier);
   conditions.push(`b.supplier_name=$${params.length}`);
  }
  const fileName=typeof rawQuery.fileName==='string'?rawQuery.fileName.trim():'';
  if(fileName){
   params.push(fileName);
   conditions.push(`strpos(lower(b.file_name),lower($${params.length}))>0`);
  }
  const dispatchedFrom=typeof rawQuery?.dispatchedFrom==='string'?rawQuery.dispatchedFrom.trim():'';
  const dispatchedTo=typeof rawQuery?.dispatchedTo==='string'?rawQuery.dispatchedTo.trim():'';
  if(dispatchedFrom&&!dateStringSchema.safeParse(dispatchedFrom).success)fail(400,'下发开始日期无效');
  if(dispatchedTo&&!dateStringSchema.safeParse(dispatchedTo).success)fail(400,'下发结束日期无效');
  if(dispatchedFrom&&dispatchedTo&&dispatchedFrom>dispatchedTo)fail(400,'下发开始日期不能晚于结束日期');
  if(dispatchedFrom){
   params.push(dispatchedFrom);
   conditions.push(`(b.dispatched_at AT TIME ZONE 'Asia/Shanghai')::date >= $${params.length}::date`);
  }
  if(dispatchedTo){
   params.push(dispatchedTo);
   conditions.push(`(b.dispatched_at AT TIME ZONE 'Asia/Shanghai')::date <= $${params.length}::date`);
  }

  const statusSql=`CASE WHEN EXISTS(SELECT 1 FROM supplier_dispatch_batch_orders link JOIN orders related ON related.id=link.order_id
    WHERE link.batch_id=b.id AND related.short_closed_at IS NULL AND related.effective_quantity>related.shipped_quantity) THEN '待发货' ELSE '已完结' END`;
  if(rawQuery.orderStatus){params.push(rawQuery.orderStatus);conditions.push(`(${statusSql})=$${params.length}`);}
  if(rawQuery.download==='已下载')conditions.push('b.first_download_at IS NOT NULL');
  if(rawQuery.download==='未下载')conditions.push('b.first_download_at IS NULL');
  const requestedSort=typeof rawQuery?.sort==='string'&&rawQuery.sort?rawQuery.sort:'dispatched_desc';
  const sorts:Record<string,string>={
   status_asc:`${statusSql} ASC,b.dispatched_at DESC,b.id`,status_desc:`${statusSql} DESC,b.dispatched_at DESC,b.id`,
   download_asc:'b.first_download_at ASC NULLS LAST,b.id',download_desc:'b.first_download_at DESC NULLS LAST,b.id',
   dispatched_desc:'b.dispatched_at DESC, b.id DESC',
   dispatched_asc:'b.dispatched_at ASC, b.id ASC',
   order_count_desc:'b.order_count DESC, b.dispatched_at DESC, b.id DESC',
   order_count_asc:'b.order_count ASC, b.dispatched_at DESC, b.id DESC'
  };
  if(!Object.hasOwn(sorts,requestedSort))fail(400,'订单排序方式无效');

  const where=conditions.join(' AND ');
  const limitIdx=params.length+1,offsetIdx=params.length+2;
  const [totalRes,rowsRes,metaRes]=await Promise.all([
   db.query<{n:number}>(
    `SELECT count(*)::int AS n FROM supplier_dispatch_batches b LEFT JOIN suppliers s ON s.id=b.supplier_id LEFT JOIN app_users u ON u.id=b.actor_id WHERE ${where}`,
    params
   ),
   db.query(
    `SELECT b.id,b.batch_no AS "batchNo",b.dispatch_group_id AS "dispatchGroupId",
      b.supplier_id AS "supplierId",b.supplier_name AS "supplierName",b.category,
      b.dispatched_at AS "dispatchedAt",b.order_count AS "orderCount",b.total_quantity AS "totalQuantity",
      b.first_download_at AS "downloadedAt",b.last_download_at AS "lastDownloadAt",${statusSql} AS "orderStatus",
      (SELECT count(*)::int FROM supplier_dispatch_batch_orders link JOIN orders related ON related.id=link.order_id WHERE link.batch_id=b.id AND related.execution->>'urgent'='true') AS "urgentCount",
      (SELECT sum(related.pending_ack_count)::int FROM supplier_dispatch_batch_orders link JOIN orders related ON related.id=link.order_id WHERE link.batch_id=b.id) AS "pendingChanges",
      b.purchase_nos AS "purchaseNos",b.skus,b.file_name AS "fileName",b.file_size AS "fileSize",
      COALESCE(u.display_name,'') AS "actorName",u.avatar_url AS "actorAvatarUrl"
     FROM supplier_dispatch_batches b
     LEFT JOIN suppliers s ON s.id=b.supplier_id
     LEFT JOIN app_users u ON u.id=b.actor_id
     WHERE ${where}
     ORDER BY ${sorts[requestedSort]}
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    [...params,query.limit,query.offset]
   ),
   db.query<{suppliers:string[];categories:string[]}>(
    `SELECT
      COALESCE(array_agg(DISTINCT b.supplier_name) FILTER (WHERE b.supplier_name<>''), ARRAY[]::text[]) AS suppliers,
      COALESCE(array_agg(DISTINCT b.category) FILTER (WHERE b.category<>''), ARRAY[]::text[]) AS categories
     FROM supplier_dispatch_batches b
     LEFT JOIN suppliers s ON s.id=b.supplier_id
     WHERE ${vis.clause}`,
    vis.params
   )
  ]);

  const total=totalRes.rows[0]?.n??0;
  reply.header('X-Total-Count',String(total));
  const names=await downloadNames(db,rowsRes.rows);
  const items=rowsRes.rows.map(r=>({
   ...r,
   fileName:names.get(r.id)??r.fileName,
   purchaseNos:Array.isArray(r.purchaseNos)?r.purchaseNos:[],
   skus:Array.isArray(r.skus)?r.skus:[],
   downloadUrl:`/api/dispatch-batches/${encodeURIComponent(r.id)}/download`
  }));
  const filterOptions={
   suppliers:(metaRes.rows[0]?.suppliers??[]).sort((a,b)=>a.localeCompare(b,'zh-CN')),
   categories:metaRes.rows[0]?.categories??[]
  };
  return query.paged
   ?{items,total,page:query.page,pageSize:query.limit,filterOptions}
   :{items,total,filterOptions};
 });

 app.get<{Params:{id:string}}>('/api/dispatch-batches/:id',async req=>{
  const u=requireUser(req);
  const vis=dispatchBatchVisibilityFilter(u);
  const idIdx=vis.params.length+1;
  const batch=(await db.query(
   `SELECT b.id,b.batch_no AS "batchNo",b.dispatch_group_id AS "dispatchGroupId",
     b.supplier_id AS "supplierId",b.supplier_name AS "supplierName",b.category,
     b.dispatched_at AS "dispatchedAt",b.order_count AS "orderCount",b.total_quantity AS "totalQuantity",
     b.purchase_nos AS "purchaseNos",b.skus,b.file_name AS "fileName",b.file_size AS "fileSize",
     COALESCE(u.display_name,'') AS "actorName",u.avatar_url AS "actorAvatarUrl"
    FROM supplier_dispatch_batches b
    LEFT JOIN suppliers s ON s.id=b.supplier_id
    LEFT JOIN app_users u ON u.id=b.actor_id
    WHERE (${vis.clause}) AND b.id=$${idIdx}`,
   [...vis.params,req.params.id]
  )).rows[0];
  if(!batch)fail(404,'下发批次不存在或无权查看');
  const orderRows=(await db.query(
   `SELECT o.*,s.name AS supplier_name,s.buyer_id,s.lead_days AS supplier_lead_days,
     bu.display_name AS buyer_name,bu.avatar_url AS buyer_avatar_url
    FROM supplier_dispatch_batch_orders dbo
    JOIN orders o ON o.id=dbo.order_id
    LEFT JOIN suppliers s ON s.id=o.supplier_id
    LEFT JOIN app_users bu ON bu.id=s.buyer_id
    WHERE dbo.batch_id=$1
    ORDER BY COALESCE(o.purchase_no,o.display_no), COALESCE(o.execution->>'sku',''), o.id`,
   [batch.id]
  )).rows;
  return {
   ...batch,
   fileName:(await downloadNames(db,[batch])).get(batch.id)??batch.fileName,
   purchaseNos:Array.isArray(batch.purchaseNos)?batch.purchaseNos:[],
   skus:Array.isArray(batch.skus)?batch.skus:[],
   downloadUrl:`/api/dispatch-batches/${encodeURIComponent(batch.id)}/download`,
   orders:orderRows.map(o=>orderDto(o,u,{includeSource:false}))
  };
 });

 app.get<{Params:{id:string}}>('/api/dispatch-batches/:id/download',async(req,reply)=>{
  const u=requireUser(req);
  const vis=dispatchBatchVisibilityFilter(u);
  const idIdx=vis.params.length+1;
  const batch=(await db.query(
   `SELECT b.id,b.supplier_id,b.supplier_name,b.category,b.dispatched_at,b.file_name,b.storage_path,b.file_size,b.file_digest,
     b.batch_no AS "batchNo",b.supplier_id AS "supplierId",b.supplier_name AS "supplierName",b.purchase_nos AS "purchaseNos",b.dispatched_at AS "dispatchedAt",b.file_name AS "fileName"
    FROM supplier_dispatch_batches b
    LEFT JOIN suppliers s ON s.id=b.supplier_id
    WHERE (${vis.clause}) AND b.id=$${idIdx}`,
   [...vis.params,req.params.id]
  )).rows[0];
  if(!batch)fail(404,'下发批次附件不存在或无权下载');

  let buffer:Buffer|null=null;
  if(batch.storage_path){
   const fullPath=resolveBatchFile(config,batch.storage_path);
   if(fullPath){
    try{
     const data=await readFile(fullPath);
     if(data.length&&(!batch.file_digest||createHash('sha256').update(data).digest('hex')===batch.file_digest)){
      buffer=data;
     }
    }catch{
     buffer=null;
    }
   }
  }

  if(!buffer){
   const orderIds=(await db.query<{order_id:string}>('SELECT order_id FROM supplier_dispatch_batch_orders WHERE batch_id=$1 ORDER BY order_id',[batch.id])).rows.map(r=>r.order_id);
   if(!orderIds.length)fail(404,'该下发批次暂无关联订单，无法生成附件');
   const orders=await loadOrdersForDispatch(db,orderIds);
   const cat=resolveDispatchCategory(batch.category,'',batch.supplier_name);
   buffer=await buildDispatchBatchWorkbook(config,batch.supplier_name,cat,orders,new Date(batch.dispatched_at));
   try{
    const saved=await persistDispatchExcel(config,batch.id,buffer);
    await db.query('UPDATE supplier_dispatch_batches SET storage_path=$2,file_size=$3,file_digest=$4 WHERE id=$1',[batch.id,saved.storagePath,saved.fileSize,saved.fileDigest]);
   }catch{
    // Still serve generated buffer even if disk cache fails.
   }
  }

  if(req.method==='GET'&&u.role==='supplier')await db.transaction(client=>recordDownload(client,req,batch.id));
  const fileName=(await downloadNames(db,[batch])).get(batch.id)??batch.fileName;
  reply
   .header('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
   .header('Content-Disposition',`attachment; filename="dispatch-batch.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`)
   .header('Cache-Control','private, no-store')
   .header('X-Content-Type-Options','nosniff');
  return reply.send(buffer);
 });
}
