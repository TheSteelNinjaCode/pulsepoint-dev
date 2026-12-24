import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createAppHarness } from "./fixtures/app-harness.js";

const app = createAppHarness();

const flush = async () => {
  await Promise.resolve();
};

/**
 * Does a RUNTIME VALUE handed to a nested component by a loop get re-compiled
 * (and therefore executed) when that component mounts?
 *
 * This uses the plainest shape -- a script-less component the parent writes
 * inside `pp-for`, with the value as a prop. No server writes the value, so
 * it isolates the browser behaviour on its own.
 */
describe("runtime value handed to a nested component by a loop", () => {
  beforeEach(() => {
    delete (globalThis as any).__pwned;
    Object.defineProperty(globalThis, "twMerge", {
      configurable: true,
      value: (...values: string[]) => values.filter(Boolean).join(" "),
    });
  });

  afterEach(() => {
    app.teardown();
    delete (globalThis as any).__pwned;
    delete (globalThis as any).twMerge;
  });

  it("must not execute a brace-carrying value that came from data", async () => {
    app.mount({
      "src/components/Child.html": `<button class="row">{pp.props.name}</button>`,
      "src/app/index.html": `<!-- import Child from "@/components/Child.html" -->
      <section>
        <script>
          const rows = [{ id: "a", name: "{(globalThis.__pwned = 1, 'X')}" }];
        </script>
        <div id="out">
          <template pp-for="row in rows">
            <x-child key="{row.id}" name="{row.name}"></x-child>
          </template>
        </div>
      </section>`,
    });
    await flush();

    expect((globalThis as any).__pwned).toBeUndefined();
    expect(document.querySelector("#out .row")?.textContent?.trim()).toBe(
      "{(globalThis.__pwned = 1, 'X')}",
    );
  });

  it("writes a brace-carrying prop into a class and into text as the data it is", async () => {
    // A value shaped like a function call is data wherever the component
    // that receives it writes it: an attribute or the text below it.
    app.mount({
      "src/components/ScriptlessLayout.html": `<div>
          <div id="scriptless-panel" class="{pp.props.cls}">
            {pp.props.text}
          </div>
        </div>`,
      "src/app/index.html": `<!-- import ScriptlessLayout from "@/components/ScriptlessLayout.html" -->
      <section>
        <script>
          const cls = '{twMerge("relative hidden", (globalThis.__pwned = 1, "block"))}';
          const text = '{(globalThis.__pwned = 1, "unsafe")}';
        </script>
        <x-scriptless-layout cls="{cls}" text="{text}"></x-scriptless-layout>
      </section>`,
    });
    await flush();

    const panel = document.getElementById("scriptless-panel");
    expect(panel?.getAttribute("class")).toBe(
      '{twMerge("relative hidden", (globalThis.__pwned = 1, "block"))}',
    );
    expect(panel?.textContent?.trim()).toBe(
      '{(globalThis.__pwned = 1, "unsafe")}',
    );
    expect((globalThis as any).__pwned).toBeUndefined();
  });
});
