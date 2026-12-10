import { createServer } from 'node:http';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
const {outputFiles} = await build({entryPoints:['widgets/preview.tsx'],bundle:true,write:false,format:'iife',platform:'browser',define:{'process.env.NODE_ENV':'"development"'}});
const js = outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
const css = await readFile('widgets/style.css','utf8');
const hostBuild = await build({entryPoints:['widgets/test-host.ts'],bundle:true,write:false,format:'esm',platform:'browser',target:'es2022'});
const hostJs = hostBuild.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
const bundles = Object.fromEntries(await Promise.all(['OrdersTable','SalesChart','OrderForm'].map(async name => [name,await readFile(`dist/widgets/${name}.html`,'utf8')])));
const gallery = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Stockroom widget samples</title><style>body{font:14px system-ui;background:#e6edf0;margin:24px}h1{font-size:26px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}iframe{width:100%;height:560px;border:1px solid #9caeb9;border-radius:10px;background:white}h2{font-size:16px}a{margin-right:14px}</style><h1>Stockroom · local widget samples</h1><p>Fictional data only. Light and dark themes.</p><p>${['ready','empty','error','loading'].map(s=>`<a href="/?state=${s}">${s}</a>`).join('')}</p><div class="grid">${['OrdersTable','SalesChart','OrderForm'].flatMap(w=>['light','dark'].map(t=>`<section><h2>${w} / ${t}</h2><iframe title="${w} ${t}" src="/widget?widget=${w}&theme=${t}&state=STATE"></iframe></section>`)).join('')}</div></html>`;
createServer((req,res)=>{
  const url = new URL(req.url,'http://localhost:4173');
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'; connect-src 'none'; img-src 'none'");
  if (url.pathname === '/bundle') { res.end(bundles[url.searchParams.get('widget')] ?? 'Unknown sample widget'); return; }
  if (url.pathname === '/host') { res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Standard MCP Apps test host</title><style>body{font:14px system-ui}iframe{width:100%;height:780px;border:1px solid gray}</style><h1>Standard MCP Apps · fictional sample</h1><iframe title="Production widget" sandbox="allow-scripts allow-same-origin allow-forms"></iframe><script type="module">${hostJs}</script></html>`); return; }
  res.end(url.pathname === '/widget' ? `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sample widget</title><style>${css}</style><div id="root"></div><script>${js}</script></html>` : gallery.replaceAll('STATE',['ready','empty','error','loading'].includes(url.searchParams.get('state')) ? url.searchParams.get('state') : 'ready'));
}).listen(4173,'127.0.0.1',()=>console.log('Sample widgets: http://127.0.0.1:4173 (fictional data only)'));
