import path from 'node:path';
import {readFile} from 'node:fs/promises';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import Decimal from 'decimal.js';
import {isValidDateString} from '../shared/contracts.js';
import {
 ORDER_IMPORT_BYTES,
 ORDER_IMPORT_FIELDS,
 ORDER_IMPORT_FIRST_DATA_ROW,
 ORDER_IMPORT_HEADER_ROW,
 ORDER_IMPORT_LIMIT,
 ORDER_IMPORT_MAX_IMAGE_BYTES,
 ORDER_IMPORT_SHEET,
 ORDER_IMPORT_SOURCE_HEADERS,
 type OrderImportImage,
 type OrderImportImageContentType,
 type OrderImportImageCrop,
 type OrderImportRow,
 type OrderImportRowImages
} from '../shared/order-import.js';
import {ORDER_TYPES} from '../shared/order-fields.js';
import {fail} from './auth.js';

const MAX_WORKBOOK_NON_MEDIA_CONTENT=8*1024*1024;
const MAX_WORKBOOK_TOTAL_CONTENT=64*1024*1024;
const MAX_WORKBOOK_ENTRIES=500;

type RawSheetImage={
 mediaPath:string;
 crop?:OrderImportImageCrop;
};

type SheetImageIndex={
 drawingImages:Map<string,RawSheetImage[]>;
 cellImageCatalog:Map<string,RawSheetImage>;
 dispimgCells:Map<string,string>;
 richCells:Map<string,RawSheetImage>;
};

function decodeXmlEntities(text:string):string{
 return text
  .replace(/&quot;/g,'"')
  .replace(/&apos;/g,"'")
  .replace(/&lt;/g,'<')
  .replace(/&gt;/g,'>')
  .replace(/&amp;/g,'&');
}

function xmlAttr(attrs:string,name:string):string|undefined{
 const match=new RegExp(`(?:^|\\s)(?:[\\w-]+:)?${name}="([^"]*)"`).exec(attrs);
 return match?decodeXmlEntities(match[1]!):undefined;
}

function xmlTagText(xml:string,name:string):string|undefined{
 const match=new RegExp(`<(?:(?:[\\w-]+):)?${name}\\b[^>]*>\\s*([^<]+)\\s*</(?:(?:[\\w-]+):)?${name}>`).exec(xml);
 return match?decodeXmlEntities(match[1]!.trim()):undefined;
}

function parseCellRef(ref:string|undefined):{row:number;col:number}|null{
 if(!ref)return null;
 const match=/^([A-Z]+)(\d+)$/i.exec(ref.trim());
 if(!match)return null;
 const col=[...match[1]!.toUpperCase()].reduce((acc,ch)=>acc*26+(ch.charCodeAt(0)-64),0)-1;
 const row=Number(match[2])-1;
 if(col<0||!Number.isSafeInteger(row)||row<0)return null;
 return {row,col};
}

function extractDispimgId(value:string):string|undefined{
 return /DISPIMG\s*\(\s*"([^"]+)"/i.exec(value)?.[1];
}

function extractDispimgIdFromCellValue(value:unknown):string|undefined{
 if(typeof value==='string')return extractDispimgId(value);
 if(value&&typeof value==='object'){
  const formula=(value as {formula?:unknown}).formula;
  if(typeof formula==='string'){
   const id=extractDispimgId(formula);
   if(id)return id;
  }
  const result=(value as {result?:unknown}).result;
  if(typeof result==='string'){
   const id=extractDispimgId(result);
   if(id)return id;
  }
 }
 return undefined;
}

function resolveZipTarget(baseFile:string,target:string):string|null{
 const cleaned=target.replace(/\\/g,'/').trim();
 if(!cleaned)return null;
 const resolved=cleaned.startsWith('/')
  ?path.posix.normalize(cleaned.slice(1))
  :path.posix.normalize(path.posix.join(path.posix.dirname(baseFile),cleaned));
 if(!resolved||resolved.startsWith('..')||resolved.startsWith('/'))return null;
 return resolved;
}

function parseRelationships(xml:string,ownerFile:string):Map<string,string>{
 const rels=new Map<string,string>();
 for(const match of xml.matchAll(/<Relationship\b([^>]*)\/?\s*>/g)){
  const id=xmlAttr(match[1]??'','Id');
  const target=xmlAttr(match[1]??'','Target');
  if(!id||!target)continue;
  const resolved=resolveZipTarget(ownerFile,target);
  if(resolved)rels.set(id,resolved);
 }
 return rels;
}

function relsPathFor(partPath:string):string{
 const dir=path.posix.dirname(partPath);
 const base=path.posix.basename(partPath);
 return dir==='.'?`_rels/${base}.rels`:`${dir}/_rels/${base}.rels`;
}

function isHiddenDrawingPicture(anchor:string):boolean{
 const nvPr=/<(?:\w+:)?cNvPr\b([^>]*)\/?\s*>/.exec(anchor)?.[1];
 const hidden=nvPr?xmlAttr(nvPr,'hidden'):undefined;
 return hidden==='1'||hidden==='true';
}

function parseSrcRectCrop(xml:string):OrderImportImageCrop|undefined{
 const attrs=/<(?:\w+:)?srcRect\b([^>]*)\/?\s*>/.exec(xml)?.[1];
 if(attrs==null)return undefined;
 const read=(key:'l'|'t'|'r'|'b')=>{
  const raw=xmlAttr(attrs,key);
  return raw==null||raw===''?0:Number(raw);
 };
 const l=read('l'),t=read('t'),r=read('r'),b=read('b');
 const values=[l,t,r,b];
 if(values.every(v=>v===0))return undefined;
 if(values.some(v=>!Number.isFinite(v)||v<-100000||v>100000)||l+r>=100000||t+b>=100000||l+r<-100000||t+b<-100000)return undefined;
 return {l,t,r,b};
}

export function detectImageContentType(bytes:Buffer):OrderImportImageContentType|null{
 if(bytes.length>=8&&bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47&&bytes[4]===0x0d&&bytes[5]===0x0a&&bytes[6]===0x1a&&bytes[7]===0x0a){
  return 'image/png';
 }
 if(bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff){
  return 'image/jpeg';
 }
 if(bytes.length>=12&&bytes.subarray(0,4).toString('ascii')==='RIFF'&&bytes.subarray(8,12).toString('ascii')==='WEBP'){
  return 'image/webp';
 }
 return null;
}

async function resolveOrderSheetPath(zip:JSZip,sheetName:string):Promise<string|null>{
 const workbookFile=zip.file('xl/workbook.xml');
 const workbookRelsFile=zip.file('xl/_rels/workbook.xml.rels');
 if(workbookFile&&workbookRelsFile){
  const workbookXml=await workbookFile.async('string');
  const rels=parseRelationships(await workbookRelsFile.async('string'),'xl/workbook.xml');
  for(const match of workbookXml.matchAll(/<(?:\w+:)?sheet\b([^>]*)\/?\s*>/g)){
   const attrs=match[1]??'';
   if(xmlAttr(attrs,'name')!==sheetName)continue;
   const rid=xmlAttr(attrs,'id');
   const target=rid?rels.get(rid):undefined;
   if(target&&zip.file(target))return target;
  }
 }
 return null;
}

async function extractDrawingImages(zip:JSZip,sheetPath:string,sheetXml:string):Promise<Map<string,RawSheetImage[]>>{
 const drawingImages=new Map<string,RawSheetImage[]>();
 const sheetRelsFile=zip.file(relsPathFor(sheetPath));
 if(!sheetRelsFile)return drawingImages;
 const sheetRels=parseRelationships(await sheetRelsFile.async('string'),sheetPath);
 const drawingPaths:string[]=[];
 for(const match of sheetXml.matchAll(/<(?:\w+:)?drawing\b([^>]*)\/?\s*>/g)){
  const rid=xmlAttr(match[1]??'','id');
  const target=rid?sheetRels.get(rid):undefined;
  if(target&&!drawingPaths.includes(target))drawingPaths.push(target);
 }
 for(const drawingPath of drawingPaths){
  const drawingFile=zip.file(drawingPath);
  const drawingRelsFile=zip.file(relsPathFor(drawingPath));
  if(!drawingFile||!drawingRelsFile)continue;
  const drawingXml=await drawingFile.async('string');
  const rels=parseRelationships(await drawingRelsFile.async('string'),drawingPath);
  const anchors=drawingXml.matchAll(/<(?:\w+:)?(?:twoCellAnchor|oneCellAnchor)\b[^>]*>([\s\S]*?)<\/(?:\w+:)?(?:twoCellAnchor|oneCellAnchor)>/g);
  for(const match of anchors){
   const anchor=match[1]??'';
   if(isHiddenDrawingPicture(anchor))continue;
   const from=/<(?:\w+:)?from\b[^>]*>([\s\S]*?)<\/(?:\w+:)?from>/.exec(anchor)?.[1];
   const blip=/<(?:\w+:)?blip\b([^>]*)\/?\s*>/.exec(anchor)?.[1];
   const colText=from?xmlTagText(from,'col'):undefined;
   const rowText=from?xmlTagText(from,'row'):undefined;
   const col=colText!==undefined?Number(colText):NaN;
   const row=rowText!==undefined?Number(rowText):NaN;
   const rid=blip?xmlAttr(blip,'embed'):undefined;
   const mediaPath=rid?rels.get(rid):undefined;
   if(!Number.isSafeInteger(col)||col<0||!Number.isSafeInteger(row)||row<0||!mediaPath)continue;
   const key=`${row}:${col}`;
   const list=drawingImages.get(key)??[];
   list.push({mediaPath,crop:parseSrcRectCrop(anchor)});
   drawingImages.set(key,list);
  }
 }
 return drawingImages;
}

async function extractWpsCellImages(zip:JSZip,sheetXml:string):Promise<{cellImageCatalog:Map<string,RawSheetImage>;dispimgCells:Map<string,string>}>{
 const cellImageCatalog=new Map<string,RawSheetImage>();
 const dispimgCells=new Map<string,string>();
 const cellImagesFile=zip.file('xl/cellimages.xml');
 const cellImagesRelsFile=zip.file('xl/_rels/cellimages.xml.rels');
 if(cellImagesFile&&cellImagesRelsFile){
  const rels=parseRelationships(await cellImagesRelsFile.async('string'),'xl/cellimages.xml');
  const xml=await cellImagesFile.async('string');
  for(const match of xml.matchAll(/<(?:[\w-]+:)?cellImage\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?cellImage>/g)){
   const block=match[1]??'';
   const cNvPr=/<(?:[\w-]+:)?cNvPr\b([^>]*)\/?\s*>/.exec(block)?.[1];
   const imageId=cNvPr?xmlAttr(cNvPr,'name'):undefined;
   const blip=/<(?:[\w-]+:)?blip\b([^>]*)\/?\s*>/.exec(block)?.[1];
   const rid=blip?xmlAttr(blip,'embed'):undefined;
   const mediaPath=rid?rels.get(rid):undefined;
   if(!imageId||!mediaPath)continue;
   cellImageCatalog.set(imageId,{mediaPath,crop:parseSrcRectCrop(block)});
  }
 }
 for(const match of sheetXml.matchAll(/<(?:\w+:)?c\b([^>]*?)(?<!\/)>([\s\S]*?)<\/(?:\w+:)?c>/g)){
  const addr=parseCellRef(xmlAttr(match[1]??'','r'));
  if(!addr)continue;
  const inner=match[2]??'';
  const imageId=extractDispimgId(xmlTagText(inner,'f')??'')??extractDispimgId(xmlTagText(inner,'v')??'');
  if(imageId)dispimgCells.set(`${addr.row}:${addr.col}`,imageId);
 }
 return {cellImageCatalog,dispimgCells};
}

async function extractRichDataCellImages(zip:JSZip,sheetXml:string):Promise<Map<string,RawSheetImage>>{
 const richCells=new Map<string,RawSheetImage>();
 const metadataFile=zip.file('xl/metadata.xml');
 const richValueFile=zip.file('xl/richData/rdrichvalue.xml');
 const richRelFile=zip.file('xl/richData/richValueRel.xml');
 const richRelRelsFile=zip.file('xl/richData/_rels/richValueRel.xml.rels');
 if(!metadataFile||!richValueFile||!richRelFile||!richRelRelsFile)return richCells;

 const relMap=parseRelationships(await richRelRelsFile.async('string'),'xl/richData/richValueRel.xml');
 const richRelXml=await richRelFile.async('string');
 const relMediaPaths:Array<string|null>=[];
 for(const match of richRelXml.matchAll(/<(?:\w+:)?rel\b([^>]*)\/?\s*>/g)){
  const rid=xmlAttr(match[1]??'','id');
  relMediaPaths.push(rid?relMap.get(rid)??null:null);
 }

 const structureImageKeyIndex=new Map<number,number>();
 const structureFile=zip.file('xl/richData/rdrichvaluestructure.xml');
 if(structureFile){
  const structureXml=await structureFile.async('string');
  let structIdx=0;
  for(const match of structureXml.matchAll(/<(?:\w+:)?s\b[^>]*>([\s\S]*?)<\/(?:\w+:)?s>/g)){
   const block=match[1]??'';
   let keyIdx=0;
   for(const kMatch of block.matchAll(/<(?:\w+:)?k\b([^>]*)\/?\s*>/g)){
    if(xmlAttr(kMatch[1]??'','n')==='_rvRel:LocalImageIdentifier'){
     structureImageKeyIndex.set(structIdx,keyIdx);
     break;
    }
    keyIdx++;
   }
   structIdx++;
  }
 }

 const richValueMedia:Array<string|null>=[];
 const richValueXml=await richValueFile.async('string');
 for(const match of richValueXml.matchAll(/<(?:\w+:)?rv\b([^>]*?)(?<!\/)>([\s\S]*?)<\/(?:\w+:)?rv>/g)){
  const structIdx=Number(xmlAttr(match[1]??'','s')??'0');
  const targetKeyIdx=structureImageKeyIndex.get(structIdx)??0;
  const values=[...(match[2]??'').matchAll(/<(?:\w+:)?v\b[^>]*>([^<]*)<\/(?:\w+:)?v>/g)].map(m=>m[1]?.trim()??'');
  const relIdx=Number(values[targetKeyIdx]);
  richValueMedia.push(Number.isSafeInteger(relIdx)&&relIdx>=0?relMediaPaths[relIdx]??null:null);
 }

 const vmToMedia=new Map<number,string>();
 const metadataXml=await metadataFile.async('string');
 const valueMetaBlock=/<(?:\w+:)?valueMetadata\b[^>]*>([\s\S]*?)<\/(?:\w+:)?valueMetadata>/.exec(metadataXml)?.[1];
 if(valueMetaBlock){
  let vmIndex=1;
  for(const match of valueMetaBlock.matchAll(/<(?:\w+:)?bk\b[^>]*>([\s\S]*?)<\/(?:\w+:)?bk>/g)){
   const rc=/<(?:\w+:)?rc\b([^>]*)\/?\s*>/.exec(match[1]??'')?.[1];
   const rvIdx=rc?Number(xmlAttr(rc,'v')):NaN;
   const mediaPath=Number.isSafeInteger(rvIdx)&&rvIdx>=0?richValueMedia[rvIdx]??null:null;
   if(mediaPath)vmToMedia.set(vmIndex,mediaPath);
   vmIndex++;
  }
 }
 if(!vmToMedia.size)return richCells;

 for(const match of sheetXml.matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>[\s\S]*?<\/(?:\w+:)?c>)/g)){
  const attrs=match[1]??'';
  const vm=Number(xmlAttr(attrs,'vm'));
  if(!Number.isSafeInteger(vm)||vm<1)continue;
  const mediaPath=vmToMedia.get(vm);
  const addr=parseCellRef(xmlAttr(attrs,'r'));
  if(addr&&mediaPath)richCells.set(`${addr.row}:${addr.col}`,{mediaPath});
 }
 return richCells;
}

async function extractSheetImageIndex(zip:JSZip,sheetName:string):Promise<SheetImageIndex>{
 const sheetPath=await resolveOrderSheetPath(zip,sheetName);
 if(!sheetPath)return {drawingImages:new Map(),cellImageCatalog:new Map(),dispimgCells:new Map(),richCells:new Map()};
 const sheetFile=zip.file(sheetPath);
 if(!sheetFile)return {drawingImages:new Map(),cellImageCatalog:new Map(),dispimgCells:new Map(),richCells:new Map()};
 const sheetXml=await sheetFile.async('string');
 const [drawingImages,wps,richCells]=await Promise.all([
  extractDrawingImages(zip,sheetPath,sheetXml),
  extractWpsCellImages(zip,sheetXml),
  extractRichDataCellImages(zip,sheetXml),
 ]);
 return {drawingImages,cellImageCatalog:wps.cellImageCatalog,dispimgCells:wps.dispimgCells,richCells};
}

async function decodeMediaImage(zip:JSZip,raw:RawSheetImage,row:number,label:string):Promise<{image?:OrderImportImage;error?:string}>{
 const file=zip.file(raw.mediaPath);
 if(!file)return {error:`${label}读取失败，请重新插入图片后上传`};
 const bytes=await file.async('nodebuffer');
 if(!bytes.length)return {error:`${label}内容为空，请重新插入图片后上传`};
 if(bytes.length>ORDER_IMPORT_MAX_IMAGE_BYTES)return {error:`${label}大小须在 5MB 以内`};
 const contentType=detectImageContentType(bytes);
 if(!contentType)return {error:`${label}仅支持 JPG、PNG、WEBP 格式`};
 const ext=contentType==='image/png'?'png':contentType==='image/webp'?'webp':'jpg';
 const image:OrderImportImage={
  fileName:`第${row}行-${label}.${ext}`,
  contentType,
  dataBase64:bytes.toString('base64'),
  ...(raw.crop?{crop:raw.crop}:{}),
 };
 return {image};
}

function readUnexpectedImageCellText(value:unknown):string{
 if(value==null)return '';
 if(typeof value==='string')return value.trim();
 if(typeof value==='number'||typeof value==='boolean')return String(value);
 if(value instanceof Date)return Number.isNaN(value.getTime())?'':value.toISOString().slice(0,10);
 if(typeof value==='object'){
  if('richText' in value&&Array.isArray((value as {richText?:unknown}).richText)){
   return (value as {richText:Array<{text?:unknown}>}).richText.map(part=>String(part.text??'')).join('').trim();
  }
  if('text' in value&&typeof (value as {text?:unknown}).text==='string')return (value as {text:string}).text.trim();
  if('hyperlink' in value&&typeof (value as {hyperlink?:unknown}).hyperlink==='string')return (value as {hyperlink:string}).hyperlink.trim();
  if('formula' in value&&typeof (value as {formula?:unknown}).formula==='string')return (value as {formula:string}).formula.trim();
  if('error' in value)return String((value as {error?:unknown}).error??'').trim();
 }
 return '无效内容';
}

export async function openCheckedWorkbook(encoded:string){
 const bytes=Buffer.from(encoded,'base64');
 if(!bytes.length||bytes.length>ORDER_IMPORT_BYTES||bytes.toString('base64')!==encoded)fail(400,'请选择 30 MB 以内的 .xlsx 文件');
 const workbook=new ExcelJS.Workbook();
 let zip:JSZip;
 try{
  zip=await JSZip.loadAsync(bytes);
  const files=Object.values(zip.files).filter(entry=>!entry.dir);
  if(files.length>MAX_WORKBOOK_ENTRIES)throw new Error();
  let totalContentSize=0;
  let nonMediaContentSize=0;
  for(const file of files){
   if(file.unsafeOriginalName!==file.name)throw new Error();
   const isMedia=/^xl\/media\//i.test(file.name);
   await new Promise<void>((resolve,reject)=>{
    const stream=file.nodeStream();
    stream.on('data',(chunk:Buffer)=>{
     totalContentSize+=chunk.length;
     if(!isMedia)nonMediaContentSize+=chunk.length;
     if(totalContentSize>MAX_WORKBOOK_TOTAL_CONTENT||nonMediaContentSize>MAX_WORKBOOK_NON_MEDIA_CONTENT){
      stream.pause();reject(new Error());
     }
    }).on('error',reject).on('end',resolve);
   });
  }
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
 }catch{fail(400,'无法打开此 Excel 文件，或工作簿内容过多，请重新下载模板并只保留订单资料');}

 return {workbook,zip,bytes};
}

export async function readOrderImportWorkbook(encoded:string):Promise<{supplierName:string;rows:OrderImportRow[]}>{
 const {workbook,zip,bytes}=await openCheckedWorkbook(encoded);
 const sheets=workbook.worksheets.filter(candidate=>
  ORDER_IMPORT_SOURCE_HEADERS.every((label,index)=>candidate.getCell(ORDER_IMPORT_HEADER_ROW,index+1).value===label)
  &&candidate.getRow(ORDER_IMPORT_HEADER_ROW).actualCellCount===ORDER_IMPORT_SOURCE_HEADERS.length
 );
 if(sheets.length!==1)fail(400,sheets.length?'请每次上传一张供应商合同工作表':'合同表格格式不一致，请保留第 3 行原始字段标题，并使用本系统下载的 Excel 模板');
 const sheet=sheets[0]!;
 const sourceColumn=(label:typeof ORDER_IMPORT_SOURCE_HEADERS[number])=>ORDER_IMPORT_SOURCE_HEADERS.indexOf(label);
 const imageColumn=sourceColumn('图片');
 const normalizedIndex=new Map(ORDER_IMPORT_FIELDS.map(([key],index)=>[key,index]));
 const metadata=String(sheet.getCell(2,1).text??'');
 const supplierName=/^\s*供应商[ \t]*[:：]([^\r\n]*)/m.exec(metadata)?.[1]?.trim()??'';
 if(!supplierName)fail(400,'Excel 第 2 行缺少供应商名称，请按模板填写「供应商」');
 const dueDateText=/^\s*最晚交期[ \t]*[:：]([^\r\n]*)/m.exec(metadata)?.[1]?.trim()??'';
 const dueDateMatch=/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})$/.exec(dueDateText);
 const dueDate=dueDateMatch?`${dueDateMatch[1]}-${dueDateMatch[2]!.padStart(2,'0')}-${dueDateMatch[3]!.padStart(2,'0')}`:'';
 if(dueDateText&&!isValidDateString(dueDate))fail(400,'Excel 第 2 行「最晚交期」日期无效，请按年/月/日填写');
 const mapSourceRow=(row:number):string[]=>{
  const values=Array.from({length:ORDER_IMPORT_FIELDS.length},()=> '');
  const set=(field:typeof ORDER_IMPORT_FIELDS[number][0],label:typeof ORDER_IMPORT_SOURCE_HEADERS[number])=>{
   const cell=sheet.getCell(row,sourceColumn(label)+1);
   const value=cell.value;
   if(field==='number'||field==='sku'){
    if(value!==null&&typeof value!=='string'&&typeof value!=='number')fail(400,`第 ${row} 行「${label}」请填写文本`);
    if(typeof value==='number'&&(!Number.isSafeInteger(value)||Math.abs(value)>=1e15))fail(400,`第 ${row} 行「${label}」请保存为文本，避免丢失数字`);
    if(typeof value==='number'&&/^0+$/.test(cell.numFmt??'')){
     values[normalizedIndex.get(field)!]=String(value).padStart(cell.numFmt.length,'0');
     return;
    }
   }
   values[normalizedIndex.get(field)!]=value&&typeof value==='object'&&'formula' in value
    ?String(value.result??'').trim()
    :cell.text.trim();
  };
  set('number','采购单号');set('sku','SKU');set('quantity','数量');
  set('laborFee','工费');set('silverPrice','银价');set('stoneWeight','石头重量');
  set('singleSilverWeight','单个银重');set('sampleFee','样品费');set('versionFee','版费');set('orderType','类型');
  set('follower','跟单');set('notes','供应商备注汇总');
  const weightIndex=normalizedIndex.get('singleSilverWeight')!;
  const totalWeight=sheet.getCell(row,sourceColumn('总银重')+1).text.trim();
  const quantity=values[normalizedIndex.get('quantity')!]!;
  if(!values[weightIndex]&&/^\d+(?:\.\d+)?$/.test(totalWeight)&&/^\d+(?:\.\d+)?$/.test(quantity)&&new Decimal(quantity).gt(0)){
   values[weightIndex]=new Decimal(totalWeight).div(quantity).toDecimalPlaces(4).toString();
  }
  const specification=sheet.getRow(row).getCell(sourceColumn('规格')+1).text.trim();
  const materialMatch=/(?:材质|材料)\s*[:：]\s*([^\r\n]+)/i.exec(specification);
  const material=materialMatch?.[1]?.trim()??'';
  const category=/^(?:\d{1,2}K金?|黄金|足金|铂金)$/i.test(material)?'金货'
   :/^(?:S?\d{3}银?|足银|纯银|银)$/i.test(material)?'银'
   :/^(?:不锈钢|不锈刚|铜|黄铜|钛钢)$/i.test(material)?'非银':'';
  const materialIndex=normalizedIndex.get('material');
  const categoryIndex=normalizedIndex.get('category');
  const requirementsIndex=normalizedIndex.get('requirements');
  const dueDateIndex=normalizedIndex.get('dueDate');
  if(materialIndex!==undefined)values[materialIndex]=material;
  if(categoryIndex!==undefined)values[categoryIndex]=category;
  if(requirementsIndex!==undefined)values[requirementsIndex]=specification;
  if(dueDateIndex!==undefined&&values.some(Boolean))values[dueDateIndex]=dueDate;
  return values;
 };

 const imageIndex=await extractSheetImageIndex(zip,sheet.name);

 const validateAnchoredPosition=(key:string)=>{
  const [row0,col0]=key.split(':').map(Number);
  if(!Number.isSafeInteger(row0)||!Number.isSafeInteger(col0))return;
  if(row0<ORDER_IMPORT_FIRST_DATA_ROW-1)fail(400,'请仅在数据行的「图片」列放入产品图片');
  if(col0!==imageColumn){
   const field=ORDER_IMPORT_SOURCE_HEADERS[col0];
   if(field)fail(400,`第 ${row0+1} 行「${field}」列不支持图片，请仅将图片放入「图片」列`);
   fail(400,`第 ${row0+1} 行包含模板以外的图片列，请仅将图片放入「图片」列`);
  }
 };
 for(const key of imageIndex.drawingImages.keys())validateAnchoredPosition(key);
 for(const key of imageIndex.dispimgCells.keys())validateAnchoredPosition(key);
 for(const key of imageIndex.richCells.keys())validateAnchoredPosition(key);

 const rowNumbers=new Set<number>();
 sheet.eachRow((_entry,row)=>{if(row>=ORDER_IMPORT_FIRST_DATA_ROW)rowNumbers.add(row);});
 for(const key of [...imageIndex.drawingImages.keys(),...imageIndex.dispimgCells.keys(),...imageIndex.richCells.keys()]){
  const [row0]=key.split(':').map(Number);
  if(Number.isSafeInteger(row0)&&row0>=ORDER_IMPORT_FIRST_DATA_ROW-1)rowNumbers.add(row0+1);
 }

 const rows:OrderImportRow[]=[];
 for(const row of [...rowNumbers].sort((a,b)=>a-b)){
  const entry=sheet.getRow(row);
  const sequenceText=entry.getCell(sourceColumn('序号')+1).text.trim();
  if(/^合计\s*[:：]?$/.test(sequenceText))continue;
  const imageKey=`${row-1}:${imageColumn}`;
  const hasRowImage=imageIndex.drawingImages.has(imageKey)||imageIndex.dispimgCells.has(imageKey)||imageIndex.richCells.has(imageKey);
  if(!entry.hasValues&&!hasRowImage)continue;
  entry.eachCell((cell,column)=>{
   if(column>ORDER_IMPORT_SOURCE_HEADERS.length&&cell.text.trim())fail(400,`第 ${row} 行包含模板以外的列`);
  });
  const cells=mapSourceRow(row);
  const rowImages:OrderImportRowImages={};
  const imageErrors:string[]=[];
  const imageValue=entry.getCell(imageColumn+1).value;
  const wpsId=imageIndex.dispimgCells.get(imageKey)??extractDispimgIdFromCellValue(imageValue);
  const richImage=imageIndex.richCells.get(imageKey);
  const drawings=imageIndex.drawingImages.get(imageKey)??[];
  const matchCount=Number(Boolean(wpsId))+Number(Boolean(richImage))+drawings.length;
  if(matchCount>1){
   imageErrors.push('产品图片每行仅支持 1 张图片，请移除多余图片');
  }else if(matchCount===1){
   const raw=wpsId?imageIndex.cellImageCatalog.get(wpsId):richImage??drawings[0];
   const decoded=raw?await decodeMediaImage(zip,raw,row,'产品图片'):{error:'产品图片读取失败，请重新插入图片后上传'};
   if(decoded.error)imageErrors.push(decoded.error);
   if(decoded.image)rowImages.productImage=decoded.image;
  }else if(readUnexpectedImageCellText(imageValue)){
   imageErrors.push('「图片」列请插入图片，不能填写文字或路径');
  }

  const hasImages=Boolean(rowImages.productImage);
  if(cells.some(value=>value.trim())||hasImages||imageErrors.length){
   rows.push({
    row,
    cells,
    ...(hasImages?{images:rowImages}:{}),
    ...(imageErrors.length?{imageErrors}:{}),
   });
  }
  if(rows.length>ORDER_IMPORT_LIMIT)fail(400,`每个文件最多新增 ${ORDER_IMPORT_LIMIT} 笔订单`);
 }
 if(!rows.length)fail(400,'文件里没有可新增的订单，请从模板第 4 行开始填写');
 return {supplierName,rows};
}

export async function orderImportTemplate(){
 const reference=new ExcelJS.Workbook();
 await reference.xlsx.load(Uint8Array.from(await readFile(new URL('./assets/发单模板.xlsx',import.meta.url))).buffer);
 const original=reference.worksheets[0]!;
 const workbook=new ExcelJS.Workbook();
 const sheet=workbook.addWorksheet(ORDER_IMPORT_SHEET,{views:[{state:'frozen',ySplit:3}],pageSetup:original.pageSetup});
 sheet.columns=original.columns.map(column=>({width:column.width}));
 for(let row=1;row<=5;row++){
  sheet.getRow(row).height=original.getRow(row).height;
  for(let col=1;col<=ORDER_IMPORT_SOURCE_HEADERS.length;col++)sheet.getCell(row,col).style=structuredClone(original.getCell(row,col).style);
 }
 sheet.mergeCells('A1:Q1');
 sheet.getCell('A1').value=original.getCell('A1').text;
 sheet.mergeCells('A2:Q2');
 sheet.getCell('A2').value='下单时间：\n最晚交期：\n供应商：';
 ORDER_IMPORT_SOURCE_HEADERS.forEach((header,index)=>{
  const cell=sheet.getCell(ORDER_IMPORT_HEADER_ROW,index+1);
  cell.value=header;
  if(['采购单号','SKU'].includes(header)){
   sheet.getColumn(index+1).numFmt='@';
   for(const row of [4,5])sheet.getCell(row,index+1).numFmt='@';
  }
  const choices=header==='类型'?ORDER_TYPES:null;
  if(choices)for(let row=ORDER_IMPORT_FIRST_DATA_ROW;row<ORDER_IMPORT_FIRST_DATA_ROW+ORDER_IMPORT_LIMIT;row++)sheet.getCell(row,index+1).dataValidation={
   type:'list',allowBlank:true,showErrorMessage:true,errorTitle:'请使用列表选项',error:'请选择模板提供的选项。',formulae:[`"${choices.join(',')}"`]
  };
 });
 sheet.mergeCells('A6:B6');
 sheet.getCell('A6').value='合计：';
 for(const row of [4,5]){
  for(const col of ['J','N'])sheet.getCell(`${col}${row}`).value={formula:original.getCell(`${col}${row}`).formula,result:''};
 }
 for(const col of ['F','K','N'])sheet.getCell(`${col}6`).value={formula:`IF(COUNT(${col}4:${col}5)=0,"",SUM(${col}4:${col}5))`,result:''};
 const guide=workbook.addWorksheet('填写说明');
 guide.getColumn(1).width=21;
 guide.getColumn(2).width=67;
 const instructions=[
  ['采购订单批量新增','填写说明'],
  ['录入方式',`从第 4 行开始填写，每行一笔，最多 ${ORDER_IMPORT_LIMIT} 笔。需要更多行时可在合计行上方插入数据行。请保留第 3 行表头。`],
  ['必填字段','填写采购单号、SKU、数量及规格中的材质。采购单号和 SKU 请保留文本格式（包括前导零）。'],
  ['选项与数量','类型可选择大货或样品，留空按大货处理。数量须大于 0，最多四位小数。按规格中的材质识别品类，材质无法识别时请核对规格。'],
  ['供应商','在第 2 行填写供应商全称。系统按名称匹配有效供应商档案，匹配不到或重名时请核对档案。'],
  ['最晚交期','下发后按供应商首次下载日期加货期计算。发生合同变更的款式按供应商确认该次变更的日期加货期计算。'],
  ['保存状态','上传后先预览并纠正错误，确认后统一保存为待下发。采购日期在下发时记录。'],
  ['图片','「图片」列只填写产品图。支持浮动图片及 WPS / Excel 单元格图片，每格 1 张，单张 5 MB 以内，格式为 JPG、PNG 或 WEBP。'],
  ['重量与计价','总银重为数量乘以单个银重。仅填总银重时，系统按数量反算单个银重并保留最多四位小数。合计为数量乘以工费，加上样品费和版费。']
 ];
 for(const [index,values] of instructions.entries()){
  const row=guide.addRow(values);
  row.height=index===0?30:index===7?56:43;
  row.eachCell((cell,column)=>{
   cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:index===0?'FF174E47':index%2?'FFF0F6F3':'FFFFFFFF'}};
   cell.font={name:'微软雅黑',size:11,bold:index===0||column===1,color:{argb:index===0?'FFFFFFFF':'FF213B34'}};
   cell.alignment={vertical:'middle',wrapText:true};
  });
 }
 return Buffer.from(await workbook.xlsx.writeBuffer());
}
