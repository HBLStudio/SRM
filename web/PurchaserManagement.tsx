import {useState,type ReactNode} from 'react';
import {RotateCw as ArrowClockwise} from 'lucide-react';
import {api} from './api';
import {useResource,Loading,ErrorBox,Empty,Modal,Feedback,Badge} from './common';
import {Avatar} from './Avatar';
import {WorkbenchSearch} from './ListWorkbench';
import {RecordWorkbench} from './RecordWorkbench';
import type {WorkbenchMenuItem} from './WorkbenchMenu';
import {usePeopleWorkbench} from './RecordWorkbenchConditions';

type Employee={unionId:string;name:string;active:boolean|null;avatarUrl:string|null;role:string|null};
type Account={id:string;display_name:string;role:string;is_buyer?:boolean;is_follower?:boolean;active:boolean;avatar_url?:string|null};
type SupplierOwner={id:string;buyer_id:string|null};

export function AddInternalPerson({onClose,done}:{onClose:()=>void;done:()=>void}){
 const [busy,setBusy]=useState(false);
 return <Modal title="配置系统管理员" onClose={onClose} busy={busy}>
  <DirectoryPicker done={done} onBusyChange={setBusy}/>
 </Modal>;
}

function DirectoryPicker({done,onBusyChange}:{done:()=>void;onBusyChange:(busy:boolean)=>void}){
 const r=useResource<Employee[]>('/admin/feishu-users',{cache:false});
 const [search,setSearch]=useState(''),[selected,setSelected]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const people=(r.data??[]).filter(person=>person.name.includes(search.trim()));
 function unavailable(person:Employee){
  if(person.active!==true)return person.active===false?'已离职或飞书账号已停用':'飞书账号状态待核实';
  if(person.role==='admin')return '已是系统管理员';
  if(person.role==='superadmin')return '超级管理员';
  return '';
 }
 const chosen=r.data?.find(person=>person.unionId===selected&&!unavailable(person));
 async function save(){
  if(!chosen||r.loading||r.error)return;
  setBusy(true);onBusyChange(true);setError('');
  try{await api('/admin/internal-accounts','POST',{unionId:chosen.unionId,role:'admin'});done();}
  catch(e){setError((e as Error).message);}finally{setBusy(false);onBusyChange(false);}
 }
 function reload(){setSelected('');setError('');r.reload();}
 return <div className="form-stack">
  <p className="hint">每次打开均读取最新飞书通讯录。搜索姓名后选择一名在职人员，配置系统管理员角色。</p>
  <div className="directory-search"><label>搜索通讯录姓名<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="输入姓名" disabled={busy}/></label><button className="button" type="button" onClick={reload} disabled={busy||r.loading}><ArrowClockwise/>重新读取通讯录</button></div>
  {r.loading?<Loading/>:r.error?<ErrorBox message={r.error}/>:<div className="directory-choices" role="group" aria-label="飞书通讯录人员">
   {people.length?people.map(person=>{const reason=unavailable(person);return <label className="directory-person" key={person.unionId}>
    <input type="radio" name="directory-person" aria-label={`选择${person.name}`} value={person.unionId} checked={selected===person.unionId} disabled={busy||!!reason} onChange={()=>setSelected(person.unionId)}/>
    <Avatar name={person.name} url={person.avatarUrl}/><span className="grow"><strong>{person.name}</strong><small>{reason||'在职 · 可添加'}</small></span>
   </label>;}):<Empty>{search.trim()?'没有找到符合姓名的人员。':'当前可见通讯录中没有人员。'}</Empty>}
  </div>}
  {chosen&&<p className="hint" role="status">已选择：{chosen.name}</p>}
  <Feedback error={error}/><button className="button primary full" type="button" disabled={!chosen||busy||r.loading||!!r.error} onClick={save}>{busy?'正在保存…':'保存管理员角色'}</button>
 </div>;
}

export function PurchaserManagement({users,suppliers,suppliersLoading,retrySuppliers,follower=false,navigation,menuItems}:{
 users:Account[];suppliers?:SupplierOwner[]|null;suppliersLoading?:boolean;retrySuppliers?:()=>void;follower?:boolean;navigation?:ReactNode;menuItems:WorkbenchMenuItem[];
}){
 const title=follower?'跟单员':'采购员';
 const people=users.filter(person=>follower?person.role==='follower'||person.is_follower:person.role==='buyer'||person.is_buyer);
 const list=usePeopleWorkbench(people);
 const counts=new Map<string,number>();
 for(const supplier of suppliers??[]){
  if(supplier.buyer_id)counts.set(supplier.buyer_id,(counts.get(supplier.buyer_id)??0)+1);
 }
 const unavailable=!suppliers||suppliersLoading||!!retrySuppliers;
 return <RecordWorkbench name={follower?'followers':'purchasers'} label={`${title}名单`} caption={`${title}名单`} rows={list.rows} rowKey={person=>person.id} rowLabel={person=>person.display_name} queryKey={list.queryKey}
   fixed={{id:'person',label:'姓名',type:'person',width:164,render:person=><div className="buyer-chip"><Avatar name={person.display_name} url={person.avatar_url}/><h3>{person.display_name}</h3></div>}}
   fields={[
    ...(!follower?[{id:'suppliers',label:'负责供应商',type:'number' as const,width:136,render:(person:Account)=>unavailable?'—':`${counts.get(person.id)??0} 家`}]:[]),
    {id:'status',label:'账号状态',type:'select',render:person=><Badge tone={person.active?'green':'amber'}>{person.active?'已启用':'已停用'}</Badge>},
    {id:'login',label:'登录方式',type:'text',render:()=> '飞书登录'},
   ]}
   overview={<>{navigation}<h2>{title}名单</h2>
    {!follower&&unavailable?<span className="workbench-scope-status" role="status">
     {suppliersLoading?'正在读取负责供应商数量…':<>负责供应商数量暂未取得 {retrySuppliers&&<button type="button" className="text-button" onClick={retrySuppliers}>重试</button>}</>}
    </span>:<span className="filter-hint">在尚达 PCM 维护，自动同步至 SRM</span>}
   </>}
   menuItems={menuItems}
   filters={list.conditions}
   search={<WorkbenchSearch matchFields={['person']} input={{'aria-label':`查找${title}`,value:list.search,onChange:event=>list.setSearch(event.target.value),placeholder:'输入姓名'}} clear={list.search?()=>list.setSearch(''):undefined}/>}
   empty={<Empty>{list.hasFilter?`没有符合条件的${title}。`:`暂无${title}。`}</Empty>}/>;
}
