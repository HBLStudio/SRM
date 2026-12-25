import {useResource} from './common';
import {WorkbenchChoices} from './ListWorkbench';
import {listPath} from './pagination';

type NoticeSummary={total:number;pending?:number;items:{confirmedAt:string|null}[]};

export function useNoticeSummary(query:string,filtered:boolean){
 return useResource<NoticeSummary>(filtered?listPath('/contract-notices',1,query,{},1):null,{cache:false});
}

export function NoticeChoices({status,summary,onChange}:{status:string;summary?:NoticeSummary|null;onChange:(value:string)=>void}){
 const total=summary?.total;
 const pending=summary?.pending??(summary&&summary.items.length===total?summary.items.filter(item=>!item.confirmedAt).length:undefined);
 const known=pending!=null&&total!=null&&pending>=0&&pending<=total;
 return <WorkbenchChoices label="变更确认状态" value={status} onChange={onChange} options={[
  {value:'',label:'全部',count:total},
  {value:'待确认',label:'待确认',count:known?pending:undefined},
  {value:'已确认',label:'已确认',count:known?total-pending:undefined},
 ]}/>;
}
