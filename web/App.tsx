import {Component,lazy,Suspense,useEffect,useRef,useState,type FormEvent,type ReactNode,type RefObject} from 'react';
import {BrowserRouter,NavLink,Navigate,Route,Routes,Link,useLocation,useParams} from 'react-router-dom';
import {ClipboardList as ClipboardText, ClipboardPenLine, Truck, Users, LogOut as SignOut, ShieldCheck, ArrowRight, Bell, BookOpen, CircleHelp as Question, GitCompareArrows as GitDiff, ListChecks, PackageCheck, PackageOpen, PanelLeft as SidebarSimple, Activity} from 'lucide-react';
import {api,ApiError,startServerTimeSync,thawBusinessRequests,freezeBusinessRequests,type User} from './api';
import {AuthContext,useAuth} from './auth-context';
import type {ReceiptSession} from './GoodsPage';
import {WorkbenchMemory,type WorkbenchVisit} from './useWorkbenchReturn';
import {orderListLink} from './order-list-links';
import {useBeforeUnloadGuard} from './useDetailShortcuts';
import {useBehaviorActivity} from './useBehaviorActivity';
export {useAuth} from './auth-context';
import {Avatar} from './Avatar';
import {BrandFacets} from './BrandFacets';
import {FeishuLoginLink,Login,type LoginOptionsState} from './Login';
import {clearResourceCache,setResourceIdentity,ErrorBox,Feedback,Loading,Modal,useResource} from './common';
import {HelpPanel,NotificationPanel} from './components/UtilityPanels';
import {OrderImagePreviewProvider} from './OrderImagePreview';
import type {OrderNotifications} from '../shared/order-notifications';
import {PASSWORD_MIN_LENGTH} from '../shared/contracts';
import {Eye,EyeOff} from 'lucide-react';
function LegacyOrderRedirect(){
 const {id}=useParams();
 return <Navigate to={id?orderListLink(id):'/orders'} replace/>;
}

const OrdersPage=lazy(()=>import('./Orders').then(m=>({default:m.OrdersPage})));
const ShipmentsPage=lazy(()=>import('./Orders').then(m=>({default:m.ShipmentsPage})));
const ShipmentExceptionsPage=lazy(()=>import('./ShipmentExceptionsPage').then(module=>({default:module.ShipmentExceptionsPage})));
const ShipmentWorkbenchPage=lazy(()=>import('./ShipmentWorkbenchPage').then(m=>({default:m.ShipmentWorkbenchPage})));
const ChangesPage=lazy(()=>import('./ChangesPage').then(m=>({default:m.ChangesPage})));
const GoodsPage=lazy(()=>import('./GoodsPage').then(module=>({default:module.GoodsPage})));
const ReceiptWorkbench=lazy(()=>import('./GoodsPage').then(module=>({default:module.ReceiptWorkbench})));
const SuppliersPage=lazy(()=>import('./SuppliersPage').then(m=>({default:m.SuppliersPage})));
const PeoplePage=lazy(()=>import('./PeoplePage').then(m=>({default:m.PeoplePage})));
const RecordsPage=lazy(()=>import('./RecordsPage').then(m=>({default:m.RecordsPage})));
const BehaviorAssessmentPage=lazy(()=>import('./BehaviorAssessmentPage').then(m=>({default:m.BehaviorAssessmentPage})));

class RouteErrorBoundary extends Component<{children:ReactNode},{failed:boolean}>{
 state={failed:false};
 static getDerivedStateFromError(){return {failed:true};}
 render(){
  return this.state.failed?<ErrorBox message="页面加载失败，请刷新重试。" retry={()=>window.location.reload()}/>:this.props.children;
 }
}

type LoginCheckState='checking'|'slow'|'ready'|{message:string;requestId:string};
export type InitialLoginCheck={started:number;result:Promise<User>};

async function checkIdentity(first:InitialLoginCheck|undefined,isCurrent:()=>boolean){
 if(!first)return api<User>('/auth/me','GET',undefined,{timeoutMs:8000});
 try{return await first.result;}
 catch(error){
  if(!(error instanceof ApiError)||!isCurrent())throw error;
  if(!['timeout','network'].includes(error.kind)&&![502,503,504].includes(error.status))throw error;
  if(error.kind!=='timeout')await new Promise(resolve=>window.setTimeout(resolve,350));
  const remaining=Math.floor(8000-(performance.now()-first.started));
  if(!isCurrent()||remaining<500)throw error;
  return api<User>('/auth/me','GET',undefined,{timeoutMs:remaining});
 }
}

function LoginCheck({state,retry}:{state:Exclude<LoginCheckState,'ready'>;retry:()=>void}){
 const failed=typeof state==='object';
 return <main className="login-check" aria-labelledby="login-check-title">
  <div className="login-check-content">
   <h1 id="login-check-title"><img src="/brand/srm-app-icon.svg" alt="" width="36" height="36"/>尚达 SRM</h1>
   {failed?<>
    <h2>暂时无法确认登录状态</h2>
    <ErrorBox message={state.message} requestId={state.requestId}/>
   </>:<div role="status" aria-live="polite">
    <div className="login-check-progress" aria-hidden="true"/>
    <p>正在检查登录状态…</p>
    {state==='slow'&&<p className="hint">响应较慢，可以继续等待或重试。</p>}
   </div>}
   {state!=='checking'&&<button type="button" className="button primary" onClick={retry}>重试</button>}
  </div>
 </main>;
}

export function App({initialCheck}:{initialCheck?:InitialLoginCheck}){
 const [user,setUser]=useState<User|null>(null);
 const [environment,setEnvironment]=useState('development');
 const [loginCheck,setLoginCheck]=useState<LoginCheckState>('checking');
 const latestCheck=useRef(0);
 const [reauthOpen,setReauthOpen]=useState(false);
 const [loginOptions,setLoginOptions]=useState<LoginOptionsState>({status:'loading'});

 async function loadLoginOptions(){
  setLoginOptions({status:'loading'});
  try{
   const options=await api<{feishuConfigured:boolean;feishuLocalPreview?:boolean;environment?:string}>('/auth/options','GET',undefined,{background:true,timeoutMs:8000});
   if(options.environment)setEnvironment(options.environment);
   const localPreview=options.environment==='production'&&['127.0.0.1','localhost'].includes(window.location.hostname);
   setLoginOptions({status:!options.feishuConfigured?'unavailable':localPreview&&!options.feishuLocalPreview?'previewDisabled':'ready'});
  }catch(err){
   setLoginOptions({status:'error',requestId:err instanceof ApiError?err.requestId:''});
  }
 }

 const refresh=async(first?:typeof initialCheck)=>{
  const attempt=++latestCheck.current;
  if(loginCheck!=='ready')setLoginCheck('checking');
  try{
   const next=await checkIdentity(first,()=>attempt===latestCheck.current);
   if(attempt!==latestCheck.current)return;
   setUser(next);setResourceIdentity(next);thawBusinessRequests();
  }catch(err){
   if(attempt!==latestCheck.current)return;
   if(!(err instanceof ApiError&&err.status===401)){
    setLoginCheck({message:err instanceof ApiError&&err.kind==='timeout'?'检查超时，请稍后重试。':(err as Error).message,requestId:err instanceof ApiError?err.requestId:''});
    return;
   }
   clearResourceCache();setResourceIdentity(null);setUser(null);
  }
  setReauthOpen(false);setLoginCheck('ready');
 };

 useEffect(()=>{
  void refresh(initialCheck);
  void loadLoginOptions();
  const stopTimeSync=startServerTimeSync();
  const expired=()=>{
   // Lossless session recovery: preserve current mounted page & unsaved form drafts!
   setUser(current=>{
    if(current){setReauthOpen(true);return current;}
    clearResourceCache();
    return null;
   });
  };
  window.addEventListener('session-expired',expired);
  return()=>{latestCheck.current++;stopTimeSync();window.removeEventListener('session-expired',expired);};
 },[]);

 useEffect(()=>{
  if(loginCheck!=='ready'){
   document.title='尚达 SRM | 检查登录状态';
   if(loginCheck!=='checking')return;
   const elapsed=initialCheck&&latestCheck.current===1?performance.now()-initialCheck.started:0;
   const timer=window.setTimeout(()=>setLoginCheck(current=>current==='checking'?'slow':current),Math.max(0,3000-elapsed));
   return()=>window.clearTimeout(timer);
  }
  if(!user){document.title='尚达 SRM | 登录';return;}
  if(user.mustChangePassword)document.title='尚达 SRM | 修改初始密码';
 },[loginCheck,user,initialCheck]);

 if(loginCheck!=='ready')return <LoginCheck state={loginCheck} retry={()=>{
  if(loginOptions.status==='error')void loadLoginOptions();
  void refresh();
 }}/>;
 if(!user)return <Login options={loginOptions} retryOptions={loadLoginOptions} onLogin={async()=>{clearResourceCache();await refresh();}}/>;

 return <AuthContext value={{user,environment,refresh}}>
  <BrowserRouter>
   <OrderImagePreviewProvider>
    {user.mustChangePassword?<PasswordPage/>:<Shell key={`${user.role}:${user.id}`}/>}
    {reauthOpen&&<ReauthModal user={user} options={loginOptions} onRecovered={next=>{setUser(next);setResourceIdentity(next);thawBusinessRequests();setReauthOpen(false);}} onAbandon={()=>{clearResourceCache();setResourceIdentity(null);setReauthOpen(false);setUser(null);}}/>}
   </OrderImagePreviewProvider>
  </BrowserRouter>
 </AuthContext>;
}

function ReauthModal({user,options,onRecovered,onAbandon}:{user:User;options:LoginOptionsState;onRecovered:(next:User)=>void;onAbandon:()=>void}){
 const supplier=user.role==='supplier';
 const [confirmAbandon,setConfirmAbandon]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[reqId,setReqId]=useState('');

 async function verifyAndRecover(){
  setBusy(true);setError('');setReqId('');
  try{
   const next=await api<User>('/auth/me');
   if(next.id!==user.id||next.role!==user.role||next.supplierId!==user.supplierId||Boolean(next.allSuppliers)!==Boolean(user.allSuppliers)){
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
   if(next.id!==user.id||next.role!==user.role||next.supplierId!==user.supplierId||Boolean(next.allSuppliers)!==Boolean(user.allSuppliers)){
    setError('登录身份与原页面不一致，请点击下方切换账号。');
    return;
   }
   onRecovered(next);
  }catch(err){
   setError((err as Error).message);
   setReqId(err instanceof ApiError?err.requestId:'');
  }finally{setBusy(false);}
 }

 return <Modal title="登录已过期 · 原地恢复" busy={busy}>
  <div className="form-stack">
   <div className="alert warning">当前登录会话已失效。页面下方已填内容与草稿均已原地保留；完成重新登录后将解锁页面，不会自动重放您之前的提交。</div>
   {supplier?(
    <form className="form-stack" onSubmit={submitSupplier}>
     <label>当前供应商账号<input value={user.username} readOnly/></label>
     <label>密码<input name="password" type="password" autoComplete="current-password" required placeholder="请输入密码以恢复当前页面" data-dialog-safe-focus/></label>
     <Feedback error={error} requestId={reqId}/>
     <button className="button primary full" disabled={busy}>{busy?'正在验证…':'重新登录并恢复页面'}</button>
    </form>
   ):options.status!=='ready'?<p role="status">{options.status==='previewDisabled'?'本机飞书登录尚未启用。':'飞书登录暂不可用。'}</p>:(
    <>
     <p className="hint">请点击下方按钮在新窗口完成飞书登录，完成后返回此处点击“恢复当前页面”。</p>
     <FeishuLoginLink recover/>
     <Feedback error={error} requestId={reqId}/>
     <button className="button primary full" type="button" disabled={busy} onClick={verifyAndRecover}>{busy?'正在核实登录态…':'我已完成飞书登录，恢复当前页面'}</button>
    </>
   )}
   <button className="text-button" type="button" disabled={busy} onClick={()=>setConfirmAbandon(true)}>放弃未保存内容，返回登录页切换账号</button>
   {confirmAbandon&&<Modal title="放弃未保存内容？" onClose={()=>setConfirmAbandon(false)} footer={<div className="panel-actions">
    <button type="button" className="button" data-dialog-safe-focus onClick={()=>setConfirmAbandon(false)}>继续恢复</button>
    <button type="button" className="button caution" onClick={onAbandon}>放弃并切换账号</button>
   </div>}><p>切换账号后，当前页面尚未保存的输入将丢失。</p></Modal>}
  </div>
 </Modal>;
}

function NewPasswordInput({repeat=false,busy,mismatch=false,onChange}:{repeat?:boolean;busy:boolean;mismatch?:boolean;onChange:()=>void}){
 const [visible,setVisible]=useState(false);
 const name=repeat?'repeat':'new';
 const label=repeat?'再次输入新密码':'新密码';
 const toggleLabel=`${visible?'隐藏':'显示'}${repeat?'第二次输入的':''}新密码`;
 return <div className="password-field">
  <label htmlFor={`initial-${name}`}>{label}{!repeat&&`（${PASSWORD_MIN_LENGTH} 至 128 位）`}</label>
  <div><input id={`initial-${name}`} name={name} type={visible?'text':'password'} autoComplete="new-password" readOnly={busy} required minLength={PASSWORD_MIN_LENGTH} maxLength={128} aria-invalid={mismatch||undefined} aria-describedby={mismatch?'password-mismatch':undefined} onChange={onChange}/>
   <button type="button" className="icon-button" title={toggleLabel} aria-label={toggleLabel} disabled={busy} onClick={()=>setVisible(current=>!current)}>{visible?<EyeOff size={19}/>:<Eye size={19}/>}</button>
  </div>
  {mismatch&&<span id="password-mismatch" role="alert" className="field-err">两次新密码不一致</span>}
 </div>;
}

function PasswordPage(){
 const [mismatch,setMismatch]=useState(false);
 const {refresh}=useAuth();const [busy,setBusy]=useState(false),[error,setError]=useState(''),[reqId,setReqId]=useState('');
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const f=new FormData(e.currentTarget);
  if(f.get('new')!==f.get('repeat')){setError('');setMismatch(true);e.currentTarget.querySelector<HTMLInputElement>('[name=repeat]')?.focus();return;}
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
    <NewPasswordInput busy={busy} onChange={()=>setMismatch(false)}/>
    <NewPasswordInput repeat busy={busy} mismatch={mismatch} onChange={()=>setMismatch(false)}/>
    <Feedback error={error} requestId={reqId}/>
    <button className="button primary" disabled={busy}>保存并进入系统</button>
   </form>
   <button className="text-button" onClick={async()=>{await api('/auth/logout','POST',{});clearResourceCache();await refresh();}}>退出登录</button>
  </main>
 </div>;
}

type ShellLink=readonly [string,string,typeof ClipboardText];
const approvalPath='/shipment-exceptions';

function ShipmentEntry(){
 const params=new URLSearchParams(useLocation().search);
 if(params.get('tab')!=='exceptions')return <ShipmentsPage/>;
 const approval=new URLSearchParams();
 for(const [before,after] of Object.entries({approvalKind:'kind',approvalStatus:'status',approvalSearch:'q',approvalPage:'page',approvalPageSize:'pageSize'})){
  const value=params.get(before);
  if(value)approval.set(after,value);
 }
 return <Navigate replace to={{pathname:approvalPath,search:approval.toString()}}/>;
}

function Shell(){
 const {user,refresh}=useAuth();
 const workbenchMemory=useRef<WorkbenchVisit|null>(null);
 const [receiptSession,setReceiptSession]=useState<ReceiptSession>({});
 useBeforeUnloadGuard(!!receiptSession.preview||!!receiptSession.task);
 const [confirmLogout,setConfirmLogout]=useState(false);
 const [loggingOut,setLoggingOut]=useState(false);
 const [logoutError,setLogoutError]=useState('');
 useBehaviorActivity(user);
 const supplier=user.role==='supplier',follower=user.role==='follower',isAdmin=user.role==='admin'||user.role==='superadmin';
 const loc=useLocation();
 const [helpOpen,setHelpOpen]=useState(false),helpTrigger=useRef<HTMLButtonElement>(null);
 const [desktopCollapsed,setDesktopCollapsed]=useState(()=>{
  try{return localStorage.getItem('srm-sidebar-collapsed')==='true';}catch{return false;}
 });
 const [mobile,setMobile]=useState(()=>matchMedia('(max-width:767px)').matches);
 const [navOpen,setNavOpen]=useState(false);
 const navRef=useRef<HTMLElement>(null);
 const sidebarCollapsed=mobile?!navOpen:desktopCollapsed;
 useEffect(()=>{try{localStorage.setItem('srm-sidebar-collapsed',String(desktopCollapsed));}catch{}},[desktopCollapsed]);
 useEffect(()=>{
  const screen=matchMedia('(max-width:767px)');
  const resize=()=>{setMobile(screen.matches);setNavOpen(false);};
  screen.addEventListener('change',resize);
  return()=>screen.removeEventListener('change',resize);
 },[]);
 useEffect(()=>setNavOpen(false),[loc.pathname]);
 useEffect(()=>{
  if(!navOpen)return;
  const outside=(event:Event)=>{if(event.target instanceof Node&&!navRef.current?.contains(event.target))setNavOpen(false);};
  const escape=(event:KeyboardEvent)=>{
   if(event.key!=='Escape')return;
   setNavOpen(false);
   navRef.current?.querySelector<HTMLButtonElement>('.sidebar-toggle')?.focus();
  };
  document.addEventListener('pointerdown',outside);
  document.addEventListener('focusin',outside);
  document.addEventListener('keydown',escape);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);document.removeEventListener('keydown',escape);};
 },[navOpen]);
 const primaryLinks:readonly ShellLink[]=supplier
  ?[['/orders','我的订单',ClipboardText],['/changes','变更记录',GitDiff],['/shipments','发货记录',Truck],['/shipment-workbench','发货工作台',ClipboardPenLine]]
  :follower?[['/orders','采购订单',ClipboardText]]
  :[['/orders','采购订单',ClipboardText],['/changes','变更记录',GitDiff],['/shipments','发货记录',Truck],['/suppliers','供应商管理',Users]];
 const systemLinks:readonly ShellLink[]=isAdmin?[['/people','内部人员权限',ShieldCheck],['/records','系统记录',ListChecks],...(user.role==='superadmin'?[['/behavior-assessment','行为评估',Activity] as ShellLink]:[])]:[];
 const goodsLinks:readonly ShellLink[]=follower?[]:supplier?[]:[['/receipt-workbench','收货工作台',PackageOpen],['/receipts','收货记录',PackageCheck]];
 const pageTitle=loc.pathname===approvalPath?'超发与短缺审批'
  :loc.pathname==='/return-workbench'?'退货工作台'
  :loc.pathname==='/returns'?'退货记录'
  :loc.pathname==='/accounts'?'内部人员权限'
  :(loc.pathname==='/integration'||loc.pathname==='/audit')?'系统记录'
  :[...primaryLinks,...goodsLinks,...systemLinks].find(([path])=>path===loc.pathname)?.[1]??(supplier?'我的订单':'采购订单');
 useEffect(()=>{document.title=`尚达 SRM | ${pageTitle}`;},[pageTitle]);
 const logout=async(confirmed=false)=>{
  if(loggingOut)return;
  setLogoutError('');
  if(receiptSession.task||(!confirmed&&receiptSession.preview)){setConfirmLogout(true);return;}
  setLoggingOut(true);
  try{
   await api('/auth/logout','POST',{});
   clearResourceCache();setReceiptSession({});setConfirmLogout(false);await refresh();
  }catch(reason){setLogoutError((reason as Error).message);setConfirmLogout(true);}
  finally{setLoggingOut(false);}
 };
 const navActive=(to:string)=>to==='/people'&&(loc.pathname==='/people'||loc.pathname==='/accounts')||to==='/records'&&(loc.pathname==='/records'||loc.pathname==='/integration'||loc.pathname==='/audit');
 return <div className={'app-shell brand-wash '+(supplier?'supplier-mode ':'')+(sidebarCollapsed?'nav-collapsed':'')}>
  <BrandFacets/>
  <a href="#main" className="skip-link">跳到主要内容</a>
  <aside className="sidebar" ref={navRef}>
   <div className="sidebar-brand-row"><Link to="/orders" className="brand" aria-label="尚达 SRM"><img src="/brand/srm-app-icon.svg" alt="" aria-hidden="true" className="brand-mark"/><span className="brand-copy">尚达 SRM</span></Link><button type="button" className="sidebar-toggle icon-button" aria-label={sidebarCollapsed?'展开侧栏':'收起侧栏'} aria-expanded={!sidebarCollapsed} aria-controls="main-navigation" onClick={()=>mobile?setNavOpen(value=>!value):setDesktopCollapsed(value=>!value)}><SidebarSimple size={20}/></button></div>
   <nav id="main-navigation" aria-label="主导航" onClick={event=>{if(event.target instanceof Element&&event.target.closest('a'))setNavOpen(false);}}>
    <div className="nav-label">{supplier?'我的工作':'业务协同'}</div>
    {[...primaryLinks,...goodsLinks].map(([to,name,Icon])=><NavLink key={to} to={to} title={name} className={({isActive})=>'nav-item '+(isActive?'active':'')}><Icon size={20}/><span>{name}</span>{to==='/receipt-workbench'&&receiptSession.preview&&!sidebarCollapsed&&<small className="receipt-pending" aria-hidden="true">{receiptSession.task?'处理中':'待确认'}</small>}</NavLink>)}
    {systemLinks.length>0&&<>
     <div className="nav-label nav-group-label">系统管理</div>
     {systemLinks.map(([to,name,Icon])=><NavLink key={to} to={to} title={name} className={({isActive})=>'nav-item '+(isActive||navActive(to)?'active':'')}><Icon size={20}/><span>{name}</span></NavLink>)}
    </>}
   </nav>
  </aside>
  <div className="workspace">
   <Topbar user={user} supplier={supplier} pageTitle={pageTitle} helpOpen={helpOpen} helpTrigger={helpTrigger} onHelp={()=>setHelpOpen(value=>!value)} onLogout={()=>logout()}/>
   {confirmLogout&&<Modal title="退出登录？" busy={loggingOut} onClose={()=>setConfirmLogout(false)} footer={<div className="panel-actions">
    <button type="button" className="button" data-dialog-safe-focus disabled={loggingOut} onClick={()=>setConfirmLogout(false)}>留在当前页面</button>
    <button type="button" className="button" disabled={!!receiptSession.task||loggingOut} onClick={()=>void logout(true)}>{loggingOut?'正在退出…':'退出登录'}</button>
   </div>}>
    {receiptSession.task?<p>正在处理收货文件，请等待处理完成。</p>:receiptSession.preview&&<p className="receipt-file-name">退出后需要重新导入「{receiptSession.preview.name}」，当前 {receiptSession.preview.items.length} 行尚未登记。</p>}
    {logoutError&&<p role="alert" className="field-err">{logoutError}</p>}
   </Modal>}
   <div className={'workspace-body'+(helpOpen?' help-open':'')}>
    <main id="main" className="main-content">
     <WorkbenchMemory value={workbenchMemory}>
     <RouteErrorBoundary key={loc.pathname}><Suspense fallback={<Loading/>}><Routes>
      <Route path="/" element={<Navigate to="/orders" replace/>}/>
      <Route path="/order" element={<Navigate to={{pathname:'/orders',search:location.search,hash:location.hash}} replace/>}/>
      <Route path="/orders" element={<OrdersPage/>}/>
      <Route path="/orders/:id" element={<LegacyOrderRedirect/>}/>
      {!follower&&<Route path="/changes" element={<ChangesPage/>}/>}
      {!supplier&&!follower&&<Route path="/receipt-workbench" element={<ReceiptWorkbench session={receiptSession} onChange={setReceiptSession}/>}/>}
      {!supplier&&!follower&&<Route path="/receipts" element={<GoodsPage kind="receipt"/>}/>}
      {!supplier&&!follower&&<Route path="/return-workbench" element={<GoodsPage kind="available"/>}/>}
      {!follower&&<Route path="/returns" element={<GoodsPage kind="return"/>}/>}
      {!follower&&<Route path="/shipments" element={<ShipmentEntry/>}/>}
      {!follower&&<Route path={approvalPath} element={<ShipmentExceptionsPage/>}/>}
      {supplier&&<Route path="/shipment-workbench" element={<ShipmentWorkbenchPage/>}/>}
      {!follower&&<Route path="/replies" element={<Navigate to="/changes" replace/>}/>}
      {!supplier&&!follower&&<Route path="/suppliers" element={<SuppliersPage/>}/>}
      {isAdmin&&<>
       <Route path="/people" element={<PeoplePage/>}/>
       <Route path="/accounts" element={<PeoplePage/>}/>
       <Route path="/records" element={<RecordsPage/>}/>
       <Route path="/integration" element={<RecordsPage defaultTab="integration"/>}/>
       <Route path="/audit" element={<RecordsPage defaultTab="audit"/>}/>
      </>}
      {user.role==='superadmin'&&<Route path="/behavior-assessment" element={<BehaviorAssessmentPage/>}/>}
      <Route path="*" element={<Navigate to="/orders" replace/>}/>
     </Routes></Suspense></RouteErrorBoundary>
     </WorkbenchMemory>
    </main>
    {helpOpen&&!follower&&<HelpPanel supplier={supplier} pathname={loc.pathname} trigger={helpTrigger} onClose={()=>setHelpOpen(false)}/>}
   </div>
  </div>
  {supplier&&<nav className="mobile-nav" aria-label="手机导航">{primaryLinks.map(([to,name,Icon])=><NavLink to={to} key={to} aria-label={name}><Icon size={22}/>{to==='/shipment-workbench'?'发货登记':name}</NavLink>)}</nav>}
 </div>;
}

function Topbar({user,supplier,pageTitle,helpOpen,helpTrigger,onHelp,onLogout}:{user:User;supplier:boolean;pageTitle:string;helpOpen:boolean;helpTrigger:RefObject<HTMLButtonElement|null>;onHelp:()=>void;onLogout:()=>Promise<void>}){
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
 return <header className="topbar">
  <div className="topbar-left">
   <span className="breadcrumb"><Link to="/orders">协作中心</Link> <span>/</span> {pageTitle}</span>
  </div>
  <div className="topbar-actions">
   <a className="icon-button" href={`/manual/index.html${supplier?'?role=supplier':user.role==='buyer'?'?role=buyer':''}`} target="_blank" rel="noopener noreferrer" aria-label="操作手册" title="查看全流程图文操作手册"><BookOpen size={20}/></a>
   {!follower&&<button ref={helpTrigger} className="icon-button" aria-label="帮助" aria-expanded={helpOpen} aria-controls={helpOpen?'page-help-panel':undefined} onClick={()=>{setNotificationsOpen(false);onHelp();}}><Question size={20}/></button>}
   {!follower&&<button ref={notificationTrigger} className="icon-button notification-trigger" aria-label="通知中心" aria-description={pendingCount?`${pendingCount} 笔待办订单`:undefined} aria-expanded={notificationsOpen} aria-controls={notificationsOpen?'notification-panel':undefined} onClick={()=>{
    if(helpOpen)onHelp();
    if(!notificationsOpen&&!notifications.loading)reloadNotifications();
    setNotificationsOpen(!notificationsOpen);
   }}><Bell size={20}/>{pendingCount>0&&<span className="notification-count" aria-hidden="true">{pendingCount>99?'99+':pendingCount}</span>}</button>}
   <div className="user-menu"><Avatar name={user.name} url={user.avatarUrl}/><span>{user.name}<small>{supplier?(user.allSuppliers?'全部供应商测试':'供应商'):follower?'跟单员':user.role==='superadmin'?'超级管理员':user.role==='admin'?'管理员':'采购负责人'}</small></span><button className="icon-button" aria-label="退出登录" onClick={onLogout}><SignOut size={21}/></button></div>
  </div>
  {notificationsOpen&&<NotificationPanel supplier={supplier} resource={notifications} trigger={notificationTrigger} onClose={()=>setNotificationsOpen(false)}/>}
 </header>;
}
