import { afterEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, texts } from "./fixtures/app-harness.js";

// A row of several elements is a fragment in React:
//   items.map((item) => <Fragment key={item.id}><dt>{item.term}</dt><dd>{item.def}</dd></Fragment>)
// Here its key is written on the row's first element. The row's elements
// are rendered as nodes, kept by that key and moved together.

const app = createAppHarness();
afterEach(() => app.teardown());

const quiet = () => expect(app.console).toEqual([]);

const glossary = (row: string, extra = "") => ({
  "src/app/index.html": `<main><dl id="g"><template pp-for="item in items">${row}</template></dl>
    <button id="rev" onclick="setItems([...items].reverse())">rev</button>
    <button id="edit" onclick="setItems(items.map((item) => item.id === 'b' ? { ...item, def: 'bee!' } : item))">edit</button>
    <button id="drop" onclick="setItems(items.filter((item) => item.id !== 'a'))">drop</button>
    <button id="add" onclick="setItems([...items, { id: 'd', term: 'D', def: 'dee' }])">add</button>${extra}
    <script>const [picked, setPicked] = pp.state("");
    const [items, setItems] = pp.state([
      { id: "a", term: "A", def: "ay" },
      { id: "b", term: "B", def: "bee" },
      { id: "c", term: "C", def: "see" },
    ]);</script></main>`,
});

const shape = () => [...$("#g").children].map((el) => `${el.localName}:${el.textContent}`);

describe("a row of several elements", () => {
  it("renders each row's elements in order, as nodes", async () => {
    app.mount(glossary(`<dt key="{item.id}">{item.term}</dt><dd>{item.def}</dd>`));
    await settle();
    expect(shape()).toEqual(["dt:A", "dd:ay", "dt:B", "dd:bee", "dt:C", "dd:see"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("moves a row's elements together when the list reorders, keeping each", async () => {
    app.mount(glossary(`<dt key="{item.id}">{item.term}</dt><dd>{item.def}</dd>`));
    await settle();
    const [dtA, ddA, dtB, ddB, dtC, ddC] = $$("#g > *");
    await click("#rev");
    expect(shape()).toEqual(["dt:C", "dd:see", "dt:B", "dd:bee", "dt:A", "dd:ay"]);
    expect($$("#g > *")).toEqual([dtC, ddC, dtB, ddB, dtA, ddA]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("writes only the row whose values changed, and adds and removes whole rows", async () => {
    app.mount(glossary(`<dt key="{item.id}">{item.term}</dt><dd>{item.def}</dd>`));
    await settle();
    const ddB = $$("#g dd")[1];
    await click("#edit");
    expect(ddB.textContent).toBe("bee!");
    expect($$("#g dd")[1]).toBe(ddB);
    await click("#drop");
    expect(shape()).toEqual(["dt:B", "dd:bee!", "dt:C", "dd:see"]);
    await click("#add");
    expect(shape()).toEqual(["dt:B", "dd:bee!", "dt:C", "dd:see", "dt:D", "dd:dee"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("keeps the white space written between a row's elements", async () => {
    app.mount(glossary(`\n  <dt key="{item.id}">{item.term}</dt>\n  <dd>{item.def}</dd>\n`));
    await settle();
    expect(shape()).toEqual(["dt:A", "dd:ay", "dt:B", "dd:bee", "dt:C", "dd:see"]);
    expect($("#g").textContent!.replace(/\s+/g, " ").trim()).toBe("A ay B bee C see");
    await click("#rev");
    expect($("#g").textContent!.replace(/\s+/g, " ").trim()).toBe("C see B bee A ay");
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("runs a handler in any element of the row with that row's variables", async () => {
    app.mount(
      glossary(
        `<dt key="{item.id}">{item.term}</dt><dd><button class="pick" onclick="setPicked(item.term)">{item.def}</button></dd>`,
        `<p id="picked">{picked}</p>`,
      ),
    );
    await settle();
    await click("#rev");
    ($$(".pick")[0] as HTMLButtonElement).click();
    await settle();
    expect(texts("#picked")).toEqual(["C"]);
    quiet();
  });

  it("renders rows told apart by position when no key is written", async () => {
    app.mount(glossary(`<dt>{item.term}</dt><dd>{item.def}</dd>`));
    await settle();
    await click("#drop");
    expect(shape()).toEqual(["dt:B", "dd:bee", "dt:C", "dd:see"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("hands a component's tag in the row its props", async () => {
    app.mount({
      ...glossary(`<dt key="{item.id}">{item.term}</dt><x-def text="{item.def}"></x-def>`),
      "src/app/index.html": glossary(`<dt key="{item.id}">{item.term}</dt><dd><x-def text="{item.def}"></x-def></dd>`)[
        "src/app/index.html"
      ].replace("<main>", `<!-- import Def from "@/components/Def.html" --><main>`),
      "src/components/Def.html": `<i class="def">{pp.props.text}</i>`,
    });
    await settle();
    expect(texts(".def")).toEqual(["ay", "bee", "see"]);
    await click("#edit");
    await click("#rev");
    expect(texts(".def")).toEqual(["see", "bee!", "ay"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });
});
