import {Link} from 'react-router-dom';
import {orderListLink} from './order-list-links';

export function RecordOrderNumber({value,orderId}:{value:string;orderId?:string}){
 const number=<OrderNumberText value={value}/>;
 return orderId?<Link className="inline-link mono" aria-label={value} to={orderListLink(orderId)}>{number}</Link>:<span className="mono">{number}</span>;
}

export function OrderNumberText({value}:{value:string}){
 const parts=Array.from(value);
 return <span className="order-number-value" title={value}>
  {parts.length>14?<><span>{parts.slice(0,-4).join('')}</span><span>{parts.slice(-4).join('')}</span></>:value}
 </span>;
}
