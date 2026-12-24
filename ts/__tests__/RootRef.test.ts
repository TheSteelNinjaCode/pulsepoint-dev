import { afterEach, describe, expect, it } from "vitest";

import { $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// What a component writes on its own root is the component's. A `pp-ref`
// there names a ref declared in its own script, so it is bound in the
// component's scope: the parent has no such name, and evaluating it there
// threw on every load.

const app = createAppHarness();

afterEach(() => app.teardown());

describe("a pp-ref on a component's own root", () => {
  it("binds the ref to the root in the component's own scope", async () => {
    app.mount({
      "src/components/Viewport.html": `<div data-label="{pp.props.label}" pp-ref="{viewRef}">
        <script>
          const viewRef = pp.ref(null);
          const [seen, setSeen] = pp.state("none");
          pp.effect(() => {
            setSeen(viewRef.current ? viewRef.current.getAttribute("data-label") : "null");
          }, []);
        </script>
        <span class="seen">{seen}</span>
      </div>`,
      "src/app/index.html": `<!-- import Viewport from "@/components/Viewport.html" -->
        <main>
          <script>const hostOnly = true;</script>
          <x-viewport label="first"></x-viewport>
          <x-viewport label="second"></x-viewport>
        </main>`,
    });
    await settle();

    expect(texts(".seen")).toEqual(["first", "second"]);
    expect(app.console.join(" ")).not.toContain("viewRef");
  });

  it("keeps the ref across a parent re-render", async () => {
    app.mount({
      "src/components/Probe.html": `<div class="probe" pp-ref="{rootRef}">
        <script>const rootRef = pp.ref(null);</script>
        <button class="check" onclick="event.currentTarget.textContent = rootRef.current && rootRef.current.contains(event.currentTarget) ? 'bound' : 'lost'">?</button>
      </div>`,
      "src/app/index.html": `<!-- import Probe from "@/components/Probe.html" -->
        <main>
          <script>
            const [tick, setTick] = pp.state(0);
            function bump() { setTick(tick + 1); }
          </script>
          <button class="bump" onclick="bump()">{tick}</button>
          <x-probe></x-probe>
        </main>`,
    });
    await settle();
    await click(".bump");
    await click(".bump");
    await click(".check");

    expect(text(".bump")).toBe("2");
    expect(text(".check")).toBe("bound");
    // One element is the component's root, and it is the one the ref holds.
    expect($$("x-probe > .probe")).toHaveLength(1);
    expect(app.console.join(" ")).not.toContain("rootRef");
  });
});
