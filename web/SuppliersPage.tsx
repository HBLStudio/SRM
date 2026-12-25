import {useState,type FormEvent} from 'react';
import {useSearchParams} from 'react-router-dom';
import {CalendarDays, KeyRound, Power, UserRoundPlus, UsersRound, Plus, UserPlus} from 'lucide-react';
import {api,ApiError,type Supplier} from './api';
import {useResource,invalidateResource,Loading,ErrorBox,Empty,Modal,Feedback,Badge,ReadStatusBanner} from './common';
import {useAuth} from './App';
import {Avatar} from './Avatar';
import {AccountStatusModal} from './AccountStatusModal';
import {SelectField} from './components/SelectField';
import {BuyerSelect,ManagementForm} from './BuyerSelect';
import {WorkbenchChoices,WorkbenchSearch} from './ListWorkbench';
import {RecordWorkbenchConditions,recordFilter} from './RecordWorkbenchConditions';
import {RecordWorkbench,type RecordColumn} from './RecordWorkbench';
import type {WorkbenchMenuItem} from './WorkbenchMenu';
import {DEFAULT_SUPPLIER_PASSWORD,PASSWORD_MIN_LENGTH} from '../shared/contracts';

export type AccountRow={id:string;username:string;display_name:string;role:string;is_buyer?:boolean;is_follower?:boolean;supplier_id:string|null;active:boolean;must_change_password:boolean;avatar_url?:string|null};
type SupplierRow={supplier:Supplier;account:AccountRow|null};

export function SuppliersPage(){
 const {user}=useAuth();
 const isAdmin=user.role==='admin'||user.role==='superadmin';
 const r=useResource<Supplier[]>('/suppliers');
 const usersRes=useResource<AccountRow[]>(isAdmin?'/admin/users':null);
 const [modal,setModal]=useState<string|null>(null),[modalBusy,setModalBusy]=useState(false);
 const [editingSupplier,setEditingSupplier]=useState<Supplier|null>(null);
 const [accountModal,setAccountModal]=useState(false),[selectedSupplier,setSelectedSupplier]=useState(''),[selectedBuyer,setSelectedBuyer]=useState('');
 const [reset,setReset]=useState<AccountRow|null>(null),[togglingId,setTogglingId]=useState<string|null>(null);
 const [statusTarget,setStatusTarget]=useState<{account:AccountRow;supplierName:string}|null>(null);
 const [actionError,setActionError]=useState(''),[actionReqId,setActionReqId]=useState('');
 const [params,setParams]=useSearchParams();

 let storedView:'active'|'all'='active';
 try{storedView=localStorage.getItem('supplier-list-view')==='all'?'all':'active';}catch{}
 const view=params.get('view')==='all'?'all':params.get('view')==='active'?'active':storedView;
 const search=params.get('q')??'';
 const sort=params.get('sort')??'';

 const supplierAccounts=(usersRes.data??[]).filter(u=>u.role==='supplier');
 const accountsBySupplier=new Map<string,AccountRow[]>();
 for(const acc of supplierAccounts){
  const key=acc.supplier_id??'';
  const list=accountsBySupplier.get(key)??[];
  list.push(acc);
  accountsBySupplier.set(key,list);
 }

 const visibleSuppliers=(r.data??[]).filter(supplier=>{
  if(view!=='all'&&!supplier.active)return false;
  if(!search.trim())return true;
  const q=search.trim().toLocaleLowerCase();
  const accs=accountsBySupplier.get(supplier.id)??[];
  return [supplier.name,supplier.buyer_name,supplier.contact_name,supplier.phone,...accs.flatMap(a=>[a.display_name,a.username])].some(v=>v?.toLocaleLowerCase().includes(q));
 });
 if(sort==='name'||sort==='name-desc')visibleSuppliers.sort((first,second)=>first.name.localeCompare(second.name,'zh-CN')*(sort==='name-desc'?-1:1));

 const activeCount=r.data?.filter(supplier=>supplier.active).length??0;
 function chooseView(next:'active'|'all',clearSearch=false){
  try{localStorage.setItem('supplier-list-view',next);}catch{}
  setParams(previous=>{const nextParams=new URLSearchParams(previous);nextParams.set('view',next);if(clearSearch)nextParams.delete('q');return nextParams;});
 }
 function updateSearch(q:string){
  setParams(previous=>{const next=new URLSearchParams(previous);if(q)next.set('q',q);else next.delete('q');return next;});
 }
 function openAllocate(supplierId=''){
  setSelectedSupplier(supplierId);setSelectedBuyer('');setAccountModal(true);
 }
 function reloadAll(){
  invalidateResource('/suppliers','/admin/users');
  r.reload();if(isAdmin)usersRes.reload();
 }
 async function toggleAccount(u:AccountRow){
  if(togglingId)return;
  setActionError('');setActionReqId('');setTogglingId(u.id);
  try{await api('/admin/users/'+u.id,'PATCH',{active:!u.active});setStatusTarget(null);reloadAll();}
  catch(e){setActionError((e as Error).message);setActionReqId(e instanceof ApiError?e.requestId:'');}
  finally{setTogglingId(null);}
 }

 const owner=r.data?.find(supplier=>supplier.id===selectedSupplier);
 const handoverSupplier=r.data?.find(supplier=>supplier.id===modal);
 const readErrors=[
  ...(r.error&&r.data?[{label:'供应商档案',message:r.error,requestId:r.errorRequestId,retry:r.reload}]:[]),
  ...(isAdmin&&usersRes.error?[{label:'账号信息',message:usersRes.error,requestId:usersRes.errorRequestId,retry:usersRes.reload}]:[])
 ];
 const rows=visibleSuppliers.flatMap<SupplierRow>(supplier=>{
  const accounts=accountsBySupplier.get(supplier.id)??[];
  return isAdmin&&accounts.length?accounts.map(account=>({supplier,account})):[{supplier,account:null}];
 });
 const fields:RecordColumn<SupplierRow>[]=[
  {id:'status',label:'状态',type:'select',width:87,merged:true,render:({supplier})=><Badge tone={supplier.active?'green':'amber'}>{supplier.active?'合作中':'已停用'}</Badge>},
  {id:'buyer',label:'采购负责人',type:'person',width:136,merged:true,render:({supplier})=><div className="supplier-buyer-cell"><span className="buyer-chip"><Avatar name={supplier.buyer_name||'待分配'} url={supplier.buyer_avatar_url}/><span>{supplier.buyer_name||'待分配'}</span></span>{supplier.buyer_valid===false&&<Badge tone="amber">负责人待核实</Badge>}</div>},
  {id:'lead',label:'货期',type:'number',width:80,merged:true,render:({supplier})=>supplier.lead_days==null?'—':`${supplier.lead_days} 天`},
  {id:'contact',label:'联系方式',width:126,merged:true,render:({supplier})=><div className="supplier-contact-stack"><span>{supplier.contact_name||'—'}</span>{supplier.phone&&<small className="mono">{supplier.phone}</small>}</div>},
 ];
 if(isAdmin)fields.push(
  {id:'login',label:'登录账号',type:'text',width:132,render:({supplier,account})=>!usersRes.data?<span className="muted">{usersRes.loading?'读取中…':'读取失败'}</span>:account?<div className="supplier-account-login"><span className="mono account-username">{account.username}</span>{account.display_name?.trim()!==supplier.name.trim()&&<small className="supplier-account-holder">{account.display_name}</small>}</div>:<span className="muted">未分配</span>},
  {id:'accountStatus',label:'账号状态',type:'select',width:120,render:({account})=>account?<div className="supplier-account-badges"><Badge tone={account.active?'green':'amber'}>{account.active?'已启用':'已停用'}</Badge>{account.must_change_password&&<Badge tone="amber">待改初始密码</Badge>}</div>:<span className="muted">—</span>},
 );
 function supplierMenu({supplier,account}:SupplierRow,sharedCell:boolean):WorkbenchMenuItem[]{
  const items:WorkbenchMenuItem[]=[];
  if(supplier.active)items.push({label:'分配账号',icon:<UserRoundPlus size={16}/>,group:'供应商档案',tone:'accent',run:()=>openAllocate(supplier.id)});
  items.push(
   {label:'设置货期',icon:<CalendarDays size={16}/>,group:'供应商档案',badge:supplier.lead_days==null?'未设':`${supplier.lead_days} 天`,run:()=>setEditingSupplier(supplier)},
   {label:'交接负责人',icon:<UsersRound size={16}/>,group:'供应商档案',run:()=>setModal(supplier.id)},
  );
  if(account&&usersRes.data&&!sharedCell){
   items.push(
    {label:'重置密码',icon:<KeyRound size={16}/>,group:'账号操作',disabled:togglingId===account.id,run:()=>setReset(account)},
    {label:account.active?'停用':'启用',icon:<Power size={16}/>,group:'账号操作',tone:account.active?'danger':'accent',disabled:togglingId===account.id,run:()=>{setActionError('');setActionReqId('');setStatusTarget({account,supplierName:supplier.name});}},
   );
  }
  return items;
 }

 return <>
  <h1 className="visually-hidden">供应商管理</h1>
  {statusTarget&&<AccountStatusModal {...statusTarget} busy={!!togglingId} error={actionError} requestId={actionReqId} onCancel={()=>setStatusTarget(null)} onConfirm={()=>void toggleAccount(statusTarget.account)}/>}
  {r.loading&&!r.data?<Loading/>:r.error&&!r.data?<ErrorBox message={r.error} requestId={r.errorRequestId} retry={r.reload}/>:<>
   <ReadStatusBanner items={readErrors} hasStaleData={!!(r.error&&r.data||usersRes.error&&usersRes.data)}/>
   <RecordWorkbench fitViewport name="suppliers" caption="供应商档案与登录账号表格" tableClass="supplier-table" rows={rows} groupKey={row=>row.supplier.id} groupLabel={row=>row.supplier.name} rowKey={row=>row.account?.id??row.supplier.id} rowLabel={row=>row.account?.username??row.supplier.name} queryKey={`${view}:${search}:${sort}`}
    fixed={{id:'name',label:'供应商',type:'text',width:142,merged:true,render:row=><h2 className="supplier-table-name">{row.supplier.name}</h2>}} fields={fields}
    rowMenu={isAdmin?supplierMenu:undefined}
    menuItems={[
     ...(isAdmin?[
      {label:'建立供应商档案',icon:<Plus size={16}/>,tone:'accent' as const,run:()=>setModal('new')},
      {label:'分配供应商账号',icon:<UserPlus size={16}/>,run:()=>openAllocate('')},
     ]:[]),
    ]}
    overview={<>
     <WorkbenchChoices<'active'|'all'> label="供应商范围" hideCountFromName value={view} onChange={chooseView} options={[
      {value:'active',label:'合作中',count:activeCount},{value:'all',label:'全部状态',count:r.data?.length},
     ]}/>
     <span className="visually-hidden page-status">共 {r.data?.length} 家 · 合作中 {activeCount} 家</span>
     {search&&<span className="page-status" role="status">匹配 {visibleSuppliers.length} 家</span>}
    </>}
    filters={<RecordWorkbenchConditions search={search} onSearch={updateSearch}
     filter={{fields:[{field:'status',label:'合作状态',type:'select',operators:['equals'],staticOptions:['合作中'],singleValue:true}],rows:[recordFilter('status',view==='active'?'合作中':'')],onChange:conditions=>chooseView(conditions.length?'active':'all'),onClear:()=>chooseView('all',true)}}
     sort={{fields:[{field:'supplier',label:'供应商名称',type:'text',ascending:'name',descending:'name-desc',ascLabel:'名称正序',descLabel:'名称倒序',defaultDirection:'ascending'}],value:sort,hint:'按供应商档案排序，同一家供应商的账号随档案一起显示。',onChange:value=>setParams(previous=>{const next=new URLSearchParams(previous);if(value)next.set('sort',value);else next.delete('sort');return next;})}}/>}
    search={<WorkbenchSearch matchFields={['name','buyer','contact','login']} input={{'aria-label':'搜索供应商或账号',value:search,onChange:event=>updateSearch(event.target.value.trimStart()),placeholder:isAdmin?'搜索供应商、采购员、登录账号':'搜索供应商、采购员'}} clear={search?()=>updateSearch(''):undefined}/>}
    empty={<Empty>{!r.data?.length?'暂无供应商档案，请由管理员建立并关联采购负责人。':search?(isAdmin&&!usersRes.data?'没有匹配的供应商。':'没有符合条件的供应商或账号。'):<>当前没有合作中的供应商。<button className="text-button" type="button" onClick={()=>chooseView('all')}>查看全部状态</button></>}</Empty>}/>
  </>}
  {modal&&<Modal title={modal==='new'?'建立供应商档案':'交接采购负责人'} onClose={()=>setModal(null)} busy={modalBusy}>
   <ManagementForm
    path={modal==='new'?'/suppliers':`/suppliers/${modal}/handover`}
     submitLabel={modal==='new'?undefined:'确认交接'}
    transform={modal==='new'?v=>({...v,leadDays:v.leadDays===''||v.leadDays===undefined?null:Number(v.leadDays)}):undefined}
    onBusyChange={setModalBusy}
    done={()=>{setModal(null);reloadAll();}}
   >
    {modal==='new'&&<><label>供应商名称<input name="name" required maxLength={100}/></label><label>尚达 PCM 供应商永久编号<input name="sourceId" required maxLength={200}/></label><p className="hint">由两系统交接资料提供，不能使用名称代替永久编号。</p></>}
     {modal!=='new'&&<div className="handover-target"><strong>{handoverSupplier?.name||'供应商名称暂未取得'}</strong><span>原采购负责人：{handoverSupplier?.buyer_name||'暂未取得'}</span></div>}
     <BuyerSelect/>
    {modal==='new'?(
     <><label>货期（天，选填）<input name="leadDays" type="number" min={0} max={3650} placeholder="如 15（下发订单时自动算最晚交期）"/></label><label>联系人<input name="contactName" maxLength={100}/></label><label>联系电话<input name="phone" maxLength={100}/></label></>
    ):(
     <label>交接原因<textarea name="reason" required maxLength={1000}/></label>
    )}
   </ManagementForm>
  </Modal>}
  {editingSupplier&&<SupplierLeadDaysModal supplier={editingSupplier} onClose={()=>setEditingSupplier(null)} done={()=>{setEditingSupplier(null);reloadAll();}}/>}
  {accountModal&&<Modal title="分配供应商账号" className="account-assignment" onClose={()=>setAccountModal(false)} busy={modalBusy}>
   <ManagementForm path="/admin/supplier-accounts" onBusyChange={setModalBusy} done={()=>{setAccountModal(false);reloadAll();}}>
    <label>使用人员姓名<span className="required-mark" aria-hidden="true"> *</span><input name="name" required maxLength={100}/></label>
    <label>登录账号<span className="required-mark" aria-hidden="true"> *</span><input name="username" minLength={3} required maxLength={100}/></label>
    <SelectField label="所属供应商" name="supplierId" required value={selectedSupplier} onChange={next=>{setSelectedSupplier(next);setSelectedBuyer('');}} placeholder="请选择供应商" options={(r.data??[]).filter(supplier=>supplier.active).map(supplier=>({value:supplier.id,label:supplier.name}))} unavailable={r.loading?'正在读取供应商…':r.error?'读取失败，请返回列表重试。':!r.data?.some(supplier=>supplier.active)?'请先建立有效供应商档案。':undefined}/>
    <BuyerSelect value={selectedBuyer} onChange={setSelectedBuyer} assignedBuyerId={owner?.buyer_id??undefined} assignedBuyerName={owner?.buyer_name??undefined} blocked={!owner}/>
    <label>初始密码（{PASSWORD_MIN_LENGTH} 至 128 位）<span className="required-mark" aria-hidden="true"> *</span><input name="password" type="password" required minLength={PASSWORD_MIN_LENGTH} maxLength={128} defaultValue={DEFAULT_SUPPLIER_PASSWORD} autoComplete="new-password"/></label>
    <p className="hint">初始密码默认为 {DEFAULT_SUPPLIER_PASSWORD}，可在保存前修改。首次登录后需改密；页面不会保存可回看的明文密码。</p>
   </ManagementForm>
  </Modal>}
  {reset&&<Modal title={'重置密码 · '+reset.display_name} onClose={()=>setReset(null)} busy={modalBusy}>
   <ManagementForm path={`/admin/users/${reset.id}/reset-password`} onBusyChange={setModalBusy} done={()=>{setReset(null);reloadAll();}}>
    <strong>{r.data?.find(supplier=>supplier.id===reset.supplier_id)?.name} · 登录账号：{reset.username}</strong>
    <div className="alert warning">保存后，此账号的现有登录会话立即失效，下次登录需修改初始密码。</div>
    <label>新初始密码（{PASSWORD_MIN_LENGTH} 至 128 位）<input name="password" type="password" required minLength={PASSWORD_MIN_LENGTH} maxLength={128} defaultValue={DEFAULT_SUPPLIER_PASSWORD} autoComplete="new-password"/></label>
    <p className="hint">新初始密码默认为 {DEFAULT_SUPPLIER_PASSWORD}，可在保存前修改。</p>
   </ManagementForm>
  </Modal>}
 </>;
}

function SupplierLeadDaysModal({supplier,onClose,done}:{supplier:Supplier;onClose:()=>void;done:()=>void}){
 const [leadDays,setLeadDays]=useState(supplier.lead_days!==null&&supplier.lead_days!==undefined?String(supplier.lead_days):'');
 const [contactName,setContactName]=useState(supplier.contact_name??'');
 const [phone,setPhone]=useState(supplier.phone??'');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[reqId,setReqId]=useState('');

 async function submit(e:FormEvent){
  e.preventDefault();
  setError('');setReqId('');
  const trimmed=leadDays.trim();
  const parsedLead=trimmed===''?null:Number(trimmed);
  if(parsedLead!==null&&(!Number.isInteger(parsedLead)||parsedLead<0||parsedLead>3650)){
   setError('货期天数请填写 0 到 3650 之间的整数');return;
  }
  setBusy(true);
  try{
   await api(`/suppliers/${supplier.id}`,'PATCH',{leadDays:parsedLead,contactName:contactName.trim(),phone:phone.trim()});
   done();
  }catch(err){
   setError((err as Error).message);
   setReqId(err instanceof ApiError?err.requestId:'');
  }finally{
   setBusy(false);
  }
 }

 return <Modal title={`维护货期与资料 · ${supplier.name}`} onClose={onClose} busy={busy}>
  <form className="form-stack" onSubmit={submit}>
   <label>货期（天）<input type="number" min={0} max={3650} value={leadDays} onChange={e=>setLeadDays(e.target.value)} placeholder="如 15（留空表示不自动计算）"/></label>
   <p className="hint">最晚交期为供应商首次下载日期加货期天数，变更款式改为供应商确认最新变更的日期加货期天数。</p>
   <label>联系人<input value={contactName} onChange={e=>setContactName(e.target.value)} maxLength={100}/></label>
   <label>联系电话<input value={phone} onChange={e=>setPhone(e.target.value)} maxLength={100}/></label>
   <Feedback error={error} requestId={reqId}/>
   <div className="button-group">
    <button className="button primary" disabled={busy}>{busy?'正在保存…':'保存设置'}</button>
    <button type="button" className="button" disabled={busy} onClick={onClose} data-dialog-safe-focus>取消</button>
   </div>
  </form>
 </Modal>;
}
