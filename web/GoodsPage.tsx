import {useEffect,useRef,useState} from 'react';
import {Decimal} from 'decimal.js';
import {ArrowRight,CheckCircle2,Download,FileSpreadsheet,FileUp,History,PackageMinus,RefreshCw} from 'lucide-react';
import {Link} from 'react-router-dom';
import {api,isQtyPositive,qty} from './api';
import {useBeforeUnloadGuard} from './useDetailShortcuts';
import {BusinessTime,formatDateTime} from './BusinessTime';
import {Empty,ErrorBox,Loading,Modal,invalidateResource} from './common';
import {useAuth} from './auth-context';
import {RecordWorkbench,type RecordColumn} from './RecordWorkbench';
import {Pagination,listPath,useListQuery,usePagedResource} from './pagination';
import {WorkbenchChoices,WorkbenchSearch} from './ListWorkbench';
import {RecordWorkbenchConditions,recordFilter} from './RecordWorkbenchConditions';

type GoodsRow={id:string;shipmentId:string;shipmentNo:string;purchaseNo:string;sku:string;supplier:string;shipped:string;quantity:string;defective:string;remaining:string;recordedAt:string;reason:string;tracking:string;actor:string;available:string;received:string;defects:string;returned:string};
const commonFields:RecordColumn<GoodsRow>[]=[
 {id:'supplier',label:'供应商',type:'select',width:116,render:row=>row.supplier},
 {id:'purchaseNo',label:'采购单号',width:98,render:row=><span className="mono">{row.purchaseNo}</span>},
 {id:'sku',label:'SKU',width:84,render:row=><b>{row.sku}</b>},
 {id:'shipped',label:'出货数量',type:'number',width:88,render:row=>qty(row.shipped)}
];
const receiptFields:RecordColumn<GoodsRow>[]=[
 {id:'quantity',label:'实收数量',type:'number',width:88,render:row=>qty(row.quantity)},
 {id:'defective',label:'次品数量',type:'number',width:88,render:row=><span className={isQtyPositive(row.defective)?'goods-defects':undefined}>{qty(row.defective)}</span>},
 {id:'remaining',label:'剩余待收数量',type:'number',width:112,render:row=><span className={isQtyPositive(row.remaining)?'goods-outstanding':undefined}>{qty(row.remaining)}</span>},
 {id:'reason',label:'次品原因',width:88,render:row=>row.reason||'—'}
];
const fixed:RecordColumn<GoodsRow>={id:'shipmentNo',label:'发货单号',width:134,mobileWidth:172,copyValue:row=>row.shipmentNo,render:row=><span className="mono">{row.shipmentNo}<span className="record-mobile-identity" aria-hidden="true" data-value={row.sku}/></span>};

export type ReceiptSession={
 preview?:{file:string;name:string;items:GoodsRow[]};
 task?:'import'|'save';replaceFailed?:boolean;error?:string;errorFile?:string;
 saved?:{count:number;shipmentNo?:string};
};

function ReceiptError({message,file}:{message:string;file?:string}){
 const row=message.match(/^第(\d+)行(.*)$/);
 return <p role="alert" className="receipt-error">{file&&`${file}：`}{row?<><strong>Excel 第 {row[1]} 行</strong> · {row[2]}</>:message}</p>;
}

function relatedHistory(path:string,shipmentNo:string,sku?:string,purchaseNo?:string){
 const query=new URLSearchParams({q:shipmentNo});
 if(sku)query.set('sku',sku);
 if(purchaseNo)query.set('purchaseNo',purchaseNo);
 return `${path}?${query}`;
}

export function ReceiptWorkbench({session,onChange}:{session:ReceiptSession;onChange:(next:ReceiptSession)=>void}){
 const upload=useRef<HTMLInputElement>(null);
 const template=useRef<HTMLAnchorElement>(null);
 const [dragging,setDragging]=useState(false);
 const [search,setSearch]=useState('');
 const [sku,setSku]=useState('');
 const [purchaseNo,setPurchaseNo]=useState('');
 const [sort,setSort]=useState('');
 const [scope,setScope]=useState('all');
 const [replacement,setReplacement]=useState<File|null>(null);
 const [discarding,setDiscarding]=useState(false);
 const {preview,task,replaceFailed,error,errorFile,saved}=session;
 const busy=!!task,importing=task==='import';
 function clearConditions(){setSearch('');setSku('');setPurchaseNo('');setScope('all');}
 useEffect(()=>{
  const paste=(event:ClipboardEvent)=>{
   const files=event.clipboardData?.files;
   if(event.defaultPrevented||!files?.length||busy||document.querySelector('dialog[open]'))return;
   event.preventDefault();importFiles(files);
  };
  document.addEventListener('paste',paste);
  return()=>document.removeEventListener('paste',paste);
 });
 function importFiles(files:FileList){
  if(!files.length||busy||replacement||discarding)return;
  const file=files[0]!;
  if(files.length!==1){onChange({preview,replaceFailed:!!preview,error:'一次只能导入一份收货文件，请重新选择。'});return;}
  if(file.size>3000000||!file.name.toLowerCase().endsWith('.xlsx')){
   onChange({preview,replaceFailed:!!preview,errorFile:file.name,error:'请选择 3 MB 以内的 Excel 工作簿（.xlsx）'});return;
  }
  if(preview){setReplacement(file);return;}
  void importFile(file);
 }
 async function importFile(file:File){
  if(busy)return;
  setReplacement(null);onChange({preview,task:'import'});
  try{
   const encoded=await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.onerror=()=>reject(new Error('无法读取文件'));
    reader.readAsDataURL(file);
   });
   const result=await api<{items:GoodsRow[]}>('/goods/receipt/preview','POST',{file:encoded});
   if(!result.items.length)throw new Error('未找到可登记的收货明细');
   clearConditions();setSort('');onChange({preview:{items:result.items,file:encoded,name:file.name}});
  }catch(reason){onChange({preview,replaceFailed:!!preview,errorFile:file.name,error:(reason as Error).message});}
 }
 async function save(){
  if(!preview||busy||replaceFailed||partial||replacement||discarding)return;
  onChange({preview,task:'save'});
  try{
   await api('/goods/receipt/commit','POST',{file:preview.file});
   invalidateResource('/goods');clearConditions();onChange({saved:{count:preview.items.length,shipmentNo:shipments===1?preview.items[0]?.shipmentNo:undefined}});
  }catch(reason){onChange({preview,error:(reason as Error).message});}
 }
 const items=preview?.items??[];
 const needle=search.trim().toLocaleLowerCase();
 const matching=items.filter(row=>(!sku||row.sku===sku)&&(!purchaseNo||row.purchaseNo===purchaseNo)&&(!needle||[row.shipmentNo,row.purchaseNo,row.sku,row.supplier].some(value=>value?.toLocaleLowerCase().includes(needle))));
 const defective=matching.filter(row=>isQtyPositive(row.defective));
 const outstanding=matching.filter(row=>isQtyPositive(row.remaining));
 const rows=scope==='defective'?defective:scope==='outstanding'?outstanding:matching;
 if(sort)rows.sort((first,second)=>new Decimal(first.quantity).cmp(second.quantity)*(sort==='amount_desc'?-1:1));
 const partial=rows.length<items.length;
 const shipments=new Set(items.map(row=>row.shipmentNo)).size;
 const templateLink=<a ref={template} className="button" href="/api/goods/template" download="收货登记模板.xlsx" hidden={!!preview}><Download size={16} aria-hidden="true"/>下载收货模板</a>;
 const start=<section className="panel goods-task receipt-start" aria-label="收货登记">
  <div className="goods-task-head"><h2>{saved?'继续登记下一批':'登记收货'}</h2><Link to="/receipts"><History size={16} aria-hidden="true"/>查看收货记录</Link></div>
  {saved&&<div className="goods-success" role="status"><CheckCircle2 size={18} aria-hidden="true"/><span>已登记 {saved.count} 条收货明细。</span>{saved.shipmentNo&&<Link to={relatedHistory('/receipts',saved.shipmentNo)}>查此发货单的收货记录</Link>}</div>}
  {error&&<ReceiptError message={error} file={errorFile}/>}
  <div className="receipt-entry">
   <button type="button" disabled={busy} className="receipt-drop" aria-label="导入 Excel" onClick={()=>upload.current?.click()}>
    <FileUp size={32} aria-hidden="true"/>
    <strong>{importing?'正在核对收货文件…':dragging?'松开鼠标开始核对':'拖入收货文件或按 Ctrl+V 粘贴'}</strong>
    <span className="button primary">{importing?'正在导入…':'选择 Excel 文件'}</span>
    <small>仅限 .xlsx，3 MB 以内，最多 500 行</small>
   </button>
   <div className="receipt-template">
    <h3><FileSpreadsheet size={19} aria-hidden="true"/>收货登记模板</h3>
    <p>按发货单号和 SKU 填写，同款对应多笔时补填采购单号。</p>
    <p>实收只填合格数量，次品单独填写。</p>
    {templateLink}
   </div>
  </div>
  <div className="receipt-steps" aria-label="收货流程"><strong>1　导入文件</strong><ArrowRight size={15}/><span>2　核对本次明细</span><ArrowRight size={15}/><span>3　确认收货</span></div>
 </section>;
 return <>
  <h1 className="visually-hidden">收货工作台</h1>
  <input ref={upload} hidden aria-label="选择收货文件" type="file" accept=".xlsx" disabled={busy} onChange={event=>{if(event.target.files)importFiles(event.target.files);event.target.value='';}}/>
  <div className="receipt-intake" data-dragging={dragging||undefined} data-review={!!preview||undefined}
   onDragOver={event=>{if(event.dataTransfer.types.includes('Files')){event.preventDefault();event.dataTransfer.dropEffect=busy?'none':'copy';setDragging(!busy);}}}
   onDragLeave={event=>{if(!(event.relatedTarget instanceof Node)||!event.currentTarget.contains(event.relatedTarget))setDragging(false);}}
   onDrop={event=>{if(event.dataTransfer.types.includes('Files')){event.preventDefault();setDragging(false);importFiles(event.dataTransfer.files);}}}>
  {!preview?start:<>
  {templateLink}
  <RecordWorkbench fitViewport name="receipt-preview" caption="收货预览" tableClass="receipt-preview-table"
   overview={<WorkbenchChoices label="收货明细范围" value={scope} onChange={setScope} options={[
    {value:'all',label:'本次收货',count:matching.length},{value:'defective',label:'有次品',count:defective.length},
    {value:'outstanding',label:'未收齐',count:outstanding.length},
   ]}/>}
   menuItems={[
    {label:'导入 Excel',icon:<FileUp size={16}/>,badge:'3 MB 以内',tone:'accent',disabled:busy,run:()=>upload.current?.click()},
    {label:'下载收货模板',icon:<Download size={16}/>,run:()=>template.current?.click()},
    {label:'查看收货记录',href:'/receipts',disabled:busy},
   ]}
   filters={<RecordWorkbenchConditions search={search} onSearch={setSearch}
    filter={{fields:[{field:'purchaseNo',label:'采购单号',type:'text',operators:['equals']},{field:'sku',label:'SKU',type:'text',operators:['equals']}],
     rows:[recordFilter('purchaseNo',purchaseNo),recordFilter('sku',sku)],onClear:clearConditions,
     onChange:conditions=>{setPurchaseNo(conditions.find(row=>row.field==='purchaseNo')?.values[0]??'');setSku(conditions.find(row=>row.field==='sku')?.values[0]??'');}}}
    sort={{fields:[{field:'amount',label:'实收数量',type:'number',ascending:'amount_asc',descending:'amount_desc',ascLabel:'从小到大',descLabel:'从大到小',defaultDirection:'descending'}],value:sort,onChange:setSort,hint:'默认按收货文件中的原顺序。'}}/>}
   search={<WorkbenchSearch matchFields={['shipmentNo','purchaseNo','sku','supplier']} input={{'aria-label':'搜索收货明细',placeholder:'搜索发货单号、采购单号、SKU、供应商',value:search,onChange:event=>setSearch(event.target.value)}} clear={search?()=>setSearch(''):undefined}/>}
   queryKey={JSON.stringify([search,sku,purchaseNo,scope,sort])}
   conditions={<>
    {error&&<ReceiptError message={error} file={errorFile}/>}
    {preview&&<div className="receipt-source" role="status">
     <FileSpreadsheet size={17} aria-hidden="true"/>
     <span>{replaceFailed?'换文件失败，保留原预览':importing?'正在核对新文件，当前预览':'待确认'}：<strong>{preview.name}</strong> · {shipments} 张发货单 · {preview.items.length} 行</span>
     {replaceFailed&&<button type="button" className="text-button" onClick={()=>onChange({preview})}>继续使用原文件</button>}
     <button type="button" className="text-button" disabled={busy} onClick={()=>upload.current?.click()}>更换文件</button>
     <button type="button" className="text-button" disabled={busy} onClick={()=>setDiscarding(true)}>放弃本批</button>
    </div>}
   </>}
   fixed={{...fixed,mobileWidth:248,render:row=><>
   <div className="mono receipt-identity"><b>{row.sku}</b><span>{row.shipmentNo}</span></div>
   <div className="receipt-amounts">
    <span>实收 <b>{qty(row.quantity)}</b></span>
    <span>次品 <b className={isQtyPositive(row.defective)?'goods-defects':undefined}>{qty(row.defective)}</b></span>
    <span>待收 <b className={isQtyPositive(row.remaining)?'goods-outstanding':undefined}>{qty(row.remaining)}</b></span>
   </div>
  </>}} fields={[...commonFields,...receiptFields]} rows={rows} rowKey={row=>row.shipmentId} rowLabel={row=>row.sku}
   empty={<Empty>没有符合条件的收货明细</Empty>}
   footer={!!preview?.items.length&&<div className="table-foot receipt-confirm">
    {!partial&&<span>整份文件共 {items.length} 行 · 有次品 {defective.length} 行 · 未收齐 {outstanding.length} 行</span>}
    {partial&&<button type="button" className="text-button" onClick={clearConditions}>当前显示 {rows.length} 行，查看全部 {items.length} 行后确认</button>}
    <button className="button primary" disabled={busy||replaceFailed||partial} onClick={save}>{importing?'正在核对文件…':busy?'正在登记…':`确认收货（${preview.items.length} 行）`}</button></div>}/>
  {(replacement||discarding)&&<Modal title={replacement?'更换收货文件？':'放弃本批收货？'} onClose={()=>{setReplacement(null);setDiscarding(false);}} footer={<div className="panel-actions">
   <button type="button" className="button" data-dialog-safe-focus onClick={()=>{setReplacement(null);setDiscarding(false);}}>保留当前文件</button>
   {replacement?<button type="button" className="button primary" onClick={()=>void importFile(replacement)}>核对新文件</button>:
    <button type="button" className="button" onClick={()=>{setDiscarding(false);clearConditions();setSort('');onChange({});}}>确认放弃</button>}
  </div>}>
   <p className="receipt-file-name">当前文件：<strong>{preview.name}</strong>（{items.length} 行），尚未登记。</p>
   {replacement?<p className="receipt-file-name">新文件：<strong>{replacement.name}</strong>。核对通过后替换当前明细。</p>:<p>放弃后需重新导入文件。</p>}
  </Modal>}
  </>}
  </div>
 </>;
}

function returnEstimate(input:string,available:string){
 const value=input.trim();
 if(!value)return {error:'',balance:''};
 if(!/^\d{1,12}(\.\d{1,4})?$/.test(value))return {error:'请填写正数，整数最多 12 位，小数最多 4 位。',balance:''};
 const amount=new Decimal(value);
 if(amount.isZero())return {error:'退货数量须大于 0。',balance:''};
 if(!isQtyPositive(available))return {error:'请刷新可退明细，重新核对可退数量。',balance:''};
 const balance=new Decimal(available).minus(amount);
 if(balance.lt(0))return {error:`超过可退数量 ${qty(available)}，请减少 ${balance.abs().toFixed()}。`,balance:''};
 return {error:'',balance:balance.toFixed()};
}

export function GoodsPage({kind}:{kind:'receipt'|'return'|'available'}){
 return <GoodsList key={kind} kind={kind}/>;
}

function GoodsList({kind}:{kind:'receipt'|'return'|'available'}){
 const supplier=useAuth().user.role==='supplier';
 const list=useListQuery(kind);
 const title=kind==='available'?'退货工作台':kind==='receipt'?'收货记录':'退货记录';
 const amount=kind==='available'?'可退数量':kind==='receipt'?'实收数量':'退货数量';
 const sort=list.params.get('sort')??'';
 const sku=list.params.get('sku')??'';
 const purchaseNo=list.params.get('purchaseNo')??'';
 const path=listPath('/goods',list.page,list.q,{status:kind,sku,purchaseNo,sort},list.pageSize);
 const records=usePagedResource<GoodsRow>(path,list.page,list.setPage);
 const [target,setTarget]=useState<{row:GoodsRow;key:string}|null>(null);
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [saved,setSaved]=useState<GoodsRow|null>(null);
 const [quantity,setQuantity]=useState('');
 const [reason,setReason]=useState('');
 const [tracking,setTracking]=useState('');
 const estimate=returnEstimate(quantity,target?.row.available??'');
 const canSubmit=!!estimate.balance&&!!reason.trim()&&!busy;
 const dirty=!!target&&!!(quantity.trim()||reason.trim()||tracking.trim());
 useBeforeUnloadGuard(dirty);
 const work=kind==='available';
 const [pickedId,setPickedId]=useState('');
 const picked=records.items.find(row=>row.shipmentId===pickedId);
 useEffect(()=>setPickedId(''),[path]);
 function beginReturn(row:GoodsRow){
  if(!work||busy||supplier||records.loading||records.error)return;
  setQuantity('');setReason('');setTracking('');
  setPickedId(row.shipmentId);setSaved(null);setError('');setTarget({row,key:crypto.randomUUID()});
 }
 const fields=[...commonFields];
 if(work)fields.push(
  {id:'received',label:'累计实收',type:'number',width:106,render:row=>qty(row.received)},
  {id:'defects',label:'累计次品',type:'number',width:106,render:row=>qty(row.defects)},
  {id:'returned',label:'累计已退',type:'number',width:106,render:row=>qty(row.returned)},
  {id:'available',label:'可退数量',type:'number',width:106,copyValue:row=>qty(row.available),render:row=><strong className="goods-balance">{qty(row.available)}</strong>});
 else{
  if(kind==='receipt')fields.push(...receiptFields);
  else fields.push({id:'quantity',label:'退货数量',type:'number',width:88,render:row=>qty(row.quantity)},
   {id:'reason',label:'退货原因',width:130,render:row=>row.reason},{id:'tracking',label:'快递单号',width:140,render:row=><span className="mono">{row.tracking||'—'}</span>});
  fields.splice(3,0,{id:'recordedAt',label:'登记时间',type:'date',width:96,copyValue:row=>formatDateTime(row.recordedAt),render:row=><BusinessTime value={row.recordedAt}/>});
  if(!supplier)fields.push({id:'actor',label:'登记人',width:80,render:row=>row.actor});
 }
 const source:RecordColumn<GoodsRow>=work?{...fixed,width:198,mobileWidth:236,render:row=><label className="return-pick">
  <input type="radio" name="return-source" checked={pickedId===row.shipmentId} aria-label={`选择 ${row.shipmentNo} · ${row.sku}`} onChange={()=>{setPickedId(row.shipmentId);setSaved(null);}}/>
  <span className="mono">{row.shipmentNo}<span className="return-mobile-detail">{row.sku} · 可退 {qty(row.available)}</span></span>
 </label>}:fixed;
 const [discarding,setDiscarding]=useState(false);
 function closeReturn(){
  if(busy)return;
  if(dirty){setDiscarding(true);return;}
  setTarget(null);
 }
 async function submit(){
  if(!target||!canSubmit||discarding)return;
  setBusy(true);setError('');
  try{
   await api('/goods/return','POST',{quantity:quantity.trim(),reason:reason.trim(),tracking:tracking.trim(),shipmentId:target.row.shipmentId,key:target.key});
   invalidateResource('/goods');setTarget(null);setPickedId('');setSaved(target.row);records.reload();
  }catch(reason){setError((reason as Error).message);}finally{setBusy(false);}
 }
 const success=saved&&<div className="goods-success" role="status"><CheckCircle2 size={18} aria-hidden="true"/>已登记退货。<Link to={relatedHistory('/returns',saved.shipmentNo,saved.sku,saved.purchaseNo)}>查看退货记录</Link><span>{saved.shipmentNo} · {saved.sku}</span></div>;
 const noSource=work&&records.data&&!records.loading&&!records.error&&!records.total&&!list.search&&!list.q&&!sku&&!purchaseNo&&!target;
 return <>
  <h1 className="visually-hidden">{title}</h1>
  {noSource?<section className="panel goods-task" aria-label="退货登记">
   <div className="goods-task-head"><h2>登记退货</h2><Link to="/returns"><History size={16} aria-hidden="true"/>{saved?'全部退货记录':'查看退货记录'}</Link></div>
   {success}
   <div className="return-start"><PackageMinus size={32} aria-hidden="true"/><strong>暂无可退明细</strong>
    <span>已登记收货且仍有可退数量的明细会出现在这里。</span>
    <div><Link className="button" to="/receipts">核对收货记录</Link><button className="button primary" type="button" onClick={records.reload}><RefreshCw size={15} aria-hidden="true"/>刷新可退明细</button></div>
   </div>
  </section>:
  <RecordWorkbench key={kind} fitViewport name={`goods-${kind}`} caption={title} fixed={source} fields={fields} tableClass={work?'return-source-table':'goods-history-table'}
   rows={records.items} rowKey={row=>row.id} rowLabel={row=>`${row.shipmentNo} · ${row.sku}`} offset={(list.page-1)*records.pageSize} queryKey={path}
   overview={<WorkbenchChoices label={`${title}范围`} value="all" options={[{value:'all',label:work?'可退明细':title,count:records.data?records.total:null}]} onChange={()=>list.update({q:'',sku:'',purchaseNo:''})}/>}
   menuItems={supplier?[]:work?[{label:'查看退货记录',href:'/returns'}]:[{label:kind==='receipt'?'收货工作台':'退货工作台',href:kind==='receipt'?'/receipt-workbench':'/return-workbench'}]}
   filters={<RecordWorkbenchConditions search={list.q} onSearch={q=>list.update({q})}
    filter={{fields:[{field:'purchaseNo',label:'采购单号',type:'text',operators:['equals']},{field:'sku',label:'SKU',type:'text',operators:['equals']}],
     rows:[recordFilter('purchaseNo',purchaseNo),recordFilter('sku',sku)],onClear:()=>list.update({q:'',purchaseNo:'',sku:''}),
     onChange:rows=>list.update({purchaseNo:rows.find(row=>row.field==='purchaseNo')?.values[0]??'',sku:rows.find(row=>row.field==='sku')?.values[0]??''})}}
    sort={{fields:[{field:'amount',label:amount,type:'number',ascending:'amount_asc',descending:'amount_desc',ascLabel:'从小到大',descLabel:'从大到小',defaultDirection:'descending'}],value:sort,onChange:sort=>list.update({sort}),hint:work?'默认按发货确认时间从新到旧。':'默认按登记时间从新到旧。'}}/>}
   rowMenu={work?row=>[{label:'登记退货',run:()=>beginReturn(row)}]:undefined}
   rowClass={work?row=>row.shipmentId===pickedId?'return-picked':'':undefined}
   conditions={work&&<>{success}{records.items.length>0&&<div className="return-task-bar">
    <div><strong>本次退货</strong>{picked?<span>{picked.supplier} · {picked.shipmentNo} · {picked.sku} · 可退 <b>{qty(picked.available)}</b></span>:<span>选择一条已收明细，填写退货数量和原因</span>}</div>
    <button type="button" className="button primary" disabled={!picked||busy||records.loading||!!records.error} onClick={()=>picked&&beginReturn(picked)}>登记退货</button>
   </div>}</>}
   search={<WorkbenchSearch applied={list.q} matchFields={['shipmentNo','purchaseNo','sku','supplier']} input={{...list.inputProps,'aria-label':`搜索${title}`,placeholder:'搜索发货单号、采购单号、SKU、供应商'}} clear={list.search?list.clearSearch:undefined}/>}
   empty={records.loading?<Loading/>:records.error?<ErrorBox message={records.error} retry={records.reload}/>:list.q||sku||purchaseNo?
    <Empty>没有符合条件的{work?'可退明细':title}。<button className="text-button" type="button" onClick={()=>list.update({q:'',purchaseNo:'',sku:''})}>清除搜索和筛选</button></Empty>:<Empty>暂无{title}</Empty>}
   footer={records.data&&<Pagination total={records.total} page={records.page} pageSize={records.pageSize} pageCount={records.pageCount} loading={records.loading} label="记录分页" count={records.items.length} onPage={list.setPage} sizeControl={{value:list.pageSize,options:[10,50,100,500],onChange:list.setPageSize}}/>}/>}
  {target&&<Modal title="登记退货" className="goods-return-modal" busy={busy} onClose={closeReturn} footer={<div className="panel-actions"><button type="button" className="button" disabled={busy} onClick={closeReturn}>取消</button><button className="button primary" form="goods-return" disabled={!canSubmit}>{busy?'正在登记…':'确认退货'}</button></div>}>
   <form className="form-stack" id="goods-return" onSubmit={event=>{event.preventDefault();void submit();}}>
    <div className="return-identity"><strong>{target.row.supplier} · {target.row.sku}</strong><span>采购单号：{target.row.purchaseNo||'未填写'}</span><span>发货单号：{target.row.shipmentNo}</span></div>
    <div className="return-balance"><span>累计实收 <b>{qty(target.row.received)}</b></span><span>累计次品 <b>{qty(target.row.defects)}</b></span><span>累计已退 <b>{qty(target.row.returned)}</b></span></div>
    <div className="return-amount">
     <label>退货数量（可退 {qty(target.row.available)}）<input required data-dialog-safe-focus name="quantity" inputMode="decimal" autoComplete="off" placeholder="填写本次退货数量" readOnly={busy} value={quantity} onChange={event=>setQuantity(event.target.value)} aria-describedby="return-estimate" aria-invalid={!!estimate.error}/></label>
     <div id="return-estimate" aria-live="polite" className={estimate.error?'return-invalid':''}>
      {estimate.error||<>退后可退 <b>{estimate.balance||'—'}</b></>}
     </div>
    </div>
    <label>退货原因<input required name="reason" maxLength={500} readOnly={busy} value={reason} onChange={event=>setReason(event.target.value)}/></label>
    <label>快递单号<input name="tracking" maxLength={100} placeholder="选填" readOnly={busy} value={tracking} onChange={event=>setTracking(event.target.value)}/></label>
    {error&&<p role="alert">{error}</p>}
   </form>
   {discarding&&<Modal title="放弃未保存的退货明细？" onClose={()=>setDiscarding(false)} footer={<div className="panel-actions">
    <button type="button" className="button" onClick={()=>{setDiscarding(false);setTarget(null);}}>放弃填写</button>
    <button type="button" className="button primary" data-dialog-safe-focus onClick={()=>setDiscarding(false)}>继续填写</button>
   </div>}><p>{target.row.shipmentNo} · {target.row.sku}</p></Modal>}
  </Modal>}
 </>;
}
