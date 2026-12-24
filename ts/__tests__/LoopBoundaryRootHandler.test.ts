import { afterEach, describe, expect, it } from "vitest";

import { $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

const app = createAppHarness();

afterEach(() => app.teardown());

/** The errors the runtime logged. */
const errors = () => app.console.filter((line) => line.startsWith("error: "));

/** A button that is its component's root: the tag's `onclick` and children are the page's. */
const item = (cls: string) =>
  `<button class="${cls}" onclick="pp.props.onclick?.(event)"><slot /></button>`;

describe("loop variable in a component-boundary-root event handler (as-child)", () => {
  it("A: bare boundary-root handler in loop", async () => {
    app.mount({
      "src/components/Item.html": item("selA"),
      "src/app/index.html": `<!-- import Item from "@/components/Item.html" -->
      <section>
        <script>
          const [picked, setPicked] = pp.state("none");
          const items = [{ id: "a", label: "Apple" }, { id: "b", label: "Banana" }];
          function select(row) { setPicked(row ? row.label : "MISSING"); }
        </script>
        <p id="outA">{picked}</p>
        <template pp-for="row in items">
          <div key="{row.id}">
            <x-item onclick="select(row)">{row.label}</x-item>
          </div>
        </template>
      </section>`,
    });
    await settle();
    await click("button.selA", 1);
    expect(errors()).toEqual([]);
    expect(text("#outA")).toBe("Banana");
  });

  it("B: boundary-root handler passed as children into a scripted host", async () => {
    app.mount({
      "src/components/Item.html": item("selB"),
      "src/components/Host.html": `<div class="hostB">
        <div class="innerB"><slot /></div>
        <script>
          const [open, setOpen] = pp.state(false);
        </script>
      </div>`,
      "src/app/index.html": `<!-- import Item from "@/components/Item.html" -->
      <!-- import Host from "@/components/Host.html" -->
      <section>
        <script>
          const [picked, setPicked] = pp.state("none");
          const items = [{ id: "a", label: "Apple" }, { id: "b", label: "Banana" }];
          function select(row) { setPicked(row ? row.label : "MISSING"); }
        </script>
        <p id="outB">{picked}</p>
        <template pp-for="row in items">
          <div key="{row.id}">
            <x-host>
              <x-item onclick="select(row)">{row.label}</x-item>
            </x-host>
          </div>
        </template>
      </section>`,
    });
    await settle();
    expect(texts("button.selB")).toEqual(["Apple", "Banana"]);
    await click("button.selB", 1);
    expect(errors()).toEqual([]);
    expect(text("#outB")).toBe("Banana");
  });

  it("D: as-child item (a component whose root is the page's own button) owning a nested component child", async () => {
    // Faithful to the DropdownMenu shape: the item component renders nothing of
    // its own but its children, so its root is the button the page wrote, and
    // that button holds a nested `<svg>` icon component plus `{..}` attribute
    // bindings. The item is a component of its OWN between the page that wrote
    // the handler (and read the loop value) and the button the click lands on.
    app.mount({
      "src/components/Icon.html": `<svg class="iconD" viewbox="0 0 24 24"><circle cx="11" cy="11" r="8"></circle></svg>`,
      "src/components/Item.html": `<slot />`,
      "src/components/Host.html": `<div class="hostD">
        <div class="panelD">
          <div class="contentD"><slot /></div>
        </div>
      </div>`,
      "src/app/index.html": `<!-- import Icon from "@/components/Icon.html" -->
      <!-- import Item from "@/components/Item.html" -->
      <!-- import Host from "@/components/Host.html" -->
      <section>
        <script>
          const [picked, setPicked] = pp.state("none");
          const items = [{ id: "a", label: "Apple" }, { id: "b", label: "Banana" }];
          function select(row) { setPicked(row ? row.label : "MISSING"); }
        </script>
        <p id="outD">{picked}</p>
        <template pp-for="row in items">
          <div key="{row.id}">
            <x-host>
              <x-item>
                <button class="selD" data-x="{row.id}" disabled="{!row.id}" onclick="select(row)">
                  <x-icon></x-icon>
                  <span class="labelD">{row.label}</span>
                </button>
              </x-item>
            </x-host>
          </div>
        </template>
      </section>`,
    });
    await settle();
    expect($$("button.selD svg.iconD")).toHaveLength(2);
    expect($$("button.selD").map((b) => b.getAttribute("data-x"))).toEqual(["a", "b"]);
    expect(texts("button.selD")).toEqual(["Apple", "Banana"]);
    await click("button.selD", 1);
    expect(errors()).toEqual([]);
    expect(text("#outD")).toBe("Banana");
  });

  it("E: loop value still resolves after the owner re-renders", async () => {
    // Guards the bookkeeping of what a row's handlers read: an owner re-render
    // must hand the rows fresh values without dropping the ones the live
    // handlers still reference.
    app.mount({
      "src/components/Icon.html": `<svg class="iconE" viewbox="0 0 24 24"><circle cx="1" cy="1" r="1"></circle></svg>`,
      "src/components/Item.html": `<slot />`,
      "src/components/Host.html": `<div class="hostE">
        <div class="innerE"><slot /></div>
        <script>
          const [open, setOpen] = pp.state(false);
        </script>
      </div>`,
      "src/app/index.html": `<!-- import Icon from "@/components/Icon.html" -->
      <!-- import Item from "@/components/Item.html" -->
      <!-- import Host from "@/components/Host.html" -->
      <section>
        <script>
          const [picked, setPicked] = pp.state("none");
          const [tick, setTick] = pp.state(0);
          const items = [{ id: "a", label: "Apple" }, { id: "b", label: "Banana" }];
          function bump() { setTick(tick + 1); }
          function select(row) { setPicked(row ? row.label : "MISSING"); }
        </script>
        <p id="outE">{picked}</p>
        <button id="bumpE" onclick="bump()">tick {tick}</button>
        <template pp-for="row in items">
          <div key="{row.id}">
            <x-host>
              <x-item>
                <button class="selE" onclick="select(row)">
                  <x-icon></x-icon>
                  <span>{row.label}</span>
                </button>
              </x-item>
            </x-host>
          </div>
        </template>
      </section>`,
    });
    await settle();
    await click("#bumpE");
    expect(text("#bumpE")).toBe("tick 1");
    await click("button.selE", 1);
    expect(errors()).toEqual([]);
    expect(text("#outE")).toBe("Banana");
  });
});
