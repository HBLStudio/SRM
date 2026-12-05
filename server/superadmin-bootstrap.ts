import {randomUUID} from 'node:crypto';
import type {Config} from './config.js';
import type {Database} from './db.js';
import {audit} from './auth.js';
import {AUDIT_ACTIONS} from '../shared/dictionary.js';
import {getFeishuDirectoryUsers,FeishuDirectoryError} from './feishu-directory.js';

export async function bootstrapSuperAdmin(db:Database,config:Config,name=process.env.INITIAL_SUPERADMIN_NAME?.trim()) {
 if(!name)throw new Error('请配置初始超级管理员的飞书通讯录姓名');
 let employees;
 try{employees=await getFeishuDirectoryUsers(config,true);}catch(error){
  if(error instanceof FeishuDirectoryError)throw new Error(error.message);
  throw error;
 }
 const matches=employees.filter(employee=>employee.name===name&&employee.active===true);
 if(matches.length!==1)throw new Error('飞书通讯录中在职的指定人员不是唯一匹配项，未执行初始化');
 const employee=matches[0];
 return db.transaction(async client=>{
  await client.query("SELECT pg_advisory_xact_lock(hashtext('authorization-mutations'))");
  await client.query("SELECT pg_advisory_xact_lock(hashtext('supplier-system-superadmin-bootstrap'))");
  const current=(await client.query("SELECT id,union_id FROM app_users WHERE role='superadmin' FOR UPDATE")).rows;
  if(current.some(user=>user.union_id!==employee.unionId))throw new Error('系统已存在其他超级管理员，未执行初始化');
  if(current.length===1)return {id:current[0].id,alreadyInitialized:true};
  const existing=(await client.query('SELECT id,role,active FROM app_users WHERE union_id=$1 FOR UPDATE',[employee.unionId])).rows[0];
  if(existing?.role==='supplier')throw new Error('指定飞书身份已用于供应商账号，未执行初始化');
  const id=existing?.id??randomUUID();
  if(existing){
   await client.query("UPDATE app_users SET display_name=$2,role='superadmin',supplier_id=NULL,password_hash=NULL,must_change_password=false,active=true WHERE id=$1",[id,employee.name]);
  }else{
   await client.query("INSERT INTO app_users(id,username,display_name,role,union_id,active) VALUES($1,$2,$3,'superadmin',$4,true)",[id,'feishu-'+randomUUID(),employee.name,employee.unionId]);
  }
  await audit(client,null,existing?AUDIT_ACTIONS.SET_SUPERADMIN:AUDIT_ACTIONS.BOOTSTRAP_SUPERADMIN,null,null,{id,name:employee.name});
  return {id,alreadyInitialized:current.length===1};
 });
}
