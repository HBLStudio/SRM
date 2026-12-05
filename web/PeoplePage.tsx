import {useState} from 'react';
import {Link} from 'react-router-dom';
import {ArrowRight} from '@phosphor-icons/react';
import {api,ApiError,type Supplier} from './api';
import {useResource,invalidateResource,PageHead,Loading,ErrorBox,Empty,Feedback,Badge} from './common';
import {useAuth} from './App';
import {Avatar} from './Avatar';
import {AddInternalPerson,PurchaserManagement} from './PurchaserManagement';
import type {AccountRow} from './SuppliersPage';
import {Power} from 'lucide-react';
import {WorkbenchSearch} from './ListWorkbench';
import {RecordWorkbench} from './RecordWorkbench';
import {usePeopleWorkbench} from './RecordWorkbenchConditions';

export function PeoplePage(){
 const {user}=useAuth();
 const isSuperAdmin=user.role==='superadmin';
 const r=useResource<AccountRow[]>('/admin/users');
 const suppliers=useResource<Supplier[]>('/suppliers');
 const [addingAdmin,setAddingAdmin]=useState(false),[togglingId,setTogglingId]=useState<string|null>(null);
 const [error,setError]=useState(''),[reqId,setReqId]=useState('');
 const accountRows=r.data??[];
 const buyers=accountRows.filter(u=>u.role==='buyer'||u.is_buyer);
 const followers=accountRows.filter(u=>u.role==='follower'||u.is_follower);
 const otherInternals=accountRows.filter(u=>u.role==='admin'||u.role==='superadmin');
 const admins=usePeopleWorkbench(otherInternals);
 function reloadAll(){invalidateResource('/admin/users','/suppliers');r.reload();suppliers.reload();}
 async function toggle(u:AccountRow){
  if(togglingId)return;
  setError('');setReqId('');setTogglingId(u.id);
  try{await api('/admin/users/'+u.id,'PATCH',{active:!u.active});reloadAll();}
  catch(e){setError((e as Error).message);setReqId(e instanceof ApiError?e.requestId:'');}
  finally{setTogglingId(null);}
 }
 return <>
  <PageHead title="内部人员权限" status={r.data?<span className="page-status">{r.error?'读取失败 · 已保留内容 · ':r.loading?'正在刷新 · ':''}采购员 {buyers.length} 人 · 跟单员 {followers.length} 人 · 管理员 {otherInternals.length} 人</span>:undefined} action={<Link className="button" to="/suppliers">前往管理供应商账号<ArrowRight size={16}/></Link>}/>
  <Feedback error={error} requestId={reqId}/>
  {r.loading&&!r.data?<Loading/>:r.error&&!r.data?<ErrorBox message={r.error} requestId={r.errorRequestId} retry={r.reload}/>:<>
   {r.error&&r.data&&<div className="list-error"><ErrorBox message={`${r.error}；下方保留了上次成功读取的权限记录。`} requestId={r.errorRequestId} retry={r.reload}/></div>}
   <PurchaserManagement users={accountRows} suppliers={suppliers.data} suppliersUnavailable={!!suppliers.error||suppliers.loading}/>
   <PurchaserManagement users={accountRows} follower/>
   <RecordWorkbench name="internal-admins" label="公司管理员权限" caption="公司管理员权限表" rows={admins.rows} rowKey={person=>person.id} rowLabel={person=>person.display_name} queryKey={admins.queryKey}
    fixed={{id:'person',label:'姓名',type:'person',width:164,render:person=><div className="buyer-chip"><Avatar name={person.display_name} url={person.avatar_url}/><h3>{person.display_name}</h3></div>}}
    fields={[
     {id:'role',label:'系统角色',type:'select',render:person=>person.role==='superadmin'?'超级管理员':person.role==='admin'?'系统管理员':'未授权'},
     {id:'status',label:'账号状态',type:'select',render:person=><Badge tone={person.active?'green':'amber'}>{person.active?'已启用':'已停用'}</Badge>},
     {id:'login',label:'登录方式',type:'text',render:()=> '飞书登录'},
    ]}
    rowMenu={isSuperAdmin?person=>person.role==='superadmin'?[]:[{label:person.active?'停用':'启用',icon:<Power size={16}/>,disabled:togglingId===person.id,run:()=>void toggle(person)}]:undefined}
    overview={<><h2>公司管理员权限</h2><span className="filter-hint">公司人员统一使用飞书登录</span></>}
    filters={admins.conditions}
    search={<WorkbenchSearch input={{'aria-label':'查找公司管理员',placeholder:'输入姓名',value:admins.search,onChange:event=>admins.setSearch(event.target.value)}} clear={admins.search?()=>admins.setSearch(''):undefined}/>}
    primary={isSuperAdmin&&<button className="button" onClick={()=>setAddingAdmin(true)}>配置系统管理员</button>}
    empty={<Empty>{admins.hasFilter?'没有找到匹配的人员。':'暂无其他公司人员权限记录。'}</Empty>}/>
  </>}
  {addingAdmin&&<AddInternalPerson onClose={()=>setAddingAdmin(false)} done={()=>{setAddingAdmin(false);reloadAll();}}/>}
 </>;
}
