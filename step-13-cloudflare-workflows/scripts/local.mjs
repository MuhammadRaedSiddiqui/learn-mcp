import { spawn } from "node:child_process";
import { resolve } from "node:path";

const task = process.argv[2];
const tasks = {
  dev: ["dev", "--ip", "127.0.0.1", "--port", "8787", "--var", "BETTER_AUTH_URL:http://localhost:8787"],
  types: ["types"],
  migrate: ["d1", "migrations", "apply", "learn-mcp-step-13-auth", "--local"],
};
if (!(task in tasks)) throw new Error("Expected dev, types or migrate.");
if (task === "dev") {
  const localBindings = [
    "CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE",
    "CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE",
  ];
  if (localBindings.some((name) => !process.env[name])) {
    try {
      process.loadEnvFile(".dev.vars");
    } catch (error) {
      if (error.code !== "ENOENT") throw new Error("Could not load .dev.vars.");
    }
  }
  const missing = localBindings.filter((name) => !process.env[name] || process.env[name].startsWith("REPLACE_WITH_"));
  if (missing.length) throw new Error(`Set these variables in the environment or .dev.vars: ${missing.join(", ")}`);
}
// Types need no local settings. The null device prevents reading any env file.
// Other commands retain the explicit public selection instead of implicit loading.
// Keep Wrangler logs inside this step as well.
const child = spawn(process.execPath, ["node_modules/wrangler/bin/wrangler.js", ...tasks[task], ...(task === "dev" ? [] : ["--env-file", task === "types" ? (process.platform === "win32" ? "NUL" : "/dev/null") : "./test/local.public.vars"])], {
  stdio: "inherit",
  env: { ...process.env, WRANGLER_LOG_PATH: resolve(".wrangler/logs"), WRANGLER_SEND_METRICS: "false" },
});
child.on("exit", (code) => { process.exitCode = code ?? 1; });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
