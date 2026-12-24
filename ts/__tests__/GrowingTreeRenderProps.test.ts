import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// Render props as a tree grows: a `<slot>` that hands values, written in a
// loop among children a component passes on, handed on through two
// components, given a fallback, given plain children, read beside a loop
// row's variables, and holding loops and handlers of its own. Each test ends
// with nothing said in the console.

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
  }
});

const PARTS = {
  "src/components/Pill.html": `<span class="pill">{pp.props.text}:{n}<button class="pill-inc" onclick="setN(n + 1)">+</button><script>
    const [n, setN] = pp.state(0);
    pp.effect(() => { edgeLog.push("pill in"); return () => edgeLog.push("pill out"); }, []);
  </script></span>`,
  "src/components/Frame.html": `<div class="frame"><span class="frame-n">{n}</span><button class="frame-inc" onclick="setN(n + 1)">+</button><slot /><script>const [n, setN] = pp.state(0);</script></div>`,
  "src/components/Each.html": `<ol class="each"><template pp-for="(item, i) in pp.props.items"><li key="{item}" class="row"><slot item="{item}" index="{i}" /></li></template></ol>`,
};

describe("a value-handing slot in a loop among children a component passes on", () => {
  it("hosts the page's render prop once per row, inside the other component", async () => {
    app.mount({
      ...PARTS,
      "src/components/Board.html": `<section class="board">
        <x-frame><ul class="board-list"><template pp-for="(card, at) in pp.props.cards"><li key="{card.id}" class="card"><slot card="{card}" at="{at}" /></li></template></ul></x-frame>
      </section>`,
      "src/app/index.html": `<main>
        <button class="tick" onclick="setSuffix(suffix + '.')">tick</button>
        <button class="flip" onclick="setCards([...cards].reverse())">flip</button>
        <button class="more" onclick="setCards([...cards, { id: cards.length + 1, name: 'new' }])">more</button>
        <x-board cards="{cards}"><template let="card, at"><b class="name">{at}:{card.name}{suffix}</b><x-pill text="{card.name}"></x-pill></template></x-board>
        <script>
          const [cards, setCards] = pp.state([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
          const [suffix, setSuffix] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".frame .card .name")).toEqual(["0:a", "1:b"]);
    await click(".pill-inc", 1);
    await click(".tick");
    await click(".more");
    expect(texts(".name")).toEqual(["0:a.", "1:b.", "2:new."]);
    await click(".flip");
    expect(texts(".name")).toEqual(["0:new.", "1:b.", "2:a."]);
    expect(texts(".pill")).toEqual(["new:0+", "b:1+", "a:0+"]);
    await click(".frame-inc");
    expect(texts(".name")).toEqual(["0:new.", "1:b.", "2:a."]);
  });
});

describe("a render prop handed on through two components", () => {
  it("reaches the innermost rows with values each level added", async () => {
    app.mount({
      ...PARTS,
      "src/components/Listing.html": `<section class="listing">
        <x-each items="{pp.props.items}"><template let="item, index"><slot item="{item}" position="{index + 1}" /></template></x-each>
      </section>`,
      "src/components/Catalog.html": `<article class="catalog"><h2 class="catalog-title">{pp.props.title}</h2>
        <x-listing items="{pp.props.items}"><template let="item, position"><slot item="{item}" label="{pp.props.title + ' #' + position}" /></template></x-listing>
      </article>`,
      "src/app/index.html": `<main>
        <button class="tick" onclick="setSuffix(suffix + '.')">tick</button>
        <button class="retitle" onclick="setTitle(title + '!')">retitle</button>
        <button class="flip" onclick="setItems([...items].reverse())">flip</button>
        <x-catalog title="{title}" items="{items}"><template let="item, label"><span class="cell">{label}={item}{suffix}</span><x-pill text="{item}"></x-pill></template></x-catalog>
        <script>
          const [items, setItems] = pp.state(["a", "b", "c"]);
          const [suffix, setSuffix] = pp.state("");
          const [title, setTitle] = pp.state("Cat");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".cell")).toEqual(["Cat #1=a", "Cat #2=b", "Cat #3=c"]);
    await click(".pill-inc", 0);
    await click(".tick");
    await click(".retitle");
    expect(texts(".cell")).toEqual(["Cat! #1=a.", "Cat! #2=b.", "Cat! #3=c."]);
    await click(".flip");
    expect(texts(".cell")).toEqual(["Cat! #1=c.", "Cat! #2=b.", "Cat! #3=a."]);
    expect(texts(".pill")).toEqual(["c:0+", "b:0+", "a:1+"]);
    expect(log()).toEqual(["pill in", "pill in", "pill in"]);
  });
});

describe("a render prop handed on, with what the page gave or did not give", () => {
  const LISTING = {
    ...PARTS,
    "src/components/Listing.html": `<section class="listing">
      <x-each items="{pp.props.items}"><template let="item, index"><slot item="{item}"><i class="plain">{index}. {item}{pp.props.mark ?? ''}</i></slot></template></x-each>
    </section>`,
  };

  it("shows the middle component's own rows when the page gives nothing", async () => {
    app.mount({
      ...LISTING,
      "src/app/index.html": `<main>
        <button class="mark" onclick="setMark(mark + '*')">mark</button>
        <button class="more" onclick="setItems([...items, 'c'])">more</button>
        <x-listing items="{items}" mark="{mark}"></x-listing>
        <script>const [items, setItems] = pp.state(["a", "b"]); const [mark, setMark] = pp.state("");</script>
      </main>`,
    });
    await settle();
    expect(texts(".plain")).toEqual(["0. a", "1. b"]);
    await click(".mark");
    await click(".more");
    expect(texts(".plain")).toEqual(["0. a*", "1. b*", "2. c*"]);
  });

  it("repeats plain children the page gives in every row", async () => {
    app.mount({
      ...LISTING,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <button class="more" onclick="setItems([...items, 'c'])">more</button>
        <x-listing items="{items}"><b class="same">same {count}</b></x-listing>
        <script>const [items, setItems] = pp.state(["a", "b"]); const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(texts(".row")).toEqual(["same 0", "same 0"]);
    await click(".page-inc");
    await click(".more");
    expect(texts(".row")).toEqual(["same 1", "same 1", "same 1"]);
  });
});

describe("a render prop written in a loop row", () => {
  it("reads the row beside the value the slot hands, through a reorder of both", async () => {
    app.mount({
      ...PARTS,
      "src/app/index.html": `<main>
        <p class="said">{picked}</p>
        <button class="flip" onclick="setGroups([...groups].reverse())">flip</button>
        <button class="inner-flip" onclick="setGroups(groups.map((g) => ({ ...g, items: [...g.items].reverse() })))">inner flip</button>
        <template pp-for="(group, g) in groups">
          <x-each key="{group.name}" items="{group.items}">
            <template let="item, index"><button class="cell" onclick="setPicked(group.name + '/' + item)">{g}.{index} {group.name}/{item}</button><x-pill text="{group.name + item}"></x-pill></template>
          </x-each>
        </template>
        <script>
          const [groups, setGroups] = pp.state([{ name: "a", items: ["x", "y"] }, { name: "b", items: ["z"] }]);
          const [picked, setPicked] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".cell")).toEqual(["0.0 a/x", "0.1 a/y", "1.0 b/z"]);
    await click(".pill-inc", 1);
    await click(".flip");
    expect(texts(".cell")).toEqual(["0.0 b/z", "1.0 a/x", "1.1 a/y"]);
    expect(texts(".pill")).toEqual(["bz:0+", "ax:0+", "ay:1+"]);
    await click(".inner-flip");
    expect(texts(".cell")).toEqual(["0.0 b/z", "1.0 a/y", "1.1 a/x"]);
    expect(texts(".pill")).toEqual(["bz:0+", "ay:1+", "ax:0+"]);
    await click(".cell", 1);
    expect(text(".said")).toBe("a/y");
  });
});

describe("a render prop that holds a loop of its own", () => {
  it("renders rows of components from the value handed, each row keeping its state", async () => {
    app.mount({
      ...PARTS,
      "src/components/Groups.html": `<div class="groups"><template pp-for="g in pp.props.groups"><section key="{g.name}" class="group"><h3 class="group-name">{g.name}</h3><slot group="{g}" /></section></template></div>`,
      "src/app/index.html": `<main>
        <button class="grow" onclick="setGroups(groups.map((g) => ({ ...g, items: [...g.items, g.name + g.items.length] })))">grow</button>
        <button class="flip" onclick="setGroups([...groups].reverse())">flip</button>
        <x-groups groups="{groups}">
          <template let="group"><template pp-for="(item, i) in group.items"><x-pill key="{item}" text="{group.name + '/' + i + item + suffix}"></x-pill></template></template>
        </x-groups>
        <button class="tick" onclick="setSuffix(suffix + '.')">tick</button>
        <script>
          const [groups, setGroups] = pp.state([{ name: "a", items: ["a0"] }, { name: "b", items: ["b0", "b1"] }]);
          const [suffix, setSuffix] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".pill")).toEqual(["a/0a0:0+", "b/0b0:0+", "b/1b1:0+"]);
    await click(".pill-inc", 2);
    await click(".grow");
    await click(".tick");
    expect(texts(".pill")).toEqual(["a/0a0.:0+", "a/1a1.:0+", "b/0b0.:0+", "b/1b1.:1+", "b/2b2.:0+"]);
    await click(".flip");
    expect(texts(".group-name")).toEqual(["b", "a"]);
    expect(texts(".pill")).toEqual(["b/0b0.:0+", "b/1b1.:1+", "b/2b2.:0+", "a/0a0.:0+", "a/1a1.:0+"]);
    expect($$(".group")).toHaveLength(2);
  });
});

describe("a named render prop beside plain children, passed on", () => {
  it("places each where its slot stands in the inner component", async () => {
    app.mount({
      ...PARTS,
      "src/components/Panel.html": `<section class="panel"><header class="panel-head"><slot name="head" /></header><div class="panel-body"><slot /></div></section>`,
      "src/components/Titled.html": `<div class="titled"><button class="titled-inc" onclick="setN(n + 1)">+</button>
        <x-panel><h2 slot="head"><slot name="title" title="{pp.props.title}" n="{n}" /></h2><slot /></x-panel>
        <script>const [n, setN] = pp.state(0);</script>
      </div>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-titled title="{'T' + count}">
          <template slot="title" let="title, n"><em class="title">{title}/{n}/{count}</em></template>
          <p class="body">body {count}</p>
        </x-titled>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(text(".panel-head .title")).toBe("T0/0/0");
    expect(text(".panel-body .body")).toBe("body 0");
    await click(".page-inc");
    await click(".titled-inc");
    expect(text(".panel-head .title")).toBe("T1/1/1");
    expect(text(".panel-body .body")).toBe("body 1");
  });
});
