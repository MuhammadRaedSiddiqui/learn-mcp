import { requireRemoteApproval } from './approval.mjs';
requireRemoteApproval('watch-event-diagnostic.mjs');
// Read-only live log listener. Never print request headers, bodies, cookies or signing material.
import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
const child=spawn(process.execPath,['node_modules/cf/bin/cf','observability','tail','--worker','learn-mcp-step-17',
  ],{stdio:['ignore','pipe','pipe'],
  env:{...process.env,WRANGLER_LOG_PATH:resolve('.wrangler/logs'),WRANGLER_SEND_METRICS:'false'}});
let ready=false,buffer='',depth=0,quoted=false,escaped=false,start=-1;
function summarize(event) {
  const logs=(event.logs??[]).map(log=>{
    const message=log.message??[],first=message[0];
    if(!['Tenant database transaction','Sales database request failed','The sales database connection was interrupted.'].includes(first))return {level:log.level,message:'[other log omitted]'};
    const details=message[1]??{};
    return {level:log.level,message:first,...Object.fromEntries(['binding','phase','code','reason','database'].filter(k=>k in Object(details)).map(k=>[k,details[k]]))};
  });
  const request=event.event?.request;
  let route='background';
  if(request?.url) {const path=new URL(request.url).pathname;route=path==='/mcp'?'/mcp':path.startsWith('/events/test-callback/')?'/events/test-callback/[IDs omitted]':'other HTTP';}
  console.log(JSON.stringify({outcome:event.outcome,route,logs,exceptionNames:(event.exceptions??[]).map(e=>e.name)}));
}
function consume(chunk) {
  const text=chunk.toString();
  if(!ready&&/Connected to|Successfully created tail/i.test(text)){ready=true;console.log('Diagnostic listener ready. Request headers and bodies are suppressed.');}
  for(const char of text) {
    if(depth===0){if(char!=='{')continue;buffer='{';depth=1;quoted=false;escaped=false;continue;}
    buffer+=char;
    if(quoted){if(escaped)escaped=false;else if(char==='\\')escaped=true;else if(char==='"')quoted=false;continue;}
    if(char==='"')quoted=true;else if(char==='{')depth++;else if(char==='}')depth--;
    if(depth===0){try{summarize(JSON.parse(buffer));}catch{console.log('Non-event JSON omitted.');}buffer='';}
  }
}
child.stdout.on('data',consume);
child.stderr.on('data',chunk=>{
  const text=chunk.toString();
  if(!ready&&/Connected to|Successfully created tail/i.test(text)){ready=true;console.log('Diagnostic listener ready. Request headers and bodies are suppressed.');}
  if(/\[ERROR\]|Error:/i.test(text))console.error('cf log listener reported an error; private raw output withheld.');
});
const timer=setTimeout(()=>{console.log('Diagnostic listener stopped after its observation window.');child.kill('SIGINT');},180000);
child.on('exit',code=>{clearTimeout(timer);process.exitCode=code??0;});
process.on('SIGINT',()=>child.kill('SIGINT'));
