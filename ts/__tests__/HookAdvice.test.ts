import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness, settle } from "./fixtures/app-harness.js";

// What `pp` offers for a React hook's work. A script that calls `pp` by that
// hook's name is told what to use, once per name, and stops there.

const app = createAppHarness();

afterEach(() => app.teardown());

const ADVICE: Array<[string, string]> = [
  ["reducer((s, a) => s + a, 0)", "pp.reducer: use pp.state with a function"],
  ["callback(() => {}, [])", "pp.callback: use a plain function"],
  ["event(() => {})", "pp.event: use pp.effect with dependencies"],
  ["transition()", "pp.transition: use pp.state for a pending flag"],
  ["deferredValue(1)", "pp.deferredValue: use the value itself"],
  ["optimistic(1)", "pp.optimistic: use pp.state"],
  ["syncExternalStore(() => () => {}, () => 1)", "pp.syncExternalStore: use pp.effect to subscribe and pp.state"],
  ["portal(pp.ref(null))", "pp.portal: use a native <dialog> (showModal) or popover"],
];

describe("pp called by a React hook's name", () => {
  it.each(ADVICE)("pp.%s says what to use instead", async (call, message) => {
    app.mount({
      "src/components/Old.html": `<p class="old">x<script>pp.${call};</script></p>`,
      "src/app/index.html": `<!-- import Old from "@/components/Old.html" -->
        <main><x-old></x-old><x-old></x-old></main>`,
    });
    await settle();

    const said = app.console.filter((line) => line.startsWith(`error: [PP-ERROR] ${message}`));
    expect(said).toHaveLength(1);
  });
});
