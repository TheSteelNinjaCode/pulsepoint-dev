import { afterEach, describe, expect, it } from "vitest";

import { boundaryIdOf } from "../ComponentBoundary.js";

import { $, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";
import { instanceNamed } from "./fixtures/components.js";

// A component holding children its owner wrote re-renders when what those
// children show changes — and only then. The owner typing into its own input
// changes its scope but not `{label}`, so the holder's long list is left alone.

const app = createAppHarness();

afterEach(() => app.teardown());

describe("a holder of owner-written children", () => {
  it("skips its render when the children would render the same", async () => {
    app.mount({
      "src/components/MessageList.html": `<section>
        <script>
          const rows = Array.from({ length: pp.props.count }, (_, i) => i);
        </script>
        <slot />
        <ul><template pp-for="row in rows"><li key="{row}">{row}</li></template></ul>
      </section>`,
      "src/app/index.html": `<!-- import MessageList from "@/components/MessageList.html" -->
        <div>
          <script>
            const [draft, setDraft] = pp.state("");
            const [label, setLabel] = pp.state("idle");
            function type() { setDraft(draft + "x"); }
            function relabel() { setLabel("typing"); }
          </script>
          <button id="type" onclick="type()">{draft}</button>
          <button id="relabel" onclick="relabel()">relabel</button>
          <x-message-list count="{3}"><p class="label">{label}</p></x-message-list>
        </div>`,
    });
    await settle();

    const list = instanceNamed(boundaryIdOf($("x-message-list"))!) as any;
    const before = list?.renderCount;
    // The counter read is the holder's own: a number, not `undefined === undefined`.
    expect(typeof before).toBe("number");
    expect(text(".label")).toBe("idle");
    expect($("x-message-list").querySelectorAll("li")).toHaveLength(3);

    await click("#type");
    await click("#type");
    expect(text("#type")).toBe("xx");
    expect(list?.renderCount).toBe(before);

    await click("#relabel");
    expect(text(".label")).toBe("typing");
  });
});
