import React from 'react';

// Record labels are React text nodes. Never replace this with HTML insertion.
export function OrderRecords({ orders }: { orders: { orderId:number; orderedOn:string; customer:string }[] }) {
  return <tbody>{orders.map(order => <tr key={order.orderId}><td>#{order.orderId}</td><td>{order.orderedOn}</td><td>{order.customer}</td></tr>)}</tbody>;
}
