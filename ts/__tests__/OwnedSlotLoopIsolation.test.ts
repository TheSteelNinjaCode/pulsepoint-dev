import { afterEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

/**
 * Children a tag passes are compiled in the scope of the component that wrote
 * them (their owner) but rendered into the DOM of the component that holds
 * them, where the owner's morph pass never reaches them. The owner's
 * cache-connected `__pp_loop_rows` must therefore never leak into a compile of
 * those children:
 *
 *  - that compile numbers its loops from 0 again, so a loop in the children
 *    would share a cache slot with one of the owner's own template loops, and
 *  - keep placeholders / row patches emitted through the owner's cache would
 *    target rows the owner's morph cannot see (the holder may portal them away
 *    or unmount them at will), tripping the "reuse/patching was abandoned"
 *    recovery that permanently disables reuse for the whole owner.
 *
 * This is the mechanism behind the real-world console warnings
 * `[PP-WARN] Loop row reuse was abandoned ...` / `Loop row patching was
 * abandoned ...` on pages that author a keyed `pp-for` inside a dropdown,
 * dialog, or other script-bearing child's children.
 */

const app = createAppHarness();

afterEach(() => app.teardown());

describe("owned slot content loop isolation", () => {
  it("keeps the owner's row reuse intact when owned slot content renders a loop", async () => {
    app.mount({
      "src/components/SlotLoopHost.html": `<section>
        <script>
          const stamp = pp.props.stamp;
        </script>
        <slot />
        <span id="host-stamp">{stamp}</span>
      </section>`,
      "src/app/index.html": `<!-- import SlotLoopHost from "@/components/SlotLoopHost.html" -->
        <div>
          <script>
            const [items] = pp.state([
              { id: "a", label: "Alpha" },
              { id: "b", label: "Beta" },
              { id: "c", label: "Gamma" },
            ]);
            const [tick, setTick] = pp.state(0);
          </script>
          <ul id="owner-list">
            <template pp-for="item in items">
              <li key="{item.id}">{item.label}</li>
            </template>
          </ul>
          <span id="owner-tick">{tick}</span>
          <button id="bump" onclick="setTick(tick + 1)">bump</button>
          <x-slot-loop-host stamp="{tick}">
            <ul id="owned-list">
              <template pp-for="item in items">
                <li key="{item.id}">{item.label}</li>
              </template>
            </ul>
          </x-slot-loop-host>
        </div>`,
    });
    await settle();

    // Each owner rerender syncs the child's changed `stamp` prop, which
    // re-renders the children it holds mid-owner-render. The loop in them
    // must stay isolated from the owner's row-reuse cache.
    await click("#bump");
    await click("#bump");
    await click("#bump");
    expect(text("#owner-tick")).toBe("3");

    const abandoned = app.console.filter((line) => line.includes("was abandoned"));
    expect(abandoned).toEqual([]);

    // Both lists still render their rows in full.
    expect(texts("#owner-list li")).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(texts("#owned-list li")).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(text("#host-stamp")).toBe("3");

    // No keep placeholder may survive in the live DOM.
    expect($("[pp-keep], [pp-keep-run]")).toBeNull();
  });
});
