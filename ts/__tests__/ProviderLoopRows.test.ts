import { afterEach, describe, expect, it } from "vitest";

import { componentOf } from "../Component.js";
import { $, $$, click, createAppHarness, settle, texts } from "./fixtures/app-harness.js";

// A provider written at the top of a loop row: each row provides its own
// value, as `rows.map((row) => <Theme.Provider value={row}>…</Theme.Provider>)`
// does in React. The row is what the provider holds.

const app = createAppHarness();

afterEach(() => app.teardown());

const SHADE = `<b class="shade"><script>const shade = pp.context(pp.props.token);</script>{shade}</b>`;

const page = (row: string) => `<!-- import Shade from "@/components/Shade.html" -->
  <main><script>const Theme = pp.createContext("none");
    const [rows, setRows] = pp.state(["a", "b"]);
    const [outer, setOuter] = pp.state("dark");</script>
    <button id="add" onclick="setRows([...rows, 'c'])">add</button>
    <button id="reverse" onclick="setRows([...rows].reverse())">reverse</button>
    <button id="drop" onclick="setRows(rows.slice(1))">drop</button>
    <button id="lighten" onclick="setOuter('light')">lighten</button>
    <theme.provider value="{outer}">
      <x-shade token="{Theme}"></x-shade>
      <template pp-for="row in rows">${row}</template>
    </theme.provider></main>`;

describe("a provider at the top of a loop row", () => {
  it("gives each row its own value, kept by the row's key", async () => {
    app.mount({
      "src/components/Shade.html": SHADE,
      "src/app/index.html": page(
        `<theme.provider value="{row + '-theme'}"><x-shade key="{row}" token="{Theme}"></x-shade></theme.provider>`,
      ),
    });
    await settle();
    expect(texts(".shade")).toEqual(["dark", "a-theme", "b-theme"]);

    await click("#add");
    expect(texts(".shade")).toEqual(["dark", "a-theme", "b-theme", "c-theme"]);

    const [, a, b, c] = $$("x-shade").map((el) => componentOf(el)!);
    await click("#reverse");
    expect(texts(".shade")).toEqual(["dark", "c-theme", "b-theme", "a-theme"]);
    // A row moved is the same component.
    expect($$("x-shade").slice(1).map((el) => componentOf(el))).toEqual([c, b, a]);

    await click("#drop");
    expect(texts(".shade")).toEqual(["dark", "b-theme", "a-theme"]);
    expect(c.destroyed).toBe(true);

    // The one outside the rows reads the provider around the loop.
    await click("#lighten");
    expect(texts(".shade")).toEqual(["light", "b-theme", "a-theme"]);
  });

  it("holds several elements, and a provider inside it", async () => {
    app.mount({
      "src/components/Shade.html": SHADE,
      "src/app/index.html": page(
        `<theme.provider value="{row}"><i class="label" key="{row}">{row}</i><x-shade token="{Theme}"></x-shade><theme.provider value="{row + row}"><x-shade token="{Theme}"></x-shade></theme.provider></theme.provider>`,
      ),
    });
    await settle();
    expect(texts(".label")).toEqual(["a", "b"]);
    expect(texts(".shade")).toEqual(["dark", "a", "aa", "b", "bb"]);

    await click("#reverse");
    expect(texts(".label")).toEqual(["b", "a"]);
    expect(texts(".shade")).toEqual(["dark", "b", "bb", "a", "aa"]);
  });

  it("is refused, and says why, when it holds text beside its elements", async () => {
    app.mount({
      "src/components/Shade.html": SHADE,
      "src/app/index.html": page(
        `<theme.provider value="{row}">Row <x-shade key="{row}" token="{Theme}"></x-shade></theme.provider>`,
      ),
    });
    await settle();
    expect(
      app.console.some((line) =>
        line.includes(
          "[PP-ERROR] Component <pulse-route-0> (src/app/index.html) was not rendered: its markup holds a provider at the top of a loop row that holds text beside its elements: put the text in an element.",
        ),
      ),
    ).toBe(true);
  });
});

describe("a provider around a component's children inside its loop row", () => {
  it("gives each row's copy of the children that row's value", async () => {
    app.mount({
      "src/components/Shade.html": `<b class="shade"><script>const shade = pp.context(pp.props.token);</script>{shade}</b>`,
      "src/components/Rows.html": `<ul><template pp-for="row in pp.props.rows"><li><theme.provider value="{row}"><slot /></theme.provider></li></template><script>const theme = pp.props.theme;</script></ul>`,
      "src/app/index.html": `<!-- import Shade from "@/components/Shade.html" --><!-- import Rows from "@/components/Rows.html" -->
        <main><script>const Theme = pp.createContext("none"); const [rows, setRows] = pp.state(["a", "b"]);</script>
        <button id="add" onclick="setRows([...rows, 'c'])">add</button>
        <x-rows rows="{rows}" theme="{Theme}"><x-shade token="{Theme}"></x-shade></x-rows></main>`,
    });
    await settle();
    expect(app.console).toEqual([]);
    expect(texts(".shade")).toEqual(["a", "b"]);
    await click("#add");
    expect(texts(".shade")).toEqual(["a", "b", "c"]);
    expect($$("li").length).toBe(3);
  });

  it("follows a kept row's new value", async () => {
    app.mount({
      "src/components/Shade.html": `<b class="shade"><script>const shade = pp.context(pp.props.token);</script>{shade}</b>`,
      "src/components/Rows.html": `<ul><template pp-for="row in pp.props.rows"><li key="{row.id}"><theme.provider value="{row.name}"><slot /></theme.provider></li></template><script>const theme = pp.props.theme;</script></ul>`,
      "src/app/index.html": `<!-- import Shade from "@/components/Shade.html" --><!-- import Rows from "@/components/Rows.html" -->
        <main><script>const Theme = pp.createContext("none"); const [rows, setRows] = pp.state([{ id: 1, name: "a" }, { id: 2, name: "b" }]);</script>
        <button id="rename" onclick="setRows(rows.map((row) => ({ ...row, name: row.name + '!' })))">rename</button>
        <x-rows rows="{rows}" theme="{Theme}"><x-shade token="{Theme}"></x-shade></x-rows></main>`,
    });
    await settle();
    expect(texts(".shade")).toEqual(["a", "b"]);
    const first = $("li");
    await click("#rename");
    expect(texts(".shade")).toEqual(["a!", "b!"]);
    expect($("li")).toBe(first);
    expect(app.console).toEqual([]);
  });
});
