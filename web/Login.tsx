import {useState,type FormEvent} from 'react';
import {ArrowRight, BookOpen, CircleCheck as CheckCircle, ExternalLink, Eye, EyeOff as EyeSlash, Lock as LockKey, ShieldCheck, Store as Storefront, User, Users} from 'lucide-react';
import {api,ApiError} from './api';
import {ErrorBox} from './common';
import {BrandFacets} from './BrandFacets';
import './login.css';

export type LoginOptionsState={status:'loading'|'ready'|'unavailable'|'previewDisabled'}|{status:'error';requestId:string};

export function FeishuLoginLink({recover=false}:{recover?:boolean}){
 return <a className={recover?'button full':'button primary full sign-in-action sign-in-action-long'} href="/api/auth/feishu/start" target={recover?'_blank':undefined} rel={recover?'noopener noreferrer':undefined} data-dialog-safe-focus={recover||undefined}>
  {recover?'在新窗口打开飞书登录':'使用飞书账号登录'} {recover?<ExternalLink size={18} aria-hidden="true"/>:<ArrowRight size={18} aria-hidden="true"/>}
 </a>;
}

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
   <section className="sign-in-intro" aria-label="尚达 SRM 品牌视觉">
    <div className="sign-in-visual-image" role="img" aria-label="整洁有序的珠宝包装与发货区"/>
    <div className="sign-in-intro-copy">
     <p className="sign-in-slogan">协同供应&nbsp;&nbsp;准时交付</p>
     <h1>尚达珠宝供应商管理平台</h1>
    </div>
    <BrandFacets/>
   </section>

   <section className="sign-in-panel" aria-labelledby="sign-in-title">
    <header className="sign-in-topbar">
     <img src="/brand/srm-app-icon.svg" alt="" aria-hidden="true" className="sign-in-mark"/>
     <strong>尚达 SRM</strong>
     <span aria-hidden="true" className="sign-in-topbar-divider"/>
     <span className="sign-in-topbar-label">供应商协作平台</span>
    </header>
    <div className="sign-in-panel-content">
    <header className="sign-in-header">
     <h2 id="sign-in-title">用户登录</h2>
     <p id="sign-in-identity-label">请选择登录身份</p>
    </header>
    <div className="sign-in-choices" role="group" aria-labelledby="sign-in-identity-label">
     {identities.map(({value,label,method,Icon})=><button key={value} type="button" aria-pressed={identity===value} disabled={busy} onClick={()=>chooseIdentity(value)}>
      <Icon className="sign-in-choice-icon" size={22} aria-hidden="true"/>
      <span><strong>{label}</strong><small>{method}</small></span>
      {identity===value&&<CheckCircle className="sign-in-selected" size={16} aria-hidden="true"/>}
     </button>)}
    </div>

    {internal?<div className="sign-in-fields">
     {options.status==='ready'?<FeishuLoginLink/>:
      <button className="button primary full sign-in-action sign-in-action-long" type="button" disabled>{options.status==='loading'?'正在检查飞书登录…':'使用飞书账号登录'}</button>}
     {options.status==='error'&&<ErrorBox message="暂时无法读取飞书登录状态。" requestId={options.requestId} retry={retryOptions}/>}
     {options.status==='loading'&&<span className="visually-hidden" role="status">正在检查飞书登录状态</span>}
     {options.status==='unavailable'&&<p className="sign-in-unavailable" role="status">飞书登录尚未配置，请联系超级管理员。</p>}
     {options.status==='previewDisabled'&&<p className="sign-in-unavailable" role="status">本机飞书登录尚未启用。</p>}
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
     <span>{internal?'采购员和跟单员由尚达 PCM 同步。管理员权限请联系超级管理员。':'如需开通账号或重置密码，请联系对接采购员。'}</span>
    </p>
    <p className="sign-in-manual">
     <a href={`/manual/index.html?role=${internal?'buyer':'supplier'}`} target="_blank" rel="noopener noreferrer">
      <BookOpen size={16} aria-hidden="true"/>
      <span>查看全流程图文操作手册（采购员 + 供应商）</span>
      <ExternalLink size={14} aria-hidden="true"/>
     </a>
    </p>
    </div>
    <p className="sign-in-panel-foot">Copyright © 2026 尚达珠宝 版权所有</p>
   </section>
  </div>
 </main>;
}
