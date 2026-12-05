import {AsyncLocalStorage} from 'node:async_hooks';
import type {SqlTraceEvent} from './sql-trace.js';

export const requestContext=new AsyncLocalStorage<{
 requestId:string;
 sqlTrace?:{sequence:number;write:(event:SqlTraceEvent)=>void};
}>();
const BEIJING_DATE_FORMATTER=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'});
export const formatBeijingDate=(date:Date)=>BEIJING_DATE_FORMATTER.format(date);
export const beijingDate=()=>BEIJING_DATE_FORMATTER.format(new Date());
