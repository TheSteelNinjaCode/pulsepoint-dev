import { afterEach, describe, expect, it } from "vitest";

import {
  $,
  $$,
  click,
  createAppHarness,
  settle,
  text,
  texts,
} from "./fixtures/app-harness.js";

// A component of several top-level nodes (React's fragment) is a component
// wherever it is written: its tag is its element under table-model parents
// exactly as it is under a `<div>`, and inside `<svg>` it is a `<g>`. It
// keeps its own script, state and scope in each. Each case is served through the
// dev router, so it exercises the wire the server really sends.

const app = createAppHarness();

afterEach(() => app.teardown());

const expectQuietConsole = () => expect(app.console).toEqual([]);

const COMPONENTS = {
  Cells: `<td class="a">{who}:{c}</td><td><button class="inc" onclick="setC(c + 1)">+</button></td>
    <script>const who = 'Cell'; const [c, setC] = pp.state(0);</script>`,
  Rows: `<tr class="r"><td class="a">{who}:{c}</td></tr><tr><td><button class="inc" onclick="setC(c + 1)">+</button></td></tr>
    <script>const who = 'Rows'; const [c, setC] = pp.state(0);</script>`,
  Opts: `<option value="a">{who}-a</option><option value="b">{who}-b</option><script>const who = 'Opt';</script>`,
  Opt: `<option class="o">{who}:{pp.props.label}<script>const who = 'Opt';</script></option>`,
  Bare: `<td class="bare">{1 + 1}</td><td>x</td>`,
  Kids: `<td class="k"><slot /></td><td class="w">{who}</td><script>const who = 'Kids';</script>`,
  Shapes: `<circle class="c" r="{r}"></circle><rect class="q" width="{r}"></rect>
    <script>const [r, setR] = pp.state(5); pp.effect(() => { window.__grow = () => setR(r + 1); });</script>`,
  Grid: `<!-- import Cells from "@/components/Cells.html" -->
    <tr class="g"><x-cells></x-cells></tr><tr><td class="gw" colspan="2">{who}</td></tr>
    <script>const who = 'Grid';</script>`,
  Box: `<div class="box"><slot /><i class="bw">{who}</i><script>const who = 'Box';</script></div>`,
  Items: `<li class="a">{who}:{c}</li><li><button class="inc" onclick="setC(c + 1)">+</button></li>
    <script>const who = 'Item'; const [c, setC] = pp.state(0);</script>`,
};

const components = Object.fromEntries(
  Object.entries(COMPONENTS).map(([name, html]) => [`src/components/${name}.html`, html]),
);

const mount = (
  imports: string[],
  body: string,
  script = `const [n, setN] = pp.state(3);`,
) =>
  app.mount({
    ...components,
    "src/app/index.html":
      imports.map((name) => `<!-- import ${name} from "@/components/${name}.html" -->`).join("\n") +
      `\n<main><p id="n">{n}</p><button id="up" onclick="setN(n + 1)">up</button>${body}<script>${script}</script></main>`,
  });

describe("fragment components under table-model parents", () => {
  it("keeps its own state as the cells of a <tr>, beside the page's", async () => {
    mount(["Cells"], `<table><tbody><tr id="row"><x-cells></x-cells></tr></tbody></table>`);
    await settle();
    expect(text("#n")).toBe("3");
    expect(text(".a")).toBe("Cell:0");

    await click(".inc");
    await click("#up");

    expect(text("#n")).toBe("4");
    expect(text(".a")).toBe("Cell:1");
    // The cells are still the row's cells: nothing was hoisted out of the table.
    expect($$("#row td").length).toBe(2);
    expect($("table").parentElement?.tagName).toBe("MAIN");
    // Its tag is its element, where it was written.
    const cells = $("#row > x-cells") as HTMLElement;
    expect(cells).toBeInstanceOf(customElements.get("x-cells")!);
    // It carries nothing its author did not write, and has no box of its own.
    expect(cells.getAttributeNames()).toEqual([]);
    expect(getComputedStyle(cells).display).toBe("contents");
    expect($$("#row > x-cells > td").length).toBe(2);
    expect($$("main > x-cells").length).toBe(0);
    expectQuietConsole();
  });

  it("keeps its own state as the rows of a <tbody>", async () => {
    mount(["Rows"], `<table><tbody id="body"><x-rows></x-rows></tbody></table>`);
    await settle();

    await click(".inc");
    await click("#up");

    expect(text("#n")).toBe("4");
    expect(text(".a")).toBe("Rows:1");
    expect($$("#body tr").length).toBe(2);
    expectQuietConsole();
  });

  it("gives two instances in one <tbody> separate state", async () => {
    mount(["Rows"], `<table><tbody><x-rows></x-rows><x-rows></x-rows></tbody></table>`);
    await settle();

    await click(".inc", 0);
    await click(".inc", 0);
    await click(".inc", 1);

    expect(texts(".a")).toEqual(["Rows:2", "Rows:1"]);
    expectQuietConsole();
  });

  it("renders a script-less fragment's bindings without touching the page's script", async () => {
    mount(["Bare"], `<table><tbody><tr><x-bare></x-bare></tr></tbody></table>`);
    await settle();

    await click("#up");

    expect(text(".bare")).toBe("2");
    expect(text("#n")).toBe("4");
    expectQuietConsole();
  });

  it("mounts one instance per row of a pp-for", async () => {
    mount(
      ["Cells"],
      `<table><tbody><template pp-for="row in rows"><tr key="{row}"><x-cells></x-cells></tr></template></tbody></table>
       <button id="more" onclick="setRows([...rows, rows.length + 1])">more</button>`,
      `const [n, setN] = pp.state(3); const [rows, setRows] = pp.state([1, 2]);`,
    );
    await settle();
    expect(texts(".a")).toEqual(["Cell:0", "Cell:0"]);

    await click(".inc", 1);
    await click("#up");
    expect(texts(".a")).toEqual(["Cell:0", "Cell:1"]);

    await click("#more");
    expect(texts(".a")).toEqual(["Cell:0", "Cell:1", "Cell:0"]);
    expect($$("tbody tr").length).toBe(3);
    expect(text("#n")).toBe("4");
    expectQuietConsole();
  });

  it("stays in its row on a page that also holds a loop and a scripted cell component", async () => {
    // The page's template is masked through the child-placeholder lane here;
    // a text placeholder inside a <tr> is moved out of the table by the parse.
    app.mount({
      ...components,
      "src/components/Cell.html": `<td class="cell">{label}<script>const label = 'own';</script></td>`,
      "src/app/index.html": `<!-- import Cells from "@/components/Cells.html" -->
        <!-- import Rows from "@/components/Rows.html" -->
        <!-- import Cell from "@/components/Cell.html" -->
        <main>
          <p id="n">{n}</p>
          <button id="up" onclick="setN(n + 1)">up</button>
          <table id="t">
            <tbody id="single">
              <tr id="row"><x-cells></x-cells></tr>
              <tr id="plain"><x-cell></x-cell></tr>
            </tbody>
            <tbody id="rows">
              <x-rows></x-rows>
            </tbody>
            <tbody id="loop">
              <template pp-for="row in list"><tr key="{row}"><x-cells></x-cells></tr></template>
            </tbody>
          </table>
          <script>const [n, setN] = pp.state(3); const list = [1, 2];</script>
        </main>`,
    });
    await settle();

    await click("#row .inc");
    await click("#up");

    expect(text("#row .a")).toBe("Cell:1");
    expect(text("#plain .cell")).toBe("own");
    expect($$("#rows tr").length).toBe(2);
    expect($$("#loop tr").length).toBe(2);
    expect($$("#row td").length).toBe(2);
    // Everything the table was served with is still inside it.
    expect($$("main > x-cells, main > x-rows, main > td, main > tr").length).toBe(0);
    expect(text("#n")).toBe("4");
    expectQuietConsole();
  });

  it("places children the page wrote, still following the page's state", async () => {
    mount(["Kids"], `<table><tbody><tr><x-kids><b class="kid">{n}</b></x-kids></tr></tbody></table>`);
    await settle();
    expect(text(".kid")).toBe("3");
    expect(text(".w")).toBe("Kids");

    await click("#up");

    expect(text(".kid")).toBe("4");
    expect($$("tr td").length).toBe(2);
    expectQuietConsole();
  });
});

describe("fragment components nested and handed around", () => {
  it("mounts a fragment inside another fragment's row", async () => {
    mount(["Grid"], `<table><tbody><x-grid></x-grid></tbody></table>`);
    await settle();
    expect(text(".a")).toBe("Cell:0");
    expect(text(".gw")).toBe("Grid");

    await click(".inc");
    await click("#up");

    expect(text(".a")).toBe("Cell:1");
    expect(text("#n")).toBe("4");
    expect($$("tbody tr").length).toBe(2);
    expect($$("tr.g td").length).toBe(2);
    expectQuietConsole();
  });

  it("mounts a fragment written among another component's children", async () => {
    mount(
      ["Box", "Rows"],
      `<x-box><table><tbody><x-rows></x-rows></tbody></table><b class="kid">{n}</b></x-box>`,
    );
    await settle();
    expect(text(".a")).toBe("Rows:0");

    await click(".inc");
    await click("#up");

    expect(text(".a")).toBe("Rows:1");
    expect(text(".kid")).toBe("4");
    expect(text(".bw")).toBe("Box");
    expect($$(".box tbody tr").length).toBe(2);
    expectQuietConsole();
  });

  it("mounts one instance per row of a pp-for outside a table", async () => {
    mount(
      ["Items"],
      `<div><template pp-for="row in rows"><ul key="{row}"><x-items></x-items></ul></template></div>`,
      `const [n, setN] = pp.state(3); const rows = [1, 2];`,
    );
    await settle();
    expect(texts(".a")).toEqual(["Item:0", "Item:0"]);

    await click(".inc", 1);
    await click("#up");

    expect(texts(".a")).toEqual(["Item:0", "Item:1"]);
    expectQuietConsole();
  });
});

describe("fragment components inside <svg>", () => {
  it("wraps its shapes in a <g>, which SVG renders, and keeps its state", async () => {
    mount(["Shapes"], `<svg viewBox="0 0 10 10"><x-shapes></x-shapes></svg>`);
    await settle();

    const circle = $("svg circle") as unknown as SVGElement;
    const wrapper = circle.parentElement!;
    expect(wrapper.localName).toBe("g");
    expect(wrapper.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(document.querySelector("svg x-shapes")).toBeNull();
    expect(circle.getAttribute("r")).toBe("5");

    (window as any).__grow();
    await settle();
    await click("#up");

    const after = $("svg circle") as unknown as SVGElement;
    expect(after.getAttribute("r")).toBe("6");
    expect(after.parentElement!.localName).toBe("g");
    expect(after.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(text("#n")).toBe("4");
    expectQuietConsole();
  });
});

describe("components where no element of ours can live", () => {
  it("renders nothing for a component of several nodes in a <select>, names it, and leaves the page working", async () => {
    mount(["Opts"], `<select id="pick"><x-opts></x-opts></select>`);
    await settle();

    await click("#up");

    expect(text("#n")).toBe("4");
    expect(($("#pick") as HTMLSelectElement).options.length).toBe(0);
    expect(app.console.length).toBe(1);
    expect(app.console[0]).toContain("Component <x-opts> (src/components/");
    expect(app.console[0]).toContain("<select>");
    expect(app.console[0]).toContain("single root element");
  });

  it("mounts a component that is one <option> as that option, with its own state and props", async () => {
    mount(["Opt"], `<select id="pick"><x-opt label="one"></x-opt><x-opt label="{'n' + n}"></x-opt></select>`);
    await settle();

    const select = $("#pick") as HTMLSelectElement;
    expect(Array.from(select.children, (el) => el.localName)).toEqual(["option", "option"]);
    expect(Array.from(select.options, (o) => o.textContent!.trim())).toEqual(["Opt:one", "Opt:n3"]);

    await click("#up");

    expect(Array.from(select.options, (o) => o.textContent!.trim())).toEqual(["Opt:one", "Opt:n4"]);
    expectQuietConsole();
  });

  it("mounts rows written straight into a <table>, with their own state", async () => {
    mount(["Rows"], `<table id="t"><x-rows></x-rows></table>`);
    await settle();

    await click("#t .inc");
    await click("#up");

    expect(text("#n")).toBe("4");
    expect($$("#t tr").length).toBe(2);
    expect(text("#t .a")).toBe("Rows:1");
    expectQuietConsole();
  });
});

describe("fragment components under ordinary parents", () => {
  it("still keeps its own state under a <ul>", async () => {
    mount(["Items"], `<ul><x-items></x-items></ul>`);
    await settle();

    await click(".inc");
    await click("#up");

    expect(text(".a")).toBe("Item:1");
    expect(text("#n")).toBe("4");
    expectQuietConsole();
  });
});
