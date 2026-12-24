/**
 * Regenerates types/ from ts/ (`npm run types`).
 *
 * Previously generated .d.ts files are removed first so deleted modules don't
 * leave stale declarations. The hand-written parts of types/ are kept: the
 * global `pp` declaration, tsconfig.json and the __tests__/ type checks.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const outDir = path.join(root, "types");
const handWritten = new Set(["pp-global.d.ts"]);

for (const entry of readdirSync(outDir, { withFileTypes: true })) {
  if (entry.isFile() && entry.name.endsWith(".d.ts") && !handWritten.has(entry.name)) {
    rmSync(path.join(outDir, entry.name));
  }
}
execFileSync(
  process.execPath,
  [path.join(root, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.types.json"],
  { cwd: root, stdio: "inherit" },
);
console.log(`Declarations written to ${path.relative(process.cwd(), outDir) || "."}`);
