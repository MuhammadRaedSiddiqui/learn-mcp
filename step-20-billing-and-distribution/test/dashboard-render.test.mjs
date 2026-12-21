import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

const bundle=await build({entryPoints:['widgets/library.tsx'],platform:'node',format:'cjs',bundle:true,
  external:['react'],write:false});
const components={exports:{}};
new Function('module','require',bundle.outputFiles[0].text)(components,createRequire(import.meta.url));
const {Display}=components.exports;
for(const type of ['kpi','chart','table','report']){
  test(type+' renders script-like product names as literal text',()=>{
    const label='<script>alert(1)</script><img src=x onerror=alert(2)>';
    const html=renderToStaticMarkup(React.createElement(Display,{panel:{type,title:'Products',rows:[{label,value:'12.50'}]}}));
    assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html,/<script|<img/i);
    assert.match(html,/12\.50/);
  });
}
test('20 manual cases validate offline and preserve results',()=>{
  const file='evals/dashboard-results.md';
  const before=readFileSync(file,'utf8');
  const run=spawnSync(process.execPath,['scripts/dashboard-eval.mjs'],{encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.equal(run.stdout.split('\n').filter(line=>/^\| \d+ \|/.test(line)).length,20);
  assert.equal(readFileSync(file,'utf8'),before);
});
