import JSZip from 'jszip';

const sheetNamespace='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relationNamespace='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageNamespace='http://schemas.openxmlformats.org/package/2006/relationships';
const typePrefix='application/vnd.openxmlformats-officedocument.spreadsheetml';

function text(value:string){
 return value.replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,'')
  .replace(/_x([0-9a-f]{4})_/gi,'_x005F_x$1_').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}

function rowXml(cells:string[],number:number){
 const height=number===1?24:Math.min(400,6+18*Math.max(...cells.map(value=>value.split('\n').length)));
 const content=cells.map((value,index)=>`<c r="${String.fromCharCode(65+index)}${number}" t="inlineStr" s="${number===1?1:2}"><is><t xml:space="preserve">${text(value)}</t></is></c>`).join('');
 return `<row r="${number}" ht="${height}" customHeight="1">${content}</row>`;
}

export function textWorkbook(columns:{label:string;width:number}[],rows:string[][]){
 if(!columns.length||columns.length>26)throw new Error('请核对变更记录导出列数。');
 const workbook=new JSZip();
 workbook.file('[Content_Types].xml',`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="${typePrefix}.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${typePrefix}.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="${typePrefix}.styles+xml"/>
 </Types>`);
 workbook.file('_rels/.rels',`<Relationships xmlns="${packageNamespace}"><Relationship Id="rId1" Type="${relationNamespace}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
 workbook.file('xl/_rels/workbook.xml.rels',`<Relationships xmlns="${packageNamespace}">
  <Relationship Id="rId1" Type="${relationNamespace}/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="${relationNamespace}/styles" Target="styles.xml"/>
 </Relationships>`);
 workbook.file('xl/workbook.xml',`<workbook xmlns="${sheetNamespace}" xmlns:r="${relationNamespace}"><sheets><sheet name="变更记录" sheetId="1" r:id="rId1"/></sheets></workbook>`);
 workbook.file('xl/styles.xml',`<styleSheet xmlns="${sheetNamespace}">
  <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF107B63"/></patternFill></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3">
   <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
   <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
   <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
 </styleSheet>`);
 const widths=columns.map(({width},index)=>`<col min="${index+1}" max="${index+1}" width="${width}" customWidth="1"/>`).join('');
 const header=rowXml(columns.map(column=>column.label),1);
 const body=rows.map((cells,index)=>rowXml(cells,index+2)).join('');
 workbook.file('xl/worksheets/sheet1.xml',`<worksheet xmlns="${sheetNamespace}">
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <cols>${widths}</cols><sheetData>${header}${body}</sheetData>
  <autoFilter ref="A1:${String.fromCharCode(64+columns.length)}${rows.length+1}"/>
 </worksheet>`);
 return workbook.generateAsync({type:'blob',compression:'DEFLATE',mimeType:`${typePrefix}.sheet`});
}
