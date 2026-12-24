import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseSync } from "rolldown/experimental";
import { internalNames } from "../minify";

const root = path.resolve(import.meta.dirname, "../..");

describe("the minified bundle", () => {
  it("renames no name the page or the platform says", () => {
    const names = internalNames(root);
    for (const name of ["registerClient", "props", "moveBefore", "expressions", "propsOnly", "mount"]) {
      expect(names, name).not.toContain(name);
    }
    expect(names.length).toBeGreaterThan(100);
  });

  it("renames no member of the declaration an application is given", () => {
    // `dist/pp.d.ts` is this file, copied: what a page's own code is typed against.
    const file = path.join(root, "types/ComponentRuntime.d.ts");
    const declared = new Set<string>();
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (node === null || typeof node !== "object") return;
      const typed = node as { type?: string; key?: { type?: string; name?: string }; [key: string]: unknown };
      if ((typed.type === "TSPropertySignature" || typed.type === "TSMethodSignature") && typed.key?.type === "Identifier" && typed.key.name) {
        declared.add(typed.key.name);
      }
      for (const key in typed) visit(typed[key]);
    };
    visit(parseSync(file, readFileSync(file, "utf8"), {}).program);
    expect(declared.size).toBeGreaterThan(50);

    const names = new Set(internalNames(root));
    expect([...declared].filter((name) => names.has(name))).toEqual([]);
  });

  it("says every message in full: its build changes names only", () => {
    const config = readFileSync(path.join(root, "vite.config.ts"), "utf8");
    const settings = readFileSync(path.join(root, "settings/minify.ts"), "utf8");
    // The one transform of the runtime's modules is the renaming the mangled suite runs.
    expect(settings.match(/transform\(/g)).toHaveLength(1);
    expect(config).not.toMatch(/transform\(|renderChunk/);
  });
});
