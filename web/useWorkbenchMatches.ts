import {useLayoutEffect,type RefObject} from 'react';
import type {OrderSearchScope} from '../shared/order-workbench';

const scopes:Record<Exclude<OrderSearchScope,'all'>,string[]>={
 number:['number','sourceBatchNo'],sku:['sku'],supplier:['supplier'],
 requirements:['requirements','notes'],materialStyle:['material','style'],person:['follower'],
};
const allFields=Object.values(scopes).flat();
export function orderMatchFields(scope:OrderSearchScope){return scope==='all'?allFields:scopes[scope];}

function markText(element:Element,pattern:RegExp,marks:Highlight){
 const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
 const nodes:{text:Text;start:number;end:number}[]=[];
 let value='';
 while(walker.nextNode()){
  const text=walker.currentNode as Text;
  if(!text.length||text.parentElement?.closest('[aria-hidden=true],.visually-hidden,.order-read-full,.order-number-flags,.order-batch-child-count,.avatar,.person-badge-avatar,.late,.table-sub,textarea,select,svg'))continue;
  nodes.push({text,start:value.length,end:value.length+text.length});
  value+=text.data;
 }
 for(const match of value.matchAll(pattern)){
  const start=match.index,end=start+match[0].length;
  const first=nodes.find(node=>node.end>start),last=nodes.find(node=>node.end>=end);
  if(!first||!last)continue;
  const range=new Range();
  range.setStart(first.text,start-first.start);
  range.setEnd(last.text,end-last.start);
  marks.add(range);
 }
}

export function useWorkbenchMatches(input:RefObject<HTMLInputElement|null>,query:string,columns:string,multiple:boolean){
 useLayoutEffect(()=>{
  const root=input.current?.closest('.order-workbench');
  if(!root||!query||!columns||!globalThis.CSS?.highlights||typeof Highlight==='undefined')return;
  const fields=new Set(columns.split(' '));
  const words=multiple?query.split(/\s+/).slice(0,8):[query];
  const pattern=new RegExp(words.sort((first,second)=>second.length-first.length).map(word=>word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'giu');
  const marks=new Highlight();
  const paint=()=>{
   marks.clear();
   for(const cell of root.querySelectorAll<HTMLElement>('tbody td[data-workbench-column]')){
    if(fields.has(cell.dataset.workbenchColumn!))markText(cell,pattern,marks);
   }
  };
  paint();
  CSS.highlights.set('workbench-match',marks);
  const toolbar=input.current?.closest('.order-toolbar');
  const observer=new MutationObserver(changes=>{
   if(changes.some(change=>!toolbar?.contains(change.target)))paint();
  });
  observer.observe(root,{childList:true,subtree:true,characterData:true});
  return()=>{
   observer.disconnect();
   if(CSS.highlights.get('workbench-match')===marks)CSS.highlights.delete('workbench-match');
  };
 },[input,query,columns,multiple]);
}
