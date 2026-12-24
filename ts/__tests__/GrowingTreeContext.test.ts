import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// Context, refs, handles and errors as a tree grows: a provider a component
// wraps around children that pass through more components, consumers in loop
// rows, in a render prop, under <x-dynamic> and in a component that writes
// itself; a ref and a handle handed down several levels; an error boundary
// per row. Each test ends with nothing said in the console.

const app = createAppHarness();
const log = () => (globalThis as any).edgeLog as string[];

beforeEach(() => {
  (globalThis as any).edgeLog = [];
});

afterEach(() => {
  try {
    expect(app.console.join("\n")).toBe("");
  } finally {
    app.teardown();
    (globalThis as any).edgeLog = [];
    (globalThis as any).Tone = undefined;
    (globalThis as any).Level = undefined;
  }
});

const TONE = {
  "src/components/Tone.html": `<span class="tone">{tone}:{n}<button class="tone-inc" onclick="setN(n + 1)">+</button><script>
    const tone = pp.context(globalThis.Tone);
    const [n, setN] = pp.state(0);
  </script></span>`,
  "src/components/Themed.html": `<div class="themed">
    <button class="themed-next" onclick="setTone(tone + '!')">next</button>
    <globalThis.Tone.Provider value="{tone}"><slot /></globalThis.Tone.Provider>
    <script>
      globalThis.Tone ??= pp.createContext("none");
      const [tone, setTone] = pp.state(pp.props.tone ?? "warm");
    </script>
  </div>`,
  "src/components/Frame.html": `<div class="frame"><span class="frame-n">{n}</span><button class="frame-inc" onclick="setN(n + 1)">+</button><slot /><script>const [n, setN] = pp.state(0);</script></div>`,
};
const PAGE_CONTEXT = `globalThis.Tone ??= pp.createContext("none");`;

describe("a provider a component wraps around its children", () => {
  it("reaches a consumer the page wrote two components further down", async () => {
    app.mount({
      ...TONE,
      "src/components/Wrap.html": `<div class="wrap"><x-frame><section class="wrap-in"><slot /></section></x-frame></div>`,
      "src/app/index.html": `<main>
        <x-themed><x-wrap><p class="lead">lead</p><x-tone></x-tone></x-wrap></x-themed>
        <x-tone></x-tone>
        <script>${PAGE_CONTEXT}</script>
      </main>`,
    });
    await settle();
    expect(texts(".tone")).toEqual(["warm:0+", "none:0+"]);
    await click(".tone-inc", 0);
    await click(".themed-next");
    expect(texts(".tone")).toEqual(["warm!:1+", "none:0+"]);
    await click(".frame-inc");
    expect(texts(".tone")).toEqual(["warm!:1+", "none:0+"]);
  });

  it("reaches consumers in rows of a loop among the children, also rows added later", async () => {
    app.mount({
      ...TONE,
      "src/app/index.html": `<main>
        <button class="more" onclick="setRows([...rows, rows.length])">more</button>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <x-themed>
          <ul><template pp-for="row in rows"><li key="{row}" class="row">{row} <x-tone></x-tone></li></template></ul>
        </x-themed>
        <script>${PAGE_CONTEXT} const [rows, setRows] = pp.state([0, 1]);</script>
      </main>`,
    });
    await settle();
    await click(".tone-inc", 1);
    await click(".themed-next");
    await click(".more");
    expect(texts(".row")).toEqual(["0 warm!:0+", "1 warm!:1+", "2 warm!:0+"]);
    await click(".flip");
    await click(".themed-next");
    expect(texts(".row")).toEqual(["2 warm!!:0+", "1 warm!!:1+", "0 warm!!:0+"]);
  });

  it("gives each of two instances its own value, and nested ones the nearest", async () => {
    app.mount({
      ...TONE,
      "src/app/index.html": `<main>
        <x-themed tone="a"><x-tone></x-tone><x-themed tone="b"><x-frame><x-tone></x-tone></x-frame></x-themed></x-themed>
        <x-themed tone="c"><x-tone></x-tone></x-themed>
        <script>${PAGE_CONTEXT}</script>
      </main>`,
    });
    await settle();
    expect(texts(".tone")).toEqual(["a:0+", "b:0+", "c:0+"]);
    await click(".themed-next", 0);
    expect(texts(".tone")).toEqual(["a!:0+", "b:0+", "c:0+"]);
    await click(".themed-next", 1);
    await click(".themed-next", 2);
    expect(texts(".tone")).toEqual(["a!:0+", "b!:0+", "c!:0+"]);
  });
});

describe("a consumer placed by something other than a plain slot", () => {
  it("reads the provider from inside a render prop's rows", async () => {
    app.mount({
      ...TONE,
      "src/components/Each.html": `<ol class="each"><template pp-for="item in pp.props.items"><li key="{item}" class="row"><slot item="{item}" /></li></template></ol>`,
      "src/app/index.html": `<main>
        <button class="more" onclick="setItems([...items, 'c'])">more</button>
        <x-themed>
          <x-each items="{items}"><template let="item">{item} <x-tone></x-tone></template></x-each>
        </x-themed>
        <script>${PAGE_CONTEXT} const [items, setItems] = pp.state(["a", "b"]);</script>
      </main>`,
    });
    await settle();
    expect(texts(".row")).toEqual(["a warm:0+", "b warm:0+"]);
    await click(".themed-next");
    await click(".more");
    expect(texts(".row")).toEqual(["a warm!:0+", "b warm!:0+", "c warm!:0+"]);
  });

  it("reads the provider under <x-dynamic>, also after the component is swapped", async () => {
    app.mount({
      ...TONE,
      "src/components/Loud.html": `<strong class="loud">{tone.toUpperCase()}<script>const tone = pp.context(globalThis.Tone);</script></strong>`,
      "src/app/index.html": `<!-- import { Tone, Loud } from "@/components" -->
      <main>
        <button class="swap" onclick="setKind(kind === 'Tone' ? 'Loud' : 'Tone')">swap</button>
        <x-themed><x-dynamic is="{kind}"></x-dynamic></x-themed>
        <script>${PAGE_CONTEXT} const [kind, setKind] = pp.state("Tone");</script>
      </main>`,
    });
    await settle();
    expect(text(".tone")).toBe("warm:0+");
    await click(".themed-next");
    await click(".swap");
    expect(text(".loud")).toBe("WARM!");
    await click(".themed-next");
    expect(text(".loud")).toBe("WARM!!");
    await click(".swap");
    expect(text(".tone")).toBe("warm!!:0+");
  });

  it("reads the provider from what a <slot> holds itself", async () => {
    app.mount({
      ...TONE,
      "src/components/Box.html": `<div class="box"><slot><x-tone></x-tone></slot></div>`,
      "src/app/index.html": `<main>
        <x-themed><x-box></x-box></x-themed>
        <script>${PAGE_CONTEXT}</script>
      </main>`,
    });
    await settle();
    await click(".themed-next");
    expect(text(".box .tone")).toBe("warm!:0+");
  });
});

describe("a component that writes itself and provides to itself", () => {
  it("gives every level the level above it plus one", async () => {
    app.mount({
      "src/components/Nest.html": `<div class="nest">
        <span class="nest-level">{level}/{pp.props.depth}</span>
        <globalThis.Level.Provider value="{level + 1}">
          <template pp-for="d in pp.props.depth > 1 ? [pp.props.depth - 1] : []"><x-nest key="n" depth="{d}"></x-nest></template>
        </globalThis.Level.Provider>
        <script>const level = pp.context(globalThis.Level);</script>
      </div>`,
      "src/app/index.html": `<main>
        <button class="deeper" onclick="setDepth(depth + 1)">deeper</button>
        <button class="base" onclick="setBase(base + 10)">base</button>
        <globalThis.Level.Provider value="{base}"><x-nest depth="{depth}"></x-nest></globalThis.Level.Provider>
        <script>
          globalThis.Level ??= pp.createContext(0);
          const [depth, setDepth] = pp.state(3);
          const [base, setBase] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".nest-level")).toEqual(["0/3", "1/2", "2/1"]);
    await click(".deeper");
    expect(texts(".nest-level")).toEqual(["0/4", "1/3", "2/2", "3/1"]);
    await click(".base");
    expect(texts(".nest-level")).toEqual(["10/4", "11/3", "12/2", "13/1"]);
  });
});

describe("a ref handed down the tree", () => {
  it("reaches an input three components down as the page's ref", async () => {
    app.mount({
      "src/components/Field.html": `<label class="field">{pp.props.label} <input class="field-input" pp-ref="pp.props.inputRef"></label>`,
      "src/components/Group.html": `<fieldset class="group"><x-field label="{pp.props.label}" input-ref="{pp.props.inputRef}"></x-field></fieldset>`,
      "src/components/Panel.html": `<section class="panel"><x-group label="{pp.props.label}" input-ref="{pp.props.inputRef}"></x-group></section>`,
      "src/app/index.html": `<main>
        <button class="focus" onclick="field.current.focus()">focus</button>
        <button class="rename" onclick="setLabel(label + '!')">rename</button>
        <x-panel label="{label}" input-ref="{field}"></x-panel>
        <script>
          const field = pp.ref(null);
          const [label, setLabel] = pp.state("Name");
        </script>
      </main>`,
    });
    await settle();
    await click(".focus");
    expect(document.activeElement).toBe($(".field-input"));
    await click(".rename");
    $<HTMLElement>(".focus").focus();
    await click(".focus");
    expect(document.activeElement).toBe($(".field-input"));
  });

  it("reaches a method two components down through a handle each level passes on", async () => {
    app.mount({
      "src/components/Search.html": `<label class="search"><input class="search-input" pp-ref="input"><script>
        const input = pp.ref(null);
        pp.imperativeHandle(pp.props.handle, () => ({ clear: () => { input.current.value = ""; edgeLog.push("cleared"); } }), []);
      </script></label>`,
      "src/components/Toolbar.html": `<div class="toolbar"><x-search handle="{inner}"></x-search><script>
        const inner = pp.ref(null);
        pp.imperativeHandle(pp.props.handle, () => ({ reset: () => inner.current.clear() }), []);
      </script></div>`,
      "src/app/index.html": `<main>
        <button class="reset" onclick="bar.current.reset()">reset</button>
        <button class="tick" onclick="setN(n + 1)">{n}</button>
        <x-toolbar handle="{bar}"></x-toolbar>
        <script>const bar = pp.ref(null); const [n, setN] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    $<HTMLInputElement>(".search-input").value = "typed";
    await click(".tick");
    await click(".reset");
    expect($<HTMLInputElement>(".search-input").value).toBe("");
    expect(log()).toEqual(["cleared"]);
    ($("x-toolbar") as any).reset();
    expect(log()).toEqual(["cleared", "cleared"]);
  });
});

describe("an error boundary per row", () => {
  const FILES = {
    "src/components/Guard.html": `<div class="guard">
      <p class="guard-msg">{error ? "caught" : "fine"}</p>
      <button class="guard-reset" onclick="reset()">reset</button>
      <slot />
      <script>const [error, reset] = pp.errorBoundary();</script>
    </div>`,
    "src/components/Price.html": `<span class="price">{pp.props.item.price.toFixed(2)}:{n}<button class="price-inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></span>`,
    "src/app/index.html": `<main>
      <button class="break" onclick="setItems(items.map((it) => it.id === 2 ? { ...it, price: null } : it))">break</button>
      <button class="fix" onclick="setItems(items.map((it) => it.id === 2 ? { ...it, price: 5 } : it))">fix</button>
      <button class="flip" onclick="setItems([...items].reverse())">flip</button>
      <template pp-for="item in items">
        <x-guard key="{item.id}"><x-price item="{item}"></x-price></x-guard>
      </template>
      <script>const [items, setItems] = pp.state([{ id: 1, price: 1 }, { id: 2, price: 2 }, { id: 3, price: 3 }]);</script>
    </main>`,
  };

  it("catches one row's error in that row, and the other rows keep their state and go on", async () => {
    app.mount(FILES);
    await settle();
    await click(".price-inc", 0);
    await click(".price-inc", 2);
    await click(".break");
    expect(texts(".guard-msg")).toEqual(["fine", "caught", "fine"]);
    app.console.length = 0;
    await click(".flip");
    expect(texts(".guard-msg")).toEqual(["fine", "caught", "fine"]);
    expect($$(".price").filter((el) => el.textContent!.startsWith("3.00") || el.textContent!.startsWith("1.00")).map((el) => el.textContent)).toEqual(["3.00:1+", "1.00:1+"]);
    await click(".fix");
    await click(".guard-reset", 1);
    expect(texts(".guard-msg")).toEqual(["fine", "fine", "fine"]);
    expect(texts(".price")).toEqual(["3.00:1+", "5.00:0+", "1.00:1+"]);
    app.console.length = 0;
  });
});
