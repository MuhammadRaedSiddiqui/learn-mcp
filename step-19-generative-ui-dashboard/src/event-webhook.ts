import { isIP } from 'node:net';

export class CallbackError extends Error {
  constructor(public reason='challenge_failed') {super('Callback endpoint verification or delivery failed.');}
}
// Reject every IPv4 range that is not ordinary public unicast. IPv6 is deliberately conservative.
export function publicAddress(address:string):boolean {
  if(isIP(address)===4) {
    const [a,b,c]=address.split('.').map(Number);
    return !(a===0||a===10||a===127||a>=224||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||
      (a===172&&b>=16&&b<=31)||(a===192&&(b===0||b===168||(b===88&&c===99)))||
      (a===198&&(b===18||b===19||(b===51&&c===100)))||(a===203&&b===0&&c===113));
  }
  // Global IPv6 unicast only, excluding documentation, benchmarking and transition mechanisms.
  if(isIP(address)===6) {
    const [first,second]=address.split(':').map(part=>parseInt(part||'0',16));
    return first>=0x2000&&first<=0x3fff&&first!==0x2002&&first!==0x3fff&&
      !(first===0x2001&&(second<=0x1ff||second===0xdb8));
  }
  return false;
}
export function callbackUrl(raw:string):URL {
  let url:URL;
  try {url=new URL(raw);}catch{throw new CallbackError();}
  const host=url.hostname.replace(/^\[|\]$/g,'').toLowerCase();
  if(url.protocol!=='https:'||url.username||url.password||url.hash||(url.port&&url.port!=='443')||
    !host.includes('.')&&!isIP(host)||/\.$/.test(host)||/(^|\.)(localhost|local|internal|lan|home|test|invalid|example)$/.test(host)||
    (isIP(host)?!publicAddress(host):!/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)))throw new CallbackError();
  return url;
}
export async function validateDestination(raw:string):Promise<URL> {
  const url=callbackUrl(raw),host=url.hostname.replace(/^\[|\]$/g,'');
  if(!isIP(host)) {
    const addresses:string[]=[];
    for(const type of ['A','AAAA']) {
      const reply=await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`,{
        headers:{Accept:'application/dns-json'},redirect:'error',signal:AbortSignal.timeout(3000)});
      if(!reply.ok)throw new CallbackError('connection_refused');
      const answer=await reply.json<{Status:number;Answer?:{type:number;data:string}[]}>();
      if(answer.Status!==0)throw new CallbackError('connection_refused');
      addresses.push(...(answer.Answer??[]).filter(a=>a.type===1||a.type===28).map(a=>a.data));
    }
    if(!addresses.length||addresses.some(a=>!publicAddress(a)))throw new CallbackError('connection_refused');
  }
  // Workers fetch resolves again: this validation cannot bind DNS to the connection.
  // Documented bootcamp limitation; never rely on the platform to reject private addresses.
  return url;
}
export function signingBytes(secret:string):Uint8Array<ArrayBuffer> {
  if(!/^whsec_[A-Za-z0-9+/]+={0,2}$/.test(secret))throw new Error('Invalid signing secret.');
  const text=atob(secret.slice(6)),bytes=new Uint8Array(text.length);
  for(let i=0;i<text.length;i++)bytes[i]=text.charCodeAt(i);
  if(bytes.length<24||bytes.length>64)throw new Error('Invalid signing secret.');
  return bytes;
}
export async function signedHeaders(secret:string,id:string,subscription:string,body:string,timestamp=String(Math.floor(Date.now()/1000))) {
  const key=await crypto.subtle.importKey('raw',signingBytes(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(`${id}.${timestamp}.${body}`));
  return {'Content-Type':'application/json','webhook-id':id,'webhook-timestamp':timestamp,
    'webhook-signature':'v1,'+btoa(String.fromCharCode(...new Uint8Array(signature))),'X-MCP-Subscription-Id':subscription};
}
export async function postWebhook(url:string,secret:string,id:string,subscription:string,value:unknown,authorize?:()=>Promise<boolean>) {
  const checked=await validateDestination(url),body=JSON.stringify(value);
  const headers=await signedHeaders(secret,id,subscription,body);
  if(authorize&&!await authorize())throw new CallbackError('authority_revoked');
  return fetch(checked,{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(5000)});
}
export function equalText(a:string,b:string) {
  let difference=a.length^b.length;
  for(let i=0;i<b.length;i++)difference|=(a.charCodeAt(i)||0)^b.charCodeAt(i);
  return difference===0;
}
export async function verifyCallback(url:string,secret:string,id:string,authorize?:()=>Promise<boolean>) {
  const challenge=crypto.randomUUID();
  const response=await postWebhook(url,secret,'msg_verification_'+crypto.randomUUID(),id,{type:'verification',challenge},authorize);
  if(!response.ok)throw new CallbackError(response.status>=500?'http_5xx':'http_4xx');
  const body=await response.json<{challenge?:unknown}>();
  if(typeof body.challenge!=='string'||!equalText(body.challenge,challenge))throw new CallbackError();
}
