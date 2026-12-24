import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness, settle } from "./fixtures/app-harness.js";

// A component renders as nodes wherever its body plan covers its body; the
// rest still build their markup as a string the runtime parses and morphs.
// This counts them on every route of `src/app`, as the live page serves
// it: mounted, then each of its buttons clicked once. Example routes render
// no string at all. Every other route matches `LEFT`, the components the
// string pipeline still renders there (NATIVE_COMPONENTS_TODO.md, D1): a
// shape moved to node rendering takes its line out of this table, and the
// string pipeline goes (D2) once the table is empty.

/** By route, the components that still render through the string pipeline, by tag. */
const LEFT: Record<string, string[]> = {};

const root = path.resolve(import.meta.dirname, "../..");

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

const app = createAppHarness();
afterEach(() => app.teardown());

/** What renders through the string pipeline on `url`, mounted and clicked through. */
async function stringRendered(url: string): Promise<string[]> {
  app.mountRoute(url);
  await settle();
  // By index, since a click may re-render what comes after it.
  for (let i = 0; i < document.querySelectorAll("button").length; i++) {
    document.querySelectorAll("button")[i]?.click();
    await settle();
  }
  return [...app.stringRendered];
}

describe("components that render through the string pipeline", () => {
  it("are none: a body the renderer cannot write is reported once and left empty", async () => {
    // `pp-` names the runtime's own attributes; one it does not know is
    // nothing a body can hold. The button beside it renders as nodes.
    app.mount({
      "src/components/Odd.html": `<p class="odd" pp-foo="x">{n}<script>const [n] = pp.state(0);</script></p>`,
      "src/components/Plain.html": `<button class="plain" onclick="setN(n + 1)">{n}<script>const [n, setN] = pp.state(0);</script></button>`,
      "src/app/index.html": `<!-- import Odd from "@/components/Odd.html" --><!-- import Plain from "@/components/Plain.html" -->
        <main><x-odd></x-odd><x-plain></x-plain></main>`,
    });
    await settle();
    for (let i = 0; i < 3; i++) {
      (document.querySelector(".plain") as HTMLButtonElement).click();
      await settle();
    }
    expect(document.querySelector(".plain")!.textContent).toBe("3");
    expect(document.querySelector("x-odd")!.childNodes).toHaveLength(0);
    expect(app.stringRendered).toEqual(["x-odd"]);
    expect(app.console).toEqual([
      expect.stringContaining("[PP-ERROR] Component <x-odd> (src/components/"),
    ]);
  });

  it("names only routes that exist", () => {
    expect(Object.keys(LEFT).filter((url) => !routes().includes(url))).toEqual([]);
  });

  const examples = routes().filter((url) => url === "/examples" || url.startsWith("/examples/"));

  it("finds the example routes", () => {
    expect(examples.length).toBeGreaterThanOrEqual(5);
  });

  it.each(examples)("are none on the example route %s", async (url) => {
    expect(await stringRendered(url)).toEqual([]);
  });

  it.each(routes().filter((url) => !examples.includes(url)))("are what is left on %s", async (url) => {
    expect(await stringRendered(url)).toEqual(LEFT[url] ?? []);
  });
});
