import {Component,lazy,Suspense,useEffect,useRef,useState,type FormEvent,type ReactNode,type RefObject} from 'react';
import {BrowserRouter,NavLink,Navigate,Route,Routes,Link,useLocation} from 'react-router-dom';
import {ClipboardText,Truck,Users,SignOut,ShieldCheck,Package,ArrowRight,ChatCircleDots,Bell,Question,GitDiff,ListChecks,SidebarSimple} from '@phosphor-icons/react';
import {api,ApiError,startServerTimeSync,thawBusinessRequests,freezeBusinessRequests,type User} from './api';
import {AuthContext,useAuth} from './auth-context';
export {useAuth} from './auth-context';
import {Avatar} from './Avatar';
import {BrandFacets} from './BrandFacets';
import {Login,type LoginOptionsState} from './Login';
import {clearResourceCache,setResourceIdentity,ErrorBox,Feedback,Loading,Modal,useResource} from './common';
import {HelpPanel,NotificationPanel} from './components/UtilityPanels';
import {OrderImagePreviewProvider} from './OrderImagePreview';
import type {OrderNotifications} from '../shared/order-notifications';
const OrdersPage=lazy(()=>import('./Orders').then(m=>({default:m.OrdersPage})));
const ShipmentsPage=lazy(()=>import('./Orders').then(m=>({default:m.ShipmentsPage})));
const OrderDetail=lazy(()=>import('./OrderDetail').then(m=>({default:m.OrderDetail})));
const ChangesPage=lazy(()=>import('./ChangesPage').then(m=>({default:m.ChangesPage})));
const SuppliersPage=lazy(()=>import('./SuppliersPage').then(m=>({default:m.SuppliersPage})));
const PeoplePage=lazy(()=>import('./PeoplePage').then(m=>({default:m.PeoplePage})));
const RecordsPage=lazy(()=>import('./RecordsPage').then(m=>({default:m.RecordsPage})));

class RouteErrorBoundary extends Component<{children:ReactNode},{failed:boolean}>{
 state={failed:false};
 static getDerivedStateFromError(){return {failed:true};}
 render(){
  return this.state.failed?<ErrorBox message="页面加载失败，请刷新重试。" retry={()=>window.location.reload()}/>:this.props.children;
 }
}

export function App(){
 const [user,setUser]=useState<User|null>(null);
 const [environment,setEnvironment]=useState('development');
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState('');
 const [errorReqId,setErrorReqId]=useState('');
 const [reauthOpen,setReauthOpen]=useState(false);
 const [loginOptions,setLoginOptions]=useState<LoginOptionsState>({status:'loading'});

 async function loadLoginOptions(){
  setLoginOptions({status:'loading'});
  try{
   const options=await api<{feishuConfigured:boolean;environment?:string}>('/auth/options','GET',undefined,{background:true});
   if(options.environment)setEnvironment(options.environment);
   setLoginOptions({status:options.feishuConfigured?'ready':'unavailable'});
  }catch(err){
   setLoginOptions({status:'error',requestId:err instanceof ApiError?err.requestId:''});
  }
 }

 const refresh=async()=>{
  try{
    const next=await api<User>('/auth/me');
    setUser(next);setResourceIdentity(next);thawBusinessRequests();
    setError('');setErrorReqId('');setReauthOpen(false);
   }catch(e){
    if(e instanceof ApiError&&e.status===401){clearResourceCache();setResourceIdentity(null);setUser(null);setReauthOpen(false);}
    else{setError((e as Error).message);setErrorReqId(e instanceof ApiError?e.requestId:'');}
   }
 };

 useEffect(()=>{
  void loadLoginOptions();
  startServerTimeSync();
  refresh().finally(()=>setLoading(false));
  const expired=()=>{
   // Lossless session recovery: preserve current mounted page & unsaved form drafts!
   setUser(current=>{
    if(current){setReauthOpen(true);return current;}
    clearResourceCache();
    return null;
   });
  };
  window.addEventListener('session-expired',expired);
  return()=>window.removeEventListener('session-expired',expired);
 },[]);

 if(loading)return <Loading/>;
 if(error)return <div className="login-wrap brand-wash"><ErrorBox message={error} requestId={errorReqId} retry={refresh}/></div>;
 if(!user)return <Login options={loginOptions} retryOptions={loadLoginOptions} onLogin={async()=>{clearResourceCache();await refresh();}}/>;

 return <AuthContext value={{user,environment,refresh}}>
  <BrowserRouter>
   <OrderImagePreviewProvider>
    {user.mustChangePassword?<PasswordPage/>:<Shell/>}
    {reauthOpen&&<ReauthModal user={user} onRecovered={next=>{setUser(next);setResourceIdentity(next);thawBusinessRequests();setReauthOpen(false);}} onAbandon={()=>{clearResourceCache();setResourceIdentity(null);setReauthOpen(false);setUser(null);}}/>}
   </OrderImagePreviewProvider>
  </BrowserRouter>
 </AuthContext>;
}

function ReauthModal({user,onRecovered,onAbandon}:{user:User;onRecovered:(next:User)=>void;onAbandon:()=>void}){
 const supplier=user.role==='supplier';
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[reqId,setReqId]=useState('');

 async function verifyAndRecover(){
  setBusy(true);setError('');setReqId('');
  try{
   const next=await api<User>('/auth/me');
   if(next.id!==user.id||next.role!==user.role||next.supplierId!==user.supplierId){
    setError('重新登录的账号与当前页面身份不一致。请使用原账号登录，或点击下方放弃未保存内容后切换账号。');
    return;
   }
   onRecovered(next);
  }catch(e){
   setError(e instanceof ApiError&&e.status===401?'尚未检测到有效登录，请先在新窗口完成飞书登录后再点恢复。':(e as Error).message);
   setReqId(e instanceof ApiError?e.requestId:'');
  }finally{setBusy(false);}
 }

 async function submitSupplier(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  const f=new FormData(e.currentTarget);
  setBusy(true);setError('');setReqId('');
  try{
   const next=await api<User>('/auth/login','POST',{username:user.username,password:f.get('password')});
   if(next.id!==user.id||next.role!==user.role||next.supplierId!==user.supplierId){
    setError('登录身份与原页面不一致，请点击下方切换账号。');
    return;
   }
   onRecovered(next);
  }catch(err){
   setError((err as Error).message);
   setReqId(err instanceof ApiError?err.requestId:'');
  }finally{setBusy(false);}
 }

 return <Modal title="登录已过期 · 原地恢复" busy={busy} onClose={()=>{}}>
  <div className="form-stack">
   <div className="alert warning">当前登录会话已失效。页面下方已填内容与草稿均已原地保留；完成重新登录后将解锁页面，不会自动重放您之前的提交。</div>
   {supplier?(
    <form className="form-stack" onSubmit={submitSupplier}>
     <label>当前供应商账号<input value={user.username} readOnly/></label>
     <label>密码<input name="password" type="password" autoComplete="current-password" required placeholder="请输入密码以恢复当前页面" data-dialog-safe-focus/></label>
     <Feedback error={error} requestId={reqId}/>
     <button className="button primary full" disabled={busy}>{busy?'正在验证…':'重新登录并恢复页面'}</button>
    </form>
   ):(
    <>
     <p className="hint">请点击下方按钮在新窗口完成飞书登录，完成后返回此处点击“恢复当前页面”。</p>
     <a className="button full" href="/api/auth/feishu/start" target="_blank" rel="noopener noreferrer" data-dialog-safe-focus>在新窗口打开飞书登录 <ArrowRight/></a>
     <Feedback error={error} requestId={reqId}/>
     <button className="button primary full" type="button" disabled={busy} onClick={verifyAndRecover}>{busy?'正在核实登录态…':'我已完成飞书登录，恢复当前页面'}</button>
    </>
   )}
   <button className="text-button" type="button" disabled={busy} onClick={onAbandon}>放弃未保存内容，返回登录页切换账号</button>
  </div>
 </Modal>;
}

function PasswordPage(){
 const {refresh}=useAuth();const [busy,setBusy]=useState(false),[error,setError]=useState(''),[reqId,setReqId]=useState('');
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const f=new FormData(e.currentTarget);
  if(f.get('new')!==f.get('repeat')){setError('两次新密码不一致');return;}
  setBusy(true);setError('');setReqId('');
  try{await api('/auth/password','POST',{newPassword:f.get('new')});await refresh();}
  catch(err){setError((err as Error).message);setReqId(err instanceof ApiError?err.requestId:'');}
  finally{setBusy(false);}
 }
 return <div className="login-wrap brand-wash">
  <main className="login-card">
   <h1>先设置自己的密码</h1>
   <p className="muted">请设置新密码后进入订单。</p>
   <form className="form-stack" onSubmit={submit}>
    <label>新密码（至少10位）<input name="new" type="password" minLength={10} maxLength={128} autoComplete="new-password" required/></label>
    <label>再次输入新密码<input name="repeat" type="password" autoComplete="new-password" required/></label>
    <Feedback error={error} requestId={reqId}/>
    <button className="button primary" disabled={busy}>保存并进入系统</button>
   </form>
   <button className="text-button" onClick={async()=>{await api('/auth/logout','POST',{});clearResourceCache();await refresh();}}>退出登录</button>
  </main>
 </div>;
}

type ShellLink=readonly [string,string,typeof ClipboardText];

function Shell(){
 const {user,refresh}=useAuth();
 const supplier=user.role==='supplier',follower=user.role==='follower',isAdmin=user.role==='admin'||user.role==='superadmin';
 const loc=useLocation();
 const [helpOpen,setHelpOpen]=useState(false),helpTrigger=useRef<HTMLButtonElement>(null);
 const [sidebarCollapsed,setSidebarCollapsed]=useState(()=>{
  try{return localStorage.getItem('srm-sidebar-collapsed')==='true';}catch{return false;}
 });
 useEffect(()=>{try{localStorage.setItem('srm-sidebar-collapsed',String(sidebarCollapsed));}catch{}},[sidebarCollapsed]);
 const primaryLinks:readonly ShellLink[]=supplier
  ?[['/orders','我的订单',ClipboardText],['/replies','待我回复',ChatCircleDots],['/changes','变更记录',GitDiff],['/shipments','发货记录',Truck]]
  :follower?[['/orders','采购订单',ClipboardText]]
  :[['/orders','采购订单',ClipboardText],['/changes','变更记录',GitDiff],['/shipments','发货记录',Truck],['/suppliers','供应商管理',Users]];
 const systemLinks:readonly ShellLink[]=isAdmin?[['/people','内部人员权限',ShieldCheck],['/records','系统记录',ListChecks]]:[];
 const allLinks=[...primaryLinks,...systemLinks];
 const logout=async()=>{await api('/auth/logout','POST',{});clearResourceCache();await refresh();};
 const navActive=(to:string)=>to==='/people'&&(loc.pathname==='/people'||loc.pathname==='/accounts')||to==='/records'&&(loc.pathname==='/records'||loc.pathname==='/integration'||loc.pathname==='/audit');
 return <div className={'app-shell brand-wash '+(supplier?'supplier-mode ':'')+(sidebarCollapsed?'nav-collapsed':'')}>
  <BrandFacets/>
  <a href="#main" className="skip-link">跳到主要内容</a>
  <aside className="sidebar">
   <div className="sidebar-brand-row"><Link to="/orders" className="brand"><span className="brand-mark"><Package size={23} weight="bold"/></span><span className="brand-copy">尚达SRM</span></Link><button type="button" className="sidebar-toggle icon-button" aria-label={sidebarCollapsed?'展开侧栏':'收起侧栏'} aria-expanded={!sidebarCollapsed} onClick={()=>setSidebarCollapsed(value=>!value)}><SidebarSimple size={20}/></button></div>
   <nav aria-label="主导航">
    <div className="nav-label">{supplier?'我的工作':'业务协同'}</div>
    {primaryLinks.map(([to,name,Icon])=><NavLink key={to} to={to} title={name} className={({isActive})=>'nav-item '+(isActive?'active':'')}><Icon size={20}/><span>{name}</span></NavLink>)}
    {systemLinks.length>0&&<>
     <div className="nav-label nav-group-label">系统管理</div>
     {systemLinks.map(([to,name,Icon])=><NavLink key={to} to={to} title={name} className={({isActive})=>'nav-item '+(isActive||navActive(to)?'active':'')}><Icon size={20}/><span>{name}</span></NavLink>)}
    </>}
   </nav>
  </aside>
  <div className="workspace">
   <Topbar user={user} supplier={supplier} links={allLinks} pathname={loc.pathname} helpOpen={helpOpen} helpTrigger={helpTrigger} onHelp={()=>setHelpOpen(value=>!value)} onLogout={logout}/>
   <div className={'workspace-body'+(helpOpen?' help-open':'')}>
    <main id="main" className="main-content">
     <RouteErrorBoundary key={location.pathname}><Suspense fallback={<Loading/>}><Routes>
      <Route path="/" element={<Navigate to={supplier?'/replies':'/orders'} replace/>}/>
      <Route path="/order" element={<Navigate to={{pathname:'/orders',search:location.search,hash:location.hash}} replace/>}/>
      <Route path="/orders" element={<OrdersPage/>}/>
      <Route path="/orders/:id" element={<OrderDetail/>}/>
      {!follower&&<Route path="/changes" element={<ChangesPage/>}/>}
      {!follower&&<Route path="/shipments" element={<ShipmentsPage/>}/>}
      {!follower&&<Route path="/replies" element={<OrdersPage replies/>}/>}
      {!supplier&&!follower&&<Route path="/suppliers" element={<SuppliersPage/>}/>}
      {isAdmin&&<>
       <Route path="/people" element={<PeoplePage/>}/>
       <Route path="/accounts" element={<PeoplePage/>}/>
       <Route path="/records" element={<RecordsPage/>}/>
       <Route path="/integration" element={<RecordsPage defaultTab="integration"/>}/>
       <Route path="/audit" element={<RecordsPage defaultTab="audit"/>}/>
      </>}
      <Route path="*" element={<Navigate to={supplier?'/replies':'/orders'} replace/>}/>
     </Routes></Suspense></RouteErrorBoundary>
    </main>
    {helpOpen&&!follower&&<HelpPanel supplier={supplier} pathname={loc.pathname} trigger={helpTrigger} onClose={()=>setHelpOpen(false)}/>}
   </div>
  </div>
  {supplier&&<nav className="mobile-nav" aria-label="手机导航">{primaryLinks.map(([to,name,Icon])=><NavLink to={to} key={to}><Icon size={22}/>{name}</NavLink>)}</nav>}
 </div>;
}

function Topbar({user,supplier,links,pathname,helpOpen,helpTrigger,onHelp,onLogout}:{user:User;supplier:boolean;links:readonly ShellLink[];pathname:string;helpOpen:boolean;helpTrigger:RefObject<HTMLButtonElement|null>;onHelp:()=>void;onLogout:()=>Promise<void>}){
 const notificationTrigger=useRef<HTMLButtonElement>(null),[notificationsOpen,setNotificationsOpen]=useState(false);
 const follower=user.role==='follower';
 const notifications=useResource<OrderNotifications>(follower?null:'/orders/notifications',{cache:false,refreshOnInvalidation:true,background:true});
 const {reload:reloadNotifications}=notifications;
 useEffect(()=>{
  function refreshVisible(){if(document.visibilityState==='visible')reloadNotifications();}
  if(follower)return;
  const timer=window.setInterval(refreshVisible,60_000);
  document.addEventListener('visibilitychange',refreshVisible);
  return()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',refreshVisible);};
 },[follower,reloadNotifications]);
 const pendingCount=notifications.error?0:notifications.data?.total??0;
 const current=pathname.startsWith('/orders/')?'订单详情'
  :pathname==='/accounts'?'内部人员权限'
  :(pathname==='/integration'||pathname==='/audit')?'系统记录'
  :links.find(link=>link[0]===pathname)?.[1]??(supplier?'我的订单':'采购订单');
 return <header className="topbar">
  <div className="topbar-left">
   <span className="breadcrumb"><Link to="/orders">协作中心</Link> <span>/</span> {current}</span>
  </div>
  <div className="topbar-actions">
   {!follower&&<button ref={helpTrigger} className="icon-button" aria-label="帮助" aria-expanded={helpOpen} aria-controls={helpOpen?'page-help-panel':undefined} onClick={()=>{setNotificationsOpen(false);onHelp();}}><Question size={20}/></button>}
   {!follower&&<button ref={notificationTrigger} className="icon-button notification-trigger" aria-label="通知中心" aria-description={pendingCount?`${pendingCount} 笔待办订单`:undefined} aria-expanded={notificationsOpen} aria-controls={notificationsOpen?'notification-panel':undefined} onClick={()=>{
    if(helpOpen)onHelp();
    if(!notificationsOpen&&!notifications.loading)reloadNotifications();
    setNotificationsOpen(!notificationsOpen);
   }}><Bell size={20}/>{pendingCount>0&&<span className="notification-count" aria-hidden="true">{pendingCount>99?'99+':pendingCount}</span>}</button>}
   <div className="user-menu"><Avatar name={user.name} url={user.avatarUrl}/><span>{user.name}<small>{supplier?'供应商':follower?'跟单员':user.role==='superadmin'?'超级管理员':user.role==='admin'?'管理员':'采购负责人'}</small></span><button className="icon-button" aria-label="退出登录" onClick={onLogout}><SignOut size={21}/></button></div>
  </div>
  {notificationsOpen&&<NotificationPanel supplier={supplier} resource={notifications} trigger={notificationTrigger} onClose={()=>setNotificationsOpen(false)}/>}
 </header>;
}
