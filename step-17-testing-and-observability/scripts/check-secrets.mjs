import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, relative, extname, basename } from "node:path";

const root = resolve("..");
const step = resolve(".");
const paths = new Set(execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean).map((path) => resolve(root, path)));
function collect(directory) {
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    if (["node_modules", ".wrangler", ".cloudflare", ".git", "dist", "coverage"].includes(item.name)) continue;
    const path = resolve(directory, item.name);
    if (item.isDirectory()) collect(path);
    else if (item.isFile()) paths.add(path);
  }
}
collect(step);
let scanned = 0;
let excluded = 0;
const findings = [];
const textExtensions = new Set([".ts", ".js", ".mjs", ".cjs", ".json", ".jsonc", ".sql", ".md", ".toml", ".yaml", ".yml", ".html", ".css", ".txt"]);
for (const path of paths) {
  if (relative(step, path).startsWith("..")) continue;
  const name = basename(path);
  const publicFixture = name === ".dev.vars.example" || relative(step, path).replaceAll("\\", "/") === "test/local.public.vars";
  // Exclude by filename BEFORE reading: never inspect secret-file contents.
  if (!publicFixture && /(?:^\.dev\.vars|^\.env(?:\.|$)|secret|credential|\.pem$|\.key$)/i.test(name)) { excluded++; continue; }
  if (!publicFixture && !textExtensions.has(extname(name))) continue;
  const lines = readFileSync(path, "utf8").split(/\r?\n/);
  scanned++;
  lines.forEach((line, index) => {
    const patterns = [
      ["private key", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
      ["service token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-(?:proj-)?[A-Za-z0-9_-]{30,})\b/],
      ["AWS access key", /\bAKIA[A-Z0-9]{16}\b/],
      ["database URL with credentials", /postgres(?:ql)?:\/\/[A-Za-z0-9_.%-]+:[^${}\s"']+@[A-Za-z0-9_.-]+/],
    ];
    for (const [kind, pattern] of patterns) if (pattern.test(line)) findings.push(`${relative(root, path)}:${index + 1}: ${kind}`);
    const assigned = line.match(/(?:BETTER_AUTH_SECRET|REQUEST_STATE_HMAC_KEY)\s*[:=]\s*["']?([^"'\s,}]+)/);
    if (assigned && assigned[1].length >= 32 && !/test-only|REPLACE|placeholder|process\.|env\./i.test(assigned[1])) {
      findings.push(`${relative(root, path)}:${index + 1}: possible Worker secret`);
    }
    const aiToken = line.match(/WORKERS_AI_API_TOKEN["']?\s*[:=]\s*["']([A-Za-z0-9_-]{20,})["']/);
    if (aiToken && !/REPLACE|placeholder|test-only/i.test(aiToken[1])) {
      findings.push(`${relative(root, path)}:${index + 1}: possible Workers AI token`);
    }
  });
}
console.log(`Scanned ${scanned} tracked and Step 17 text files and skipped ${excluded} secret-like filenames.`);
console.log(`Secret-pattern findings: ${findings.length}. No values printed.`);
for (const finding of findings) console.log(finding);
if (findings.length) process.exitCode = 1;
