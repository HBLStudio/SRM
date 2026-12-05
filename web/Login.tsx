import {useState,type FormEvent} from 'react';
import {ArrowRight,CheckCircle,Eye,EyeSlash,LockKey,Package,ShieldCheck,Storefront,User,Users} from '@phosphor-icons/react';
import {api,ApiError} from './api';
import {ErrorBox} from './common';
import {BrandFacets} from './BrandFacets';
import './login.css';

export type LoginOptionsState={status:'loading'|'ready'|'unavailable'}|{status:'error';requestId:string};

const identities=[
 {value:'employee',label:'公司员工',method:'飞书登录',Icon:Users},
 {value:'supplier',label:'供应商',method:'账号密码登录',Icon:Storefront},
] as const;
type Identity=(typeof identities)[number]['value'];

export function Login({options,retryOptions,onLogin}:{options:LoginOptionsState;retryOptions:()=>void;onLogin:()=>Promise<void>}){
 const [identity,setIdentity]=useState<Identity>('supplier');
 const [passwordVisible,setPasswordVisible]=useState(false);
 const [busy,setBusy]=useState(false);
 const [failure,setFailure]=useState<{message:string;requestId:string}|null>(null);
 const internal=identity==='employee';

 function chooseIdentity(next:Identity){
  if(next===identity)return;
  setIdentity(next);
  setPasswordVisible(false);
  setFailure(null);
 }

 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy)return;
  const fields=new FormData(event.currentTarget);
  setBusy(true);
  setFailure(null);
  try{
   await api('/auth/login','POST',{username:fields.get('username'),password:fields.get('password')});
   await onLogin();
  }catch(err){
   setFailure({message:err instanceof ApiError&&['timeout','network'].includes(err.kind)?'暂时无法登录，请检查网络后重试。':(err as Error).message,requestId:err instanceof ApiError?err.requestId:''});
  }finally{setBusy(false);}
 }

 return <main className="sign-in brand-wash">
  <div className="sign-in-frame">
   <section className="sign-in-intro" aria-labelledby="sign-in-brand">
    <div className="sign-in-visual-image" aria-hidden="true"/>
    <div className="sign-in-visual-shade" aria-hidden="true"/>
    <div className="sign-in-brand">
     <span className="sign-in-mark" aria-hidden="true"><Package size={22} weight="bold"/></span>
     <span id="sign-in-brand">尚达SRM</span>
     <span className="sign-in-brand-en">SUPPLIER COLLABORATION</span>
    </div>
    <div className="sign-in-intro-copy">
     <p className="sign-in-overline">供应链协作 · 可靠交付</p>
     <h1>供应商管理平台</h1>
     <p>让每一次采购协作，都有清晰的进度与结果。</p>
    </div>
    <div className="sign-in-visual-meta"><span>工艺 · 质感 · 协同</span><span>尚达 SRM</span></div>
    <BrandFacets/>
   </section>

   <section className="sign-in-panel" aria-labelledby="sign-in-title">
    <div className="sign-in-panel-brand"><span className="sign-in-panel-dot" aria-hidden="true"/><span>尚达SRM</span><small>工作台入口</small></div>
    <div className="sign-in-panel-content">
    <header className="sign-in-header">
     <p className="sign-in-welcome">WELCOME BACK</p>
     <h2 id="sign-in-title">登录工作台</h2>
     <p id="sign-in-identity-label">请选择您的登录身份，继续处理协作事项</p>
    </header>
    <div className="sign-in-choices" role="group" aria-labelledby="sign-in-identity-label">
     {identities.map(({value,label,method,Icon})=><button key={value} type="button" aria-pressed={identity===value} disabled={busy} onClick={()=>chooseIdentity(value)}>
      <Icon className="sign-in-choice-icon" size={22} aria-hidden="true"/>
      <span><strong>{label}</strong><small>{method}</small></span>
      {identity===value&&<CheckCircle className="sign-in-selected" size={16} weight="fill" aria-hidden="true"/>}
     </button>)}
    </div>

    {internal?<div className="sign-in-fields">
     {options.status==='ready'?<a className="button primary full sign-in-action" href="/api/auth/feishu/start">使用飞书账号登录 <ArrowRight size={18} aria-hidden="true"/></a>:
      <button className="button primary full sign-in-action" type="button" disabled>{options.status==='loading'?'正在检查飞书登录…':'使用飞书账号登录'}</button>}
     {options.status==='error'&&<ErrorBox message="暂时无法读取飞书登录状态。" requestId={options.requestId} retry={retryOptions}/>}
     {options.status==='loading'&&<span className="visually-hidden" role="status">正在检查飞书登录状态</span>}
     {options.status==='unavailable'&&<p className="sign-in-unavailable" role="status">飞书登录尚未配置，请联系超级管理员。</p>}
    </div>:<form className="sign-in-fields" aria-label="供应商登录" onSubmit={submit}>
     <div className="sign-in-field">
      <label htmlFor="supplier-login-account">公司分配的账号</label>
      <div className="sign-in-input">
       <User size={18} aria-hidden="true"/>
       <input id="supplier-login-account" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={100} placeholder="请输入账号" readOnly={busy}/>
      </div>
     </div>
     <div className="sign-in-field">
      <label htmlFor="supplier-login-password">密码</label>
      <div className="sign-in-input">
       <LockKey size={18} aria-hidden="true"/>
       <input id="supplier-login-password" name="password" type={passwordVisible?'text':'password'} autoComplete="current-password" required maxLength={128} placeholder="请输入密码" readOnly={busy}/>
       <button className="icon-button sign-in-password-toggle" type="button" aria-label={passwordVisible?'隐藏密码':'显示密码'} onClick={()=>setPasswordVisible(visible=>!visible)} disabled={busy}>
        {passwordVisible?<EyeSlash size={21} aria-hidden="true"/>:<Eye size={21} aria-hidden="true"/>}
       </button>
      </div>
     </div>
     {failure&&<ErrorBox message={failure.message} requestId={failure.requestId}/>}
     <button className="button primary full sign-in-action" type="submit" disabled={busy}>{busy?'正在登录…':'登录系统'}{!busy&&<ArrowRight size={18} aria-hidden="true"/>}</button>
     {busy&&<span className="visually-hidden" role="status">正在登录</span>}
    </form>}

    <p className="sign-in-help"><ShieldCheck size={18} aria-hidden="true"/>
     <span>{internal?'采购员和跟单员由 AIBJ 同步。管理员权限请联系超级管理员。':'如需开通账号或重置密码，请联系对接采购员。'}</span>
    </p>
    </div>
    <p className="sign-in-panel-foot"><span>尚达供应链协作平台</span><span>© 2026 SHANGDA</span></p>
   </section>
  </div>
 </main>;
}
