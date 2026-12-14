import { readFileSync } from 'node:fs';
import { d1Json } from './cloudflare.mjs';

// Defaults to local D1; no OAuth values or private env files are loaded here.
const query = readFileSync(new URL('./inspect-chatgpt-oauth.sql', import.meta.url), 'utf8')
  .split(/\r?\n/).filter(line => !line.trimStart().startsWith('--')).join(' ').trim();
if (!query.startsWith('SELECT ')) throw new Error('Expected the read-only diagnostic SELECT.');
if (process.argv.includes('--check-args')) console.log('Local-only D1 SELECT diagnostic.');
else console.log(JSON.stringify(d1Json(query, '--local')));
