import { afterEach, describe, expect, it } from "vitest";

import { $$, click, createAppHarness, settle, texts } from "./fixtures/app-harness.js";

// Children placed inside a loop row, as React writes
//   function Repeat({ rows, children }) { return <ul>{rows.map((row) => <li key={row}>{children}</li>)}</ul> }
// Each row holds its own copy of the children, written by the page and
// evaluated in its scope, rendered as nodes.

const app = createAppHarness();
afterEach(() => app.teardown());

const quiet = () => expect(app.console).toEqual([]);

const page = (children: string, repeat = `<ul class="rep"><template pp-for="row in pp.props.rows"><li key="{row}" class="row">{row}: <slot /></li></template></ul>`) => ({
  "src/components/Repeat.html": repeat,
  "src/app/index.html": `<!-- import Repeat from "@/components/Repeat.html" -->
    <main><x-repeat rows="{rows}">${children}</x-repeat>
    <button id="inc" onclick="setCount(count + 1)">inc</button>
    <button id="rows" onclick="setRows([...rows, rows.length + 1])">rows</button>
    <button id="rev" onclick="setRows([...rows].reverse())">rev</button>
    <p id="picked">{picked}</p>
    <script>
      const [count, setCount] = pp.state(0);
      const [rows, setRows] = pp.state([1, 2, 3]);
      const [picked, setPicked] = pp.state("");
    </script></main>`,
});

describe("children placed inside a loop row", () => {
  it("places a copy of them in each row, as nodes", async () => {
    app.mount(page(`<em class="kid">{count}</em>`));
    await settle();
    expect(texts(".row")).toEqual(["1: 0", "2: 0", "3: 0"]);
    expect($$(".kid")).toHaveLength(3);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("writes their writer's state into every copy, keeping them", async () => {
    app.mount(page(`<em class="kid">{count}</em>`));
    await settle();
    const kids = $$(".kid");
    await click("#inc");
    await click("#inc");
    expect(texts(".kid")).toEqual(["2", "2", "2"]);
    expect($$(".kid")).toEqual(kids);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("gives a new row its own copy, and moves each copy with its row", async () => {
    app.mount(page(`<em class="kid">{count}</em>`));
    await settle();
    const kids = $$(".kid");
    await click("#rows");
    expect(texts(".row")).toEqual(["1: 0", "2: 0", "3: 0", "4: 0"]);
    await click("#rev");
    expect($$(".kid").slice(1)).toEqual([...kids].reverse());
    await click("#inc");
    expect(texts(".row")).toEqual(["4: 1", "3: 1", "2: 1", "1: 1"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("runs a handler among them in their writer's script", async () => {
    app.mount(page(`<button class="kid" onclick="setPicked('n' + count)">{count}</button>`));
    await settle();
    await click("#inc");
    ($$(".kid")[2] as HTMLButtonElement).click();
    await settle();
    expect(texts("#picked")).toEqual(["n1"]);
    quiet();
  });

  it("renders a component's tag among them in each row", async () => {
    app.mount({
      ...page(`<x-badge n="{count}"></x-badge>`),
      "src/app/index.html": page(`<x-badge n="{count}"></x-badge>`)["src/app/index.html"].replace(
        "<main>",
        `<!-- import Badge from "@/components/Badge.html" --><main>`,
      ),
      "src/components/Badge.html": `<b class="badge">#{pp.props.n}</b>`,
    });
    await settle();
    expect(texts(".badge")).toEqual(["#0", "#0", "#0"]);
    await click("#inc");
    await click("#rows");
    expect(texts(".badge")).toEqual(["#1", "#1", "#1", "#1"]);
    quiet();
  });

  it("renders a loop among them in each row", async () => {
    app.mount(page(`<template pp-for="n in [count, count + 1]"><i class="kid" key="{n}">{n}</i></template>`));
    await settle();
    expect(texts(".kid")).toEqual(["0", "1", "0", "1", "0", "1"]);
    await click("#inc");
    expect(texts(".kid")).toEqual(["1", "2", "1", "2", "1", "2"]);
    quiet();
  });
});
