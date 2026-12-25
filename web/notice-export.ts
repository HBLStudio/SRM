import {api} from './api';
import {listPath,type Paged} from './pagination';
import type {ExportFieldDef} from '../shared/order-fields';

export type Notice={id:string;orderId:string;purchaseNo:string;sku:string;supplier:string;issuedAt:string;confirmedAt:string|null;confirmedBy?:string|null;confirmationMethod?:'supplier'|'buyer_proxy'|null;notifiedAt:string|null;notifiedBy?:string|null;canManageConfirmation?:boolean;seconds:string|null;evidence?:{id:string;fileName:string;contentType:string;uploadedAt:string;uploadedBy:string}[];changes:{label:string;before:string;after:string}[]};

type ExportSource={total:number;scopedRows?:Notice[];query:string;status:string;sort:string};

async function readNotices(source:ExportSource,limit:number){
 const {total,scopedRows,query,status,sort}=source;
 if(scopedRows)return scopedRows.slice(0,limit);
 const count=Math.min(total,limit);
 const rows:Notice[]=[];
 const seen=new Set<string>();
 for(let page=1;rows.length<count;page++){
  const result=await api<Paged<Notice>>(listPath('/contract-notices',page,query,{status,sort},200));
  if(result.total!==total||result.page!==page||result.pageSize<1||result.items.length!==Math.min(result.pageSize,total-rows.length)){
   throw new Error('变更记录数量或页码已变化，请重新打开列表后导出。');
  }
  for(const item of result.items){
   if(seen.has(item.id))throw new Error('变更记录已更新，请重新打开列表后导出。');
   rows.push(item);
   seen.add(item.id);
   if(rows.length===count)break;
  }
 }
 return rows;
}

export async function noticeWorkbook(source:ExportSource,fields:ExportFieldDef[],selected:string[],limit:number,values:(row:Notice)=>Record<string,string>){
 const rows=await readNotices(source,limit);
 const columns=selected.map(key=>fields.find(field=>field.key===key)!);
 const {textWorkbook}=await import('./text-workbook');
 return textWorkbook(columns.map(({key,label})=>({label,width:key==='changes'?64:25})),rows.map(row=>{
  const data=values(row);
  return columns.map(column=>data[column.key]??'');
 }));
}
