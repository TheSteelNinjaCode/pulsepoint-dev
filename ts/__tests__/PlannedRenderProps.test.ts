import { afterEach, describe, expect, it } from "vitest";

import { $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// A render prop, as React writes
//   function List({ rows, children }) { return <ul>{rows.map((row, i) => <li key={row.id}>{children(row, i)}</li>)}</ul> }
//   <List rows={rows}>{(row, i) => <b>{i + 1}: {row.name}</b>}</List>
// The `<slot row="{row}">` is a `<slot>` element holding the children,
// which read the values it hands beside their writer's scope. All of it
// renders as nodes.

const app = createAppHarness();
afterEach(() => app.teardown());

const quiet = () => expect(app.console).toEqual([]);

const files = (children = `<template let="row, index"><b class="kid">{index + 1}/{total}: {row.name}</b></template>`) => ({
  "src/components/List.html": `<ul class="list"><template pp-for="(row, i) in pp.props.rows"><li class="li" key="{row.id}"><slot row="{row}" index="{i}" /></li></template></ul>`,
  "src/app/index.html": `<!-- import List from "@/components/List.html" -->
    <main><x-list rows="{rows}">${children}</x-list>
    <button id="add" onclick="setRows([...rows, { id: 3, name: 'three' }])">add</button>
    <button id="ren" onclick="setRows(rows.map((r) => (r.id === 1 ? { ...r, name: 'ONE' } : r)))">ren</button>
    <button id="rev" onclick="setRows([...rows].reverse())">rev</button>
    <p id="picked">{picked}</p>
    <script>
      const [rows, setRows] = pp.state([{ id: 1, name: "one" }, { id: 2, name: "two" }]);
      const [picked, setPicked] = pp.state("");
      const total = rows.length;
    </script></main>`,
});

describe("a render prop", () => {
  it("renders the children with the values each `<slot>` hands, as nodes", async () => {
    app.mount(files());
    await settle();
    expect(texts(".li")).toEqual(["1/2: one", "2/2: two"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("writes a row's new value into its children, keeping them", async () => {
    app.mount(files());
    await settle();
    const kids = $$(".kid");
    await click("#ren");
    expect(texts(".li")).toEqual(["1/2: ONE", "2/2: two"]);
    expect($$(".kid")).toEqual(kids);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("writes their writer's state into every row's children", async () => {
    app.mount(files());
    await settle();
    await click("#add");
    expect(texts(".li")).toEqual(["1/3: one", "2/3: two", "3/3: three"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("moves each row's children with it, with the index it now has", async () => {
    app.mount(files());
    await settle();
    const kids = $$(".kid");
    await click("#rev");
    expect(texts(".li")).toEqual(["1/2: two", "2/2: one"]);
    expect($$(".kid")).toEqual([...kids].reverse());
    quiet();
  });

  it("runs a handler among them with the value the `<slot>` handed", async () => {
    app.mount(files(`<template let="row"><button class="kid" onclick="setPicked(row.name)">{row.name}</button></template>`));
    await settle();
    await click("#rev");
    ($$(".kid")[0] as HTMLButtonElement).click();
    await settle();
    expect(text("#picked")).toBe("two");
    quiet();
  });
});
