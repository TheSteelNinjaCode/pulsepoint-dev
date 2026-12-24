import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// Structural shapes of a component tree: a component that writes itself with a
// render prop handed down the recursion, wrapper chains three deep, named
// slots in every shape, <x-dynamic>, SVG, tables, lists, error boundaries in
// such structures, and layouts kept across a navigation. Each test ends with
// nothing said in the console.

const app = createAppHarness();
const log = () => (globalThis as any).edgeLog as string[];

beforeEach(() => {
  (globalThis as any).edgeLog = [];
});

afterEach((context) => {
  try {
    // `PP_DUMP=1` prints what a failed test left in the console and on the page.
    if (process.env.PP_DUMP && context.task.result?.state === "fail") {
      process.stdout.write(`\nDUMP ${context.task.name}\nCONSOLE ${JSON.stringify(app.console, null, 1)}\nBODY ${document.body.innerHTML.replace(/\s+/g, " ")}\n`);
    }
    expect(app.console.join("\n")).toBe("");
  } finally {
    app.teardown();
    (globalThis as any).edgeLog = [];
    (globalThis as any).Depth = undefined;
    (globalThis as any).Tone = undefined;
  }
});

const SVG = "http://www.w3.org/2000/svg";

const PILL = {
  "src/components/Pill.html": `<span class="pill">{pp.props.text}:{n}<button class="pill-inc" onclick="setN(n + 1)">+</button><script>
    const [n, setN] = pp.state(0);
    pp.effect(() => { edgeLog.push("pill in " + pp.props.text); return () => edgeLog.push("pill out " + pp.props.text); }, []);
  </script></span>`,
};

describe("a tree that writes itself, its rows drawn by the page", () => {
  const TREE = {
    ...PILL,
    "src/components/Tree.html": `<ul class="tree" data-depth="{depth}">
      <template pp-for="node in pp.props.nodes"><li key="{node.id}" class="node">
        <button class="tog" data-id="{node.id}" onclick="toggle(node.id)">{closed.includes(node.id) ? '+' : '-'}</button>
        <slot node="{node}" depth="{depth}" />
        <template pp-for="k in (!closed.includes(node.id) && (node.children ?? []).length > 0 ? [1] : [])">
          <x-tree key="{k}" nodes="{node.children}" depth="{depth + 1}"><template let="node, depth"><slot node="{node}" depth="{depth}" /></template></x-tree>
        </template>
      </li></template>
      <script>
        const depth = pp.props.depth ?? 0;
        const [closed, setClosed] = pp.state([]);
        const toggle = (id) => setClosed(closed.includes(id) ? closed.filter((c) => c !== id) : [...closed, id]);
      </script>
    </ul>`,
  };
  const NODES = `[{ id: "a", name: "A", children: [{ id: "a1", name: "A1", children: [{ id: "a1x", name: "A1X" }] }, { id: "a2", name: "A2" }] }, { id: "b", name: "B", children: [] }]`;

  it("hands every level's node and depth to the page's render prop, which reads the page's state", async () => {
    app.mount({
      ...TREE,
      "src/app/index.html": `<main>
        <p class="said">{picked}</p>
        <button class="tick" onclick="setSuffix(suffix + '.')">tick</button>
        <x-tree nodes="{nodes}"><template let="node, depth"><button class="label" onclick="setPicked(depth + '/' + node.id)">{depth}:{node.name}{suffix}</button></template></x-tree>
        <script>
          const [nodes, setNodes] = pp.state(${NODES});
          const [suffix, setSuffix] = pp.state("");
          const [picked, setPicked] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".label")).toEqual(["0:A", "1:A1", "2:A1X", "1:A2", "0:B"]);
    await click(".tick");
    expect(texts(".label")).toEqual(["0:A.", "1:A1.", "2:A1X.", "1:A2.", "0:B."]);
    await click(".label", 2);
    expect(text(".said")).toBe("2/a1x");
    await click(`.tog[data-id="a1"]`);
    expect(texts(".label")).toEqual(["0:A.", "1:A1.", "1:A2.", "0:B."]);
    await click(".tick");
    await click(`.tog[data-id="a1"]`);
    expect(texts(".label")).toEqual(["0:A..", "1:A1..", "2:A1X..", "1:A2..", "0:B.."]);
  });

  it("keeps a component the page's render prop writes at every depth, through nodes added, removed and moved between parents", async () => {
    app.mount({
      ...TREE,
      "src/app/index.html": `<main>
        <button class="add" onclick="setNodes(nodes.map((n) => n.id === 'b' ? { ...n, children: [...n.children, { id: 'b1', name: 'B1' }] } : n))">add</button>
        <button class="move" onclick="move()">move</button>
        <button class="drop" onclick="setNodes(nodes.filter((n) => n.id !== 'a'))">drop</button>
        <x-tree nodes="{nodes}"><template let="node, depth"><x-pill text="{depth + node.name}"></x-pill></template></x-tree>
        <script>
          const [nodes, setNodes] = pp.state(${NODES});
          // a2 leaves a's children and becomes b's first child.
          const move = () => setNodes(nodes.map((n) => n.id === "a"
            ? { ...n, children: n.children.filter((c) => c.id !== "a2") }
            : { ...n, children: [{ id: "a2", name: "A2" }, ...n.children] }));
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".pill")).toEqual(["0A:0+", "1A1:0+", "2A1X:0+", "1A2:0+", "0B:0+"]);
    await click(".pill-inc", 2);
    await click(".pill-inc", 4);
    await click(".add");
    expect(texts(".pill")).toEqual(["0A:0+", "1A1:0+", "2A1X:1+", "1A2:0+", "0B:1+", "1B1:0+"]);
    await click(".pill-inc", 5);
    await click(".move");
    // A row under another parent is another row: it starts afresh, as in React.
    expect(texts(".pill")).toEqual(["0A:0+", "1A1:0+", "2A1X:1+", "0B:1+", "1A2:0+", "1B1:1+"]);
    await click(".drop");
    expect(texts(".pill")).toEqual(["0B:1+", "1A2:0+", "1B1:1+"]);
    // Each level's own pill before those of the tree below it, as in React.
    expect(log().filter((line) => line.startsWith("pill out"))).toEqual(["pill out 1A2", "pill out 0A", "pill out 1A1", "pill out 2A1X"]);
  });

  it("gives a consumer the page writes the depth each level provides around its slot", async () => {
    app.mount({
      "src/components/Level.html": `<span class="level">{level}/{pp.props.name}<script>const level = pp.context(globalThis.Depth);</script></span>`,
      "src/components/Nest.html": `<div class="nest">
        <button class="nest-shift" onclick="setShift(shift + 10)">shift</button>
        <template pp-for="node in pp.props.nodes"><section key="{node.id}" class="nest-row">
          <globalThis.Depth.Provider value="{level + shift}"><slot node="{node}" /></globalThis.Depth.Provider>
          <globalThis.Depth.Provider value="{level + 1}">
            <template pp-for="k in ((node.children ?? []).length > 0 ? [1] : [])"><x-nest key="{k}" nodes="{node.children}"><template let="node"><slot node="{node}" /></template></x-nest></template>
          </globalThis.Depth.Provider>
        </section></template>
        <script>
          globalThis.Depth ??= pp.createContext(0);
          const level = pp.context(globalThis.Depth);
          const [shift, setShift] = pp.state(0);
        </script>
      </div>`,
      "src/app/index.html": `<main>
        <x-nest nodes="{nodes}"><template let="node"><x-level name="{node.id}"></x-level></template></x-nest>
        <x-level name="out"></x-level>
        <script>
          globalThis.Depth ??= pp.createContext(0);
          const nodes = [{ id: "a", children: [{ id: "a1", children: [{ id: "a1x" }] }] }, { id: "b" }];
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".level")).toEqual(["0/a", "1/a1", "2/a1x", "0/b", "0/out"]);
    // The middle level shifts what it provides around its own slot: only its row follows.
    await click(".nest-shift", 1);
    expect(texts(".level")).toEqual(["0/a", "11/a1", "2/a1x", "0/b", "0/out"]);
    await click(".nest-shift", 0);
    expect(texts(".level")).toEqual(["10/a", "11/a1", "2/a1x", "10/b", "0/out"]);
  });

  it("recurses through two components that write each other, state kept at every level", async () => {
    app.mount({
      "src/components/Folder.html": `<div class="folder"><button class="folder-inc" onclick="setN(n + 1)">{pp.props.item.name}#{n}</button>
        <template pp-for="child in pp.props.item.children"><x-entry key="{child.name}" item="{child}" on-pick="{pp.props.onPick}"></x-entry></template>
        <script>const [n, setN] = pp.state(0);</script>
      </div>`,
      "src/components/Entry.html": `<div class="entry">
        <template pp-for="k in (pp.props.item.children ? [1] : [])"><x-folder key="{k}" item="{pp.props.item}" on-pick="{pp.props.onPick}"></x-folder></template>
        <template pp-for="k in (pp.props.item.children ? [] : [1])"><button key="{k}" class="file" onclick="pp.props.onPick(pp.props.item.name)">{pp.props.item.name}</button></template>
      </div>`,
      "src/app/index.html": `<main>
        <p class="said">{picked}</p>
        <button class="grow" onclick="setRoot({ ...root, children: [{ name: 'new.txt' }, ...root.children] })">grow</button>
        <x-entry item="{root}" on-pick="{(name) => setPicked(name)}"></x-entry>
        <script>
          const [root, setRoot] = pp.state({ name: "root", children: [{ name: "src", children: [{ name: "a.ts" }, { name: "lib", children: [{ name: "b.ts" }] }] }, { name: "readme" }] });
          const [picked, setPicked] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".folder-inc")).toEqual(["root#0", "src#0", "lib#0"]);
    expect(texts(".file")).toEqual(["a.ts", "b.ts", "readme"]);
    await click(".folder-inc", 2);
    await click(".folder-inc", 1);
    await click(".file", 1);
    expect(text(".said")).toBe("b.ts");
    await click(".grow");
    expect(texts(".file")).toEqual(["new.txt", "a.ts", "b.ts", "readme"]);
    expect(texts(".folder-inc")).toEqual(["root#0", "src#1", "lib#1"]);
  });
});

describe("a wrapper whose whole markup is another component's tag, three deep", () => {
  const CHAIN = {
    ...PILL,
    "src/components/Base.html": `<section class="base {pp.props.class ?? ''}" data-tone="{pp.props.tone ?? ''}">
      <header class="base-head"><slot name="title" /></header>
      <div class="base-body"><slot /></div>
      <button class="base-pick" onclick="pp.props.onPick(pp.props.tone)">pick</button>
    </section>`,
    "src/components/Mid.html": `<x-base {...rest} tone="{tone + '!'}"><slot name="title" slot="title" /><slot /><script>const { tone, ...rest } = pp.props;</script></x-base>`,
    "src/components/Top.html": `<x-mid {...pp.props}><slot name="title" slot="title" /><slot /></x-mid>`,
  };

  it("forwards props, a callback, a named slot and children to the innermost component", async () => {
    app.mount({
      ...CHAIN,
      "src/app/index.html": `<main>
        <p class="said">{picked}</p>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-top class="wide" tone="{'t' + count}" on-pick="{(tone) => setPicked(tone + '/' + count)}">
          <h2 slot="title" class="title">Title {count}</h2>
          <b class="kid">{count}</b><x-pill text="{'p' + count}"></x-pill>
        </x-top>
        <script>
          const [count, setCount] = pp.state(0);
          const [picked, setPicked] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect($(".base").className.trim()).toBe("base wide");
    expect($(".base").dataset.tone).toBe("t0!");
    expect(text(".base-head")).toBe("Title 0");
    expect(text(".base-body")).toBe("0p0:0+");
    await click(".pill-inc");
    await click(".page-inc");
    expect($(".base").dataset.tone).toBe("t1!");
    expect(text(".base-head")).toBe("Title 1");
    expect(text(".base-body")).toBe("1p1:1+");
    await click(".base-pick");
    expect(text(".said")).toBe("t1!/1");
    expect(log()).toEqual(["pill in p0"]);
  });

  it("hands the caller's ref on the outermost tag the innermost root, in keyed rows that reorder", async () => {
    app.mount({
      ...CHAIN,
      "src/app/index.html": `<main>
        <p class="said">{said}</p>
        <button class="ask" onclick="setSaid(rows.map((row) => refs[row.id].current ? refs[row.id].current.dataset.tone : 'null').join(','))">ask</button>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="more" onclick="setRows([...rows, { id: 'c' }])">more</button>
        <template pp-for="row in rows">
          <x-top key="{row.id}" pp-ref="{refs[row.id]}" tone="{row.id}" on-pick="{(tone) => setSaid('picked ' + tone)}"><i slot="title" class="title">{row.id}</i><x-pill text="{row.id}"></x-pill></x-top>
        </template>
        <script>
          const [rows, setRows] = pp.state([{ id: "a" }, { id: "b" }]);
          const [said, setSaid] = pp.state("");
          const refs = pp.memo(() => ({ a: { current: null }, b: { current: null }, c: { current: null } }), []);
        </script>
      </main>`,
    });
    await settle();
    await click(".ask");
    expect(text(".said")).toBe("a!,b!");
    await click(".pill-inc", 1);
    await click(".flip");
    expect(texts(".title")).toEqual(["b", "a"]);
    expect(texts(".pill")).toEqual(["b:1+", "a:0+"]);
    await click(".more");
    await click(".ask");
    expect(text(".said")).toBe("b!,a!,c!");
    await click(".base-pick", 2);
    expect(text(".said")).toBe("picked c!");
    expect(log()).toEqual(["pill in a", "pill in b", "pill in c"]);
  });

  it("carries a component of several roots through the chain and through a loop inside it", async () => {
    app.mount({
      ...CHAIN,
      "src/components/Pair.html": `<dt class="term">{pp.props.term}</dt><dd class="desc"><slot /> <button class="pair-inc" onclick="setN(n + 1)">{n}</button></dd><script>const [n, setN] = pp.state(0);</script>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="more" onclick="setRows([...rows, 'c'])">more</button>
        <x-top tone="list" on-pick="{() => {}}">
          <x-pair slot="title" term="head">top {rows.length}</x-pair>
          <dl class="list"><template pp-for="(row, i) in rows"><x-pair key="{row}" term="{i + row}">is {row}</x-pair></template></dl>
        </x-top>
        <script>const [rows, setRows] = pp.state(["a", "b"]);</script>
      </main>`,
    });
    await settle();
    expect(texts(".base-head .term, .base-head .desc")).toEqual(["head", "top 2 0"]);
    expect(texts(".list .term")).toEqual(["0a", "1b"]);
    await click(".list .pair-inc", 1);
    await click(".flip");
    await click(".more");
    expect(texts(".list .term")).toEqual(["0b", "1a", "2c"]);
    expect(texts(".list .desc")).toEqual(["is b 1", "is a 0", "is c 0"]);
    expect(text(".base-head .desc")).toBe("top 3 0");
  });
});

describe("named slots in every shape", () => {
  const CARD = {
    ...PILL,
    "src/components/Card.html": `<section class="card">
      <template pp-for="k in (pp.props.title ? [1] : [])"><header key="{k}" class="card-head"><slot name="title" /></header></template>
      <div class="card-body"><slot><i class="empty">empty</i></slot></div>
      <footer class="card-foot"><slot name="actions"><button class="default-action" onclick="setN(n + 1)">ok {n}</button><template pp-for="tag in tags"><x-pill key="{tag}" text="{tag + n}"></x-pill></template></slot></footer>
      <script>const [n, setN] = pp.state(0); const tags = ["x", "y"];</script>
    </section>`,
  };

  it("places several elements written for one slot in the order they are written, each kept current", async () => {
    app.mount({
      ...CARD,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-card>
          <h2 slot="title" class="t1">one {count}</h2>
          <p class="body">body {count}</p>
          <small slot="title" class="t2">two {count}</small>
          <button slot="actions" class="act" onclick="setCount(count + 10)">ten</button>
          <x-pill slot="title" text="{'t' + count}"></x-pill>
        </x-card>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(text(".card-head")).toBe("one 0two 0t0:0+");
    expect(text(".card-body")).toBe("body 0");
    await click(".pill-inc");
    await click(".act");
    await click(".page-inc");
    expect(text(".card-head")).toBe("one 11two 11t11:1+");
    expect(text(".card-body")).toBe("body 11");
    expect($$(".default-action")).toHaveLength(0);
  });

  it("shows one component in three slot shapes on one page, each with its own fallback state", async () => {
    app.mount({
      ...CARD,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-card></x-card>
        <x-card><b slot="title" class="only-title">T{count}</b></x-card>
        <x-card>
        </x-card>
        <x-card>body {count}<span slot="actions" class="mine">mine {count}</span></x-card>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect($$(".card-head")).toHaveLength(1);
    expect(texts(".card-body")).toEqual(["empty", "empty", "empty", "body 0"]);
    expect(texts(".card-foot")).toEqual(["ok 0x0:0+y0:0+", "ok 0x0:0+y0:0+", "ok 0x0:0+y0:0+", "mine 0"]);
    await click(".default-action", 1);
    await click(".pill-inc", 3);
    await click(".page-inc");
    expect(text(".card-head")).toBe("T1");
    expect(texts(".card-foot")).toEqual(["ok 0x0:0+y0:0+", "ok 1x1:0+y1:1+", "ok 0x0:0+y0:0+", "mine 1"]);
    expect(texts(".card-body")).toEqual(["empty", "empty", "empty", "body 1"]);
  });

  it("fills a named slot with an element that holds a loop the tag's writer writes", async () => {
    app.mount({
      ...CARD,
      "src/app/index.html": `<main>
        <p class="said">{said}</p>
        <button class="more" onclick="setActions([...actions, 'c'])">more</button>
        <button class="flip" onclick="setActions([...actions].reverse())">flip</button>
        <x-card>
          <p class="body">{actions.length} actions</p>
          <div slot="actions" class="acts"><template pp-for="(action, i) in actions"><button key="{action}" class="act" onclick="setSaid(action + i)">{i}{action}</button></template></div>
        </x-card>
        <script>
          const [actions, setActions] = pp.state(["a", "b"]);
          const [said, setSaid] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".card-foot .act")).toEqual(["0a", "1b"]);
    expect(text(".card-body")).toBe("2 actions");
    await click(".more");
    await click(".flip");
    expect(texts(".card-foot .act")).toEqual(["0c", "1b", "2a"]);
    expect($$(".card-body .act")).toHaveLength(0);
    await click(".act", 2);
    expect(text(".said")).toBe("a2");
  });

  it("fills a slot with a component that takes named slots of its own from the same writer", async () => {
    app.mount({
      ...CARD,
      "src/components/Bar.html": `<nav class="bar"><span class="bar-left"><slot name="left" /></span><span class="bar-mid"><slot /></span><span class="bar-right"><slot name="right">none</slot></span></nav>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-card>
          <x-bar slot="title"><b slot="left">L{count}</b>mid {count}<x-pill slot="right" text="{'r' + count}"></x-pill></x-bar>
          <x-bar><i slot="left">l{count}</i>inner {count}</x-bar>
          <x-card slot="actions"><em slot="title" class="deep">deep {count}</em>deep body {count}</x-card>
        </x-card>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(texts(".card-head .bar > span").slice(0, 3)).toEqual(["L0", "mid 0", "r0:0+"]);
    expect(texts(".card-body > .bar > span, .card-body > x-bar > .bar > span")).toEqual(["l0", "inner 0", "none"]);
    expect(text(".card-foot .deep")).toBe("deep 0");
    await click(".pill-inc", 0);
    await click(".page-inc");
    expect(texts(".card-head .bar > span").slice(0, 3)).toEqual(["L1", "mid 1", "r1:1+"]);
    expect(text(".card-foot .card .card-body")).toBe("deep body 1");
    expect(text(".card-foot .deep")).toBe("deep 1");
  });

  it("passes a named slot and the default children on to two different inner components", async () => {
    app.mount({
      ...PILL,
      "src/components/Side.html": `<aside class="side"><button class="side-inc" onclick="setN(n + 1)">{n}</button><slot /><script>const [n, setN] = pp.state(0);</script></aside>`,
      "src/components/Content.html": `<article class="content"><h3 class="content-head"><slot name="head">no head</slot></h3><slot /></article>`,
      "src/components/Split.html": `<div class="split"><button class="split-inc" onclick="setN(n + 1)">{n}</button>
        <x-side><em class="split-n">{n}</em><slot name="side" /></x-side>
        <x-content><slot name="head" slot="head" /><slot /></x-content>
        <script>const [n, setN] = pp.state(0);</script>
      </div>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-split>
          <p class="body">body {count}</p>
          <x-pill slot="side" text="{'s' + count}"></x-pill>
          <b slot="head" class="head">head {count}</b>
          <x-pill text="{'b' + count}"></x-pill>
        </x-split>
        <x-split><p class="body">alone {count}</p></x-split>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(texts(".side")).toEqual(["00s0:0+", "00"]);
    expect(texts(".content")).toEqual(["head 0 body 0 b0:0+", "no headalone 0"]);
    await click(".pill-inc", 0);
    await click(".pill-inc", 1);
    await click(".side-inc", 0);
    await click(".split-inc", 0);
    await click(".page-inc");
    expect(texts(".side")).toEqual(["11s1:1+", "00"]);
    expect(texts(".content")).toEqual(["head 1 body 1 b1:1+", "no headalone 1"]);
    expect(log()).toEqual(["pill in s0", "pill in b0"]);
  });
});

describe("a component chosen by a value, in structures", () => {
  const KINDS = {
    ...PILL,
    "src/components/Panel.html": `<section class="panel" data-tone="{pp.props.tone ?? ''}"><header class="panel-head"><slot name="head" /></header><div class="panel-body"><slot /></div></section>`,
    "src/components/Strip.html": `<div class="strip" data-tone="{pp.props.tone ?? ''}"><span class="strip-head"><slot name="head" /></span><span class="strip-body"><slot /></span></div>`,
  };

  it("fills the named slots and children of whichever component the value names", async () => {
    app.mount({
      ...KINDS,
      "src/app/index.html": `<!-- import { Panel, Strip } from "@/components" -->
      <main>
        <button class="swap" onclick="setKind(kind === 'Panel' ? 'Strip' : 'Panel')">swap</button>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-dynamic is="{kind}" tone="{'t' + count}"><b slot="head" class="head">head {count}</b><x-pill slot="head" text="{'h' + count}"></x-pill>body {count}</x-dynamic>
        <script>
          const [kind, setKind] = pp.state("Panel");
          const [count, setCount] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    expect([text(".panel-head"), text(".panel-body")]).toEqual(["head 0h0:0+", "body 0"]);
    await click(".pill-inc");
    await click(".page-inc");
    expect([text(".panel-head"), text(".panel-body"), $(".panel").dataset.tone]).toEqual(["head 1h1:1+", "body 1", "t1"]);
    await click(".swap");
    expect($$(".panel")).toHaveLength(0);
    expect([text(".strip-head"), text(".strip-body"), $(".strip").dataset.tone]).toEqual(["head 1h1:0+", "body 1", "t1"]);
    await click(".page-inc");
    expect([text(".strip-head"), text(".strip-body")]).toEqual(["head 2h2:0+", "body 2"]);
  });

  it("hands the rows of whichever list component the value names to the writer's render prop", async () => {
    app.mount({
      ...PILL,
      "src/components/Bullets.html": `<ul class="bullets"><template pp-for="(item, i) in pp.props.items"><li key="{item}" class="row"><slot item="{item}" index="{i}" /></li></template></ul>`,
      "src/components/Numbers.html": `<ol class="numbers"><template pp-for="(item, i) in pp.props.items"><li key="{item}" class="row"><slot item="{item}" index="{i + 1}" /></li></template></ol>`,
      "src/app/index.html": `<!-- import { Bullets, Numbers } from "@/components" -->
      <main>
        <button class="swap" onclick="setKind(kind === 'Bullets' ? 'Numbers' : 'Bullets')">swap</button>
        <button class="flip" onclick="setItems([...items].reverse())">flip</button>
        <x-dynamic is="{kind}" items="{items}"><template let="item, index"><span class="cell">{index}.{item}{kind}</span><x-pill text="{item}"></x-pill></template></x-dynamic>
        <script>
          const [kind, setKind] = pp.state("Bullets");
          const [items, setItems] = pp.state(["a", "b"]);
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".bullets .cell")).toEqual(["0.aBullets", "1.bBullets"]);
    await click(".pill-inc", 1);
    await click(".flip");
    expect(texts(".bullets .cell")).toEqual(["0.bBullets", "1.aBullets"]);
    expect(texts(".pill")).toEqual(["b:1+", "a:0+"]);
    await click(".swap");
    expect(texts(".numbers .cell")).toEqual(["1.bNumbers", "2.aNumbers"]);
    expect(texts(".pill")).toEqual(["b:0+", "a:0+"]);
  });

  it("offers the methods of whichever component the value names on the tag's element, also after a swap", async () => {
    app.mount({
      "src/components/Meter.html": `<p class="meter">meter {n}<script>
        const [n, setN] = pp.state(0);
        pp.imperativeHandle(pp.props.handle, () => ({ bump: () => setN((v) => v + 1), name: () => "meter" }), []);
      </script></p>`,
      "src/components/Gauge.html": `<div class="gauge">gauge {n}<script>
        const [n, setN] = pp.state(100);
        pp.imperativeHandle(pp.props.handle, () => ({ bump: () => setN((v) => v + 100), name: () => "gauge" }), []);
      </script></div>`,
      "src/app/index.html": `<!-- import { Meter, Gauge } from "@/components" -->
      <main>
        <p class="said">{said}</p>
        <button class="swap" onclick="setKind(kind === 'Meter' ? 'Gauge' : 'Meter')">swap</button>
        <button class="bump" onclick="document.querySelector('x-dynamic').bump()">bump</button>
        <button class="ask" onclick="setSaid(document.querySelector('x-dynamic').name() + '/' + (handle.current === null ? 'null' : handle.current.name()))">ask</button>
        <x-dynamic is="{kind}" handle="{first ? handle : null}"></x-dynamic>
        <script>
          const [kind, setKind] = pp.state("Meter");
          const [said, setSaid] = pp.state("");
          const handle = pp.ref(null);
          const first = kind === "Meter";
        </script>
      </main>`,
    });
    await settle();
    await click(".bump");
    await click(".ask");
    expect([text(".meter"), text(".said")]).toEqual(["meter 1", "meter/meter"]);
    await click(".swap");
    await click(".bump");
    await click(".ask");
    expect([text(".gauge"), text(".said")]).toEqual(["gauge 200", "gauge/null"]);
  });

  it("nests a chosen component among the children of a chosen component, each swapped on its own", async () => {
    app.mount({
      ...KINDS,
      "src/app/index.html": `<!-- import { Panel, Strip } from "@/components" -->
      <main>
        <button class="swap-outer" onclick="setOuter(outer === 'Panel' ? 'Strip' : 'Panel')">outer</button>
        <button class="swap-inner" onclick="setInner(inner === 'Panel' ? 'Strip' : 'Panel')">inner</button>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-dynamic is="{outer}" tone="outer">
          <x-dynamic is="{inner}" slot="head" tone="{'in' + count}"><i slot="head" class="deep-head">h{count}</i><x-pill text="{'p' + count}"></x-pill></x-dynamic>
          <x-dynamic is="{inner}" tone="body">plain {count}</x-dynamic>
        </x-dynamic>
        <script>
          const [outer, setOuter] = pp.state("Panel");
          const [inner, setInner] = pp.state("Strip");
          const [count, setCount] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    expect(text(".panel-head .strip-head")).toBe("h0");
    expect(text(".panel-head .strip-body")).toBe("p0:0+");
    expect(text(".panel-body .strip-body")).toBe("plain 0");
    await click(".pill-inc");
    await click(".page-inc");
    expect(text(".panel-head .strip-body")).toBe("p1:1+");
    await click(".swap-inner");
    expect(text(".panel[data-tone='outer'] > .panel-head .panel-body")).toBe("p1:0+");
    expect(text(".panel[data-tone='outer'] > .panel-body .panel-body")).toBe("plain 1");
    await click(".pill-inc");
    await click(".swap-outer");
    expect(text(".strip-head .panel[data-tone='in1'] .panel-head")).toBe("h1");
    expect(text(".strip-head .panel-body")).toBe("p1:0+");
    await click(".page-inc");
    expect(text(".strip-body .panel-body")).toBe("plain 2");
  });

  it("renders the chosen component in keyed rows, its children reading the row through a reorder and a change of kind", async () => {
    app.mount({
      ...KINDS,
      "src/app/index.html": `<!-- import { Panel, Strip } from "@/components" -->
      <main>
        <p class="said">{said}</p>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="turn" onclick="setRows(rows.map((r) => r.id === 2 ? { ...r, kind: 'Panel' } : r))">turn</button>
        <template pp-for="(row, i) in rows">
          <div key="{row.id}" class="keyed"><x-dynamic is="{row.kind}" tone="{row.kind}"><b slot="head" class="head">{i}:{row.id}</b><button class="pick" onclick="setSaid(row.kind + row.id)">pick</button><x-pill text="{'p' + row.id}"></x-pill></x-dynamic></div>
        </template>
        <script>
          const [rows, setRows] = pp.state([{ id: 1, kind: "Panel" }, { id: 2, kind: "Strip" }, { id: 3, kind: "Strip" }]);
          const [said, setSaid] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".head")).toEqual(["0:1", "1:2", "2:3"]);
    await click(".pill-inc", 0);
    await click(".pill-inc", 2);
    await click(".flip");
    expect(texts(".head")).toEqual(["0:3", "1:2", "2:1"]);
    expect(texts(".pill")).toEqual(["p3:1+", "p2:0+", "p1:1+"]);
    await click(".turn");
    expect($$(".panel")).toHaveLength(2);
    // Another component is another instance, and so are the children it holds.
    expect(texts(".pill")).toEqual(["p3:1+", "p2:0+", "p1:1+"]);
    await click(".pick", 1);
    expect(text(".said")).toBe("Panel2");
  });

  it("hands a component's name down two levels to the tag that renders it", async () => {
    app.mount({
      ...KINDS,
      "src/components/Slot.html": `<div class="slot-box"><x-dynamic is="{pp.props.as}" tone="{pp.props.tone}"><slot name="head" slot="head" /><slot /></x-dynamic></div>`,
      "src/components/Field.html": `<div class="field"><x-slot as="{pp.props.as ?? 'Strip'}" tone="{pp.props.tone}"><b slot="head" class="field-label">{pp.props.label}</b><slot /></x-slot></div>`,
      "src/app/index.html": `<!-- import { Panel, Strip } from "@/components" -->
      <main>
        <button class="swap" onclick="setKind(kind === 'Panel' ? 'Strip' : 'Panel')">swap</button>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-field as="{kind}" tone="one" label="{'L' + count}"><x-pill text="{'p' + count}"></x-pill></x-field>
        <x-field tone="two" label="fixed">plain {count}</x-field>
        <script>
          const [kind, setKind] = pp.state("Panel");
          const [count, setCount] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    expect([text(".panel-head"), text(".panel-body")]).toEqual(["L0", "p0:0+"]);
    expect([text(".strip-head"), text(".strip-body")]).toEqual(["fixed", "plain 0"]);
    await click(".pill-inc");
    await click(".page-inc");
    expect([text(".panel-head"), text(".panel-body")]).toEqual(["L1", "p1:1+"]);
    await click(".swap");
    expect($$(".panel")).toHaveLength(0);
    expect(texts(".strip-head")).toEqual(["L1", "fixed"]);
    expect(texts(".strip-body")).toEqual(["p1:0+", "plain 1"]);
  });

  it("switches between a component of several roots and one of a single root", async () => {
    app.mount({
      ...PILL,
      "src/components/Both.html": `<dt class="both-term">{pp.props.term}</dt><dd class="both-desc"><slot /> <button class="both-inc" onclick="setN(n + 1)">{n}</button></dd><script>const [n, setN] = pp.state(0);</script>`,
      "src/components/One.html": `<dd class="one">{pp.props.term}: <slot /></dd>`,
      "src/app/index.html": `<!-- import { Both, One } from "@/components" -->
      <main>
        <button class="swap" onclick="setKind(kind === 'Both' ? 'One' : 'Both')">swap</button>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <dl class="list"><dt class="before">before</dt><x-dynamic is="{kind}" term="{'t' + count}">is {count}</x-dynamic><dd class="after">after</dd></dl>
        <script>
          const [kind, setKind] = pp.state("Both");
          const [count, setCount] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".list dt, .list dd")).toEqual(["before", "t0", "is 0 0", "after"]);
    await click(".both-inc");
    await click(".page-inc");
    expect(texts(".list dt, .list dd")).toEqual(["before", "t1", "is 1 1", "after"]);
    await click(".swap");
    expect(texts(".list dt, .list dd")).toEqual(["before", "t1: is 1", "after"]);
    await click(".swap");
    await click(".page-inc");
    expect(texts(".list dt, .list dd")).toEqual(["before", "t2", "is 2 0", "after"]);
  });

  it("switches to a table-row component inside <tbody>", async () => {
    app.mount({
      "src/components/Plain.html": `<tr class="plain"><td class="cell">{pp.props.label}</td><td class="n"><button class="row-inc" onclick="setN(n + 1)">{n}</button></td><script>const [n, setN] = pp.state(0);</script></tr>`,
      "src/components/Wide.html": `<tr class="wide"><td class="cell" colspan="2">{pp.props.label} wide</td></tr>`,
      "src/app/index.html": `<!-- import { Plain, Wide } from "@/components" -->
      <main>
        <button class="turn" onclick="setRows(rows.map((r) => r.id === 2 ? { ...r, kind: r.kind === 'Plain' ? 'Wide' : 'Plain' } : r))">turn</button>
        <button class="more" onclick="setRows([...rows, { id: rows.length + 1, kind: 'Plain' }])">more</button>
        <table><tbody class="rows"><template pp-for="row in rows"><x-dynamic key="{row.id}" is="{row.kind}" label="{'r' + row.id}"></x-dynamic></template></tbody></table>
        <script>const [rows, setRows] = pp.state([{ id: 1, kind: "Plain" }, { id: 2, kind: "Plain" }, { id: 3, kind: "Wide" }]);</script>
      </main>`,
    });
    await settle();
    expect(texts(".rows tr")).toEqual(["r10", "r20", "r3 wide"]);
    expect($$(".rows tr").every((row) => row.closest("tbody") === $(".rows"))).toBe(true);
    await click(".row-inc", 0);
    await click(".turn");
    expect(texts(".rows tr")).toEqual(["r11", "r2 wide", "r3 wide"]);
    await click(".more");
    await click(".turn");
    expect(texts(".rows tr")).toEqual(["r11", "r20", "r3 wide", "r40"]);
  });
});

describe("components inside an <svg>", () => {
  const ns = (selector: string) => $$(selector).map((el) => (el.namespaceURI === SVG ? "svg:" : "html:") + el.localName);
  const press = async (selector: string, index = 0) => {
    $$(selector)[index].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
  };

  it("keeps keyed rows of a component of several shapes, a handler on a shape and a bare <path> component", async () => {
    app.mount({
      "src/components/Dot.html": `<circle class="dot" cx="{pp.props.x}" cy="5" r="{r}" onclick="setR(r + 1)"></circle><title class="tip">{pp.props.label} {r}</title><script>const [r, setR] = pp.state(1);</script>`,
      "src/components/Mark.html": `<path class="mark" d="M0 0L1 1"></path>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setDots([...dots].reverse())">flip</button>
        <button class="more" onclick="setDots([...dots, 'c'])">more</button>
        <svg class="plot" viewBox="0 0 {dots.length * 10} 10" preserveAspectRatio="{ratio}"><template pp-for="(dot, i) in dots"><x-dot key="{dot}" x="{i * 10}" label="{dot}"></x-dot></template><x-mark></x-mark></svg>
        <script>const [dots, setDots] = pp.state(["a", "b"]); const ratio = "xMidYMid meet";</script>
      </main>`,
    });
    await settle();
    expect(ns(".plot > *")).toEqual(["svg:g", "svg:g", "svg:path"]);
    expect([$(".plot").getAttribute("viewBox"), $(".plot").getAttribute("preserveAspectRatio")]).toEqual(["0 0 20 10", "xMidYMid meet"]);
    await press(".dot", 0);
    await click(".flip");
    await click(".more");
    expect($(".plot").getAttribute("viewBox")).toBe("0 0 30 10");
    expect(texts(".tip")).toEqual(["b 1", "a 2", "c 1"]);
    expect($$(".dot").map((dot) => dot.getAttribute("cx"))).toEqual(["0", "10", "20"]);
    expect(ns(".plot > *")).toEqual(["svg:g", "svg:g", "svg:g", "svg:path"]);
  });

  it("nests SVG components three deep, props threaded through each", async () => {
    app.mount({
      "src/components/Tick.html": `<line class="tick" x1="{pp.props.at}" x2="{pp.props.at}" y2="{len}" onclick="setLen(len + 1)"></line><text class="tick-label" x="{pp.props.at}" textLength="{pp.props.at + 1}">{pp.props.at}{pp.props.unit}</text><script>const [len, setLen] = pp.state(2);</script>`,
      "src/components/Axis.html": `<g class="axis" transform="translate(0 {pp.props.y})"><template pp-for="t in pp.props.ticks"><x-tick key="{t}" at="{t}" unit="{pp.props.unit}"></x-tick></template></g>`,
      "src/components/Plot.html": `<svg class="plot" viewBox="0 0 20 10"><x-axis y="{9}" ticks="{pp.props.ticks}" unit="{pp.props.unit}"></x-axis><x-axis y="{0}" ticks="{[...pp.props.ticks].reverse()}" unit=""></x-axis></svg>`,
      "src/app/index.html": `<main>
        <button class="more" onclick="setTicks([...ticks, ticks.length * 5])">more</button>
        <button class="unit" onclick="setUnit('em')">unit</button>
        <x-plot ticks="{ticks}" unit="{unit}"></x-plot>
        <script>const [ticks, setTicks] = pp.state([0, 5]); const [unit, setUnit] = pp.state("px");</script>
      </main>`,
    });
    await settle();
    expect(texts(".tick-label")).toEqual(["0px", "5px", "5", "0"]);
    expect($$(".axis").map((axis) => axis.getAttribute("transform"))).toEqual(["translate(0 9)", "translate(0 0)"]);
    expect($(".tick-label").getAttribute("textLength")).toBe("1");
    await press(".tick", 1);
    await click(".more");
    await click(".unit");
    expect(texts(".tick-label")).toEqual(["0em", "5em", "10em", "10", "5", "0"]);
    expect($$(".tick").map((tick) => tick.getAttribute("y2"))).toEqual(["2", "3", "2", "2", "2", "2"]);
    expect(new Set(ns(".plot *"))).toEqual(new Set(["svg:g", "svg:line", "svg:text"]));
  });

  it("places SVG children, a loop and components among them, where the component's own element holds its <slot>", async () => {
    app.mount({
      "src/components/Layer.html": `<g class="layer"><slot /></g>`,
      "src/components/Ring.html": `<circle class="ring" r="{pp.props.r}" onclick="pp.props.onPick(pp.props.r)"></circle>`,
      "src/components/Mark.html": `<path class="mark" d="M0 0L1 1"></path>`,
      "src/app/index.html": `<main>
        <p class="said">{said}</p>
        <button class="more" onclick="setRs([...rs, rs.length + 1])">more</button>
        <button class="flip" onclick="setRs([...rs].reverse())">flip</button>
        <svg class="plot"><x-layer><template pp-for="r in rs"><circle key="{r}" class="dot" r="{r}" onclick="setSaid('dot ' + r)"></circle></template><x-layer><rect class="bar" width="{rs.length}"></rect><x-mark></x-mark></x-layer><x-ring r="{rs.length * 10}" on-pick="{(r) => setSaid('ring ' + r)}"></x-ring></x-layer></svg>
        <script>const [rs, setRs] = pp.state([1, 2]); const [said, setSaid] = pp.state("");</script>
      </main>`,
    });
    await settle();
    expect(ns(".plot > *")).toEqual(["svg:g"]);
    expect(ns(".plot > g > *")).toEqual(["svg:circle", "svg:circle", "svg:g", "svg:g"]);
    const first = $(".dot");
    await click(".more");
    await click(".flip");
    expect($$(".dot").map((dot) => dot.getAttribute("r"))).toEqual(["3", "2", "1"]);
    expect($$(".dot")[2]).toBe(first);
    expect([$(".bar").getAttribute("width"), $(".ring").getAttribute("r"), ns(".mark")]).toEqual(["3", "30", ["svg:path"]]);
    await press(".dot", 2);
    expect(text(".said")).toBe("dot 1");
    await press(".ring");
    expect(text(".said")).toBe("ring 30");
  });

  it("renders the SVG component a value names, alone and in rows, as SVG's <g>", async () => {
    app.mount({
      "src/components/Dot.html": `<circle class="dot" r="{pp.props.r}"></circle>`,
      "src/components/Bar.html": `<rect class="bar" width="{pp.props.r}"></rect>`,
      "src/app/index.html": `<!-- import { Dot, Bar } from "@/components" -->
      <main>
        <button class="swap" onclick="setKind(kind === 'Dot' ? 'Bar' : 'Dot')">swap</button>
        <svg class="plot"><x-dynamic is="{kind}" r="{3}"></x-dynamic><template pp-for="k in kinds"><g key="{k}" class="row"><x-dynamic is="{k}" r="{1}"></x-dynamic></g></template></svg>
        <script>const [kind, setKind] = pp.state("Dot"); const kinds = ["Dot", "Bar"];</script>
      </main>`,
    });
    await settle();
    expect(ns(".plot *")).toEqual(["svg:g", "svg:circle", "svg:g", "svg:g", "svg:circle", "svg:g", "svg:g", "svg:rect"]);
    await click(".swap");
    expect(ns(".plot *")).toEqual(["svg:g", "svg:rect", "svg:g", "svg:g", "svg:circle", "svg:g", "svg:g", "svg:rect"]);
    expect($(".bar").getAttribute("width")).toBe("3");
  });

  it("mounts HTML components inside a <foreignObject>, and places passed children in HTML there", async () => {
    app.mount({
      ...PILL,
      "src/components/Note.html": `<svg class="note"><foreignObject width="10" height="10"><div class="note-in"><slot /></div></foreignObject></svg>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <svg class="plot"><foreignObject width="10" height="10"><x-pill text="{'fo' + count}"></x-pill><p class="p">{count}</p></foreignObject></svg>
        <x-note><b class="kid">{count}</b><x-pill text="{'kid' + count}"></x-pill></x-note>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    await click(".pill-inc", 0);
    await click(".pill-inc", 1);
    await click(".page-inc");
    expect(texts(".pill")).toEqual(["fo1:1+", "kid1:1+"]);
    expect([text(".p"), text(".kid")]).toEqual(["1", "1"]);
    expect(ns(".plot *")).toEqual(["svg:foreignObject", "html:x-pill", "html:span", "html:button", "html:p"]);
  });
});

describe("tables built of components", () => {
  const GRID = {
    ...PILL,
    "src/components/Grid.html": `<table class="grid">
      <caption class="grid-cap"><slot name="caption">{pp.props.cols.length} columns</slot></caption>
      <colgroup><template pp-for="col in pp.props.cols"><col key="{col}" class="col-{col}"></template></colgroup>
      <thead><tr><template pp-for="col in pp.props.cols"><th key="{col}" class="head" onclick="pp.props.onSort(col)">{col}{pp.props.sort === col ? '^' : ''}</th></template></tr></thead>
      <tbody class="grid-body"><slot /></tbody>
      <tfoot><tr><td class="foot" colspan="{pp.props.cols.length}"><slot name="foot" /></td></tr></tfoot>
    </table>`,
    "src/components/Row.html": `<tr class="row"><th class="row-n" onclick="setN(n + 1)">{n}</th><slot /><script>const [n, setN] = pp.state(0);</script></tr>`,
    "src/components/Money.html": `<td class="money">{pp.props.amount.toFixed(2)}<slot /></td>`,
  };
  const PEOPLE = `[{ id: 1, name: "Cy", pay: 3 }, { id: 2, name: "Ada", pay: 9 }, { id: 3, name: "Bo", pay: 5 }, { id: 4, name: "Di", pay: 1 }]`;

  it("takes rows as children, each a row component taking cells, through a sort, a filter and pages", async () => {
    app.mount({
      ...GRID,
      "src/app/index.html": `<main>
        <input class="filter" value="{query}" oninput="setQuery(event.target.value)">
        <button class="next" onclick="setPage(page + 1)">next</button>
        <x-grid cols="{cols}" sort="{sort}" on-sort="{(col) => setSort(col)}">
          <template pp-for="(person, i) in shown">
            <x-row key="{person.id}"><td class="name">{i + 1}. {person.name}</td><x-money amount="{person.pay}"><x-pill text="{person.name}"></x-pill></x-money></x-row>
          </template>
          <b slot="foot" class="total">{shown.length} of {people.length}, page {page + 1}</b>
        </x-grid>
        <script>
          const cols = ["name", "pay"];
          const [people, setPeople] = pp.state(${PEOPLE});
          const [sort, setSort] = pp.state("id");
          const [query, setQuery] = pp.state("");
          const [page, setPage] = pp.state(0);
          const matching = people.filter((p) => p.name.toLowerCase().includes(query)).sort((a, b) => (a[sort] > b[sort] ? 1 : -1));
          const shown = matching.slice(page * 3, page * 3 + 3);
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".grid-body .name")).toEqual(["1. Cy", "2. Ada", "3. Bo"]);
    expect($$(".grid-body > *").every((row) => row.localName === "tr" || row.localName === "x-row")).toBe(true);
    expect($$(".grid-body tr").every((row) => row.closest("tbody") === $(".grid-body"))).toBe(true);
    expect([text(".grid-cap"), text(".total"), $$("col").length]).toEqual(["2 columns", "3 of 4, page 1", 2]);
    await click(".row-n", 1);
    await click(".pill-inc", 1);
    await click(".head", 0);
    expect(texts(".head")).toEqual(["name^", "pay"]);
    expect(texts(".grid-body .name")).toEqual(["1. Ada", "2. Bo", "3. Cy"]);
    expect(texts(".row-n")).toEqual(["1", "0", "0"]);
    expect(texts(".money")).toEqual(["9.00Ada:1+", "5.00Bo:0+", "3.00Cy:0+"]);
    await click(".next");
    expect(texts(".grid-body .name")).toEqual(["1. Di"]);
    expect(text(".total")).toBe("1 of 4, page 2");
    await click(".head", 1);
    expect(texts(".grid-body .name")).toEqual(["1. Ada"]);
    expect(texts(".row-n")).toEqual(["0"]);
  });

  it("hands each row to the page's render prop inside a <tr>, and each cell inside a <td>", async () => {
    app.mount({
      ...PILL,
      "src/components/Sheet.html": `<table class="sheet"><tbody>
        <template pp-for="(row, i) in pp.props.rows"><tr key="{row.id}" class="line {i % 2 ? 'odd' : 'even'}"><th class="at">{i}</th><slot row="{row}" /><td class="extra"><slot name="extra" row="{row}" index="{i}">-</slot></td></tr></template>
      </tbody></table>`,
      "src/app/index.html": `<main>
        <p class="said">{said}</p>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="tick" onclick="setSuffix(suffix + '.')">tick</button>
        <x-sheet rows="{rows}">
          <template let="row"><td class="name">{row.name}{suffix}</td><td class="act"><button class="pick" onclick="setSaid(row.name)">pick</button></td></template><template slot="extra" let="row, index"><x-pill text="{index + row.name}"></x-pill></template>
        </x-sheet>
        <x-sheet rows="{rows}"><template let="row"><td class="only">{row.id}</td></template></x-sheet>
        <script>
          const [rows, setRows] = pp.state([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
          const [suffix, setSuffix] = pp.state("");
          const [said, setSaid] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".line").map((line) => line.replace(/ /g, ""))).toEqual(["0apick0a:0+", "1bpick1b:0+", "01-", "12-"]);
    expect($$(".name").every((cell) => cell.parentElement!.localName === "tr" || cell.parentElement!.parentElement!.localName === "tr")).toBe(true);
    await click(".pill-inc", 1);
    await click(".tick");
    await click(".flip");
    expect(texts(".line").map((line) => line.replace(/ /g, ""))).toEqual(["0b.pick0b:1+", "1a.pick1a:0+", "02-", "11-"]);
    await click(".pick", 1);
    expect(text(".said")).toBe("a");
  });

  it("builds thead, tbody and tfoot from three components, the body's rows bound or bare", async () => {
    app.mount({
      "src/components/Head.html": `<thead class="thead"><tr><template pp-for="col in pp.props.cols"><th key="{col}">{col}</th></template></tr></thead>`,
      "src/components/Body.html": `<tbody class="tbody"><template pp-for="row in pp.props.rows"><x-line key="{row.id}" row="{row}" picked="{picked === row.id}" on-pick="{(id) => setPicked(id)}"></x-line><x-bare></x-bare></template><script>const [picked, setPicked] = pp.state(0);</script></tbody>`,
      "src/components/Line.html": `<tr class="line {pp.props.picked ? 'picked' : ''}" onclick="pp.props.onPick(pp.props.row.id)"><td>{pp.props.row.name}</td><td>{pp.props.row.pay}</td></tr>`,
      "src/components/Bare.html": `<tr class="bare"><td colspan="2">bare <button class="bare-inc" onclick="setN(n + 1)">{n}</button></td><script>const [n, setN] = pp.state(0);</script></tr>`,
      "src/components/Foot.html": `<tfoot class="tfoot"><tr><td colspan="2" class="sum">{pp.props.rows.reduce((sum, row) => sum + row.pay, 0)}</td></tr></tfoot>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="raise" onclick="setRows(rows.map((row) => ({ ...row, pay: row.pay + 1 })))">raise</button>
        <table class="t"><x-head cols="{cols}"></x-head><x-body rows="{rows}"></x-body><x-foot rows="{rows}"></x-foot></table>
        <script>
          const cols = ["name", "pay"];
          const [rows, setRows] = pp.state([{ id: 1, name: "Ada", pay: 9 }, { id: 2, name: "Bo", pay: 5 }]);
        </script>
      </main>`,
    });
    await settle();
    expect($$(".t > *").map((el) => el.localName)).toEqual(["thead", "tbody", "tfoot"]);
    // A row with a binding on it keeps its tag around it; a bare one is the row.
    expect($$(".tbody > *").map((el) => el.localName)).toEqual(["x-line", "tr", "x-line", "tr"]);
    expect(texts(".line")).toEqual(["Ada9", "Bo5"]);
    await click(".line", 1);
    await click(".bare-inc", 0);
    await click(".flip");
    await click(".raise");
    expect($$(".line").map((line) => `${line.className.trim()}:${line.textContent}`)).toEqual(["line picked:Bo6", "line:Ada10"]);
    expect(texts(".bare-inc")).toEqual(["0", "1"]);
    expect(text(".sum")).toBe("16");
  });
});

describe("lists built of components", () => {
  it("renders <li>, <dt> and <dd> from components of one root and of several, inside <ul>, <ol> and <dl>", async () => {
    app.mount({
      ...PILL,
      "src/components/Item.html": `<li class="item"><slot /> <button class="item-inc" onclick="setN(n + 1)">{n}</button><script>const [n, setN] = pp.state(0);</script></li>`,
      "src/components/Two.html": `<li class="two a">{pp.props.name} a</li><li class="two b">{pp.props.name} b<slot /></li>`,
      "src/components/Def.html": `<dt class="dt">{pp.props.term}</dt><dd class="dd"><slot /></dd>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <ul class="ul"><li class="plain">first</li><template pp-for="row in rows"><x-item key="{row}">{row}</x-item></template><x-two name="tail"><x-pill text="t"></x-pill></x-two></ul>
        <ol class="ol"><template pp-for="row in rows"><x-two key="{row}" name="{row}"></x-two></template></ol>
        <dl class="dl"><template pp-for="(row, i) in rows"><x-def key="{row}" term="{row}"><x-item>{i}</x-item></x-def></template></dl>
        <script>const [rows, setRows] = pp.state(["x", "y", "z"]);</script>
      </main>`,
    });
    await settle();
    expect(texts(".ul li")).toEqual(["first", "x 0", "y 0", "z 0", "tail a", "tail bt:0+"]);
    expect(texts(".ol li")).toEqual(["x a", "x b", "y a", "y b", "z a", "z b"]);
    expect(texts(".dl .dt, .dl .dd")).toEqual(["x", "0 0", "y", "1 0", "z", "2 0"]);
    await click(".ul .item-inc", 0);
    await click(".dl .item-inc", 2);
    await click(".flip");
    expect(texts(".ul li")).toEqual(["first", "z 0", "y 0", "x 1", "tail a", "tail bt:0+"]);
    expect(texts(".ol li")).toEqual(["z a", "z b", "y a", "y b", "x a", "x b"]);
    expect(texts(".dl .dt, .dl .dd")).toEqual(["z", "0 1", "y", "1 0", "x", "2 0"]);
  });

  it("nests keyed lists three deep, an item keeping its state as it moves within its list and starting afresh in another", async () => {
    app.mount({
      ...PILL,
      "src/components/Leaf.html": `<li class="leaf" data-id="{pp.props.id}"><x-pill text="{pp.props.id}"></x-pill><button class="up" onclick="pp.props.onMove(pp.props.id)">move</button></li>`,
      "src/components/Branch.html": `<li class="branch"><b class="branch-name" onclick="setN(n + 1)">{pp.props.group.name}#{n}</b>
        <ul><template pp-for="sub in pp.props.group.subs"><li key="{sub.name}" class="sub"><i class="sub-name">{sub.name}</i>
          <ol><template pp-for="id in sub.items"><x-leaf key="{id}" id="{id}" on-move="{pp.props.onMove}"></x-leaf></template></ol>
        </li></template></ul>
        <script>const [n, setN] = pp.state(0);</script>
      </li>`,
      "src/app/index.html": `<main>
        <button class="rotate" onclick="setGroups(groups.map((g) => ({ ...g, subs: g.subs.map((s) => ({ ...s, items: [...s.items.slice(1), ...s.items.slice(0, 1)] })) })))">rotate</button>
        <button class="swap" onclick="setGroups([...groups].reverse())">swap</button>
        <ul class="top"><template pp-for="group in groups"><x-branch key="{group.name}" group="{group}" on-move="{move}"></x-branch></template></ul>
        <script>
          const [groups, setGroups] = pp.state([
            { name: "g1", subs: [{ name: "s1", items: ["a", "b"] }, { name: "s2", items: ["c"] }] },
            { name: "g2", subs: [{ name: "s3", items: ["d", "e"] }] },
          ]);
          // The item leaves its list and joins the end of the last list of the last group.
          const move = (id) => setGroups(groups.map((g, at) => ({ ...g, subs: g.subs.map((s, sub) => {
            const items = s.items.filter((item) => item !== id);
            return { ...s, items: at === groups.length - 1 && sub === g.subs.length - 1 ? [...items, id] : items };
          }) })));
        </script>
      </main>`,
    });
    await settle();
    const leaves = () => texts(".leaf .pill");
    expect(leaves()).toEqual(["a:0+", "b:0+", "c:0+", "d:0+", "e:0+"]);
    await click(".pill-inc", 1);
    await click(".pill-inc", 3);
    await click(".branch-name", 0);
    await click(".rotate");
    expect(leaves()).toEqual(["b:1+", "a:0+", "c:0+", "e:0+", "d:1+"]);
    await click(".swap");
    expect(texts(".branch-name")).toEqual(["g2#0", "g1#1"]);
    expect(leaves()).toEqual(["e:0+", "d:1+", "b:1+", "a:0+", "c:0+"]);
    // d moves to the last list (g1's s2): another list, so another instance.
    await click(".up", 1);
    expect(leaves()).toEqual(["e:0+", "b:1+", "a:0+", "c:0+", "d:0+"]);
    expect(texts(".sub").map((sub) => sub.slice(0, 2))).toEqual(["s3", "s1", "s2"]);
    expect(log().filter((line) => line.startsWith("pill out"))).toEqual(["pill out d"]);
  });
});

describe("error boundaries inside such structures", () => {
  const GUARD = {
    ...PILL,
    "src/components/Guard.html": `<div class="guard" data-name="{pp.props.name}">
      <p class="guard-msg">{error ? "caught by " + pp.props.name : "fine"}</p>
      <button class="guard-reset" onclick="reset()">reset</button>
      <template pp-for="k in (error ? [] : [1])"><div key="{k}" class="guard-in"><slot /></div></template>
      <script>const [error, reset] = pp.errorBoundary();</script>
    </div>`,
    "src/components/Price.html": `<span class="price">{pp.props.item.price.toFixed(2)}:{n}<button class="price-inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></span>`,
    "src/components/Each.html": `<ol class="each"><template pp-for="(item, i) in pp.props.items"><li key="{item.id}" class="row"><slot item="{item}" index="{i}" /></li></template></ol>`,
  };
  const ITEMS = `[{ id: 1, price: 1 }, { id: 2, price: 2 }, { id: 3, price: 3 }]`;
  const buttons = `<button class="break" onclick="setItems(items.map((it) => it.id === 2 ? { ...it, price: null } : it))">break</button>
        <button class="fix" onclick="setItems(items.map((it) => it.id === 2 ? { ...it, price: 5 } : it))">fix</button>
        <button class="side-inc" onclick="setSide(side + 1)">{side}</button>`;
  const state = `const [items, setItems] = pp.state(${ITEMS}); const [side, setSide] = pp.state(0);`;

  it("catches an error three levels down a component that writes itself in the boundary nearest to it", async () => {
    app.mount({
      ...GUARD,
      "src/components/Node.html": `<li class="node"><span class="node-name">{pp.props.node.name.toUpperCase()}</span><x-pill text="{pp.props.node.id}"></x-pill>
        <template pp-for="k in ((pp.props.node.children ?? []).length > 0 ? [1] : [])"><x-guard key="{k}" name="{pp.props.node.id}"><ul><template pp-for="child in pp.props.node.children"><x-node key="{child.id}" node="{child}"></x-node></template></ul></x-guard></template>
      </li>`,
      "src/app/index.html": `<main>
        <button class="break" onclick="setName(null)">break</button>
        <button class="fix" onclick="setName('a1x')">fix</button>
        <ul class="root"><x-node node="{tree}"></x-node></ul>
        <script>
          const [name, setName] = pp.state("a1x");
          const tree = { id: "r", name: "r", children: [
            { id: "a", name: "a", children: [{ id: "a1", name: "a1", children: [{ id: "a1x", name }, { id: "a1y", name: "a1y" }] }] },
            { id: "b", name: "b", children: [{ id: "b1", name: "b1" }] },
          ] };
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".node-name")).toEqual(["R", "A", "A1", "A1X", "A1Y", "B", "B1"]);
    await click(".pill-inc", 1);
    await click(".pill-inc", 6);
    await click(".break");
    expect($$(".guard").map((guard) => `${guard.dataset.name}:${guard.querySelector(".guard-msg")!.textContent}`)).toEqual(["r:fine", "a:fine", "a1:caught by a1", "b:fine"]);
    expect(texts(".node-name")).toEqual(["R", "A", "A1", "B", "B1"]);
    expect(texts(".pill")).toEqual(["r:0+", "a:1+", "a1:0+", "b:0+", "b1:1+"]);
    app.console.length = 0;
    await click(".fix");
    await click(".guard-reset", 2);
    expect(texts(".node-name")).toEqual(["R", "A", "A1", "A1X", "A1Y", "B", "B1"]);
    expect(texts(".pill")).toEqual(["r:0+", "a:1+", "a1:0+", "a1x:0+", "a1y:0+", "b:0+", "b1:1+"]);
  });

  it("catches an error in a render prop's row in the boundary the page writes in that row", async () => {
    app.mount({
      ...GUARD,
      "src/app/index.html": `<main>
        ${buttons}
        <x-each items="{items}"><template let="item, index"><x-guard name="{'row ' + index}"><x-price item="{item}"></x-price></x-guard></template></x-each>
        <script>${state}</script>
      </main>`,
    });
    await settle();
    await click(".price-inc", 0);
    await click(".break");
    expect(texts(".guard-msg")).toEqual(["fine", "caught by row 1", "fine"]);
    expect(texts(".price")).toEqual(["1.00:1+", "3.00:0+"]);
    app.console.length = 0;
    await click(".side-inc");
    await click(".fix");
    await click(".guard-reset", 1);
    expect(texts(".guard-msg")).toEqual(["fine", "fine", "fine"]);
    expect(texts(".price")).toEqual(["1.00:1+", "5.00:0+", "3.00:0+"]);
  });

  it("catches an error in a render prop's row in a boundary around the component that hands the rows", async () => {
    app.mount({
      ...GUARD,
      "src/app/index.html": `<main>
        ${buttons}
        <x-guard name="list"><x-each items="{items}"><template let="item"><x-price item="{item}"></x-price></template></x-each></x-guard>
        <x-pill text="{'beside' + side}"></x-pill>
        <script>${state}</script>
      </main>`,
    });
    await settle();
    await click(".pill-inc");
    await click(".break");
    expect(text(".guard-msg")).toBe("caught by list");
    expect($$(".each")).toHaveLength(0);
    app.console.length = 0;
    await click(".side-inc");
    expect(text(".pill")).toBe("beside1:1+");
    await click(".fix");
    await click(".guard-reset");
    expect(texts(".price")).toEqual(["1.00:0+", "5.00:0+", "3.00:0+"]);
  });

  it("catches an error among children passed two components down, and mounts them again on reset", async () => {
    app.mount({
      ...GUARD,
      "src/components/Mid.html": `<div class="mid"><button class="mid-inc" onclick="setN(n + 1)">{n}</button><x-guard name="mid"><div class="mid-in"><slot /></div></x-guard><script>const [n, setN] = pp.state(0);</script></div>`,
      "src/components/Shell.html": `<section class="shell"><x-mid><h3 class="shell-title">{pp.props.title}</h3><slot /></x-mid></section>`,
      "src/app/index.html": `<main>
        ${buttons}
        <x-shell title="{'shell ' + side}"><x-price item="{items[1]}"></x-price><x-pill text="{'kept' + side}"></x-pill></x-shell>
        <script>${state}</script>
      </main>`,
    });
    await settle();
    expect(text(".mid-in")).toBe("shell 02.00:0+kept0:0+");
    await click(".pill-inc");
    await click(".mid-inc");
    await click(".break");
    expect(text(".guard-msg")).toBe("caught by mid");
    expect($$(".mid-in")).toHaveLength(0);
    app.console.length = 0;
    await click(".side-inc");
    expect([text(".side-inc"), text(".mid-inc")]).toEqual(["1", "1"]);
    await click(".fix");
    await click(".guard-reset");
    expect(text(".mid-in")).toBe("shell 15.00:0+kept1:0+");
    await click(".side-inc");
    expect(text(".mid-in")).toBe("shell 25.00:0+kept2:0+");
    expect(log()).toEqual(["pill in kept0", "pill out kept0", "pill in kept1"]);
  });

  it("catches an error in one named slot's content, and the other slot's content stays as it was", async () => {
    app.mount({
      ...GUARD,
      "src/components/Card.html": `<section class="card"><header class="card-head"><x-guard name="title"><slot name="title" /></x-guard></header><div class="card-body"><x-guard name="body"><slot /></x-guard></div></section>`,
      "src/app/index.html": `<main>
        ${buttons}
        <x-card><x-price slot="title" item="{items[1]}"></x-price><b slot="title" class="title-text">title {side}</b><x-pill text="{'body' + side}"></x-pill></x-card>
        <script>${state}</script>
      </main>`,
    });
    await settle();
    expect(text(".card-head .guard-in")).toBe("2.00:0+title 0");
    await click(".pill-inc");
    await click(".break");
    expect(texts(".guard-msg")).toEqual(["caught by title", "fine"]);
    app.console.length = 0;
    await click(".side-inc");
    expect(text(".card-body .pill")).toBe("body1:1+");
    await click(".fix");
    await click(".guard-reset", 0);
    expect(text(".card-head .guard-in")).toBe("5.00:0+title 1");
    expect(text(".card-body .pill")).toBe("body1:1+");
  });
});

describe("layouts kept across a navigation, with structures in them", () => {
  // jsdom has no `showModal` or `close`; these do what the page sees of them.
  const dialog = HTMLDialogElement.prototype as { showModal?: () => void; close?: () => void };
  const had = { showModal: dialog.showModal, close: dialog.close };
  beforeEach(() => {
    dialog.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    dialog.close ??= function (this: HTMLDialogElement) {
      this.open = false;
    };
  });
  afterEach(() => {
    dialog.showModal = had.showModal;
    dialog.close = had.close;
  });

  const TONE = {
    "src/components/ToneName.html": `<span class="tone-name">{pp.props.at}:{tone}<script>const tone = pp.context(globalThis.Tone);</script></span>`,
  };
  const TREE = {
    "src/components/Tree.html": `<ul class="tree"><template pp-for="node in pp.props.nodes"><li key="{node.id}" class="node"><slot node="{node}" depth="{depth}" />
      <template pp-for="k in ((node.children ?? []).length > 0 ? [1] : [])"><x-tree key="{k}" nodes="{node.children}" depth="{depth + 1}"><template let="node, depth"><slot node="{node}" depth="{depth}" /></template></x-tree></template>
    </li></template><script>const depth = pp.props.depth ?? 0;</script></ul>`,
  };
  const treePage = (name: string, nodes: string) => `<main class="page" data-page="${name}">
    <x-tone-name at="${name}"></x-tone-name>
    <x-tree nodes="{nodes}"><template let="node, depth"><x-pill text="{depth + node.id}"></x-pill></template></x-tree>
    <script>const nodes = ${nodes};</script>
  </main>`;

  it("keeps a layout's provider, keyed rows with state and open <dialog> while the pages under it mount fresh", async () => {
    app.mount({
      ...PILL,
      ...TONE,
      ...TREE,
      "src/app/layout.html": `<div class="shell">
        <button id="tone" onclick="setTone(tone + '!')">{tone}</button>
        <button id="flip" onclick="setTabs([...tabs].reverse())">flip</button>
        <button id="open" onclick="box.current.showModal()">open</button>
        <nav class="tabs"><template pp-for="tab in tabs"><x-pill key="{tab}" text="{'tab ' + tab}"></x-pill></template></nav>
        <dialog id="box" pp-ref="{box}"><input id="draft"><x-pill text="in dialog"></x-pill><x-tone-name at="dialog"></x-tone-name></dialog>
        <globalThis.Tone.Provider value="{tone}"><section id="outlet"><slot /></section></globalThis.Tone.Provider>
        <script>
          globalThis.Tone ??= pp.createContext("none");
          const [tone, setTone] = pp.state("warm");
          const [tabs, setTabs] = pp.state(["a", "b"]);
          const box = pp.ref(null);
        </script>
      </div>`,
      "src/app/a/index.html": treePage("a", `[{ id: "a", children: [{ id: "a1" }] }]`),
      "src/app/b/index.html": treePage("b", `[{ id: "b", children: [{ id: "b1", children: [{ id: "b1x" }] }] }, { id: "c" }]`),
    }, "/a");
    await settle();
    expect(texts("#outlet .pill")).toEqual(["0a:0+", "1a1:0+"]);
    expect(texts(".tone-name")).toEqual(["dialog:none", "a:warm"]);
    await click(".tabs .pill-inc", 1);
    await click("#box .pill-inc");
    await click("#outlet .pill-inc", 0);
    await click("#flip");
    await click("#tone");
    await click("#open");
    const box = $<HTMLDialogElement>("#box");
    $<HTMLInputElement>("#draft").value = "typed";

    await app.navigate("/b");

    expect($("#box")).toBe(box);
    expect([box.open, $<HTMLInputElement>("#draft").value]).toEqual([true, "typed"]);
    expect(texts(".tabs .pill")).toEqual(["tab b:1+", "tab a:0+"]);
    expect(text("#box .pill")).toBe("in dialog:1+");
    expect(texts("#outlet .pill")).toEqual(["0b:0+", "1b1:0+", "2b1x:0+", "0c:0+"]);
    expect(texts(".tone-name")).toEqual(["dialog:none", "b:warm!"]);
    await click("#tone");
    await click("#outlet .pill-inc", 2);
    expect(texts(".tone-name")).toEqual(["dialog:none", "b:warm!!"]);

    await app.back();

    expect($(".page").dataset.page).toBe("a");
    expect(texts("#outlet .pill")).toEqual(["0a:0+", "1a1:0+"]);
    expect(texts(".tone-name")).toEqual(["dialog:none", "a:warm!!"]);
    expect([$("#box"), box.open, text("#box .pill")]).toEqual([box, true, "in dialog:1+"]);
    expect(texts(".tabs .pill")).toEqual(["tab b:1+", "tab a:0+"]);
  });

  it("keeps a layout whose slot a component passes on, with that component's state, and swaps only the page", async () => {
    app.mount({
      ...PILL,
      ...TONE,
      "src/components/Frame.html": `<section class="frame"><header class="frame-head">{pp.props.title} <button class="frame-inc" onclick="setN(n + 1)">{n}</button></header><div class="frame-body"><slot /></div><script>const [n, setN] = pp.state(0);</script></section>`,
      "src/components/Themed.html": `<div class="themed"><button class="themed-next" onclick="setTone(tone + '!')">{tone}</button>
        <x-frame title="{pp.props.title}"><globalThis.Tone.Provider value="{tone}"><x-pill text="chrome"></x-pill><div class="themed-in"><slot /></div></globalThis.Tone.Provider></x-frame>
        <script>globalThis.Tone ??= pp.createContext("none"); const [tone, setTone] = pp.state("warm");</script>
      </div>`,
      "src/app/layout.html": `<div class="root"><button id="more" onclick="setCount(count + 1)">{count}</button>
        <x-themed title="{'root ' + count}"><slot /></x-themed>
        <script>const [count, setCount] = pp.state(0);</script>
      </div>`,
      "src/app/docs/layout.html": `<div class="docs"><x-frame title="docs"><x-tone-name at="docs"></x-tone-name><slot /></x-frame></div>`,
      "src/app/docs/[id]/index.html": `<main class="page"><x-tone-name at="{'doc ' + id}"></x-tone-name><x-pill text="{'doc ' + id}"></x-pill><script>const { id } = pp.params();</script></main>`,
      "src/app/index.html": `<main class="page"><x-tone-name at="home"></x-tone-name><x-pill text="home"></x-pill></main>`,
    }, "/docs/1");
    await settle();
    expect(texts(".frame-head")).toEqual(["root 0 0", "docs 0"]);
    expect(texts(".tone-name")).toEqual(["docs:warm", "doc 1:warm"]);
    expect(texts(".pill")).toEqual(["chrome:0+", "doc 1:0+"]);
    await click(".frame-inc", 0);
    await click(".frame-inc", 1);
    await click(".pill-inc", 0);
    await click(".pill-inc", 1);
    await click(".themed-next");
    await click("#more");
    const frames = $$(".frame");

    await app.navigate("/docs/2");

    expect($$(".frame")).toEqual(frames);
    expect(texts(".frame-head")).toEqual(["root 1 1", "docs 1"]);
    expect(texts(".tone-name")).toEqual(["docs:warm!", "doc 2:warm!"]);
    expect(texts(".pill")).toEqual(["chrome:1+", "doc 2:0+"]);
    await click(".themed-next");
    expect(texts(".tone-name")).toEqual(["docs:warm!!", "doc 2:warm!!"]);

    await app.navigate("/");

    expect($$(".frame")).toEqual([frames[0]]);
    expect(texts(".frame-head")).toEqual(["root 1 1"]);
    expect(texts(".tone-name")).toEqual(["home:warm!!"]);
    expect(texts(".pill")).toEqual(["chrome:1+", "home:0+"]);

    await app.back();

    expect(texts(".frame-head")).toEqual(["root 1 1", "docs 0"]);
    expect(texts(".tone-name")).toEqual(["docs:warm!!", "doc 2:warm!!"]);
    expect(log().filter((line) => line.includes("chrome"))).toEqual(["pill in chrome"]);
  });
});

describe("more shapes of slots, rows and recursion", () => {
  it("shows the fallback a passed-on slot holds itself, with the state of the component passing it on", async () => {
    app.mount({
      "src/components/Base.html": `<section class="base"><header class="head"><slot name="title">base title</slot></header><div class="body"><slot>base body</slot></div></section>`,
      "src/components/Mid.html": `<x-base><slot name="title" slot="title"><i class="mid-title">mid title {n}</i></slot><slot><button class="mid-inc" onclick="setN(n + 1)">mid body {n}</button></slot><script>const [n, setN] = pp.state(1);</script></x-base>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-mid></x-mid>
        <x-mid><b slot="title">T{count}</b>titled {count}</x-mid>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(texts(".head")).toEqual(["mid title 1", "T0"]);
    expect(texts(".body")).toEqual(["mid body 1", "titled 0"]);
    await click(".mid-inc");
    await click(".page-inc");
    expect(texts(".head")).toEqual(["mid title 2", "T1"]);
    expect(texts(".body")).toEqual(["mid body 2", "titled 1"]);
  });

  it("passes a named slot and a render prop down every level of a component that writes itself", async () => {
    app.mount({
      "src/components/Outline.html": `<ul class="outline"><template pp-for="node in pp.props.nodes"><li key="{node.id}"><span class="icon"><slot name="icon">*</slot></span><slot node="{node}" />
        <template pp-for="k in (node.children ? [1] : [])"><x-outline key="{k}" nodes="{node.children}"><slot name="icon" slot="icon" /><template let="node"><slot node="{node}" /></template></x-outline></template>
      </li></template></ul>`,
      "src/app/index.html": `<main>
        <button class="next" onclick="setIcon(icon + '>')">next</button>
        <x-outline nodes="{nodes}"><i slot="icon">{icon}</i><template let="node"><b class="label">{node.id}{icon}</b></template></x-outline>
        <x-outline nodes="{nodes}"><template let="node"><b class="plain">{node.id}</b></template></x-outline>
        <script>
          const nodes = [{ id: "a", children: [{ id: "a1", children: [{ id: "a1x" }] }] }, { id: "b" }];
          const [icon, setIcon] = pp.state("#");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".icon")).toEqual(["#", "#", "#", "#", "*", "*", "*", "*"]);
    expect(texts(".label")).toEqual(["a#", "a1#", "a1x#", "b#"]);
    await click(".next");
    expect(texts(".icon")).toEqual(["#>", "#>", "#>", "#>", "*", "*", "*", "*"]);
    expect(texts(".label")).toEqual(["a#>", "a1#>", "a1x#>", "b#>"]);
    expect(texts(".plain")).toEqual(["a", "a1", "a1x", "b"]);
  });

  it("recurses through <x-dynamic>, each node's component chosen by its data", async () => {
    app.mount({
      ...PILL,
      "src/components/Leaf.html": `<li class="leaf">{pp.props.node.id}<x-pill text="{pp.props.node.id}"></x-pill></li>`,
      "src/components/Branch.html": `<!-- import { Leaf, Branch } from "@/components" -->
        <li class="branch"><b class="branch-name" onclick="setN(n + 1)">{pp.props.node.id}#{n}</b><ul><template pp-for="child in pp.props.node.children"><li key="{child.id}" class="slot-row"><ul><x-dynamic is="{child.children ? 'Branch' : 'Leaf'}" node="{child}"></x-dynamic></ul></li></template></ul><script>const [n, setN] = pp.state(0);</script></li>`,
      "src/app/index.html": `<!-- import { Leaf, Branch } from "@/components" -->
      <main>
        <button class="grow" onclick="setTree({ ...tree, children: [{ id: 'z' }, ...tree.children] })">grow</button>
        <button class="turn" onclick="setTree({ ...tree, children: tree.children.map((c) => c.id === 'b' ? { ...c, children: [{ id: 'b1' }] } : c) })">turn</button>
        <ul><x-dynamic is="{'Branch'}" node="{tree}"></x-dynamic></ul>
        <script>const [tree, setTree] = pp.state({ id: "r", children: [{ id: "a", children: [{ id: "a1" }] }, { id: "b" }] });</script>
      </main>`,
    });
    await settle();
    expect(texts(".pill")).toEqual(["a1:0+", "b:0+"]);
    await click(".pill-inc", 0);
    await click(".branch-name", 1);
    await click(".grow");
    expect(texts(".branch-name")).toEqual(["r#0", "a#1"]);
    expect(texts(".pill")).toEqual(["z:0+", "a1:1+", "b:0+"]);
    await click(".turn");
    expect(texts(".branch-name")).toEqual(["r#0", "a#1", "b#0"]);
    expect(texts(".pill")).toEqual(["z:0+", "a1:1+", "b1:0+"]);
  });

  it("shows nothing for <x-dynamic> with children while its value is null, and mounts them with the component it then names", async () => {
    app.mount({
      ...PILL,
      "src/components/Panel.html": `<section class="panel"><header class="panel-head"><slot name="head" /></header><slot /></section>`,
      "src/app/index.html": `<!-- import { Panel } from "@/components" -->
      <main>
        <button class="on" onclick="setKind(kind ? null : 'Panel')">on</button>
        <div class="at"><x-dynamic is="{kind}"><b slot="head">h{kind}</b><x-pill text="kid"></x-pill></x-dynamic></div>
        <script>const [kind, setKind] = pp.state(null);</script>
      </main>`,
    });
    await settle();
    expect($(".at").innerHTML).toBe("");
    await click(".on");
    expect([text(".panel-head"), text(".pill")]).toEqual(["hPanel", "kid:0+"]);
    await click(".pill-inc");
    await click(".on");
    expect($(".at").innerHTML).toBe("");
    await click(".on");
    expect(text(".pill")).toBe("kid:0+");
    expect(log()).toEqual(["pill in kid", "pill out kid", "pill in kid"]);
  });

  it("keeps a row component with bindings on its <tr>, cells passed as children, through a reorder", async () => {
    app.mount({
      ...PILL,
      "src/components/Row.html": `<tr class="row {pp.props.tone}"><th class="n" onclick="setN(n + 1)">{n}</th><slot /><script>const [n, setN] = pp.state(0);</script></tr>`,
      "src/components/Cell.html": `<td class="cell {pp.props.tone ?? ''}"><slot /></td>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <table><tbody class="rows"><template pp-for="(row, i) in rows"><x-row key="{row}" tone="{i % 2 ? 'odd' : 'even'}"><x-cell tone="{row}">{row}</x-cell><td class="plain">{i}</td><x-cell><x-pill text="{row}"></x-pill></x-cell></x-row></template></tbody></table>
        <script>const [rows, setRows] = pp.state(["a", "b", "c"]);</script>
      </main>`,
    });
    await settle();
    // A row with a binding keeps its tag around it, laid out as the row.
    expect($$(".rows > *").map((el) => el.localName)).toEqual(["x-row", "x-row", "x-row"]);
    expect($$(".row > *").every((cell) => ["th", "td", "x-cell"].includes(cell.localName))).toBe(true);
    await click(".pill-inc", 0);
    await click(".n", 2);
    await click(".flip");
    expect(texts(".row")).toEqual(["1c0c:0+", "0b1b:0+", "0a2a:1+"]);
    expect($$(".row").map((row) => row.className)).toEqual(["row even", "row odd", "row even"]);
    expect($$(".cell").filter((cell) => cell.className.trim() !== "cell").map((cell) => cell.className)).toEqual(["cell c", "cell b", "cell a"]);
  });

  it("keeps the components in keyed rows of several elements, moved and removed as one row", async () => {
    app.mount({
      ...PILL,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="drop" onclick="setRows(rows.slice(1))">drop</button>
        <dl class="dl"><template pp-for="row in rows"><dt key="{row}" class="dt">{row}</dt><dd class="dd"><x-pill text="{row}"></x-pill></dd><dd class="dd2"><x-pill text="{row + '2'}"></x-pill></dd></template></dl>
        <script>const [rows, setRows] = pp.state(["a", "b", "c"]);</script>
      </main>`,
    });
    await settle();
    await click(".pill-inc", 0);
    await click(".pill-inc", 5);
    await click(".flip");
    expect(texts(".pill")).toEqual(["c:0+", "c2:1+", "b:0+", "b2:0+", "a:1+", "a2:0+"]);
    await click(".drop");
    expect(texts(".dl > *")).toEqual(["b", "b:0+", "b2:0+", "a", "a:1+", "a2:0+"]);
    expect(log().filter((line) => line.startsWith("pill out"))).toEqual(["pill out c", "pill out c2"]);
  });

  it("renders a table of row components and a row of cell components among children passed to another component", async () => {
    app.mount({
      ...PILL,
      "src/components/Card.html": `<section class="card"><slot /></section>`,
      "src/components/Line.html": `<tr class="line"><td>{pp.props.name}</td><td><button class="line-inc" onclick="setN(n + 1)">{n}</button></td><script>const [n, setN] = pp.state(0);</script></tr>`,
      "src/components/Cells.html": `<td class="c1">{pp.props.name}</td><td class="c2"><slot /></td>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <x-card><table><tbody class="rows"><template pp-for="row in rows"><x-line key="{row}" name="{row}"></x-line></template><tr class="tail"><x-cells name="{rows.join()}"><x-pill text="t"></x-pill></x-cells></tr></tbody></table></x-card>
        <script>const [rows, setRows] = pp.state(["a", "b"]);</script>
      </main>`,
    });
    await settle();
    expect($$(".rows > *").map((el) => el.localName)).toEqual(["tr", "tr", "tr"]);
    await click(".line-inc", 0);
    await click(".pill-inc");
    await click(".flip");
    expect(texts(".rows tr")).toEqual(["b0", "a1", "b,at:1+"]);
  });
});

describe("a layout whose slot stands in a component chosen by a value, or is hidden", () => {
  const PAGES = {
    ...PILL,
    "src/app/index.html": `<main class="page">home<x-pill text="home"></x-pill></main>`,
    "src/app/b/index.html": `<main class="page">b<x-pill text="b"></x-pill></main>`,
  };

  it("mounts the page again in the component the layout swaps to, and keeps the layout across a navigation", async () => {
    app.mount({
      ...PAGES,
      "src/components/Wide.html": `<section class="wide"><slot /></section>`,
      "src/components/Narrow.html": `<aside class="narrow"><slot /></aside>`,
      "src/app/layout.html": `<!-- import { Wide, Narrow } from "@/components" -->
        <div class="root"><button id="swap" onclick="setKind(kind === 'Wide' ? 'Narrow' : 'Wide')">{kind}</button><x-dynamic is="{kind}"><slot /></x-dynamic><script>const [kind, setKind] = pp.state("Wide");</script></div>`,
    });
    await settle();
    expect(text(".wide")).toBe("homehome:0+");
    await click(".pill-inc");
    await click("#swap");
    expect(text(".narrow")).toBe("homehome:0+");
    await app.navigate("/b");
    expect([text("#swap"), text(".narrow")]).toEqual(["Narrow", "bb:0+"]);
    await click("#swap");
    expect(text(".wide")).toBe("bb:0+");
    expect(log()).toEqual(["pill in home", "pill out home", "pill in home", "pill out home", "pill in b", "pill out b", "pill in b"]);
  });

  it("keeps a layout that hides the element around its slot, and shows the next page there when it shows again", async () => {
    app.mount({
      ...PAGES,
      "src/app/layout.html": `<div class="root"><button id="more" onclick="setCount(count + 1)">{count}</button><button id="tog" onclick="setOpen(!open)">{open ? 'open' : 'closed'}</button>
        <section class="outlet" hidden="{!open}"><slot /></section>
        <script>const [open, setOpen] = pp.state(true); const [count, setCount] = pp.state(0);</script></div>`,
    });
    await settle();
    await click("#more");
    await click("#tog");
    expect($(".outlet").hidden).toBe(true);
    await app.navigate("/b");
    expect([text("#more"), text("#tog"), $(".outlet").hidden, text(".outlet")]).toEqual(["1", "closed", true, "bb:0+"]);
    await click("#tog");
    expect($(".outlet").hidden).toBe(false);
  });
});

// Shapes React renders that the runtime once did not: each is the smallest
// set of files that shows one.

describe("a named slot filled from a loop", () => {
  // function Card({ actions, children }) { return <section><div>{children}</div><footer>{actions}</footer></section> }
  // <Card actions={items.map((item) => <button key={item}>{item}</button>)}>body</Card>
  const CARD = {
    "src/components/Card.html": `<section class="card"><div class="card-body"><slot /></div><footer class="card-foot"><slot name="actions">none</slot></footer></section>`,
  };

  it("places rows that each name the slot in that slot", async () => {
    app.mount({
      ...CARD,
      "src/app/index.html": `<main>
        <button class="more" onclick="setActions([...actions, 'c'])">more</button>
        <x-card>body<template pp-for="action in actions"><button slot="actions" key="{action}" class="act">{action}</button></template></x-card>
        <script>const [actions, setActions] = pp.state(["a", "b"]);</script>
      </main>`,
    });
    await settle();
    expect(texts(".card-foot .act")).toEqual(["a", "b"]);
    expect(text(".card-body")).toBe("body");
    expect($$(".act").some((el) => el.hasAttribute("slot"))).toBe(false);
    await click(".more");
    expect(texts(".card-foot .act")).toEqual(["a", "b", "c"]);
  });

  it("places the rows of a loop that names the slot in that slot", async () => {
    app.mount({
      ...CARD,
      "src/app/index.html": `<main>
        <button class="more" onclick="setActions([...actions, 'c'])">more</button>
        <x-card>body<template slot="actions" pp-for="action in actions"><button key="{action}" class="act">{action}</button></template></x-card>
        <script>const [actions, setActions] = pp.state(["a", "b"]);</script>
      </main>`,
    });
    await settle();
    expect(texts(".card-foot .act")).toEqual(["a", "b"]);
    expect(text(".card-body")).toBe("body");
    await click(".more");
    expect(texts(".card-foot .act")).toEqual(["a", "b", "c"]);
  });
});

describe("a ref on <x-dynamic>", () => {
  // const Tag = kinds[kind]; <Tag ref={box} />
  it("holds the root of the component the value names", async () => {
    app.mount({
      "src/components/Meter.html": `<p class="meter">meter</p>`,
      "src/app/index.html": `<!-- import { Meter } from "@/components" -->
      <main>
        <p class="said">{said}</p>
        <button class="ask" onclick="setSaid(box.current ? box.current.className : 'null')">ask</button>
        <x-dynamic is="{kind}" pp-ref="{box}"></x-dynamic>
        <script>
          const kind = "Meter";
          const [said, setSaid] = pp.state("");
          const box = pp.ref(null);
        </script>
      </main>`,
    });
    await settle();
    await click(".ask");
    expect(text(".said")).toBe("meter");
  });
});

describe("a key on <x-dynamic> written as a loop's row", () => {
  // {rows.map((row) => { const Tag = kinds[kind]; return <Tag key={row} text={row} /> })}
  it("moves each row's component, with its state, where its key goes", async () => {
    app.mount({
      ...PILL,
      "src/app/index.html": `<!-- import { Pill } from "@/components" -->
      <main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <template pp-for="row in rows"><x-dynamic key="{row}" is="{kind}" text="{row}"></x-dynamic></template>
        <script>const [rows, setRows] = pp.state(["a", "b", "c"]); const kind = "Pill";</script>
      </main>`,
    });
    await settle();
    await click(".pill-inc", 0);
    expect(texts(".pill")).toEqual(["a:1+", "b:0+", "c:0+"]);
    await click(".flip");
    expect(texts(".pill")).toEqual(["c:0+", "b:0+", "a:1+"]);
  });
});

describe("one handle ref given to the component that leaves and the one that takes its place", () => {
  // {kind === "a" ? <Meter key="a" ref={handle} /> : <Meter key="b" ref={handle} />}: React detaches the old ref, then attaches the new.
  it("holds the handle of the component on screen after the swap", async () => {
    app.mount({
      "src/components/Meter.html": `<p class="meter">meter<script>pp.imperativeHandle(pp.props.handle, () => ({ name: () => pp.props.name }), []);</script></p>`,
      "src/app/index.html": `<main>
        <p class="said">{said}</p>
        <button class="ask" onclick="setSaid(handle.current ? handle.current.name() : 'null')">ask</button>
        <button class="swap" onclick="setKind('b')">swap</button>
        <template pp-for="k in [kind]"><x-meter key="{k}" handle="{handle}" name="{k}"></x-meter></template>
        <script>
          const [kind, setKind] = pp.state("a");
          const [said, setSaid] = pp.state("");
          const handle = pp.ref(null);
        </script>
      </main>`,
    });
    await settle();
    await click(".ask");
    expect(text(".said")).toBe("a");
    await click(".swap");
    await click(".ask");
    expect(text(".said")).toBe("b");
  });
});

describe("children placed inside an <svg>", () => {
  const ns = (selector: string) => $$(selector).map((el) => (el.namespaceURI === SVG ? "svg:" : "html:") + el.localName);

  // function Layer({ opacity, children }) { return <g opacity={opacity}>{children}</g> }   <svg><Layer opacity={0.5}><circle /></Layer></svg>
  it("places SVG children of an SVG component whose root has a binding, both written inside the <svg>", async () => {
    app.mount({
      "src/components/Layer.html": `<g class="layer" opacity="{pp.props.opacity}"><slot /></g>`,
      "src/app/index.html": `<main><svg class="plot"><x-layer opacity="{0.5}"><circle class="c" r="3"></circle></x-layer></svg></main>`,
    });
    await settle();
    expect($(".layer").getAttribute("opacity")).toBe("0.5");
    expect(ns(".layer *")).toEqual(["svg:circle"]);
  });

  it("places SVG children of an SVG component below its root, both written inside the <svg>", async () => {
    app.mount({
      "src/components/Layer.html": `<g class="layer"><g class="inner"><slot /></g></g>`,
      "src/app/index.html": `<main><svg class="plot"><x-layer><circle class="c" r="3"></circle></x-layer></svg></main>`,
    });
    await settle();
    expect(ns(".inner *")).toEqual(["svg:circle"]);
  });

  // function Chart({ children }) { return <figure><svg>{children}</svg></figure> }   <Chart><circle /></Chart>
  it("places SVG elements a page passes an HTML component that holds the <svg>", async () => {
    app.mount({
      "src/components/Chart.html": `<figure class="chart"><svg class="plot"><slot /></svg></figure>`,
      "src/app/index.html": `<main><x-chart><circle class="c" r="3"></circle></x-chart></main>`,
    });
    await settle();
    expect(ns(".plot *")).toEqual(["svg:circle"]);
  });

  it("places an SVG component a page passes an HTML component that holds the <svg>", async () => {
    app.mount({
      "src/components/Chart.html": `<figure class="chart"><svg class="plot"><slot /></svg></figure>`,
      "src/components/Dot.html": `<circle class="dot" r="2"></circle>`,
      "src/app/index.html": `<main><x-chart><x-dot></x-dot></x-chart></main>`,
    });
    await settle();
    expect(ns(".plot *")).toEqual(["svg:circle"]);
  });

  it("places text children inside an SVG <text>", async () => {
    app.mount({
      "src/components/Label.html": `<svg class="plot"><text class="t"><slot /></text></svg>`,
      "src/app/index.html": `<main><x-label>hello {n}</x-label><script>const n = 1;</script></main>`,
    });
    await settle();
    expect(text(".t")).toBe("hello 1");
  });

  it("places HTML children directly inside a <foreignObject>", async () => {
    app.mount({
      "src/components/Note.html": `<svg class="plot"><foreignObject width="10" height="10"><slot /></foreignObject></svg>`,
      "src/app/index.html": `<main><x-note><b class="kid">{n}</b></x-note><script>const n = 1;</script></main>`,
    });
    await settle();
    expect(ns(".plot *")).toEqual(["svg:foreignObject", "html:b"]);
    expect(text(".kid")).toBe("1");
  });

  // function Series({ points, children }) { return <svg>{points.map((p) => <g key={p}>{children(p)}</g>)}</svg> }
  it("hands values to a render prop whose rows are SVG", async () => {
    app.mount({
      "src/components/Series.html": `<svg class="plot"><template pp-for="p in pp.props.points"><g key="{p}" class="pt"><slot point="{p}" /></g></template></svg>`,
      "src/app/index.html": `<main><x-series points="{points}"><template let="point"><circle class="c" r="{point}"></circle></template></x-series><script>const points = [1, 2];</script></main>`,
    });
    await settle();
    expect($$(".c").map((c) => `${c.namespaceURI === SVG}:${c.getAttribute("r")}`)).toEqual(["true:1", "true:2"]);
  });
});

describe("a provider written among children passed on, with the <slot> directly inside it", () => {
  // function Themed({ children }) { return <div><Box><Tone.Provider value="warm">{children}</Tone.Provider></Box></div> }
  it("gives a consumer the page wrote the value of that provider", async () => {
    app.mount({
      "src/components/Box.html": `<div class="box"><slot /></div>`,
      "src/components/Themed.html": `<div class="themed"><x-box><globalThis.Tone.Provider value="{tone}"><slot /></globalThis.Tone.Provider></x-box><script>globalThis.Tone ??= pp.createContext("none"); const tone = "warm";</script></div>`,
      "src/components/ToneName.html": `<span class="tone-name">{tone}<script>const tone = pp.context(globalThis.Tone);</script></span>`,
      "src/app/index.html": `<main><x-themed><x-tone-name></x-tone-name></x-themed><script>globalThis.Tone ??= pp.createContext("none");</script></main>`,
    });
    await settle();
    expect(text(".tone-name")).toBe("warm");
  });
});

describe("a provider at the top of a loop row, with the <slot> directly inside it", () => {
  // function Themes({ tones, children }) { return <div>{tones.map((tone) => <Tone.Provider key={tone} value={tone}>{children}</Tone.Provider>)}</div> }
  it("gives each row's copy of the children that row's value", async () => {
    app.mount({
      "src/components/Themes.html": `<div class="themes"><template pp-for="tone in pp.props.tones"><globalThis.Tone.Provider key="{tone}" value="{tone}"><slot /></globalThis.Tone.Provider></template><script>globalThis.Tone ??= pp.createContext("none");</script></div>`,
      "src/components/ToneName.html": `<span class="tone-name">{tone}<script>const tone = pp.context(globalThis.Tone);</script></span>`,
      "src/app/index.html": `<main><x-themes tones="{['a', 'b']}"><x-tone-name></x-tone-name></x-themes><script>globalThis.Tone ??= pp.createContext("none");</script></main>`,
    });
    await settle();
    expect(texts(".tone-name")).toEqual(["a", "b"]);
  });
});

describe("a loop row that is a <slot> and nothing around it", () => {
  // function Details({ children }) { const [open, setOpen] = useState(true); return <div><button />{open && children}</div> }
  it("shows the children under a condition with no element of the component around them", async () => {
    app.mount({
      "src/components/Details.html": `<div class="details"><button class="tog" onclick="setOpen(!open)">t</button><template pp-for="k in (open ? [1] : [])"><slot /></template><script>const [open, setOpen] = pp.state(true);</script></div>`,
      "src/app/index.html": `<main><x-details><b class="kid">kid</b></x-details></main>`,
    });
    await settle();
    expect(text(".kid")).toBe("kid");
    await click(".tog");
    expect($$(".kid")).toHaveLength(0);
    await click(".tog");
    expect(text(".kid")).toBe("kid");
  });
});

describe("a named slot passed on by a component that was given nothing for it", () => {
  // function Mid({ title, children }) { return <Base title={title}>{children}</Base> }   Base: {title && <header>{title}</header>}
  it("is not filled for the inner component, whose pp.props.title is then not true", async () => {
    app.mount({
      "src/components/Base.html": `<section class="base"><template pp-for="k in (pp.props.title ? [1] : [])"><header key="{k}" class="head"><slot name="title" /></header></template><div class="body"><slot /></div></section>`,
      "src/components/Mid.html": `<x-base><slot name="title" slot="title" /><slot /></x-base>`,
      "src/app/index.html": `<main><x-mid>no title</x-mid><x-mid><b slot="title">T</b>titled</x-mid></main>`,
    });
    await settle();
    expect(texts(".base")).toEqual(["no title", "Ttitled"]);
    expect($$(".head")).toHaveLength(1);
  });
});

describe("an SVG component whose element is <g>, written in a loop among children a component is passed", () => {
  // <Card><svg>{rs.map((r) => <Dot key={r} r={r} />)}</svg></Card>
  it("renders each row's shapes inside an <svg> the page passes an HTML component", async () => {
    app.mount({
      "src/components/Card.html": `<section class="card"><slot /></section>`,
      "src/components/Dot.html": `<circle class="dot" r="{pp.props.r}"></circle>`,
      "src/app/index.html": `<main><x-card><svg class="plot"><template pp-for="r in [1, 2]"><x-dot key="{r}" r="{r}"></x-dot></template></svg></x-card></main>`,
    });
    await settle();
    expect($$(".plot .dot").map((dot) => dot.getAttribute("r"))).toEqual(["1", "2"]);
  });

  it("renders each row's shapes among the children of an SVG component", async () => {
    app.mount({
      "src/components/Layer.html": `<g class="layer"><slot /></g>`,
      "src/components/Dot.html": `<circle class="dot" r="2"></circle><title>dot</title>`,
      "src/app/index.html": `<main><svg class="plot"><x-layer><template pp-for="r in [1, 2]"><x-dot key="{r}"></x-dot></template></x-layer></svg></main>`,
    });
    await settle();
    expect($$(".plot .dot")).toHaveLength(2);
  });
});

describe("an SVG component of several roots that takes children", () => {
  // function Group({ name, children }) { return <><title>{name}</title>{children}</> }   <svg><Group name="n"><text>t</text></Group></svg>
  it("stands in the <svg> as SVG's <g>, as one that takes no children does", async () => {
    app.mount({
      "src/components/Group.html": `<title class="group-title">{pp.props.name}</title><slot />`,
      "src/app/index.html": `<main><svg class="plot"><x-group name="n"><text>t</text></x-group></svg></main>`,
    });
    await settle();
    expect($$(".plot *").map((el) => el.localName)).toEqual(["g", "title", "text"]);
  });
});

describe("a layout that is not showing its slot when a navigation comes", () => {
  // Next.js keeps a shared layout mounted whatever it renders: function Layout({ children }) { const [open] = useState(true); return <div>{open && <section>{children}</section>}</div> }
  it("stays mounted with its state, as a shared layout does", async () => {
    app.mount({
      "src/app/layout.html": `<div class="root"><button id="more" onclick="setCount(count + 1)">{count}</button><button id="tog" onclick="setOpen(!open)">{open ? 'open' : 'closed'}</button>
        <template pp-for="k in (open ? [1] : [])"><section key="{k}" class="outlet"><slot /></section></template>
        <script>
          const [open, setOpen] = pp.state(true);
          const [count, setCount] = pp.state(0);
          pp.effect(() => { edgeLog.push("layout in"); return () => edgeLog.push("layout out"); }, []);
        </script>
      </div>`,
      "src/app/index.html": `<main class="page">home</main>`,
      "src/app/b/index.html": `<main class="page">b</main>`,
    });
    await settle();
    await click("#more");
    await click("#tog");
    await app.navigate("/b");
    expect([text("#more"), text("#tog")]).toEqual(["1", "closed"]);
    expect(log()).toEqual(["layout in"]);
    await click("#tog");
    expect(text(".outlet")).toBe("b");
  });
});
