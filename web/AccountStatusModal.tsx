import {Modal,Feedback} from './common';
import {Avatar} from './Avatar';
import type {AccountRow} from './SuppliersPage';

export function AccountStatusModal({account,supplierName,busy,error,requestId,onCancel,onConfirm}:{
 account:AccountRow;supplierName?:string;busy:boolean;error:string;requestId:string;onCancel:()=>void;onConfirm:()=>void;
}){
 const action=account.active?'停用':'启用';
 const internal=supplierName===undefined;
 const roles=['系统管理员',account.is_buyer&&'采购员',account.is_follower&&'跟单员'].filter(Boolean).join('、');
 return <Modal title={`${action}${internal?'内部人员权限':'供应商账号'}`} className="account-status-modal" busy={busy} onClose={onCancel} footer={<div className="panel-actions">
  <button type="button" className="button" disabled={busy} data-dialog-safe-focus onClick={onCancel}>取消</button>
  <button type="button" disabled={busy} className={`button ${account.active?'caution':'primary'}`} onClick={onConfirm}>{busy?'正在保存…':`确认${action}`}</button>
 </div>}>
  <div className="form-stack">
   <div className="buyer-chip"><Avatar name={account.display_name} url={account.avatar_url}/><strong>{account.display_name}</strong></div>
   {internal?<span>当前角色：{roles}</span>:<><span>所属供应商：{supplierName}</span><span>登录账号：{account.username}</span></>}
   <p>{internal?`本次${action}该人员在尚达 SRM 的访问权限。`:`本次只${action}此登录账号，不改变同一供应商的其他账号。`}</p>
   <Feedback error={error} requestId={requestId}/>
  </div>
 </Modal>;
}
