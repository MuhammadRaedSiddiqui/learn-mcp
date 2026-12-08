import { spawn } from "node:child_process";
import { resolve } from "node:path";

const task = process.argv[2];
const tasks = {
  dev: ["dev", "--ip", "127.0.0.1", "--port", "8787", "--var", "BETTER_AUTH_URL:http://localhost:8787"],
  types: ["types"],
  migrate: ["d1", "migrations", "apply", "learn-mcp-step-06-auth", "--local"],
};
if (!(task in tasks)) throw new Error("Expected dev, types or migrate.");
if (task === "dev" && !process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE) {
  try {
    process.loadEnvFile(".dev.vars");
  } catch {
    throw new Error("Set the local Hyperdrive connection string in the environment or .dev.vars.");
  }
}
// An explicit public env file skips both .dev.vars and implicit .env loading.
// Keep Wrangler logs inside this step as well.
const child = spawn(process.execPath, ["node_modules/wrangler/bin/wrangler.js", ...tasks[task], ...(task === "dev" ? [] : ["--env-file", "./test/local.public.env"])], {
  stdio: "inherit",
  env: { ...process.env, WRANGLER_LOG_PATH: resolve(".wrangler/logs"), WRANGLER_SEND_METRICS: "false" },
});
child.on("exit", (code) => { process.exitCode = code ?? 1; });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
