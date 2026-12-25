import {useLayoutEffect,useRef,useState} from 'react';
import type {WorkbenchMenuItem} from './WorkbenchMenu';
import {api,ApiError,type Supplier} from './api';
import {useResource,invalidateResource,Loading,ErrorBox,Empty,Badge} from './common';
import {useAuth} from './App';
import {Avatar} from './Avatar';
import {AccountStatusModal} from './AccountStatusModal';
import {AddInternalPerson,PurchaserManagement} from './PurchaserManagement';
import type {AccountRow} from './SuppliersPage';
import {Power, ArrowRight} from 'lucide-react';
import {WorkbenchChoices,WorkbenchSearch} from './ListWorkbench';
import {RecordWorkbench} from './RecordWorkbench';
import {usePeopleWorkbench} from './RecordWorkbenchConditions';

export function PeoplePage(){
 const {user}=useAuth();
 const isSuperAdmin=user.role==='superadmin';
 const r=useResource<AccountRow[]>('/admin/users');
 const suppliers=useResource<Supplier[]>('/suppliers');
 const [addingAdmin,setAddingAdmin]=useState(false),[togglingId,setTogglingId]=useState<string|null>(null);
 const [statusTarget,setStatusTarget]=useState<AccountRow|null>(null);
 const [section,setSection]=useState('all');
 const sectionPicker=useRef<HTMLDivElement>(null);
 const restoreFocus=useRef(false);
 useLayoutEffect(()=>{
  if(!restoreFocus.current)return;
  restoreFocus.current=false;
  sectionPicker.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({preventScroll:true});
 },[section]);
 const [error,setError]=useState(''),[reqId,setReqId]=useState('');
 const accountRows=r.data??[];
 const buyers=accountRows.filter(u=>u.role==='buyer'||u.is_buyer);
 const followers=accountRows.filter(u=>u.role==='follower'||u.is_follower);
 const otherInternals=accountRows.filter(u=>u.role==='admin'||u.role==='superadmin');
 const admins=usePeopleWorkbench(otherInternals);
 const navigation=<>
  <WorkbenchChoices label="人员分区" className="people-groups" groupRef={sectionPicker} value={section} options={[
   {value:'all',label:'全部'},
   {value:'buyers',label:'采购员',count:buyers.length,unit:' 人'},
   {value:'followers',label:'跟单员',count:followers.length,unit:' 人'},
   {value:'admins',label:'管理员',count:otherInternals.length,unit:' 人'},
  ]} onChange={next=>{if(next!==section){restoreFocus.current=true;setSection(next);}}}/>
  {r.data&&r.loading&&<span className="page-status">正在刷新…</span>}
 </>;
 const menuItems:WorkbenchMenuItem[]=[{label:'供应商账号',href:'/suppliers',icon:<ArrowRight size={16}/>}];
 const adminMenu=menuItems.slice();
 if(isSuperAdmin)adminMenu.unshift({label:'配置系统管理员',tone:'accent',run:()=>setAddingAdmin(true)});
 function reloadAll(){invalidateResource('/admin/users','/suppliers');r.reload();suppliers.reload();}
 async function toggle(u:AccountRow){
  if(togglingId)return;
  setError('');setReqId('');setTogglingId(u.id);
  try{await api('/admin/users/'+u.id,'PATCH',{active:!u.active});setStatusTarget(null);reloadAll();}
  catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{setTogglingId(null);}
 }
 return <>
  <h1 className="visually-hidden">内部人员权限</h1>
  {statusTarget&&<AccountStatusModal account={statusTarget} busy={!!togglingId} error={error} requestId={reqId} onCancel={()=>setStatusTarget(null)} onConfirm={()=>void toggle(statusTarget)}/>}
  {!r.data?r.loading?<Loading/>:<ErrorBox message={r.error||(suppliers.errorStatus===403?'当前账号无权读取供应商资料，请重新核对人员权限。':'人员名单暂未取得，请重试。')} requestId={r.errorRequestId||suppliers.errorRequestId} retry={reloadAll}/>:<>
   {r.error&&r.data&&<div className="list-error"><ErrorBox message={`${r.error}；下方保留了上次成功读取的权限记录。`} requestId={r.errorRequestId} retry={r.reload}/></div>}
   <div className="people-section" hidden={section!=='all'&&section!=='buyers'}>
    <PurchaserManagement users={accountRows} suppliers={suppliers.data} suppliersLoading={suppliers.loading} retrySuppliers={suppliers.error?suppliers.reload:undefined}
     navigation={(section==='all'||section==='buyers')&&navigation} menuItems={menuItems}/>
   </div>
   <div className="people-section" hidden={section!=='all'&&section!=='followers'}>
    <PurchaserManagement users={accountRows} follower navigation={section==='followers'&&navigation} menuItems={menuItems}/>
   </div>
   <div className="people-section" hidden={section!=='all'&&section!=='admins'}>
   <RecordWorkbench name="internal-admins" label="公司管理员权限" caption="公司管理员权限表" rows={admins.rows} rowKey={person=>person.id} rowLabel={person=>person.display_name} queryKey={admins.queryKey}
    fixed={{id:'person',label:'姓名',type:'person',width:164,render:person=><div className="buyer-chip"><Avatar name={person.display_name} url={person.avatar_url}/><h3>{person.display_name}</h3></div>}}
    fields={[
     {id:'role',label:'系统角色',type:'select',render:person=>person.role==='superadmin'?'超级管理员':person.role==='admin'?'系统管理员':'未授权'},
     {id:'status',label:'账号状态',type:'select',render:person=><Badge tone={person.active?'green':'amber'}>{person.active?'已启用':'已停用'}</Badge>},
     {id:'login',label:'登录方式',type:'text',render:()=> '飞书登录'},
    ]}
    rowMenu={isSuperAdmin?person=>person.role==='superadmin'?[]:[{label:person.active?'停用':'启用',icon:<Power size={16}/>,tone:person.active?'danger':'accent',disabled:togglingId===person.id,run:()=>{setError('');setReqId('');setStatusTarget(person);}}]:undefined}
    overview={<>{section==='admins'&&navigation}<h2>公司管理员权限</h2><span className="filter-hint">公司人员统一使用飞书登录</span></>}
    menuItems={adminMenu}
    filters={admins.conditions}
    search={<WorkbenchSearch matchFields={['person']} input={{'aria-label':'查找公司管理员',placeholder:'输入姓名',value:admins.search,onChange:event=>admins.setSearch(event.target.value)}} clear={admins.search?()=>admins.setSearch(''):undefined}/>}
    empty={<Empty>{admins.hasFilter?'没有找到匹配的人员。':'暂无其他公司人员权限记录。'}</Empty>}/>
   </div>
  </>}
  {addingAdmin&&<AddInternalPerson onClose={()=>setAddingAdmin(false)} done={()=>{setAddingAdmin(false);reloadAll();}}/>}
 </>;
}
