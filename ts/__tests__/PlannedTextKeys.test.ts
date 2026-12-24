import { afterEach, describe, expect, it } from "vitest";

import { $$, click, createAppHarness, settle, texts } from "./fixtures/app-harness.js";

// A key written as text around bindings, as a template literal in React:
//   items.map((item) => <li key={`row-${item.kind}-${item.id}`}>…</li>)
// The row is kept by that text, and rendered as nodes.

const app = createAppHarness();
afterEach(() => app.teardown());

const quiet = () => expect(app.console).toEqual([]);

const list = (row: string) => ({
  "src/app/index.html": `<main><ul id="l"><template pp-for="item in items">${row}</template></ul>
    <button id="rev" onclick="setItems([...items].reverse())">rev</button>
    <button id="kind" onclick="setItems(items.map((item) => item.id === 1 &amp;&amp; item.kind === 'a' ? { ...item, kind: 'c' } : item))">kind</button>
    <button id="dup" onclick="setItems([...items, { id: 1, kind: 'a', name: 'again' }])">dup</button>
    <script>const [items, setItems] = pp.state([
      { id: 1, kind: "a", name: "one" },
      { id: 2, kind: "a", name: "two" },
      { id: 1, kind: "b", name: "other one" },
    ]);</script></main>`,
});

describe("a key written as text around bindings", () => {
  it("keeps each row by the text, rendered as nodes", async () => {
    app.mount(list(`<li key="row-{item.kind}-{item.id}">{item.name}</li>`));
    await settle();
    const rows = $$("#l li");
    expect(texts("#l li")).toEqual(["one", "two", "other one"]);
    await click("#rev");
    expect(texts("#l li")).toEqual(["other one", "two", "one"]);
    expect($$("#l li")).toEqual([...rows].reverse());
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("makes a new row when the text of its key changes", async () => {
    app.mount(list(`<li key="{item.kind}{item.id}">{item.name}</li>`));
    await settle();
    const [first, second] = $$("#l li");
    // Row one's key is now "c1", which no row had: it is made anew.
    await click("#kind");
    expect(texts("#l li")).toEqual(["one", "two", "other one"]);
    expect($$("#l li")[1]).toBe(second);
    expect($$("#l li")[0]).not.toBe(first);
    quiet();
  });

  it("says when two rows' keys are the same text", async () => {
    app.mount(list(`<li key="row-{item.kind}-{item.id}">{item.name}</li>`));
    await settle();
    await click("#dup");
    expect(texts("#l li")).toEqual(["one", "two", "other one", "again"]);
    expect(app.console).toHaveLength(1);
    expect(app.console[0]).toMatch(/^warn: \[PP-WARN\] Duplicate key values detected: row-a-1\b/);
  });

  it("takes a key that starts and ends with a binding", async () => {
    app.mount(list(`<li key="{item.id}-{item.kind}"><b>{item.name}</b></li>`));
    await settle();
    expect(texts("#l b")).toEqual(["one", "two", "other one"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });
});
