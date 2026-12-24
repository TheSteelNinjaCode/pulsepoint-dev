import { afterEach, expect, it } from "vitest";
import { $, $$, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

const app = createAppHarness();
afterEach(() => app.teardown());

class Picker extends HTMLElement {
  writes: string[] = [];
  set selectedItem(item: { name: string }) {
    this.writes.push(item.name);
    (this.shadowRoot ?? this.attachShadow({ mode: "open" })).textContent = item.name;
  }
  pick() {
    this.dispatchEvent(new CustomEvent("item-change", { detail: this.shadowRoot?.textContent }));
  }
}
customElements.define("demo-picker", Picker);

it("updates object properties on stable hosts and handles custom events once", async () => {
  app.mount({ "src/app/index.html": `<main>
    <demo-picker selected-item="{item}" onitem-change="setHits(hits + event.detail)"></demo-picker>
    <button onclick="setItem({ name: 'B' })">change</button><output>{hits}</output>
    <script>
      const [hits, setHits] = pp.state('');
      const [item, setItem] = pp.state({name:'A'});
    </script></main>` });
  const picker = $<Picker>("demo-picker");
  picker.pick();
  await settle();
  await click("button");
  expect($("demo-picker")).toBe(picker);
  picker.pick();
  await settle();
  expect(text("output")).toBe("AB");
  expect(picker.writes).toEqual(["A", "B"]);
  // The element is as its author wrote it: no binding or handler attribute.
  expect(picker.getAttributeNames()).toEqual([]);
  expect(app.console).toEqual([]);
});

it("binds the latest value after a late definition without shadowing its setter", async () => {
  app.mount({ "src/app/index.html": `<main>
    <x-late-picker selected-item="{{ name }}"></x-late-picker><button onclick="setName('B')">change</button>
    <script>const [name,setName]=pp.state('A');</script></main>` });
  await click("button");
  customElements.define("x-late-picker", class extends Picker {});
  await settle();
  expect($<Picker>("x-late-picker").writes).toEqual(["B"]);
  expect(app.console).toEqual([]);
});

it("keeps keyed rows and custom event scopes together across reorders", async () => {
  app.mount({ "src/app/index.html": `<main>
    <template pp-for="row in rows">
      <demo-picker key="{row.name}" selected-item="{row.item}" onitem-change="setPicked(row.name)"></demo-picker>
    </template>
    <button onclick="setRows([...rows].reverse())">reverse</button><output>{picked}</output>
    <script>
      const [rows,setRows]=pp.state(['A','B'].map(name=>({name,item:{name}})));
      const [picked,setPicked]=pp.state('');
    </script></main>` });
  const [a,b] = $$("demo-picker") as Picker[];
  await click("button");
  expect($("demo-picker")).toBe(b);
  expect(a.shadowRoot?.textContent).toBe("A");
  b.pick();
  await settle();
  expect(text("output")).toBe("B");
  expect(app.console).toEqual([]);
});

it("passes objects and functions by identity as properties, and plain values as the attribute the author wrote", async () => {
  customElements.define("plain-meter", class extends HTMLElement {
    level = 0;
  });
  app.mount({ "src/app/index.html": `<main>
    <plain-meter payload="{payload}" read="{() => payload}" level="{n}" variant="{kind}" active="{n > 1}"
      title="{kind}" label="Static {kind}"></plain-meter>
    <button onclick="setN(n + 1)">more</button>
    <script>
      const payload = { name: 'private value' };
      const [n, setN] = pp.state(1);
      const kind = n > 1 ? 'loud' : 'quiet';
    </script></main>` });
  await settle();
  const meter = $<HTMLElement & { payload: object; read(): object; level: number }>("plain-meter");
  // An object or a function is a property, whatever the element defines.
  expect(meter.read()).toBe(meter.payload);
  expect(meter.outerHTML).not.toContain("private value");
  // A name the element defines is its property, with the value's own type.
  expect(meter.level).toBe(1);
  expect(meter.hasAttribute("level")).toBe(false);
  // A plain value for a name it does not define is the attribute; false is its absence.
  expect(meter.getAttribute("variant")).toBe("quiet");
  expect(meter.hasAttribute("active")).toBe(false);
  // What every element has stays what HTML says it is.
  expect(meter.getAttribute("title")).toBe("quiet");
  expect(meter.getAttribute("label")).toBe("Static quiet");

  await click("button");
  expect($("plain-meter")).toBe(meter);
  expect(meter.level).toBe(2);
  expect(meter.getAttribute("variant")).toBe("loud");
  expect(meter.getAttribute("active")).toBe("");
  expect(meter.getAttribute("title")).toBe("loud");
  expect(meter.getAttributeNames().sort()).toEqual(["active", "label", "title", "variant"]);
  expect(app.console).toEqual([]);
});

it("isolates a failing setter from other properties", () => {
  customElements.define("broken-picker", class extends Picker {
    set broken(_value: unknown) { throw new Error("setter failed"); }
  });
  app.mount({ "src/app/index.html": `<main>
    <broken-picker broken="{true}" selected-item="{{ name: 'A' }}"></broken-picker></main>` });
  expect($<Picker>("broken-picker").writes).toEqual(["A"]);
  expect(app.console.join()).toContain("setter failed");
});

it("keeps imported x-* tags in PulsePoint and gives their native children local scope", async () => {
  app.mount({
    "src/app/index.html": `<!-- import Picker from "@/components/Picker.html" -->
      <main><x-picker name="Apple"></x-picker></main>`,
    "src/components/Picker.html": `<section>
      <demo-picker selected-item="{{ name: pp.props.name }}" onitem-change="setPicked(event.detail)"></demo-picker>
      <output>{picked}</output>
      <script>
        const [picked,setPicked] = pp.state('');
      </script></section>`,
  });
  $<Picker>("demo-picker").pick();
  await settle();
  expect(text("output")).toBe("Apple");
  expect(app.console).toEqual([]);
});
