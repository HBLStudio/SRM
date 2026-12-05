import {clearFeishuDirectoryCache} from '../server/feishu-directory.js';
import type {Config} from '../server/config.js';

export function mockFeishuDirectory(config:Config,people:any[]=[
 {union_id:'union-buyer',name:'采购甲',status:{is_activated:true}},
 {union_id:'union-buyer2',name:'采购乙',status:{is_activated:true}}
]) {
 const originalFetch=globalThis.fetch;
 Object.assign(config,{feishuAppId:'controlled-directory',feishuAppSecret:'controlled-secret'});
 clearFeishuDirectoryCache();
 globalThis.fetch=async(input:any,options?:any)=>{
  const url=new URL(String(input));
  if(url.pathname.endsWith('/tenant_access_token/internal'))return Response.json({code:0,tenant_access_token:'controlled-token',expire:7200});
  if(url.pathname.endsWith('/departments/0/children'))return Response.json({code:0,data:{items:[],has_more:false}});
  if(url.pathname.endsWith('/users/find_by_department'))return Response.json({code:0,data:{items:people,has_more:false}});
  if(url.pathname.startsWith('/open-apis/contact/v3/users/'))return Response.json({code:0,data:{user:people.find(p=>p.union_id===decodeURIComponent(url.pathname.split('/').at(-1)!))??null}});
  return originalFetch(input,options);
 };
 return ()=>{globalThis.fetch=originalFetch;clearFeishuDirectoryCache();};
}
