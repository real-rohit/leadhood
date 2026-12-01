#!/usr/bin/env node
/**
 * Runs the AI Employees v2 safety evals (WS7, plan §5) against the LOCAL database.
 *
 *   node --env-file=backend/.env scripts/dev/employee-evals.mjs          # policy evals (no AI spend)
 *   node --env-file=backend/.env scripts/dev/employee-evals.mjs --model  # + model in the loop (Haiku, small spend)
 *
 * From a worktree, pass the main checkout's backend/.env. Uses DATABASE_URL from that env as
 * AI_EMPLOYEES_TEST_DATABASE_URL and refuses any host that is not local. The model run needs
 * AI_EMPLOYEES_EVAL_CLAUDE_KEY (or ANTHROPIC_API_KEY) in the environment.
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const backend = join(here, "..", "..", "backend");
const url =
  process.env.AI_EMPLOYEES_TEST_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL (local) or AI_EMPLOYEES_TEST_DATABASE_URL.");
  process.exit(2);
}
const host = new URL(url).hostname;
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
  console.error(
    `Refusing to run evals against a non-local database (${host}).`,
  );
  process.exit(2);
}
const model = process.argv.includes("--model");
const res = spawnSync(
  "npx",
  ["jest", "--watchman=false", "--runInBand", "src/modules/ai-employees/evals"],
  {
    cwd: backend,
    stdio: "inherit",
    env: {
      ...process.env,
      LC_ALL: "C",
      DISABLE_BACKGROUND_WORKERS: "true",
      AI_EMPLOYEES_TEST_DATABASE_URL: url,
      AI_EMPLOYEES_MODEL_EVALS: model ? "on" : "off",
    },
  },
);
process.exit(res.status ?? 1);
