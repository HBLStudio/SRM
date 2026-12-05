import {useState} from 'react';
import {UserRound} from 'lucide-react';

function initials(name:string){
 const trimmed=name.trim();
 if(!trimmed)return '?';
 return trimmed.length<=2?trimmed:trimmed.slice(-2);
}

export function PersonBadge({name,avatarUrl,size='xs',fallback='—'}:{name?:string|null;avatarUrl?:string|null;size?:'xs'|'sm';fallback?:string}){
 const [failedUrl,setFailedUrl]=useState<string|null>(null);
 const trimmed=name?.trim()??'';
 if(!trimmed)return fallback?<span className="muted">{fallback}</span>:null;
 const showImage=Boolean(avatarUrl&&avatarUrl!==failedUrl);
 const px=size==='sm'?26:22;
 return <span className={`person-badge person-badge-${size}`} title={trimmed}>
  <span className="person-badge-avatar" aria-hidden={showImage?undefined:true}>
   {showImage
    ?<img src={avatarUrl!} alt={`${trimmed}的头像`} width={px} height={px} decoding="async" referrerPolicy="no-referrer" onError={()=>setFailedUrl(avatarUrl!)}/>
    :trimmed?<span aria-label={`${trimmed}的姓名占位`}>{initials(trimmed)}</span>:<UserRound size={12} aria-hidden="true"/>}
  </span>
  <span className="person-badge-name">{trimmed}</span>
 </span>;
}
