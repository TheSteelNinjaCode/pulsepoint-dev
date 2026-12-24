import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { $, $$, click, createAppHarness, runtimeAttributes, settle, text, texts } from "./fixtures/app-harness.js";

/**
 * A component's element fills itself from its definition. The component that
 * writes the tag writes the tag and the children it passes, and nothing of
 * what the tag's component renders.
 */
const app = createAppHarness();
afterEach(() => app.teardown());

/** Every marker the runtime keeps to itself, as a selector. */
const PRIVATE_MARKERS =
  "[pp-props],[pp-lazy]";

/** Elements under `root` carrying a private marker, template contents included. */
function marked(root: ParentNode): string[] {
  const found = [...root.querySelectorAll(PRIVATE_MARKERS)].map((el) => el.outerHTML.slice(0, 120));
  for (const template of root.querySelectorAll("template")) found.push(...marked(template.content));
  return found;
}

/** Comments under `root` that open or close a fragment boundary. */
function boundaryComments(root: Node): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  while (walker.nextNode()) {
    const data = (walker.currentNode as Comment).data;
    if (data.startsWith("pp:") || data === "/pp") found.push(data);
  }
  return found;
}

const errors = () =>
  app.console.filter((line) => line.includes("[PP-ERROR]") || line.includes("is not defined"));

describe("children passed on", () => {
  it("reach a tag written in the wrapper's own loop, and follow their author's state", async () => {
    app.mount({
      "src/components/Inner.html": `<p class="inner"><slot /></p>`,
      "src/components/Wrap.html": `<!-- import Inner from "@/components/Inner.html" -->
        <div class="w"><template pp-for="k in [1, 2]"><x-inner key="{k}"><slot /></x-inner></template></div>`,
      "src/app/index.html": `<!-- import Wrap from "@/components/Wrap.html" -->
        <main><x-wrap><b>{n}</b></x-wrap><button id="b" onclick="setN(n + 1)">b</button>
        <script>const [n, setN] = pp.state(0);</script></main>`,
    });
    await settle();
    expect(texts(".inner b")).toEqual(["0", "0"]);
    await click("#b");
    expect(texts(".inner b")).toEqual(["1", "1"]);
    expect(errors()).toEqual([]);
  });

  it("stay current in a tag the wrapper mounts later", async () => {
    app.mount({
      "src/components/Inner.html": `<p class="inner"><slot /></p>`,
      "src/components/Wrap.html": `<!-- import Inner from "@/components/Inner.html" -->
        <div class="w"><button class="toggle" onclick="setOpen(!open)">t</button>
          <x-inner pp-if="open"><slot /></x-inner>
          <script>const [open, setOpen] = pp.state(false);</script></div>`,
      "src/app/index.html": `<!-- import Wrap from "@/components/Wrap.html" -->
        <main><x-wrap><b>{n}</b></x-wrap><button id="b" onclick="setN(n + 1)">b</button>
        <script>const [n, setN] = pp.state(0);</script></main>`,
    });
    await settle();
    await click("#b");
    await click("#b");
    await click(".toggle");
    expect(texts(".inner b")).toEqual(["2"]);
    await click("#b");
    expect(texts(".inner b")).toEqual(["3"]);
    await click(".toggle");
    await click("#b");
    await click(".toggle");
    expect(texts(".inner b")).toEqual(["4"]);
    expect(errors()).toEqual([]);
  });

  it("stand among the wrapper's own markup in the tag they go to, row by row", async () => {
    app.mount({
      "src/components/Panel.html": `<section class="panel"><slot /></section>`,
      "src/components/Row.html": `<!-- import Panel from "@/components/Panel.html" -->
        <li class="row"><x-panel><span class="label">{pp.props.label}/{own}</span><slot>none</slot></x-panel>
          <button class="own" onclick="setOwn(own + 1)">o</button>
          <script>const [own, setOwn] = pp.state(0);</script></li>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main>
          <ul><template pp-for="item in items"><x-row key="{item}" label="{item}"><i>{item}:{n}</i></x-row></template></ul>
          <ul><x-row label="bare"></x-row></ul>
          <button id="b" onclick="setN(n + 1)">b</button>
          <button id="more" onclick="setItems(['z', ...items])">more</button>
          <script>const [n, setN] = pp.state(0); const [items, setItems] = pp.state(['a', 'b']);</script>
        </main>`,
    });
    await settle();
    const panels = () => texts(".panel");
    expect(panels()).toEqual(["a/0a:0", "b/0b:0", "bare/0none"]);

    // Their author's state, the wrapper's own state, and a row mounted later.
    await click("#b");
    expect(panels()).toEqual(["a/0a:1", "b/0b:1", "bare/0none"]);
    await click(".own", 1);
    expect(panels()).toEqual(["a/0a:1", "b/1b:1", "bare/0none"]);
    await click("#more");
    await click("#b");
    expect(panels()).toEqual(["z/0z:2", "a/0a:2", "b/1b:2", "bare/0none"]);
    expect(marked(document)).toEqual([]);
    expect(errors()).toEqual([]);
  });

  it("pass through two wrappers, by name, with the innermost fallback when nothing was given", async () => {
    app.mount({
      "src/components/Box.html": `<section class="box"><h2><slot name="title">untitled</slot></h2><slot /></section>`,
      "src/components/Mid.html": `<!-- import Box from "@/components/Box.html" -->
        <x-box><slot name="title" slot="title" /><slot /></x-box>`,
      "src/components/Outer.html": `<!-- import Mid from "@/components/Mid.html" -->
        <x-mid><slot name="title" slot="title" /><slot /></x-mid>`,
      "src/app/index.html": `<!-- import Outer from "@/components/Outer.html" -->
        <main>
          <x-outer><span slot="title">T{n}</span><i>body {n}</i></x-outer>
          <x-outer><i>plain</i></x-outer>
          <button id="b" onclick="setN(n + 1)">b</button>
          <script>const [n, setN] = pp.state(1);</script>
        </main>`,
    });
    await settle();
    expect(texts(".box h2")).toEqual(["T1", "untitled"]);
    expect(texts(".box i")).toEqual(["body 1", "plain"]);
    await click("#b");
    expect(texts(".box h2")).toEqual(["T2", "untitled"]);
    expect(texts(".box i")).toEqual(["body 2", "plain"]);
    expect(errors()).toEqual([]);
  });
});

// items.map(item => <Card>{item.name}{n}</Card>): what a tag passes is the
// same for every row. The element holds its row, and the children read it.
describe("children of a tag written in a loop", () => {
  const CARD = `<section class="card"><slot /></section>`;
  const state = `const [rows, setRows] = pp.state([{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bob' }]);
    const [n, setN] = pp.state(0);
    const [picked, setPicked] = pp.state('none');`;
  const buttons = `<button id="n" onclick="setN(n + 1)">n</button>
    <button id="rename" onclick="setRows(rows.map((row) => ({ ...row, name: row.name + '!' })))">r</button>
    <button id="reverse" onclick="setRows([...rows].reverse())">v</button>
    <output id="picked">{picked}</output>`;

  it("read the row's values and their writer's state, through renames and reorders", async () => {
    app.mount({
      "src/components/Card.html": CARD,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main>${buttons}<template pp-for="(row, i) in rows"><x-card key="{row.id}"><b class="kid">{i}:{row.name}:{n}</b></x-card></template>
        <script>${state}</script></main>`,
    });
    await settle();
    expect(texts(".kid")).toEqual(["0:Ann:0", "1:Bob:0"]);
    const cards = $$(".card");
    await click("#n");
    expect(texts(".kid")).toEqual(["0:Ann:1", "1:Bob:1"]);
    await click("#rename");
    expect(texts(".kid")).toEqual(["0:Ann!:1", "1:Bob!:1"]);
    await click("#reverse");
    expect(texts(".kid")).toEqual(["0:Bob!:1", "1:Ann!:1"]);
    // The same two elements throughout: moved, never rebuilt.
    expect($$(".card")).toEqual([cards[1], cards[0]]);
    expect(errors()).toEqual([]);
  });

  it("run their handlers with the row's values as they are now", async () => {
    app.mount({
      "src/components/Card.html": CARD,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main>${buttons}<template pp-for="(row, i) in rows"><x-card key="{row.id}"><button class="pick" onclick="setPicked(i + row.name + n)">p</button></x-card></template>
        <script>${state}</script></main>`,
    });
    await settle();
    await click("#n");
    await click("#rename");
    await click("#reverse");
    await click(".pick", 0);
    expect(text("#picked")).toBe("0Bob!1");
    await click(".pick", 1);
    expect(text("#picked")).toBe("1Ann!1");
    expect(errors()).toEqual([]);
  });

  it("read both rows of a loop inside a loop, and a tag among them reads its own", async () => {
    app.mount({
      "src/components/Card.html": CARD,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main>${buttons}<template pp-for="row in rows"><x-card key="{row.id}"><template pp-for="tag in ['x', 'y']"><x-card key="{tag}"><i class="leaf">{row.name}-{tag}-{n}</i></x-card></template></x-card></template>
        <script>${state}</script></main>`,
    });
    await settle();
    expect(texts(".leaf")).toEqual(["Ann-x-0", "Ann-y-0", "Bob-x-0", "Bob-y-0"]);
    await click("#n");
    await click("#rename");
    expect(texts(".leaf")).toEqual(["Ann!-x-1", "Ann!-y-1", "Bob!-x-1", "Bob!-y-1"]);
    await click("#reverse");
    expect(texts(".leaf")).toEqual(["Bob!-x-1", "Bob!-y-1", "Ann!-x-1", "Ann!-y-1"]);
    expect(errors()).toEqual([]);
  });

  it("do not hand the loop's names to the component they are passed to", async () => {
    app.mount({
      "src/components/Card.html": `<section class="card"><em class="own">{typeof row}</em><slot /></section>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main>${buttons}<template pp-for="row in rows"><x-card key="{row.id}"><b class="kid">{row.name}</b></x-card></template>
        <script>${state}</script></main>`,
    });
    await settle();
    expect(texts(".kid")).toEqual(["Ann", "Bob"]);
    expect(texts(".own")).toEqual(["undefined", "undefined"]);
  });

  it("reach the component a value chooses", async () => {
    app.mount({
      "src/components/Card.html": CARD,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main>${buttons}<template pp-for="row in rows"><x-dynamic is="{'Card'}"><b class="kid">{row.name}:{n}</b></x-dynamic></template>
        <script>${state}</script></main>`,
    });
    await settle();
    expect(texts(".kid")).toEqual(["Ann:0", "Bob:0"]);
    await click("#n");
    await click("#rename");
    expect(texts(".kid")).toEqual(["Ann!:1", "Bob!:1"]);
    expect(errors()).toEqual([]);
  });

  it("reach a table row's cells, and a tag inside the row they are passed on to", async () => {
    app.mount({
      "src/components/Card.html": CARD,
      "src/components/Row.html": `<!-- import Card from "@/components/Card.html" -->
        <tr class="row"><td class="cell">{pp.props.label}</td><td><x-card><slot /></x-card></td></tr>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main>${buttons}<table><tbody><template pp-for="row in rows"><x-row key="{row.id}" label="{row.id}"><b class="kid">{row.name}:{n}</b></x-row></template></tbody></table>
        <script>${state}</script></main>`,
    });
    await settle();
    expect(texts(".cell")).toEqual(["a", "b"]);
    expect(texts(".kid")).toEqual(["Ann:0", "Bob:0"]);
    await click("#n");
    expect(texts(".kid")).toEqual(["Ann:1", "Bob:1"]);
    await click("#rename");
    expect(texts(".kid")).toEqual(["Ann!:1", "Bob!:1"]);
    await click("#reverse");
    expect(texts(".kid")).toEqual(["Bob!:1", "Ann!:1"]);
    expect(errors()).toEqual([]);
  });

  it("take a render prop's values beside the row's", async () => {
    app.mount({
      "src/components/List.html": `<ul class="list"><template pp-for="entry in pp.props.entries"><li class="entry"><slot entry="{entry}"></slot></li></template></ul>`,
      "src/app/index.html": `<!-- import List from "@/components/List.html" -->
        <main>${buttons}<template pp-for="row in rows"><x-list key="{row.id}" entries="{[1, 2]}"><template let="entry"><b class="kid">{row.name}{entry}:{n}</b></template></x-list></template>
        <script>${state}</script></main>`,
    });
    await settle();
    expect(texts(".kid")).toEqual(["Ann1:0", "Ann2:0", "Bob1:0", "Bob2:0"]);
    await click("#n");
    await click("#rename");
    expect(texts(".kid")).toEqual(["Ann!1:1", "Ann!2:1", "Bob!1:1", "Bob!2:1"]);
    expect(errors()).toEqual([]);
  });
});

describe("props of a tag written in a loop", () => {
  it("keep their type and stay text, at mount and when the row changes in place", async () => {
    (globalThis as any).__ppRowPropRan = 0;
    app.mount({
      "src/components/Row.html": `<li class="row">{typeof pp.props.count}:{pp.props.count}|{typeof pp.props.on}:{String(pp.props.on)}|{typeof pp.props.gone}|{pp.props.note}</li>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><ul><template pp-for="row in rows">
          <x-row key="{row.id}" count="{row.count}" on="{row.on}" gone="{row.gone}" note="{row.note}"></x-row>
        </template></ul>
        <button id="b" onclick="setRows(rows.map((row) => row.id === 1 ? { ...row, count: 9, on: true, gone: undefined } : row))">b</button>
        <script>
          const note = "{globalThis.__ppRowPropRan = 1}";
          const [rows, setRows] = pp.state([1, 2, 3].map((id) => ({ id, count: id, on: false, gone: null, note })));
        </script></main>`,
    });
    await settle();
    const note = "{globalThis.__ppRowPropRan = 1}";
    expect(texts(".row")).toEqual([
      `number:1|boolean:false|object|${note}`,
      `number:2|boolean:false|object|${note}`,
      `number:3|boolean:false|object|${note}`,
    ]);
    const before = $$(".row");
    await click("#b");
    expect(texts(".row")).toEqual([
      `number:9|boolean:true|undefined|${note}`,
      `number:2|boolean:false|object|${note}`,
      `number:3|boolean:false|object|${note}`,
    ]);
    $$(".row").forEach((row, i) => expect(row).toBe(before[i]));
    expect((globalThis as any).__ppRowPropRan).toBe(0);
    expect(errors()).toEqual([]);
  });
});

describe("a component's element", () => {
  const components = {
    "src/components/Badge.html": `<em class="badge">{pp.props.text}</em>`,
    "src/components/Card.html": `<!-- import Badge from "@/components/Badge.html" -->
      <article class="card"><header><slot name="title" /></header>
        <x-badge text="{'#' + count}"></x-badge>
        <button class="inc" onclick="setCount(count + 1)">+</button>
        <div class="body"><slot /></div>
        <script>const [count, setCount] = pp.state(0);</script></article>`,
    "src/components/Row.html": `<tr class="row"><td>{pp.props.name}</td><td><slot /></td></tr>`,
    "src/components/Pair.html": `<dt>{pp.props.term}</dt><dd><slot /></dd>`,
  };
  const imports = `<!-- import Card from "@/components/Card.html" -->
    <!-- import Row from "@/components/Row.html" -->
    <!-- import Pair from "@/components/Pair.html" -->`;

  it("carries none of the runtime's markers, in the page or in any template it holds", async () => {
    app.mount({
      ...components,
      "src/app/index.html": `${imports}
        <main>
          <x-card><b slot="title">Title {n}</b><p class="given">given {n}</p></x-card>
          <ul><template pp-for="item in items"><li key="{item}"><x-card><i>{item}:{n}</i></x-card></li></template></ul>
          <table><tbody><template pp-for="item in items"><x-row key="{item}" name="{item}"><u>{n}</u></x-row></template></tbody></table>
          <dl><x-pair term="one"><s>{n}</s></x-pair></dl>
          <x-dynamic is="{n % 2 ? 'Card' : 'Pair'}" term="dyn"><q>{n}</q></x-dynamic>
          <button id="b" onclick="setN(n + 1)">b</button>
          <button id="more" onclick="setItems([...items, 'c'])">more</button>
          <script>const [n, setN] = pp.state(1); const [items, setItems] = pp.state(['a', 'b']);</script>
        </main>`,
    });
    await settle();
    expect(texts(".given")).toEqual(["given 1"]);
    expect(texts("tbody u")).toEqual(["1", "1"]);
    expect(marked(document)).toEqual([]);
    expect(boundaryComments(document)).toEqual([]);

    await click(".inc");
    await click("#b");
    await click("#more");
    expect(texts(".given")).toEqual(["given 2"]);
    expect(texts("li i")).toEqual(["a:2", "b:2", "c:2"]);
    expect(texts("tbody u")).toEqual(["2", "2", "2"]);
    expect(text("dl s")).toBe("2");
    expect(text("x-card .badge")).toBe("#1");
    expect(marked(document)).toEqual([]);
    expect(boundaryComments(document)).toEqual([]);
    expect(errors()).toEqual([]);
  });

  it("is the browser's: one class per tag, upgraded where the parser or a script creates it", async () => {
    app.mount({
      ...components,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><x-card><p class="given">first</p></x-card><div id="late"></div></main>`,
    });
    await settle();
    const ctor = customElements.get("x-card")!;
    expect(ctor).toBeDefined();
    expect($("x-card")).toBeInstanceOf(ctor);
    // Its element holds what its definition renders; the tag's author wrote none of it.
    expect($$("x-card > article.card")).toHaveLength(1);
    expect($("x-card x-badge")).toBeInstanceOf(customElements.get("x-badge")!);

    const late = document.createElement("x-card");
    $("#late")!.append(late);
    await settle();
    expect(late).toBeInstanceOf(ctor);
    expect(late.querySelector(".badge")?.textContent).toBe("#0");
    expect(marked(document)).toEqual([]);
  });
});

describe("the check every app test ends with", () => {
  it("finds what a renderer wrote for itself, and leaves what an author writes", () => {
    const holder = document.createElement("div");
    holder.innerHTML =
      `<li key="1" class="row" data-id="1"></li><x-rows style="display: contents"></x-rows>` +
      `<p style="display: contents" title="pp-x"></p><template><b pp-anything="page"></b></template>`;
    expect(runtimeAttributes(holder).map((line) => line.split(" on ")[0])).toEqual(["key", "style", "pp-anything"]);
  });
});

describe("the runtime's source", () => {
  const dir = path.resolve("ts");
  const sources = readdirSync(dir)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => [name, readFileSync(path.join(dir, name), "utf8")] as const);
  const count = (marker: string) =>
    sources.reduce((total, [, source]) => total + source.split(marker).length - 1, 0);

  it("has no deferred-fill marker: an element fills from its definition, always", () => {
    for (const [name, source] of sources) {
      expect(source.includes("pp-lazy"), name).toBe(false);
      expect(/\blazy(Slots|Children|Dynamics)\b/.test(source), name).toBe(false);
    }
  });

  it("has no served-markup path: a component renders the body its element was written with", () => {
    for (const [name, source] of sources) {
      expect(source.includes("pp-static"), name).toBe(false);
      expect(/\b(reuseStaticInitialMarkup|adoptFirstRender|servedStatic)\b/.test(source), name).toBe(false);
    }
  });

  it("has no component whose markup another one compiles", () => {
    for (const [name, source] of sources) {
      // No script was ever what made a component's markup its own, so none
      // is written to say so.
      expect(source.includes("<script></script>"), name).toBe(false);
      expect(
        /\b(parentCompiledOurContent|contentCompiledByParent|ownsBoundaryContent|ownerCompilesBoundaryContent|neutralizeScriptlessTemplate|claimScriptlessMarkup)\b/.test(source),
        name,
      ).toBe(false);
    }
  });

  it("writes no component where its tag was: a row, a cell or an option fills from its definition too", () => {
    for (const [name, source] of sources) {
      expect(/\b(mountRoot|placeChildren|rowHolders|holdsRowForChildren|MAX_DEPTH)\b/.test(source), name).toBe(false);
      // No wrapper is written around a component that renders another one,
      // and no ref is told to pass through it.
      expect(source.includes("pp-ref-forward"), name).toBe(false);
      // A fragment is one comment where its element will stand: nothing is
      // written between a pair of them.
      expect(source.includes("/pp-->"), name).toBe(false);
      expect(/\bRANGE_(OPEN_PREFIX|CLOSE)\b/.test(source), name).toBe(false);
      // An element that could not be filled is left empty, not given a script.
      expect(source.includes('createElement("script")'), name).toBe(false);
    }
  });

  it("names no element of its own: a component stands in the tag its author wrote", () => {
    for (const [name, source] of sources) expect(source.includes("pp-fragment"), name).toBe(false);
  });

  // What the runtime still writes between its own stages. Each number is a
  // ceiling: it goes down as a marker is replaced by a reference, never up.
  it.each([
    ["pp-component", 0],
    ["pp-owner", 0],
    ["pp-props-owner", 0],
    ["pp-event-owner", 0],
    ["pp-ref-owner", 0],
    ["pp-prop-", 0],
    ["pp-spread", 0],
    ["pp-bind", 0],
    // Gone with the string pipeline: no stage writes them.
    ["pp-literal-", 0],
    ["pp-keep", 0],
    ["pp-loop:", 0],
    ["/pp-loop", 0],
    ["data-pp-ref", 0],
    ["data-pp-input-value", 0],
    ["data-pp-select-value", 0],
    ["data-pp-checked-value", 0],
    ["data-pp-default-", 0],
    // The node path's own, each named once where it is defined, and taken
    // off before anything is shown.
    ["pp-props", 1],
    // The mark is set on the element (`ts/TagMarks.ts`) by the stage that
    // makes it: no stage reads or writes it as an attribute, and the builder
    // takes none from markup.
    ["getAttribute(TAG_RECORD", 0],
    ["hasAttribute(TAG_RECORD", 0],
    ["removeAttribute(TAG_RECORD", 0],
    ["setAttribute(TAG_RECORD", 0],
    ["[${TAG_RECORD}", 0],
    ["pp-loop-scope", 0],
    ["__pp_row", 0],
    ["__pp_let", 0],
    ["pp-children:", 0],
    ["recordWriters", 0],
    ["pp-place", 0],
    ["isPlaceData", 0],
    ["pp-carrier", 0],
    ["<!--pp:", 0],
    ["materializeHosts", 0],
    // A provider is an element as written, read by the walk (`ts/TemplateCompiler.ts`).
    ["pp-context-provider", 0],
    ["data-pp-context-", 0],
    ["transformContextProviderTags", 0],
    ["takeProvidersApart", 0],
    // No stage hands a tree on as text: `markupOf` (a test fixture) is what a test reads one as.
    ["markupOf(", 0],
    // A definition is resolved on its tree: no stage rewrites its markup.
    ["PARSER_BOUND_ROOT ", 0],
    ["foreignElementAttrs", 0],
    ["initialChildrenHtml", 0],
    ["WRITTEN_PROVIDER", 0],
    // The tag prefix is one constant (`COMPONENT_TAG_PREFIX` in `ts/constants.ts`).
    ['"x-"', 1],
    ["/^x-/", 0],
    // What the renderer keeps about an element is private (`stateOf` in
    // `ts/ComponentBoundary.ts`), never a property of the element.
    ["as any).__pp", 0],
    ["__pp_bound_", 0],
    ["__pp_event_owner_", 0],
    ["__pp_handler_", 0],
    ["__ppBaseComponentId", 0],
    ["__ppRawBindings", 0],
    ["__ppBoundValues", 0],
  ])("does not grow its use of %s", (marker, ceiling) => {
    expect(count(marker)).toBeLessThanOrEqual(ceiling);
  });
});
