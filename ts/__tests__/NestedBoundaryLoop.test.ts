import { afterEach, describe, expect, it } from "vitest";

import { Component } from "../Component.js";
import { boundaryIdOf, closestBoundary } from "../ComponentBoundary.js";

import { $, $$, click, createAppHarness } from "./fixtures/app-harness.js";
import { instanceNamed } from "./fixtures/components.js";

// Regression coverage for the React-style "imported component used inside a
// loop" pattern. A component (<x-foo>) written inside pp-for becomes one
// element per row, a boundary of its own holding the children the row passes
// it. A render of the page does not reach into those elements, so the runtime
// must keep the tag's props, the children it passes, and their event scope in
// sync with the page's re-render across keyed reconciliation.

const compact = (value: string | null | undefined) =>
  value?.replace(/\s+/g, " ").trim();

const app = createAppHarness();

/** What the runtime logged as an error. */
const errors = () => app.console.filter((line) => line.startsWith("error: "));

/** The instance of the component that wrote `el`. */
const instanceOf = (el: Element) =>
  instanceNamed(boundaryIdOf(closestBoundary(el)!)!) as Component;

describe("nested component boundaries inside loops", () => {
  afterEach(() => app.teardown());

  it("updates a prop binding on a component's tag that references a loop variable", async () => {
    app.mount({
      "src/components/AttrBadge.html": `<span class="badge" data-active="{pp.props.active}"><slot /></span>`,
      "src/app/index.html": `<!-- import AttrBadge from "@/components/AttrBadge.html" -->
        <section class="page">
          <script>
            const [sel, setSel] = pp.state({});
            const items = [{ id: "a" }, { id: "b" }];
            function pick(row) { setSel({ [row.id]: true }); }
          </script>
          <template pp-for="r in items">
            <div key="{r.id}">
              <x-attr-badge active="{sel[r.id] ? 'yes' : 'no'}">b</x-attr-badge>
              <button class="pick" onclick="pick(r)">pick</button>
            </div>
          </template>
        </section>`,
    });
    const component = instanceOf($(".page"));

    const badgesBefore = $$("span.badge");
    expect(badgesBefore.map((el) => el.getAttribute("data-active"))).toEqual([
      "no",
      "no",
    ]);
    expect(badgesBefore.map((el) => compact(el.textContent))).toEqual(["b", "b"]);

    await click("button.pick", 0);

    const badgesAfter = $$("span.badge");
    expect(errors()).toEqual([]);
    expect(badgesAfter.map((el) => el.getAttribute("data-active"))).toEqual([
      "yes",
      "no",
    ]);

    component.destroy();
  });

  describe("keyed list whose rows pass children that read the row", () => {
    const files = {
      "src/components/ListBadge.html": `<span class="badge"><slot /></span>`,
      "src/app/index.html": `<!-- import ListBadge from "@/components/ListBadge.html" -->
        <section class="page">
          <script>
            const [rows, setRows] = pp.state([
              { id: "a", label: "Apple" },
              { id: "b", label: "Banana" },
              { id: "c", label: "Cherry" },
            ]);
            function removeRow(id) { setRows(rows.filter((r) => r.id !== id)); }
            function reverse() { setRows([...rows].reverse()); }
            const items = rows;
          </script>
          <ul>
            <template pp-for="row in items">
              <li key="{row.id}">
                <x-list-badge>{row.label}</x-list-badge>
                <button class="del" onclick="removeRow(row.id)">x</button>
              </li>
            </template>
          </ul>
          <button id="rev" onclick="reverse()">reverse</button>
        </section>`,
    };

    const labels = () => $$("span.badge").map((el) => compact(el.textContent));

    it("keeps remaining labels correct after deleting the middle row", async () => {
      app.mount(files);
      const component = instanceOf($(".page"));

      expect(labels()).toEqual(["Apple", "Banana", "Cherry"]);

      await click("button.del", 1);

      expect(errors()).toEqual([]);
      expect(labels()).toEqual(["Apple", "Cherry"]);

      component.destroy();
    });

    it("keeps labels aligned to their keys after reordering", async () => {
      app.mount(files);
      const component = instanceOf($(".page"));

      expect(labels()).toEqual(["Apple", "Banana", "Cherry"]);

      await click("#rev");

      expect(errors()).toEqual([]);
      expect(labels()).toEqual(["Cherry", "Banana", "Apple"]);

      component.destroy();
    });
  });

  it("resolves a loop variable in an event handler inside a component's children", async () => {
    app.mount({
      "src/components/HandlerCard.html": `<span class="card"><slot /></span>`,
      "src/app/index.html": `<!-- import HandlerCard from "@/components/HandlerCard.html" -->
        <section class="page">
          <script>
            const [picked, setPicked] = pp.state("none");
            const items = [{ id: "a", label: "Apple" }, { id: "b", label: "Banana" }];
            function select(row) { setPicked(row.label); }
          </script>
          <p id="out">{picked}</p>
          <template pp-for="row in items">
            <div key="{row.id}">
              <x-handler-card>
                <button class="sel" onclick="select(row)">{row.label}</button>
              </x-handler-card>
            </div>
          </template>
        </section>`,
    });
    const component = instanceOf($(".page"));

    const buttons = $$<HTMLButtonElement>("span.card button.sel");
    expect(buttons.map((b) => compact(b.textContent))).toEqual(["Apple", "Banana"]);

    await click("button.sel", 1);

    expect(errors()).toEqual([]);
    expect(compact(document.getElementById("out")?.textContent)).toBe("Banana");

    component.destroy();
  });

  it("gives loop variables to the children of a component that has its own script", async () => {
    // The DropdownMenu pattern: a looped component that carries its own
    // <script>. The children the page passes reference the loop variable
    // (text, attribute, and event handler) while the component's own markup
    // carries a component-scope expression that must stay reserved for the
    // component's instance. Loop variables must resolve per row;
    // component-scope expressions must survive untouched.
    app.mount({
      "src/components/ScriptedHostCard.html": `<div class="host">
        <div class="inner" data-open="{open ? 'open' : 'closed'}">
          <slot />
        </div>
        <script>
          const [open, setOpen] = pp.state(false);
        </script>
      </div>`,
      "src/app/index.html": `<!-- import ScriptedHostCard from "@/components/ScriptedHostCard.html" -->
        <section class="page">
          <script>
            const [picked, setPicked] = pp.state("none");
            const items = [
              { id: "a", label: "Apple", email: "a@x.com" },
              { id: "b", label: "Banana", email: "b@x.com" },
            ];
            function select(email) { setPicked(email); }
          </script>
          <p id="out">{picked}</p>
          <template pp-for="row in items">
            <div key="{row.id}">
              <x-scripted-host-card>
                <button class="sel" aria-label="pick {row.label}" onclick="select(row.email)">{row.label}</button>
              </x-scripted-host-card>
            </div>
          </template>
        </section>`,
    });
    const component = instanceOf($(".page"));

    const buttons = $$<HTMLButtonElement>(".host .inner button.sel");

    expect(errors()).toEqual([]);
    // Loop variable resolved per row in text + attribute.
    expect(buttons.map((b) => compact(b.textContent))).toEqual([
      "Apple",
      "Banana",
    ]);
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "pick Apple",
      "pick Banana",
    ]);
    // Component-scope expression resolved by the nested instance, not the page.
    expect($$(".inner").map((el) => el.getAttribute("data-open"))).toEqual([
      "closed",
      "closed",
    ]);

    // The loop variable in the event handler resolves to the right row.
    await click("button.sel", 1);

    expect(errors()).toEqual([]);
    expect(compact(document.getElementById("out")?.textContent)).toBe("b@x.com");

    component.destroy();
  });

  it("gives loop variables through two levels of components that have their own script", async () => {
    // Mirrors DropdownMenu > DropdownMenuTrigger: a scripted component whose
    // children hold another scripted component, whose children finally hold
    // the loop-variable markup (text + attribute). Both component-scope
    // expressions must survive.
    app.mount({
      "src/components/DeepOuter.html": `<div class="outer">
        <div class="outer-inner" data-outer="{outerOpen ? 'on' : 'off'}">
          <slot />
        </div>
        <script>
          const [outerOpen, setOuterOpen] = pp.state(false);
        </script>
      </div>`,
      "src/components/DeepInner.html": `<div class="inner">
        <div class="inner-box" data-inner="{innerOpen ? 'on' : 'off'}">
          <slot />
        </div>
        <script>
          const [innerOpen, setInnerOpen] = pp.state(false);
        </script>
      </div>`,
      "src/app/index.html": `<!-- import DeepOuter from "@/components/DeepOuter.html" -->
        <!-- import DeepInner from "@/components/DeepInner.html" -->
        <section class="page">
          <script>
            const items = [
              { id: "a", label: "Apple" },
              { id: "b", label: "Banana" },
            ];
          </script>
          <template pp-for="row in items">
            <div key="{row.id}">
              <x-deep-outer>
                <x-deep-inner>
                  <button class="leaf" aria-label="row {row.label}">{row.label}</button>
                </x-deep-inner>
              </x-deep-outer>
            </div>
          </template>
        </section>`,
    });
    const component = instanceOf($(".page"));

    const leaves = $$<HTMLButtonElement>(".outer-inner .inner-box button.leaf");

    expect(errors()).toEqual([]);
    expect(leaves.map((b) => compact(b.textContent))).toEqual([
      "Apple",
      "Banana",
    ]);
    expect(leaves.map((b) => b.getAttribute("aria-label"))).toEqual([
      "row Apple",
      "row Banana",
    ]);
    expect($$(".outer-inner").map((el) => el.getAttribute("data-outer"))).toEqual([
      "off",
      "off",
    ]);
    expect($$(".inner-box").map((el) => el.getAttribute("data-inner"))).toEqual([
      "off",
      "off",
    ]);

    component.destroy();
  });

  it("does not disturb reactive children that belong to their writer (ownership pattern)", async () => {
    app.mount({
      "src/components/OwnerChild.html": `<div class="child"><slot /></div>`,
      "src/app/index.html": `<!-- import OwnerChild from "@/components/OwnerChild.html" -->
        <section class="page">
          <script>
            const [count, setCount] = pp.state(0);
          </script>
          <x-owner-child>
            <p class="val">Parent: {count}</p>
            <button class="inc" onclick="setCount(count + 1)">inc</button>
          </x-owner-child>
        </section>`,
    });
    const component = instanceOf($(".page"));

    expect(compact($(".child .val")?.textContent)).toBe("Parent: 0");

    await click("button.inc");
    expect(compact($(".val")?.textContent)).toBe("Parent: 1");

    await click("button.inc");
    expect(errors()).toEqual([]);
    expect(compact($(".val")?.textContent)).toBe("Parent: 2");

    component.destroy();
  });
});
