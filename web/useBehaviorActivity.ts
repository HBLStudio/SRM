import {useEffect} from 'react';
import {api,type User} from './api';

type ActivityUser=Pick<User,'id'|'role'|'isBuyer'>;

export function useBehaviorActivity(user:ActivityUser){
 useEffect(()=>{
  if(user.role==='supplier'||(user.role!=='buyer'&&!user.isBuyer))return;

  const idleLimit=5*60_000;
  const isForeground=()=>document.visibilityState==='visible'&&document.hasFocus();
  let foreground=isForeground();
  let previousSample=performance.now();
  let lastInteraction=previousSample;

  const record=()=>{
   const now=performance.now();
   const elapsed=Math.floor((now-previousSample)/1000);
   if(lastInteraction+idleLimit>=now&&now-previousSample<=90_000&&elapsed>0){
    void api('/behavior-assessment/heartbeat','POST',{activeSeconds:elapsed},{background:true,timeoutMs:8000}).catch(()=>{});
   }
   previousSample=now;
  };
  const syncForeground=()=>{
   const next=isForeground();
   if(next===foreground)return;
   if(foreground)record();
   else previousSample=lastInteraction=performance.now();
   foreground=next;
  };
  const noteInteraction=(event:Event)=>{
   if(!event.isTrusted||!foreground)return;
   const now=performance.now();
   if(now-lastInteraction>=idleLimit)previousSample=now;
   lastInteraction=now;
  };
  const events=['pointerdown','pointermove','keydown','wheel','touchstart'] as const;
  for(const event of events)window.addEventListener(event,noteInteraction,{passive:true,capture:true});
  const timer=window.setInterval(()=>{if(foreground&&isForeground())record();},60_000);
  window.addEventListener('focus',syncForeground);
  window.addEventListener('blur',syncForeground);
  document.addEventListener('visibilitychange',syncForeground);

  return()=>{
   window.clearInterval(timer);
   window.removeEventListener('focus',syncForeground);
   window.removeEventListener('blur',syncForeground);
   document.removeEventListener('visibilitychange',syncForeground);
   for(const event of events)window.removeEventListener(event,noteInteraction,true);
  };
 },[user.id,user.role,user.isBuyer]);
}
