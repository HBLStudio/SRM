import {useEffect,useRef} from 'react';

export function isSaveShortcut(event:{
 key:string;
 ctrlKey:boolean;
 metaKey:boolean;
 altKey?:boolean;
 shiftKey?:boolean;
 isComposing?:boolean;
 keyCode?:number;
 defaultPrevented?:boolean;
}){
 if(event.defaultPrevented||event.isComposing||event.keyCode===229)return false;
 if(!(event.ctrlKey||event.metaKey)||event.altKey||event.shiftKey)return false;
 return event.key==='s'||event.key==='S';
}

export function canInvokeDetailSave(canInvoke:boolean,blockingModal:boolean){
 return canInvoke&&!blockingModal;
}

function isLaidOut(element:Element){
 return element.getClientRects().length>0;
}

export function useDetailSaveShortcut(options:{canInvoke:boolean;onSave:()=>void}){
 const canInvokeRef=useRef(options.canInvoke);
 const onSaveRef=useRef(options.onSave);
 canInvokeRef.current=options.canInvoke;
 onSaveRef.current=options.onSave;
 useEffect(()=>{
  const onKeyDown=(event:KeyboardEvent)=>{
   if(!isSaveShortcut(event))return;
   const blockingModal=[...document.querySelectorAll('dialog[open],[aria-modal="true"]')].some(isLaidOut);
   if(!canInvokeDetailSave(canInvokeRef.current,blockingModal))return;
   event.preventDefault();
   onSaveRef.current();
  };
  window.addEventListener('keydown',onKeyDown,true);
  return()=>window.removeEventListener('keydown',onKeyDown,true);
 },[]);
}

export function useBeforeUnloadGuard(dirty:boolean){
 useEffect(()=>{
  if(!dirty)return;
  const onBeforeUnload=(event:BeforeUnloadEvent)=>{
   event.preventDefault();
   event.returnValue='';
  };
  window.addEventListener('beforeunload',onBeforeUnload);
  return()=>window.removeEventListener('beforeunload',onBeforeUnload);
 },[dirty]);
}
