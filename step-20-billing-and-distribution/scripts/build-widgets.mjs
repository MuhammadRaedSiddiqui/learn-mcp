import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

await mkdir('dist/widgets', { recursive: true });
for (const name of ['OrdersTable', 'SalesChart', 'OrderForm', 'TaskStatus','Dashboard','Usage']) {
  const { outputFiles } = await build({
    entryPoints: [name==='Usage'?'widgets/usage.tsx':name==='Dashboard'?'widgets/dashboard.tsx':'widgets/main.tsx'], bundle: true, write: false,
    format: 'iife', platform: 'browser', target: 'es2022', minify: true,
    define: { WIDGET_NAME: JSON.stringify(name), 'process.env.NODE_ENV': '"production"' },
  });
  const css = await readFile('widgets/style.css', 'utf8');
  const js = outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  await writeFile(`dist/widgets/${name}.html`, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name}</title><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`);
  console.log(`${name}: self-contained HTML built`);
}
