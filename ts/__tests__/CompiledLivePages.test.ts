import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppRouter } from "../../settings/app-router.js";
import { installSourceCompiler, registerClient, resetClientCode, type ClientRegistry } from "../ClientCode.js";
import { evalSourceCompiler } from "../dev/eval-source-compiler.js";
import { ComponentInit } from "../pp-utilities.js";
import { resetPulsePointInstance } from "../test-reset.js";
import { settle } from "./fixtures/app-harness.js";
import { TAG_RECORD } from "../constants.js";
import { destroyMounted, forgetNames } from "../ComponentTree.js";

// The live page served compiled (`npm run live:strict`) runs under a
// Content-Security-Policy without `'unsafe-eval'`: its code comes from the
// registry settings/client-compiler.ts writes from `src/`, and the browser
// compiles nothing. Here every route of `src/app` is mounted with that
// registry and no source compiler, and whatever code the runtime asks for
// that the registry lacks is a failure.

const root = path.resolve(import.meta.dirname, "../..");
const router = new AppRouter({ root });

/** A URL for every page under `src/app`, with sample values for its params. */
function routes(dir = path.join(root, "src/app"), url = ""): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const file = path.join(dir, name);
    if (!statSync(file).isDirectory()) {
      if (name === "index.html") found.push(url || "/");
      continue;
    }
    if (name.startsWith("_")) continue;
    if (/^\(.*\)$/.test(name)) found.push(...routes(file, url));
    else if (/^\[\[\.\.\./.test(name)) found.push(...routes(file, url), ...routes(file, `${url}/a/b`));
    else if (/^\[\.\.\./.test(name)) found.push(...routes(file, `${url}/a/b`));
    else if (/^\[/.test(name)) found.push(...routes(file, `${url}/42`));
    else found.push(...routes(file, `${url}/${name}`));
  }
  return [...new Set(found)];
}

function compiledClient(): ClientRegistry {
  // The served file is a classic script; this is the test standing in for the
  // browser loading it.
  new Function(router.clientScript())();
  const client = (globalThis as { __pp_client?: ClientRegistry }).__pp_client!;
  delete (globalThis as { __pp_client?: ClientRegistry }).__pp_client;
  return client;
}

const client = compiledClient();

afterEach(() => {
  destroyMounted();
  forgetNames();
  resetPulsePointInstance();
  (globalThis as any).pp = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  resetClientCode();
  installSourceCompiler(evalSourceCompiler);
});

describe("the live pages, served compiled", () => {
  it("finds pages to check", () => {
    expect(routes().length).toBeGreaterThan(5);
  });

  it.each(routes().concat("/no/such/page"))("%s runs on the registry alone", async (url) => {
    resetClientCode();
    registerClient(client);

    // No compiler, as in production. What the runtime asked for and did not
    // get is recorded when it is code (the runtime also asks about plain
    // text, to tell it from code).
    const missing = new Set<string>();
    installSourceCompiler({
      expression(source) {
        if (evalSourceCompiler.expression(source)) missing.add(`expression: ${source}`);
        return null;
      },
      handler(source) {
        if (evalSourceCompiler.handler(source)) missing.add(`handler: ${source}`);
        return null;
      },
      script(source) {
        missing.add(`script: ${source.slice(0, 80)}`);
        throw new SyntaxError("not compiled");
      },
    });

    const logged: string[] = [];
    for (const level of ["warn", "error"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(" "));
      });
    }

    const { html } = router.render(url, { compiled: true });
    expect(html).not.toContain(TAG_RECORD);
    document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
    ComponentInit.bootstrap();
    await settle();
    expect(document.querySelector("pulse-route-0 pulse-route-1")).toBeTruthy();
    if (url === "/native") {
      expect(document.querySelectorAll("pulse-route-0 pulse-route-1 x-native-counter button")).toHaveLength(2);
    }

    // Every handler on the page, as an event would look it up.
    document.querySelectorAll("*").forEach((element) => {
      for (const attr of Array.from(element.attributes)) {
        expect(attr.name).not.toMatch(/^pp-(?:component$|owner$|props-owner$|ref-owner$|event-owner$|loop-scope$|prop-|literal-|lazy$)/);
        if (!/^(?:pp-)?on[a-z]/.test(attr.name)) continue;
        // Served compiled, no handler is an attribute the browser would compile.
        expect(attr.name.startsWith("pp-on"), `${attr.name} on <${element.tagName.toLowerCase()}>`).toBe(true);
        const source = attr.value.trim().replace(/^\{([\s\S]*)\}$/, "$1").trim();
        if (source && !client.handlers?.[source] && !client.handlers?.[attr.value.trim()]) {
          missing.add(`handler: ${source}`);
        }
      }
    });

    // The page did render: its text is there.
    const shown = (document.body.textContent ?? "").replace(/\s+/g, " ").trim();
    expect(shown.length).toBeGreaterThan(0);
    expect([...missing]).toEqual([]);
    expect(logged.filter((line) => /PP-ERROR|Unregistered/.test(line))).toEqual([]);
  });
});
