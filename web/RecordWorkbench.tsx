import {useEffect,useRef,useState,type CSSProperties,type KeyboardEvent,type ReactNode} from 'react';
import {useAuth} from './auth-context';
import {ListWorkbench,useNarrowWorkbench} from './ListWorkbench';
import {WorkbenchRowMenuButton,useWorkbenchMenu,workbenchRowMenu,type WorkbenchMenuItem} from './WorkbenchMenu';
import {OrderFieldConfiguration} from './OrderFieldConfiguration';
import {useWorkbenchColumnNavigation} from './useWorkbenchColumnNavigation';
import {revealWorkbenchCell,useRestoreWorkbenchCell,useWorkbenchReturn} from './useWorkbenchReturn';
import {FieldTypeBadge,OrderDisplayControls} from './OrderWorkbenchControls';
import {useWorkbenchDisplay} from './useWorkbenchDisplay';
import {OrderGridResizeHandle} from './OrderGridResizeHandle';
import {OrderTableScroller,useOrderPageTableHeader} from './OrderTableScroller';
import {useListColumnPreferences,type ListColumnDefinition} from './list-column-preferences';
import {ORDER_DEFAULT_ROW_HEIGHT,ORDER_MIN_ROW_HEIGHT,ORDER_MAX_ROW_HEIGHT,ORDER_MAX_COLUMN_WIDTH,orderRowTextLineCount} from './order-grid-sizing';

export type RecordColumn<Row> = ListColumnDefinition & {
 width?:number;mobileWidth?:number;minWidth?:number;render:(row:Row)=>ReactNode;copyValue?:(row:Row)=>string;hasImage?:(row:Row)=>boolean;merged?:boolean;
};
type Point={row:string;column:string};
type Selection={anchor:Point;focus:Point;wholeColumn?:boolean};
type Preferences={widths:Record<string,number>;heights:Record<string,number>};
const DEFAULTS:Preferences={widths:{},heights:{}};
const interactive='a,button,input,select,textarea,[role="separator"]';
const quote=(value:string)=>/[\t\r\n"]/.test(value)?`"${value.replaceAll('"','""')}"`:value;

function loadPreferences(key:string):Preferences{
 try{
  const saved=JSON.parse(localStorage.getItem(key)??'null');
  if(saved&&typeof saved==='object')return {widths:saved.widths??{},heights:saved.heights??{}};
 }catch{}
 return DEFAULTS;
}

function RecordMenuRow({label,sharedLabel,rowMenu,number,resize,children,...props}:{label:string;sharedLabel?:string;rowMenu?:(sharedCell:boolean)=>WorkbenchMenuItem[];number:string|number;resize:ReactNode;children:ReactNode;className:string;style:CSSProperties}){
 const openMenu=useWorkbenchMenu();
 return <tr {...props} {...(rowMenu?workbenchRowMenu(openMenu,label,rowMenu,sharedLabel):{})}>
  <td className="order-index-col"><WorkbenchRowMenuButton open={openMenu} label={label} items={rowMenu?.(false)??[]}>{number}</WorkbenchRowMenuButton>{resize}</td>
  {children}
 </tr>;
}

export function RecordWorkbench<Row>({name,label,caption,tabPanel,rows,rowKey,rowLabel,groupKey,groupLabel,fixed,fields,migrateColumns,rowMenu,menuItems,fitViewport,overview,filters,search,primary,bulk,conditions,empty,footer,offset=0,queryKey,tableClass='',rowClass}:{
 name:string;label?:string;caption:string;tabPanel?:boolean;rows:Row[];rowKey:(row:Row)=>string;rowLabel:(row:Row)=>string;groupKey?:(row:Row)=>string;groupLabel?:(row:Row)=>string;fixed:RecordColumn<Row>;fields:RecordColumn<Row>[];
 migrateColumns?:(value:unknown)=>unknown;
 rowMenu?:(row:Row,sharedCell:boolean)=>WorkbenchMenuItem[];menuItems?:WorkbenchMenuItem[];fitViewport?:boolean;overview?:ReactNode;filters?:ReactNode;search?:ReactNode;primary?:ReactNode;bulk?:ReactNode;conditions?:ReactNode;empty?:ReactNode;footer?:ReactNode;offset?:number;queryKey?:string;tableClass?:string;rowClass?:(row:Row)=>string;
}){
 const {user}=useAuth();
 const userKey=`${user.role}:${user.id}`;
 const key=`srm-workbench:${name}:${userKey}`;
 const columns=useListColumnPreferences(name,userKey,fields,migrateColumns);
 const [preferences,setPreferences]=useState(()=>loadPreferences(key));
 const {display,update:updateDisplay}=useWorkbenchDisplay();
 const [preview,setPreview]=useState<{id:string;size:number;axis:'row'|'column'}|null>(null);
 const [selection,setSelection]=useState<Selection|null>(null);
 const anchor=useRef<Point|null>(null);
 const scroller=useRef<HTMLDivElement>(null);
 const locate=useWorkbenchColumnNavigation(scroller,columns.visible);
 const head=useRef<HTMLTableSectionElement>(null);
 const table=useRef<HTMLTableElement>(null);
 const {remember}=useWorkbenchReturn();
 useRestoreWorkbenchCell(scroller,rows.length>0);
 const update=(values:Partial<Preferences>)=>setPreferences(current=>({...current,...values}));
 const pageScroll=display.scrollMode==='page';
 useOrderPageTableHeader(head,pageScroll);
 useEffect(()=>{try{localStorage.setItem(key,JSON.stringify(preferences));}catch{}},[key,preferences]);
 useEffect(()=>{
  const move=(event:PointerEvent)=>{
   if(!anchor.current||event.buttons!==1)return;
   const cell=document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLTableCellElement>('td[data-record-field]');
   if(cell&&table.current?.contains(cell)&&cell.dataset.recordRow&&cell.dataset.recordField){
    setSelection({anchor:anchor.current,focus:{row:cell.dataset.recordRow,column:cell.dataset.recordField}});
   }
  };
  const stop=()=>{anchor.current=null;};
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',stop);window.addEventListener('pointercancel',stop);window.addEventListener('blur',stop);
  return()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',stop);window.removeEventListener('pointercancel',stop);window.removeEventListener('blur',stop);};
 },[]);
 useEffect(()=>{setSelection(null);anchor.current=null;},[queryKey]);

 const byId=new Map(fields.map(field=>[field.id,field]));
 const visible=[fixed,...columns.order.flatMap(id=>columns.visible.includes(id)&&byId.has(id)?[byId.get(id)!]:[])];
 const rowIds=rows.map(rowKey),fieldIds=visible.map(field=>field.id);
 const groups:Row[][]=[];
 if(groupKey){
  for(const row of rows){
   const last=groups.at(-1);
   if(last&&groupKey(last[0]!)===groupKey(row))last.push(row);else groups.push([row]);
  }
 }else groups.push(rows);

 const narrow=useNarrowWorkbench();
 const width=(field:RecordColumn<Row>)=>Math.max(field.minWidth??80,preview?.axis==='column'&&preview.id===field.id?preview.size:preferences.widths[field.id]??(narrow?field.mobileWidth:undefined)??field.width??150);
 const images=visible.filter(field=>field.hasImage);
 function height(id:string,row:Row){
  if(preview?.axis==='row'&&preview.id===id)return preview.size;
  if(preferences.heights[id]!==undefined)return preferences.heights[id]!;
  if(display.rowHeight!=='auto')return display.rowHeight;
  return !narrow&&!images.some(field=>field.hasImage?.(row))?ORDER_MIN_ROW_HEIGHT:ORDER_DEFAULT_ROW_HEIGHT;
 }
 const size=(axis:'row'|'column',id:string,value?:number)=>{
  const setting=axis==='row'?'heights':'widths';
  setPreferences(current=>{
   const next={...current[setting]};
   if(value===undefined)delete next[id];else next[id]=value;
   return {...current,[setting]:next};
  });
 };
 const resize=(axis:'row'|'column',id:string,label:string,value:number,min=80)=><OrderGridResizeHandle axis={axis} label={label} size={value} min={axis==='row'?ORDER_MIN_ROW_HEIGHT:min} max={axis==='row'?ORDER_MAX_ROW_HEIGHT:ORDER_MAX_COLUMN_WIDTH} step={8} largeStep={32} onPreview={next=>setPreview(next===undefined?null:{id,size:next,axis})} onCommit={next=>size(axis,id,next)} onReset={()=>size(axis,id)}/>;
 const bounds=(first:number,last:number)=>[Math.min(first,last),Math.max(first,last)] as const;
 const [firstRow,lastRow]=selection?.wholeColumn?[0,rowIds.length-1]:bounds(rowIds.indexOf(selection?.anchor.row??''),rowIds.indexOf(selection?.focus.row??''));
 const [firstField,lastField]=bounds(fieldIds.indexOf(selection?.anchor.column??''),fieldIds.indexOf(selection?.focus.column??''));
 const inRows=(index:number)=>firstRow>=0&&index>=firstRow&&index<=lastRow;
 const inFields=(index:number)=>firstField>=0&&index>=firstField&&index<=lastField;
 const getCell=(point:Point)=>Array.from(table.current?.querySelectorAll<HTMLTableCellElement>('td[data-record-field]')??[]).find(cell=>cell.dataset.recordRow===point.row&&cell.dataset.recordField===point.column);
 const selectColumn=(column:string)=>{if(rowIds[0])setSelection({anchor:{row:rowIds[0],column},focus:{row:rowIds[0],column},wholeColumn:true});};
 function navigate(event:KeyboardEvent<HTMLTableElement>){
  if(event.key==='Escape'){setSelection(null);return;}
  const current=(event.target as HTMLElement).closest<HTMLTableCellElement>('td[data-record-field]');
  if(!current||current!==event.target||event.defaultPrevented||event.altKey||event.nativeEvent.isComposing)return;
  const edge=event.key==='Home'||event.key==='End';
  if(!edge&&(event.ctrlKey||event.metaKey))return;
  const direction=event.key==='Home'?-1:1;
  const step=({ArrowUp:[-1,0],ArrowDown:[1,0],ArrowLeft:[0,-1],ArrowRight:[0,1]} as Record<string,number[]>)[event.key];
  if(!step&&!edge)return;
  event.preventDefault();
  if(event.key==='Home'&&scroller.current)scroller.current.scrollLeft=0;
  const origin={row:current.dataset.recordRow!,column:current.dataset.recordField!};
  let row=edge?(event.ctrlKey||event.metaKey?(direction<0?0:rowIds.length-1):rowIds.indexOf(origin.row)):rowIds.indexOf(origin.row)+step[0]!;
  let column=edge?(direction<0?0:fieldIds.length-1):fieldIds.indexOf(origin.column)+step[1]!;
  while(row>=0&&row<rowIds.length&&column>=0&&column<fieldIds.length){
   const next={row:rowIds[row]!,column:fieldIds[column]!};
   const cell=getCell(next);
   if(cell){
    setSelection({anchor:event.shiftKey?(selection?.anchor??origin):next,focus:next});
    cell.focus({preventScroll:true});if(scroller.current)revealWorkbenchCell(cell,scroller.current);
    break;
   }
   if(edge)column-=direction;
   else{row+=step[0]!;column+=step[1]!;}
  }
 }
 const settings=<OrderDisplayControls scrollMode={display.scrollMode} onScrollModeChange={scrollMode=>updateDisplay({scrollMode})} horizontalScrollbarPosition={display.horizontalScrollbarPosition} onHorizontalScrollbarPositionChange={horizontalScrollbarPosition=>updateDisplay({horizontalScrollbarPosition})} hasCustomRowHeights={Object.keys(preferences.heights).length>0} onResetRowHeights={()=>update({heights:{}})}/>;
 const fieldConfiguration=<OrderFieldConfiguration fields={fields} fixedFields={[fixed]} order={columns.order} visible={columns.visible} onOrderChange={columns.setOrder} onVisibleChange={columns.setVisible} onReset={()=>{columns.reset();update({widths:{}});}} onLocate={locate}/>;
 const tableWidth=44+visible.reduce((total,field)=>total+width(field),0);

 return <ListWorkbench scrollMode={display.scrollMode} fitViewport={fitViewport} menuItems={menuItems} label={label} tabPanel={tabPanel} overview={overview} filters={filters} fieldConfiguration={fieldConfiguration} search={search} settings={settings} conditions={conditions} actions={bulk} primary={primary}>
  <OrderTableScroller scrollerRef={scroller} label={caption} pageVerticalScroll={pageScroll} horizontalScrollbarPosition={display.horizontalScrollbarPosition}>
   <table ref={table} className={`order-table grid-table record-workbench-table ${tableClass}`} style={{minWidth:tableWidth}} onKeyDown={navigate} onClickCapture={event=>{
    if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    if(event.target instanceof Element&&event.target.closest('a[href^="/orders?order="]'))remember(event.target);
   }} onCopy={event=>{
    const control=(event.target as HTMLElement).closest(interactive);
    if(!selection||firstRow<0||firstField<0||control&&!control.matches('.record-header-label'))return;
    const values=new Map<string,Map<string,string>>();
    for(const cell of event.currentTarget.querySelectorAll<HTMLTableCellElement>('td[data-record-field]')){
     const {recordRow,recordField}=cell.dataset;
     if(!recordRow||!recordField)continue;
     if(!values.has(recordRow))values.set(recordRow,new Map());
     values.get(recordRow)!.set(recordField,cell.dataset.copyValue??cell.innerText.trim());
    }
    const text=rowIds.slice(firstRow,lastRow+1).map(row=>fieldIds.slice(firstField,lastField+1).map(column=>quote(values.get(row)?.get(column)??'')).join('\t')).join('\r\n');
    event.preventDefault();event.clipboardData.setData('text/plain',text);
   }}>
    <caption className="visually-hidden">{caption}</caption>
    <colgroup><col style={{width:44}}/>{visible.map(field=><col key={field.id} style={{width:width(field)}}/>)}</colgroup>
    <thead ref={head} data-order-table-head><tr>
     <th scope="col" className="order-index-col">#</th>
     {visible.map((field,index)=><th key={field.id} scope="col" aria-label={field.label} className={index===0?'record-fixed-col':'order-resizable-column'} data-record-field={field.id} data-record-type={field.type} data-workbench-column={field.id} data-record-focus={inFields(index)||undefined} tabIndex={-1}>
      <button type="button" className="record-header-label" onClick={()=>selectColumn(field.id)}><FieldTypeBadge field={field.id} type={field.type}/><span>{field.label}</span></button>
      {resize('column',field.id,`调整${field.label}列宽`,width(field),field.minWidth)}
     </th>)}
    </tr></thead>
    {groups.map((group,groupIndex)=><tbody key={groupKey?groupKey(group[0]!):name} className={groupKey?'supplier-group':undefined}>
     {group.map((row,index)=>{
      const id=rowKey(row),rowIndex=rowIds.indexOf(id),rowHeight=height(id,row);
      const number=offset+(groupKey?groupIndex:rowIndex)+1;
       const autoHeight=display.rowHeight==='auto'&&preferences.heights[id]===undefined&&!(preview?.axis==='row'&&preview.id===id);
       return <RecordMenuRow key={id} label={rowLabel(row)} sharedLabel={groupLabel?.(row)} rowMenu={rowMenu?shared=>rowMenu(row,shared):undefined} number={groupKey&&index>0?`${number}.${index}`:number} resize={resize('row',id,`调整${rowLabel(row)}行高`,rowHeight)} className={`order-row ${autoHeight?'record-auto-height':''} ${rowClass?.(row)??''}`} style={{'--order-row-height':`${rowHeight}px`,'--order-text-lines':orderRowTextLineCount(rowHeight)} as CSSProperties}>
       {visible.map((field,fieldIndex)=>{
        if(groupKey&&field.merged&&index>0)return null;
        const point={row:id,column:field.id};
        const focused=selection?.focus.row===id&&selection?.focus.column===field.id;
       return <td key={field.id} rowSpan={groupKey&&field.merged?group.length:undefined} className={fieldIndex===0?'record-fixed-col':undefined} data-record-row={id} data-record-field={field.id} data-copy-value={field.copyValue?.(row)} data-workbench-column={field.id} data-record-cross={(selection?.focus.row===id||selection?.focus.column===field.id)||undefined} data-record-range={(inRows(rowIndex)&&inFields(fieldIndex))||undefined} data-record-focus={focused||undefined} tabIndex={focused||(!selection&&rowIndex===0&&fieldIndex===0)?0:-1} onPointerDown={event=>{
         if(event.button!==0||event.pointerType==='touch'||(event.target as HTMLElement).closest(interactive))return;
         event.preventDefault();
         const start=event.shiftKey?(selection?.anchor??point):point;
         anchor.current=start;setSelection({anchor:start,focus:point});event.currentTarget.focus({preventScroll:true});
        }} onFocus={event=>{if(event.target===event.currentTarget&&!selection)setSelection({anchor:point,focus:point});}}>
         <div className="record-cell-content" data-record-type={field.type}>{field.render(row)}</div>
        </td>;
       })}
      </RecordMenuRow>;
     })}
    </tbody>)}
   </table>
   {!rows.length&&empty&&<div className="record-empty">{empty}</div>}
  </OrderTableScroller>
  {footer}
 </ListWorkbench>;
}
