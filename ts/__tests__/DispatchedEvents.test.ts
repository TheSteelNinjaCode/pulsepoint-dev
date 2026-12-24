import { afterEach, describe, expect, it } from "vitest";

import { click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// A component tells its parent through a callback prop: the tag's
// `on-pick="{(id) => …}"` is `pp.props.onPick`, a function the child calls
// with what it passes. A component that also wants plain JavaScript to hear
// it dispatches a native event from its own script, on its root by
// `pp-ref`; PulsePoint adds no API for that.

const app = createAppHarness();

afterEach(() => app.teardown());

const PICKER = `<div class="picker" pp-ref="root">
  <button id="pick" onclick="pick()">pick</button>
  <script>
    const root = pp.ref(null);
    function pick() {
      pp.props.onPick?.(7);
      root.current.dispatchEvent(new CustomEvent("pick", { bubbles: true, detail: { id: 7 } }));
    }
  </script>
</div>`;

describe("telling the parent", () => {
  it("calls the tag's callback prop with what the child passes, and a native event reaches a listener", async () => {
    app.mount({
      "src/components/Picker.html": PICKER,
      "src/app/index.html": `<!-- import Picker from "@/components/Picker.html" -->
        <main>
          <script>const [picked, setPicked] = pp.state("none");</script>
          <x-picker on-pick="{(id) => setPicked(id)}"></x-picker>
          <p id="picked">{picked}</p>
        </main>`,
    });
    await settle();

    const heard: unknown[] = [];
    document.querySelector("x-picker")!.addEventListener("pick", (event) => heard.push((event as CustomEvent).detail));

    await click("#pick");

    expect(text("#picked")).toBe("7");
    expect(heard).toEqual([{ id: 7 }]);
  });
});

describe("pp.emit", () => {
  it("is not part of the component API", async () => {
    app.mount({
      "src/components/Probe.html": `<p id="has">{String(typeof pp.emit)}</p>`,
      "src/app/index.html": `<!-- import Probe from "@/components/Probe.html" --><main><x-probe></x-probe></main>`,
    });
    await settle();

    expect(text("#has")).toBe("undefined");
  });
});
