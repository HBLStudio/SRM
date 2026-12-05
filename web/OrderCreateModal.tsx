import {OrderImportDrawer} from './OrderImportDrawer';

export function OrderCreateModal({onClose,onCreated}:{onClose:()=>void;onCreated:(count?:number)=>void}){
 return <OrderImportDrawer onClose={onClose} onCreated={onCreated}/>;
}
