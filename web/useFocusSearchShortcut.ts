import {useEffect,type RefObject} from 'react';

export function isFocusSearchShortcut(event:{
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
 return event.key==='f'||event.key==='F';
}

export function findBlockingModal(input:Node,modals:Array<{contains(node:Node):boolean}>){
 for(let index=modals.length-1;index>=0;index-=1){
  const modal=modals[index]!;
  if(!modal.contains(input))return modal;
 }
 return null;
}

export function canFocusSearchInput(
 input:{disabled:boolean;readOnly:boolean}|null,
 blockingModal:boolean,
){
 return Boolean(input)&&!input!.disabled&&!input!.readOnly&&!blockingModal;
}

export function handleSearchInputEscape(
 event:{key:string;isComposing?:boolean;keyCode?:number;preventDefault:()=>void;stopPropagation?:()=>void},
 currentValue:string,
 handlers:{onClear:()=>void;onBlur:()=>void},
){
 if(event.key!=='Escape'||event.isComposing||event.keyCode===229)return false;
 event.preventDefault();
 event.stopPropagation?.();
 if(currentValue)handlers.onClear();
 else handlers.onBlur();
 return true;
}

function isLaidOut(element:Element){
 return element.getClientRects().length>0;
}

export function useFocusSearchOnFind(inputRef:RefObject<HTMLInputElement|null>){
 useEffect(()=>{
  const onKeyDown=(event:KeyboardEvent)=>{
   if(!isFocusSearchShortcut(event))return;
   const input=inputRef.current;
   if(!input||!isLaidOut(input))return;
   const modals=[...document.querySelectorAll('dialog[open],[aria-modal="true"]')].filter(isLaidOut);
   if(!canFocusSearchInput(input,Boolean(findBlockingModal(input,modals))))return;
   event.preventDefault();
   input.focus();
   input.select();
  };
  window.addEventListener('keydown',onKeyDown,true);
  return()=>window.removeEventListener('keydown',onKeyDown,true);
 },[inputRef]);
}
