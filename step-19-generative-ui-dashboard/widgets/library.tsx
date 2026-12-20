import React from 'react';
import type { Panel } from '../src/dashboard-schema';

type Props = { panel:Panel };
export function KpiCard({panel}:Props) {
  return <div className="cards">{panel.rows.map(({label,value},i)=>
    <div key={i}><span>{label}</span><strong>{value}</strong></div>)}</div>;
}
export function Table({panel}:Props) {
  return <div className="scroll"><table aria-label={panel.title}><tbody>
    {panel.rows.map(({label,value},i)=><tr key={i}><th scope="row">{label}</th><td>{value}</td></tr>)}
  </tbody></table></div>;
}
export function Chart({panel}:Props) {
  const max=Math.max(0,...panel.rows.map(r=>Number(r.value)))||1;
  return <div aria-label={panel.title}>{panel.rows.map(({label,value},i)=>
    <div key={i} className="bar-row"><span>{label}</span><div className="bar-track" aria-hidden="true">
      <div className="bar" style={{width:Math.max(0,Number(value)/max)*100+'%'}}/></div>
      <strong>{value}</strong></div>)}</div>;
}
export function Report({panel}:Props) {
  return <dl>{panel.rows.map(({label,value},i)=><div key={i}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
export function Form({children,submit,label,disabled}:{
  children:React.ReactNode;submit:(data:FormData)=>void;label:string;disabled?:boolean;
}) {
  return <form onSubmit={e=>{e.preventDefault();submit(new FormData(e.currentTarget));}}>
    {children}<button disabled={disabled}>{label}</button></form>;
}
export function Display({panel}:Props) {
  if(panel.type==='form')return null;
  const Component={kpi:KpiCard,chart:Chart,table:Table,report:Report}[panel.type];
  return <section>{panel.note&&<p className="muted">{panel.note}</p>}
    {panel.rows.length?<Component panel={panel}/>:<p className="state">No matching records.</p>}</section>;
}
