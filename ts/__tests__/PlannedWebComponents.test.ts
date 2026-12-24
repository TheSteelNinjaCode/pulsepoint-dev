import { afterEach, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// Another library's custom element in a planned body: what its author wrote
// on it is handed to it as a renderer does (a property it defines, or any
// object or function; else the attribute), and `onitem-change` handles its
// `item-change` event. No string is built for the body that writes it.

const app = createAppHarness();
afterEach(() => app.teardown());

class PlannedPicker extends HTMLElement {
  writes: string[] = [];
  #item: { name: string } | null = null;
  set item(value: { name: string }) {
    this.#item = value;
    this.writes.push(value.name);
  }
  get item() {
    return this.#item!;
  }
  pick() {
    this.dispatchEvent(new CustomEvent("item-change", { detail: this.#item?.name }));
  }
}
customElements.define("planned-picker", PlannedPicker);

it("hands its values to the element in the render that writes them, and handles its own events", async () => {
  app.mount({
    "src/app/index.html": `<main>
      <planned-picker item="{fruit}" size="{size}" onitem-change="setPicked(event.detail)"></planned-picker>
      <button id="next" onclick="setFruit({ name: fruit.name === 'Apple' ? 'Lime' : 'Apple' })">next</button>
      <button id="grow" onclick="setSize(size + 1)">grow</button>
      <output>{picked}</output>
      <script>
        const [fruit, setFruit] = pp.state({ name: "Apple" });
        const [size, setSize] = pp.state(1);
        const [picked, setPicked] = pp.state("none");
      </script></main>`,
  });
  const picker = $<PlannedPicker>("planned-picker");
  // Already in the render that mounted it.
  expect(picker.writes).toEqual(["Apple"]);
  expect(picker.getAttribute("size")).toBe("1");
  picker.pick();
  await settle();
  expect(text("output")).toBe("Apple");

  await click("#grow");
  // A render that changed something else hands the same object no more.
  expect(picker.writes).toEqual(["Apple"]);
  expect(picker.getAttribute("size")).toBe("2");
  await click("#next");
  expect(picker.writes).toEqual(["Apple", "Lime"]);
  picker.pick();
  await settle();
  expect(text("output")).toBe("Lime");

  expect($("planned-picker")).toBe(picker);
  expect(picker.getAttributeNames()).toEqual(["size"]);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("hands each row of a loop its own values, and its handler reads the row", async () => {
  app.mount({
    "src/app/index.html": `<main>
      <template pp-for="row in rows"><planned-picker key="{row.name}" item="{row}" onitem-change="setPicked(row.name + '!')"></planned-picker></template>
      <button id="rev" onclick="setRows([...rows].reverse())">reverse</button><output>{picked}</output>
      <script>
        const [rows, setRows] = pp.state([{ name: "A" }, { name: "B" }]);
        const [picked, setPicked] = pp.state("");
      </script></main>`,
  });
  const [a, b] = $$<PlannedPicker>("planned-picker");
  expect([a.writes, b.writes]).toEqual([["A"], ["B"]]);
  await click("#rev");
  expect($$("planned-picker")).toEqual([b, a]);
  a.pick();
  await settle();
  expect(text("output")).toBe("A!");
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("is handed its values in a component's own markup", async () => {
  app.mount({
    "src/components/Panel.html": `<section class="panel"><planned-picker item="{pp.props.fruit}"></planned-picker></section>`,
    "src/app/index.html": `<!-- import Panel from "@/components/Panel.html" -->
      <main><x-panel fruit="{fruit}"></x-panel><button id="next" onclick="setFruit({ name: 'Lime' })">next</button>
      <script>const [fruit, setFruit] = pp.state({ name: "Apple" });</script></main>`,
  });
  const picker = $<PlannedPicker>(".panel planned-picker");
  expect(picker.writes).toEqual(["Apple"]);
  await click("#next");
  expect(picker.writes).toEqual(["Apple", "Lime"]);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});
