import {useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {Check,Copy} from 'lucide-react';
import {Modal} from './common';

export function OrderTextSummary({label,text,children,onOpen,shortcut=true}:{label:string;text:string;children:ReactNode;onOpen:()=>void;shortcut?:boolean}){
 const summary=useRef<HTMLDivElement>(null);
 const [clipped,setClipped]=useState(false);
 useLayoutEffect(()=>{
  const element=summary.current?.querySelector<HTMLElement>('.wb-text-clamp');
  if(!element)return;
  const measure=()=>setClipped(element.scrollHeight>element.clientHeight+1||element.scrollWidth>element.clientWidth+1);
  const observer=new ResizeObserver(measure);
  observer.observe(element);
  measure();
  return()=>observer.disconnect();
 },[text]);
 return <div className="order-text-summary" ref={summary}>
  {children}
  {clipped&&<button type="button" className="order-read-full" aria-label={`查看${label}全文`} aria-haspopup="dialog" title={shortcut?'查看全文（Alt + 回车）':'查看全文'} onClick={onOpen}>全文</button>}
 </div>;
}

export function OrderTextReader({label,text,number,sku,shipmentNo,onClose}:{label:string;text:string;number?:string|null;sku:string;shipmentNo?:string;onClose:()=>void}){
 const [result,setResult]=useState<'copied'|'manual'|null>(null);
 const content=useRef<HTMLDivElement>(null);
 async function copy(){
  try{
   await navigator.clipboard.writeText(text);
   setResult('copied');
  }catch{
   const selection=window.getSelection();
   if(content.current&&selection){
    const range=document.createRange();
    range.selectNodeContents(content.current);
    selection.removeAllRanges();
    selection.addRange(range);
   }
   setResult('manual');
  }
 }
 return <Modal className="order-text-reader" title={`${label}全文`} onClose={onClose} footer={<>
  <span role="status">{result==='manual'?'请选中正文后按 Ctrl+C 复制':result==='copied'?'已复制全文':''}</span>
  <button type="button" className="button" onClick={onClose}>返回表格</button>
  <button type="button" className="button primary" onClick={()=>void copy()}>{result==='copied'?<Check size={16}/>:<Copy size={16}/>}复制全文</button>
 </>}>
  <div className="order-text-identity">{shipmentNo&&<span>出货单号 <strong>{shipmentNo}</strong></span>}<span>采购单号 <strong>{number||'待填写'}</strong></span><span>SKU <strong>{sku||'未填写'}</strong></span></div>
  <div ref={content} className="order-text-body" tabIndex={0} data-dialog-safe-focus>{text}</div>
 </Modal>;
}
