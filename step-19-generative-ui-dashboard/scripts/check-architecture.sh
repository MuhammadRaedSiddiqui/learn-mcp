#!/usr/bin/env bash
# Text searches, not a TypeScript parser/security proof: comments can false-positive;
# aliases, computed access, split strings, indirect imports, shadowing, reassignment
# and arbitrary hand-built prefixes may escape detection. Variable provenance is
# followed only to a direct tenantKey()/tenantObjectName() assignment in the same
# file, no further. Exception purpose/binding names require manual review.
# Input-schema checks rely on a current tools snapshot (the snapshot test enforces
# that); they do not check output schemas, resources or prompts. No cloud access.
# Whole-statement import type is allowed (erased types cannot connect; callers
# get the client from forTenant). Inline import { type X } is NOT exempt.
set -euo pipefail
command -v node >/dev/null 2>&1 || { echo 'FAIL CHECK: node is required.' >&2; exit 2; }
STEP_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd -- "$STEP_ROOT"
node --input-type=commonjs <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
let failures = 0;
function fail(rule, file, line, detail) {
  failures++;
  console.error(`FAIL ${rule} ${file}:${line}: ${detail}`);
}
function lineAt(text, offset) { return text.slice(0, offset).split('\n').length; }
function search(text, regex, visit) {
  if (!regex.global) throw new Error('Search must be global.');
  for (const match of text.matchAll(regex)) visit(match, lineAt(text, match.index));
}
function filesIn(dir) {
  if (!fs.statSync(dir).isDirectory()) throw new Error(`Required folder is not a directory: ${dir}`);
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
    const name = `${dir}/${entry.name}`;
    if (entry.isSymbolicLink()) throw new Error(`Search cannot safely follow symlink: ${name}`);
    if (entry.isDirectory()) files.push(...filesIn(name));
    else if (/\.(?:[cm]?[jt]sx?)$/.test(entry.name)) files.push(name);
  }
  return files;
}
try {
  const source = filesIn('src');
  const widgets = filesIn('widgets');
  if (!source.length || !widgets.length) throw new Error('Required src/ or widgets/ source set is empty.');
  for (const required of ['src/postgres.ts', 'src/tenant.ts', 'src/widgets.ts', 'src/tool-security.ts']) {
    if (!fs.statSync(required).isFile()) throw new Error(`Required file is missing: ${required}`);
  }
  if (!source.some(file => /-tools\.ts$/.test(file))) throw new Error('No *-tools.ts files found.');
  const allowedSecrets = {
    'src/bootstrap.ts': ['BETTER_AUTH_SECRET'],
    'src/index.ts': ['BETTER_AUTH_SECRET'],
    'src/company-tools.ts': ['BETTER_AUTH_SECRET'],
    'src/event-store.ts': ['BETTER_AUTH_SECRET'],
    'src/confirmation.ts': ['REQUEST_STATE_HMAC_KEY'],
    'src/tool-security.ts': ['BETTER_AUTH_SECRET', 'REQUEST_STATE_HMAC_KEY'],
  };
  for (const file of [...source, ...widgets]) {
    const text = fs.readFileSync(file, 'utf8');
    const inSource = file.startsWith('src/');
    const boundary = file.startsWith('widgets/') || /-tools\.ts$/.test(file) || /widget/i.test(path.basename(file));
    const typeOnlyRanges = [];
    search(text, /\bimport\s+type\s+(?:\{[^}]*\}|\*\s+as\s+[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*)\s+from\s*(['"])[^'"]+\1\s*;?/g,
      m => typeOnlyRanges.push([m.index, m.index + m[0].length]));
    const wholeTypeOnly = m => typeOnlyRanges.some(([start,end]) => m.index >= start && m.index < end);
    search(text, /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)['"]pg(?:\/[^'"]*)?['"]/g, (m, line) => {
      if (wholeTypeOnly(m)) return;
      if (inSource && file !== 'src/postgres.ts') fail('R1', file, line, 'Runtime pg import outside src/postgres.ts (only whole-statement import type is allowed).');
      if (boundary) fail('R4', file, line, 'Tool/widget boundary must not import pg at runtime.');
    });
    if (inSource && file !== 'src/postgres.ts') {
      search(text, /\bnew\s+(?:Client|Pool)\s*\(/g, (m,line) => fail('R1',file,line,'Postgres Client/Pool construction outside src/postgres.ts.'));
      search(text, /\bBEGIN\b/g, (m,line) => fail('R1',file,line,'BEGIN outside src/postgres.ts.'));
      search(text, /\bset_config\s*\(\s*['"]app\.tenant_id['"]/g, (m,line) => fail('R1',file,line,'Tenant setting outside src/postgres.ts.'));
    }
    if (inSource) {
      const assigned = new Set();
      search(text, /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)(?:\s*:[^=;\n]+)?\s*=\s*(?:tenantKey|tenantObjectName)\s*\(/g, m => assigned.add(m[1]));
      function checkKey(m, line) {
        const tail = text.slice(m.index + m[0].length).trimStart();
        if (/^(?:tenantKey|tenantObjectName)\s*\(/.test(tail)) return;
        const id = /^([A-Za-z_$][\w$]*)\s*(?=[,)])/.exec(tail);
        if (id && assigned.has(id[1])) return;
        fail('R2',file,line,'KV key/object name must be a tenant helper call or same-file helper-assigned identifier.');
      }
      search(text, /\b(?:[A-Za-z_$][\w$]*\.)*[A-Z][A-Z0-9_]*KV\s*\.\s*(?:get|put|delete|list)\s*(?:<[^>]+>)?\s*\(/g, checkKey);
      search(text, /\.\s*(?:idFromName|getByName)\s*\(/g, checkKey);
      if (!['src/postgres.ts','src/tool-security.ts'].includes(file)) {
        search(text, /(?:\.\s*connectionString\b|\[\s*['"]connectionString['"]\s*\]|\{[^{}\n]*\bconnectionString\b[^{}\n]*\}\s*=)/g,
          (m,line) => fail('R3',file,line,'connectionString access outside postgres.ts and the named tool-security.ts redaction exception.'));
      }
      search(text, /\benv\s*(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*['"]([A-Za-z_$][\w$]*)['"]\s*\])/g, (m,line) => {
        const name = m[1] || m[2];
        if (/(?:SECRET|TOKEN|KEY|PASSWORD|CREDENTIAL)/i.test(name) && !(allowedSecrets[file] || []).includes(name)) {
          fail('R3',file,line,`Named secret ${name} is not allowlisted for this file.`);
        }
      });
    }
    if (boundary) {
      const isPostgres = spec => {
        if (!spec.startsWith('.')) return false;
        return path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)).replace(/\.(?:[cm]?[jt]s)$/, '') === 'src/postgres';
      };
      search(text, /\b(import|export)\s+([^;]*?)\s+from\s*(['"])([^'"]+)\3/g, (m,line) => {
        if (!isPostgres(m[4])) return;
        if (wholeTypeOnly(m)) return;
        const names = /^\{([\s\S]*)\}$/.exec(m[2].trim());
        const parts = names ? names[1].split(',').map(x => x.trim()).filter(Boolean) : [];
        if (m[1] !== 'import' || !parts.length || parts.some(x => !/^forTenant(?:\s+as\s+[A-Za-z_$][\w$]*)?$/.test(x))) {
          fail('R4',file,line,'Only the named forTenant import from src/postgres.ts is allowed.');
        }
      });
      search(text, /\b(?:import\s*\(\s*|require\s*\(\s*|import\s*)['"]([^'"]+)['"]/g, (m,line) => {
        if (isPostgres(m[1])) fail('R4',file,line,'Dynamic/require/side-effect Postgres imports are forbidden at this boundary.');
      });
    }
  }
  const snapshotFile = 'evals/tools-snapshot.json';
  const raw = fs.readFileSync(snapshotFile, 'utf8');
  const tools = JSON.parse(raw);
  if (!Array.isArray(tools) || !tools.length) throw new Error(`${snapshotFile} must contain a nonempty tools array.`);
  const forbidden = new Set(['orgId','org_id','organizationId','companyId','tenantId','userId','user_id']);
  for (const tool of tools) {
    if (!tool || typeof tool.name !== 'string' || !tool.name || !tool.inputSchema || typeof tool.inputSchema !== 'object') {
      throw new Error(`${snapshotFile} contains a tool without a valid name/inputSchema.`);
    }
    const start = raw.indexOf(JSON.stringify(tool.name));
    const toolLine = lineAt(raw, Math.max(0,start));
    function walk(value, pointer) {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) { value.forEach((v,i) => walk(v,`${pointer}[${i}]`)); return; }
      for (const [key, child] of Object.entries(value)) {
        const next = `${pointer}[${JSON.stringify(key)}]`;
        if (key === 'properties' && child && typeof child === 'object' && !Array.isArray(child)) {
          for (const field of Object.keys(child)) if (forbidden.has(field)) {
            fail('R5',snapshotFile,toolLine,`tool ${tool.name}, path ${next}[${JSON.stringify(field)}]: forbidden identity input property.`);
          }
        }
        walk(child,next);
      }
    }
    walk(tool.inputSchema,'inputSchema');
  }
  console.log(`Checked ${source.length} src files, ${widgets.length} widget files and ${tools.length} tool input schemas.`);
  if (failures) {
    console.error(`Architecture check failed: ${failures} violation(s).`);
    process.exitCode = 1;
  } else console.log('Architecture check passed.');
} catch (error) {
  console.error(`FAIL CHECK scripts/check-architecture.sh:1: Search/input failure: ${error.message}`);
  process.exitCode = 2;
}
NODE
