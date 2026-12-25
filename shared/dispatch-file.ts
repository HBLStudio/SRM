type DispatchFile={id:string;batchNo:string;supplierId:string;supplierName:string;purchaseNos:string[];dispatchedAt:string|Date;fileName:string};

export function dispatchDay(date:Date|string){
 return new Date(new Date(date).getTime()+8*3600000).toISOString().slice(0,10);
}

function filePart(value:string){
 return value.replace(/[\\/:*?"<>|]+/g,'-').replace(/-+/g,'-').replace(/^-|-$/g,'').trim();
}

export function dispatchBatchFileName(supplier:string,numbers:string[],date:Date|string,sequence:number){
 const day=dispatchDay(date).slice(2).replaceAll('-','');
 return `${filePart(supplier)||'未命名供应商'}-${filePart(numbers.join('、'))||'未填写'}-${day}${String(sequence).padStart(2,'0')}.xlsx`;
}

export function needsDispatchName(row:DispatchFile){
 return !row.fileName||/-\d{14}\.xlsx$/i.test(row.fileName);
}

export function resolveDispatchNames(rows:DispatchFile[]){
 const groups=new Map<string,DispatchFile[]>();
 const names=new Map<string,string>();
 for(const row of rows){
  const key=`${row.supplierId}:${dispatchDay(row.dispatchedAt)}`;
  const group=groups.get(key)??[];
  group.push(row);
  groups.set(key,group);
 }
 for(const group of groups.values()){
  const reserved=new Set(group.filter(row=>!needsDispatchName(row)).map(row=>Number(row.fileName.match(/-\d{6}(\d+)\.xlsx$/i)?.[1])));
  const legacy=group.filter(needsDispatchName).sort((left,right)=>new Date(left.dispatchedAt).getTime()-new Date(right.dispatchedAt).getTime()||left.batchNo.localeCompare(right.batchNo,'en',{numeric:true})||left.id.localeCompare(right.id));
  let sequence=0;
  for(const row of legacy){
   do{sequence++;}while(reserved.has(sequence));
   names.set(row.id,dispatchBatchFileName(row.supplierName,row.purchaseNos,row.dispatchedAt,sequence));
  }
 }
 return names;
}
