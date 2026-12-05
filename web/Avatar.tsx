import {useState} from 'react';

export function Avatar({name,url}:{name:string;url?:string|null}){
 const [failedUrl,setFailedUrl]=useState<string|null>(null);
 return url&&url!==failedUrl
  ?<img className="avatar avatar-image" src={url} alt={`${name}的头像`} referrerPolicy="no-referrer" onError={()=>setFailedUrl(url)}/>
  :<span className="avatar" aria-label={`${name}的姓名占位`}>{name.slice(-2)}</span>;
}
