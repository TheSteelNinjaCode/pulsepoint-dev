import { afterEach, describe, expect, it } from "vitest";

import { boundaryIdOf } from "../ComponentBoundary.js";
import { $, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// Children written between component tags are their writer's: they read the
// page's state and follow it, wherever the component places them. The page's
// own script sits at the END of its markup (the authoring convention), and
// the scriptless component is written directly in the page.

const app = createAppHarness();

const errors = () => app.console.filter((line) => line.startsWith("error: "));
const warnings = () => app.console.filter((line) => line.startsWith("warn: "));

const CHIP = { "src/components/Chip.html": `<span class="chip"><slot /></span>` };

const CHIP_PAGE = `<!-- import Chip from "@/components/Chip.html" -->
  <section>
    <p id="direct">Count: {count}</p>
    <x-chip>{count}</x-chip>
    <button id="inc" onclick="setCount(count + 1)">+</button>
    <script>const [count, setCount] = pp.state(0);</script>
  </section>`;

describe("children read their writer's scope", () => {
  afterEach(() => app.teardown());

  it("renders and updates a text-only owned child in a scriptless boundary", async () => {
    app.mount({ ...CHIP, "src/app/index.html": CHIP_PAGE });
    await settle();

    expect(errors()).toEqual([]);
    expect($("#direct").textContent).toBe("Count: 0");
    expect(text(".chip")).toBe("0");

    await click("#inc");

    expect($("#direct").textContent).toBe("Count: 1");
    expect(text(".chip")).toBe("1");
  });

  it("renders and updates element-rooted owned children inside a component with markup of its own", async () => {
    app.mount({
      "src/components/Panel.html": `<div>
          <h3>Title</h3>
          <div class="body"><slot /></div>
        </div>`,
      "src/app/index.html": `<!-- import Panel from "@/components/Panel.html" -->
        <section>
          <x-panel><p>Seen: <span id="slotted">{count}</span></p></x-panel>
          <button id="inc" onclick="setCount(count + 1)">+</button>
          <script>const [count, setCount] = pp.state(0);</script>
        </section>`,
    });
    await settle();

    expect($("#slotted").textContent).toBe("0");

    await click("#inc");

    expect($("#slotted").textContent).toBe("1");
  });

  it("keeps the page's identity when a root layout wraps it", async () => {
    // A root layout holds the page at its `<slot />`. The page stays a
    // component of its own under it: its identity is what the children it
    // writes between a component's tags resolve against.
    app.mount({
      ...CHIP,
      "src/app/layout.html": `<div class="layout"><slot /></div>`,
      "src/app/index.html": CHIP_PAGE,
    });
    await settle();

    // Both identities are there, the page's inside the layout's.
    const layout = $("pulse-route-0");
    const page = $("pulse-route-1");
    expect(boundaryIdOf(page)).toBeTruthy();
    expect(boundaryIdOf(layout)).toBeTruthy();
    expect(boundaryIdOf(page)).not.toBe(boundaryIdOf(layout));
    expect(layout.contains(page)).toBe(true);
    expect(page.contains($("section"))).toBe(true);

    expect(errors()).toEqual([]);
    expect($("#direct").textContent).toBe("Count: 0");
    expect(text(".chip")).toBe("0");

    await click("#inc");

    expect($("#direct").textContent).toBe("Count: 1");
    expect(text(".chip")).toBe("1");
  });

  it("updates an attribute binding inside owned children", async () => {
    app.mount({
      "src/components/Panel.html": `<div>
          <div class="body"><slot /></div>
        </div>`,
      "src/app/index.html": `<!-- import Panel from "@/components/Panel.html" -->
        <section>
          <x-panel><p id="parity" hidden="{count % 2 !== 0}">even</p></x-panel>
          <button id="inc" onclick="setCount(count + 1)">+</button>
          <script>const [count, setCount] = pp.state(0);</script>
        </section>`,
    });
    await settle();

    expect($("#parity").hidden).toBe(false);

    await click("#inc");

    expect($("#parity").hidden).toBe(true);
  });

  it("binds a braced ref the page forwards onto a component root in its children", async () => {
    // <Drawer><DrawerContent pp-ref={panelRef}>…</DrawerContent></Drawer>:
    // the ref written on DrawerContent's tag reaches DrawerContent's own
    // root, a component inside the children the page writes for Drawer.
    app.mount({
      "src/components/Drawer.html": `<div class="contents"><slot /><script>const [open] = pp.state(false);</script></div>`,
      "src/components/DrawerContent.html": `<dialog data-slot="drawer-content"><slot /></dialog>`,
      "src/app/index.html": `<!-- import Drawer from "@/components/Drawer.html" -->
        <!-- import DrawerContent from "@/components/DrawerContent.html" -->
        <section>
          <x-drawer><x-drawer-content pp-ref="{panelRef}"><p>Sheet</p></x-drawer-content></x-drawer>
          <button id="read" onclick="setSeen(panelRef.current ? panelRef.current.tagName : 'null')">{seen}</button>
          <script>const panelRef = pp.ref(null); const [seen, setSeen] = pp.state("-");</script>
        </section>`,
    });
    await settle();

    await click("#read");

    expect($("#read").textContent).toBe("DIALOG");
    expect(warnings()).toEqual([]);
  });
});
