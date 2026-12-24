import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle } from "./fixtures/app-harness.js";

// A ref written in a loop's row or in the children a tag passes is handed
// its element as the body's own refs are, by reference: each row's element
// in its row, and in children an element of the page that wrote them, read
// in its writer's scope. No string is built for the component holding them.

const app = createAppHarness();

beforeEach(() => {
  (globalThis as any).__refLog = [];
});

afterEach(() => {
  app.teardown();
  delete (globalThis as any).__refLog;
  delete (globalThis as any).__refOf;
});

const log = () => ((globalThis as any).__refLog ??= []) as string[];

describe("a ref in a loop's rows", () => {
  it("is each row's element, the last row's for a ref written by name", async () => {
    app.mount({
      "src/app/index.html": `<main><button id="add" onclick="setItems([...items, 'd'])">add</button>
        <ul><template pp-for="item in items"><li key="{item}" pp-ref="last">{item}</li></template></ul>
        <script>
          const [items, setItems] = pp.state(["a", "b", "c"]);
          const last = pp.ref(null);
          globalThis.__refOf = () => last.current?.textContent ?? null;
        </script></main>`,
    });
    await settle();
    expect((globalThis as any).__refOf()).toBe("c");
    expect($$("li").every((li) => !li.hasAttribute("pp-ref"))).toBe(true);
    await click("#add");
    expect((globalThis as any).__refOf()).toBe("d");
    expect(app.stringRendered).toEqual([]);
  });

  it("calls a callback ref with each row's element and its item, and with null for a row that goes", async () => {
    app.mount({
      "src/app/index.html": `<main><button id="drop" onclick="setItems(items.slice(1))">drop</button>
        <ul><template pp-for="item in items"><li key="{item}" pp-ref="{(el) => globalThis.__refLog.push(item + ':' + (el ? el.localName : 'null'))}">{item}</li></template></ul>
        <script>const [items, setItems] = pp.state(["a", "b"]);</script></main>`,
    });
    await settle();
    expect(log()).toContain("a:li");
    expect(log()).toContain("b:li");
    await click("#drop");
    expect(log()).toContain("a:null");
    expect(app.stringRendered).toEqual([]);
  });

  it("reaches the root of a component written in the row", async () => {
    app.mount({
      "src/components/Item.html": `<p class="item">{pp.props.name}</p>`,
      "src/app/index.html": `<!-- import Item from "@/components/Item.html" -->
        <main><template pp-for="name in names"><div key="{name}"><x-item name="{name}" pp-ref="{pick}"></x-item></div></template>
        <script>
          const names = ["a", "b"];
          const pick = pp.ref(null);
          globalThis.__refOf = () => pick.current;
        </script></main>`,
    });
    await settle();
    expect((globalThis as any).__refOf()).toBe($$(".item")[1]);
    expect(app.stringRendered).toEqual([]);
  });
});

describe("a ref in the children a tag passes", () => {
  const card = `<section class="card"><slot /></section>`;

  it("names a variable of the file that wrote it, and keeps it through renders", async () => {
    app.mount({
      "src/components/Card.html": `<section class="card"><button id="own" onclick="setN(n + 1)">{n}</button><slot /><script>const [n, setN] = pp.state(0);</script></section>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><x-card><input id="field" pp-ref="field"></x-card><button id="page" onclick="setM(m + 1)">{m}</button>
        <script>
          const [m, setM] = pp.state(0);
          const field = pp.ref(null);
          globalThis.__refOf = () => field.current;
        </script></main>`,
    });
    await settle();
    expect((globalThis as any).__refOf()).toBe($("#field"));
    await click("#own");
    await click("#page");
    expect((globalThis as any).__refOf()).toBe($("#field"));
    expect($("#field").hasAttribute("pp-ref")).toBe(false);
    expect(app.stringRendered).toEqual([]);
  });

  it("binds through a wrapper that passes the children on", async () => {
    app.mount({
      "src/components/Card.html": card,
      "src/components/Wrap.html": `<!-- import Card from "@/components/Card.html" --><x-card><slot /></x-card>`,
      "src/app/index.html": `<!-- import Wrap from "@/components/Wrap.html" -->
        <main><x-wrap><b id="bold" pp-ref="{bold}">x</b></x-wrap>
        <script>const bold = pp.ref(null); globalThis.__refOf = () => bold.current;</script></main>`,
    });
    await settle();
    expect((globalThis as any).__refOf()).toBe($("#bold"));
    expect(app.stringRendered).toEqual([]);
  });

  it("binds a ref in a loop's rows among them, the row's own element", async () => {
    app.mount({
      "src/components/Card.html": card,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><x-card><template pp-for="item in items"><i key="{item}" pp-ref="{(el) => el && globalThis.__refLog.push(item)}">{item}</i></template></x-card>
        <script>const items = ["a", "b"];</script></main>`,
    });
    await settle();
    expect(log()).toEqual(["a", "b"]);
    expect(app.stringRendered).toEqual([]);
  });

  it("says when no scope has the ref it names", async () => {
    app.mount({
      "src/components/Card.html": card,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><x-card><i pp-ref="nowhere">x</i></x-card><script>const n = 0;</script></main>`,
    });
    await settle();
    expect(app.console.some((line) => line.includes('Could not resolve pp-ref="nowhere"'))).toBe(true);
  });
});
