import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Runs every suite that mounts `.html` pages through the app harness once
 * more, compiled: the pages' code compiled ahead of time into the registry
 * (settings/client-compiler.ts) and no compiler in the page — what a
 * production page under a strict Content-Security-Policy runs. One set of
 * cases holds both ways a page gets its code to the same behavior.
 */
const dir = path.resolve("ts/__tests__");

/** Suites that install a compiler of their own to watch what reaches it. */
const NEEDS_SOURCE_COMPILER = ["DefinitionsAuthoredCode.test.ts"];

const suites = readdirSync(dir)
  .filter((name) => name.endsWith(".test.ts"))
  .filter((name) => !NEEDS_SOURCE_COMPILER.includes(name))
  .filter((name) => readFileSync(path.join(dir, name), "utf8").includes("createAppHarness("))
  .map((name) => `ts/__tests__/${name}`);

console.log("\n[test:compiled]");
const result = spawnSync("npx", ["vitest", "run", ...suites], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, PP_COMPILED: "1" },
});
process.exit(result.status ?? 1);
