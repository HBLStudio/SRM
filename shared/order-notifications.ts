export type ReplyKind='订单变更'|'取消协商'|'恢复生产确认'|'有待确认变更';
export type OrderNotification={
 orderId:string;
 purchaseNo:string|null;
 sku:string;
 supplierName?:string;
 reasons:string[];
};
export type OrderNotifications={total:number;items:OrderNotification[]};
