// Public, read-only deployment smoke test. No env files, tokens, accounts or business writes.
import assert from 'node:assert/strict';
import {targets} from './targets.mjs';
const origin=targets().workerOrigin;
const timeout=()=>AbortSignal.timeout(15000);
const mcp=await fetch(origin+'/mcp',{method:'POST',headers:{'Content-Type':'application/json','MCP-Protocol-Version':'2026-07-28','Mcp-Method':'server/discover'},
  body:JSON.stringify({jsonrpc:'2.0',id:1,method:'server/discover',params:{}}),redirect:'error',signal:timeout()});
assert.equal(mcp.status,401,'Unauthenticated MCP must be refused.');
assert.match(mcp.headers.get('WWW-Authenticate')??'',/resource_metadata/);
const metadata=await fetch(origin+'/.well-known/oauth-protected-resource/mcp',{redirect:'error',signal:timeout()});
assert.equal(metadata.status,200);
const body=await metadata.json();assert.equal(body.resource,origin+'/mcp');
const page=await fetch(origin+'/sign-in',{redirect:'error',signal:timeout()});assert.equal(page.status,200);
assert.equal(page.headers.get('X-Content-Type-Options'),'nosniff');
console.log('Live public smoke PASS: OAuth metadata, sign-in page and authenticated MCP boundary.');
console.log('Authenticated order/event/tenant and ChatGPT checks still require the learner’s Inspector/ChatGPT sessions.');
