import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {transformSync} from 'esbuild';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const views={};
const code=transformSync(readFileSync('widgets/views.tsx','utf8'),{loader:'tsx',format:'cjs'}).code;
new Function('require','module',code)(createRequire(import.meta.url),views);
const render=(name,data)=>renderToStaticMarkup(React.createElement(views.exports[name],{data}));
const product={product_id:'box',sku:'BX',name:'Shipping box',on_hand:2,threshold:4,unit:'box',currency:'USD',cost_minor:125};
for(const screen of ['order','reorder','kpis','stock']){
  test(screen+' is a self-contained app',()=>{
    const html=readFileSync('dist/widgets/'+screen+'.html','utf8');
    assert.ok(html.includes('<title>'+screen+'</title>'));
    assert.ok(html.includes('<div id="root"></div>'));
    assert.doesNotMatch(html,/<script[^>]+src=|<link[^>]+href=/i);
    assert.match(html,/ui\/initialize/);
  });
}
test('stock table marks low stock and handles an empty result',()=>{
  assert.match(render('Stock',{rows:[product],nextOffset:null}),/Reorder/);
  assert.match(render('Stock',{rows:[],nextOffset:null}),/No matching/);
});
test('reorder form starts with review disabled and shows supplier pricing',()=>{
  const html=render('Reorder',{supplierId:'pack',supplierName:'Moor Packaging',rows:[product],nextOffset:null});
  assert.match(html,/Supplier · Moor Packaging/);
  assert.doesNotMatch(html,/Supplier · pack/);
  assert.match(html,/Quantity for Shipping box/);
  assert.match(html,/\$1.25/);
  assert.match(html,/disabled="">Review order/);
});
test('order card escapes untrusted notes and renders totals',()=>{
  const html=render('Order',{order_id:'abc',supplier:'Dock',status:'open',currency:'USD',total_minor:'250',
    untrusted_notes:'<img src=x onerror=alert(1)>',lines:[{...product,quantity:2}]});
  assert.doesNotMatch(html,/<img/);
  assert.match(html,/&lt;img/);
  assert.match(html,/\$2.50/);
});
test('KPI dashboard renders amounts in the company currency',()=>{
  assert.match(render('Dashboard',{low_stock:2,products:7,open_orders:1,pending_minor:'1500',currency:'GBP'}),/£15.00/);
});

test('reorder form resumes every saved line including items outside the visible page',()=>{
  const html=render('Reorder',{supplierId:'pack',supplierName:'Harbor Supply',rows:[product],nextOffset:1,draft:{supplierId:'pack',
    revision:'v1',expiresAt:Date.now()+86400000,lines:[{productId:'box',costMinor:125,quantity:3},
      {productId:'tape',costMinor:250,quantity:2}]}});
  assert.match(html,/Saved draft/);
  assert.match(html,/tape/);
  assert.match(html,/\$8.75/);
  assert.doesNotMatch(html,/type="number"/);
});
