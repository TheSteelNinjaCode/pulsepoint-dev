import { afterEach, describe, expect, it, vi } from "vitest";

import { Component } from "../Component.js";
import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// Corners of three things: loop rows that carry a handler or a captured prop
// (the row is named by its key, so it survives a reorder), components that
// mount by writing values into the markup they were served with, and rows
// whose components are passed children.

const app = createAppHarness();

afterEach(() => {
  app.teardown();
  delete (globalThis as any).__log;
});

const expectQuietConsole = () => expect(app.console).toEqual([]);

/** The components that could not be rendered: none may be, as nodes write every row. */
function recordLoopEmissions(): string[] {
  return app.stringRendered;
}

/** The ids of the components whose render went through the parse + morph. */
function recordMorphedComponents(): string[] {
  const morphed: string[] = [];
  const proto = Component.prototype as unknown as { reportUnrendered: (html: string) => boolean };
  const reportUnrendered = proto.reportUnrendered;
  vi.spyOn(proto, "reportUnrendered").mockImplementation(function (this: { id: string }, html: string) {
    morphed.push(this.id);
    return reportUnrendered.call(this, html);
  });
  return morphed;
}

const pickAll = async (selector = ".pick") => {
  const seen: string[] = [];
  for (let i = 0; i < $$(selector).length; i++) {
    await click(selector, i);
    seen.push(text("#picked"));
  }
  return seen;
};

describe("rows with a handler, keyed in awkward ways", () => {
  const page = (items: string, key: string, extra = "") => `<main><output id="picked">{picked}</output>
    <button id="tick" onclick="setTick(tick + 1)">{tick}</button>
    <button id="reverse" onclick="setItems([...items].reverse())">r</button>
    <button id="drop" onclick="setItems(items.slice(1))">d</button>
    <button id="clear" onclick="setItems([])">c</button>
    <button id="restore" onclick="setItems(initial)">s</button>
    ${extra}
    <ul><template pp-for="item in items">
      <li class="row" key="${key}"><button class="pick" onclick="setPicked(item.name + '@' + tick)">{item.name}</button></li>
    </template></ul>
    <script>
      const initial = ${items};
      const [items, setItems] = pp.state(initial);
      const [picked, setPicked] = pp.state('none');
      const [tick, setTick] = pp.state(0);
    </script></main>`;

  it.each([
    ["spaces and punctuation", `[{ id: 'a b', name: 'one' }, { id: 'c,d', name: 'two' }, { id: "e'f", name: 'three' }, { id: 'g}h{', name: 'four' }]`],
    ["non-ASCII text", `[{ id: 'ключ', name: 'one' }, { id: '鍵', name: 'two' }, { id: 'clé', name: 'three' }]`],
    ["keys that are prefixes of each other", `[{ id: '1', name: 'one' }, { id: '11', name: 'two' }, { id: '1_1', name: 'three' }, { id: '1_', name: 'four' }, { id: '0k1', name: 'five' }]`],
    ["a number and its string", `[{ id: 1, name: 'one' }, { id: '1', name: 'two' }, { id: 2, name: 'three' }]`],
    ["empty and missing keys", `[{ id: '', name: 'one' }, { name: 'two' }, { id: null, name: 'three' }, { id: 'x', name: 'four' }]`],
  ])("runs each row's own handler with keys that are %s", async (_label, items) => {
    app.mount({ "src/app/index.html": page(items, "{item.id}") });
    const names = texts(".pick");
    expect(await pickAll()).toEqual(names.map((name) => name + "@0"));

    await click("#tick");
    await click("#reverse");
    expect(await pickAll()).toEqual([...names].reverse().map((name) => name + "@1"));

    await click("#drop");
    await click("#tick");
    expect(await pickAll()).toEqual([...names].reverse().slice(1).map((name) => name + "@2"));
  });

  it("keeps handlers right when a list empties and the same keys come back", async () => {
    app.mount({ "src/app/index.html": page(`[{ id: 'a', name: 'one' }, { id: 'b', name: 'two' }, { id: 'c', name: 'three' }]`, "{item.id}") });
    await click("#reverse");
    await click("#clear");
    expect($$(".row")).toHaveLength(0);
    await click("#tick");
    await click("#restore");
    expect(await pickAll()).toEqual(["one@1", "two@1", "three@1"]);
    expectQuietConsole();
  });

  it("keeps two loops with the same keys apart", async () => {
    app.mount({
      "src/app/index.html": `<main><output id="picked">{picked}</output>
        <button id="reverse" onclick="setLeft([...left].reverse())">r</button>
        <ul id="left"><template pp-for="item in left">
          <li key="{item}"><button class="pick" onclick="setPicked('left ' + item)">{item}</button></li>
        </template></ul>
        <ul id="right"><template pp-for="item in right">
          <li key="{item}"><button class="pick" onclick="setPicked('right ' + item)">{item}</button></li>
        </template></ul>
        <script>
          const [left, setLeft] = pp.state(['a', 'b', 'c']);
          const right = ['a', 'b', 'c'];
          const [picked, setPicked] = pp.state('none');
        </script></main>`,
    });
    await click("#reverse");
    expect(await pickAll()).toEqual(["left c", "left b", "left a", "right a", "right b", "right c"]);
    expectQuietConsole();
  });

  it("follows a nested loop whose length changes inside a reused outer row", async () => {
    // Each outer row holds a varying number of handlers; adding one to a row
    // changes that row's markup and must not disturb its neighbours.
    app.mount({
      "src/app/index.html": `<main><output id="picked">{picked}</output>
        <button id="grow" onclick="setGroups(groups.map((g) => g.id === 'b' ? { ...g, tags: [...g.tags, 'new'] } : g))">g</button>
        <button id="reverse" onclick="setGroups([...groups].reverse())">r</button>
        <ul><template pp-for="group in groups">
          <li class="row" key="{group.id}"><b>{group.id}</b>
            <template pp-for="tag in group.tags">
              <button class="pick" onclick="setPicked(group.id + '/' + tag)">{tag}</button>
            </template>
          </li>
        </template></ul>
        <script>
          const [groups, setGroups] = pp.state([
            { id: 'a', tags: ['x', 'y'] }, { id: 'b', tags: ['x'] }, { id: 'c', tags: ['x', 'y', 'z'] },
          ]);
          const [picked, setPicked] = pp.state('none');
        </script></main>`,
    });
    const rows = $$(".row");
    await click("#grow");
    expect($$(".row")).toEqual(rows);
    expect(await pickAll()).toEqual(["a/x", "a/y", "b/x", "b/new", "c/x", "c/y", "c/z"]);
    await click("#reverse");
    await click("#grow");
    expect(await pickAll()).toEqual(["c/x", "c/y", "c/z", "b/x", "b/new", "b/new", "a/x", "a/y"]);
    expectQuietConsole();
  });

  it("recovers after a row's expression throws during a render", async () => {
    app.mount({
      "src/app/index.html": `<main><output id="picked">{picked}</output>
        <button id="break" onclick="setBroken(true)">b</button>
        <button id="mend" onclick="setBroken(false)">m</button>
        <ul><template pp-for="item in items">
          <li class="row" key="{item}"><button class="pick" onclick="setPicked(item + ':' + String(broken))">{broken && item === 'b' ? item.missing.deep : item}</button></li>
        </template></ul>
        <script>
          const items = ['a', 'b', 'c'];
          const [broken, setBroken] = pp.state(false);
          const [picked, setPicked] = pp.state('none');
        </script></main>`,
    });
    await click("#break");
    await click("#mend");
    expect(texts(".pick")).toEqual(["a", "b", "c"]);
    expect(await pickAll()).toEqual(["a:false", "b:false", "c:false"]);
  });
});

describe("props captured for a component in a loop", () => {
  const page = (use: string, script = "") => `<!-- import Cell from "@/components/Cell.html" -->
    <main><output id="picked">{picked}</output>
    <button id="tick" onclick="setTick(tick + 1)">{tick}</button>
    <button id="toggle" onclick="setOn(!on)">t</button>
    <button id="reverse" onclick="setItems([...items].reverse())">r</button>
    <ul><template pp-for="item in items">${use}</template></ul>
    <script>
      const [items, setItems] = pp.state(['a', 'b', 'c']);
      const [picked, setPicked] = pp.state('none');
      const [tick, setTick] = pp.state(0);
      const [on, setOn] = pp.state(true);
      ${script}
    </script></main>`;

  it("re-renders a row when a function prop that is not a callback changes", async () => {
    // items.map(i => <Cell key={i} format={v => v + tick} />): the child calls
    // it while rendering, so a new closure has to reach it.
    app.mount({
      "src/components/Cell.html": `<li class="cell">{pp.props.format(pp.props.value)}</li>`,
      "src/app/index.html": page(`<x-cell key="{item}" value="{item}" format="{(v) => v.toUpperCase() + tick}"></x-cell>`),
    });
    expect(texts(".cell")).toEqual(["A0", "B0", "C0"]);
    await click("#tick");
    expect(texts(".cell")).toEqual(["A1", "B1", "C1"]);
    await click("#reverse");
    await click("#tick");
    expect(texts(".cell")).toEqual(["C2", "B2", "A2"]);
    expectQuietConsole();
  });

  it("passes arguments, the return value and `this` through a callback prop", async () => {
    app.mount({
      "src/components/Cell.html": `<li><button type="button" class="pick" onclick="setGot(String(pp.props.onAsk.call({ tag: 'T' }, pp.props.value, 2)))">{got}</button>
        <script>const [got, setGot] = pp.state('-');</script></li>`,
      "src/app/index.html": page(
        `<x-cell key="{item}" value="{item}" on-ask="{ask}"></x-cell>`,
        `function ask(value, times) { return value.repeat(times) + (this && this.tag ? this.tag : '') + tick; }`,
      ),
    });
    await click("#tick");
    await click(".pick", 1);
    expect(texts(".pick")).toEqual(["-", "bbT1", "-"]);
    expectQuietConsole();
  });

  it("follows a callback prop that comes and goes", async () => {
    // onPick={on ? pick : undefined}
    app.mount({
      "src/components/Cell.html": `<li><button type="button" class="pick" onclick="pp.props.onPick ? pp.props.onPick(pp.props.value) : globalThis.__log.push('no handler ' + pp.props.value)">{typeof pp.props.onPick}</button></li>`,
      "src/app/index.html": page(`<x-cell key="{item}" value="{item}" on-pick="{on ? ((v) => setPicked(v + tick)) : undefined}"></x-cell>`),
    });
    (globalThis as any).__log = [];
    expect(texts(".pick")).toEqual(["function", "function", "function"]);
    await click(".pick", 0);
    expect(text("#picked")).toBe("a0");

    await click("#toggle");
    expect(texts(".pick")).toEqual(["undefined", "undefined", "undefined"]);
    await click(".pick", 1);
    expect((globalThis as any).__log).toEqual(["no handler b"]);

    await click("#tick");
    await click("#toggle");
    expect(texts(".pick")).toEqual(["function", "function", "function"]);
    await click(".pick", 2);
    expect(text("#picked")).toBe("c1");
    expectQuietConsole();
  });

  it("calls the latest closure from a callback the row kept hold of", async () => {
    // The child stashes the prop at mount, like a subscription set up in an
    // effect with no dependencies would.
    app.mount({
      "src/components/Cell.html": `<li><button type="button" class="pick" onclick="saved.current(pp.props.value)">p</button>
        <script>const saved = pp.ref(pp.props.onPick);</script></li>`,
      "src/app/index.html": page(`<x-cell key="{item}" value="{item}" on-pick="{(v) => setPicked(v + tick)}"></x-cell>`),
    });
    await click("#tick");
    await click("#tick");
    await click("#reverse");
    await click(".pick", 0);
    expect(text("#picked")).toBe("c2");
    expectQuietConsole();
  });

  it("follows array and object props by identity", async () => {
    app.mount({
      "src/components/Cell.html": `<li class="cell">{pp.props.tags.join('+')}|{pp.props.meta.n}</li>`,
      "src/app/index.html": page(
        `<x-cell key="{item}" tags="{tagsFor(item)}" meta="{meta}"></x-cell>`,
        `const meta = pp.memo(() => ({ n: tick }), [tick]);
         const tagSets = pp.memo(() => ({ a: ['a1'], b: ['b1', 'b2'], c: [] }), []);
         const tagsFor = (item) => tagSets[item];`,
      ),
    });
    expect(texts(".cell")).toEqual(["a1|0", "b1+b2|0", "|0"]);
    await click("#tick");
    expect(texts(".cell")).toEqual(["a1|1", "b1+b2|1", "|1"]);
    await click("#reverse");
    expect(texts(".cell")).toEqual(["|1", "b1+b2|1", "a1|1"]);
    expectQuietConsole();
  });
});

describe("components that mount by writing into their served markup", () => {
  const host = (use: string, script = "") => `<!-- import Box from "@/components/Box.html" -->
    <main><button id="tick" onclick="setTick(tick + 1)">{tick}</button>
    <button id="swap" onclick="setWhich(which === 'a' ? 'b' : 'a')">s</button>
    ${use}
    <script>
      const [tick, setTick] = pp.state(0);
      const [which, setWhich] = pp.state('a');
      ${script}
    </script></main>`;

  it("binds several handlers on one element, and handlers that read the event", async () => {
    app.mount({
      "src/components/Box.html": `<div class="box"><b class="n">{n}</b><i class="last">{last}</i>
        <button type="button" class="hit" onclick="setLast(event.type + ':' + event.currentTarget.className); setN(n + 1)" onmouseenter="setLast('enter')">h</button>
        <script>const [n, setN] = pp.state(0); const [last, setLast] = pp.state('-');</script></div>`,
      "src/app/index.html": host(`<x-box></x-box>`),
    });
    $(".hit").dispatchEvent(new MouseEvent("mouseenter"));
    await settle();
    expect(text(".last")).toBe("enter");
    await click(".hit");
    expect(text(".last")).toBe("click:hit");
    expect(text(".n")).toBe("1");
    expectQuietConsole();
  });

  it("runs a handler once per click after a render fell back to the morph and came back", async () => {
    // An object where text belongs takes the render off the direct-write path
    // for as long as it is there; the handlers bound at mount must stay
    // single through that round trip.
    app.mount({
      "src/components/Box.html": `<div class="box"><b class="n">{n}</b><i class="shown">{shown}</i>
        <button type="button" class="hit" onclick="setN(n + 1)">h</button>
        <button type="button" class="odd" onclick="setMode(mode === 'text' ? 'list' : 'text')">o</button>
        <script>
          const [n, setN] = pp.state(0);
          const [mode, setMode] = pp.state('text');
          const shown = mode === 'text' ? 'plain' : ['x', 'y'];
        </script></div>`,
      "src/app/index.html": host(`<x-box></x-box>`),
    });
    const hit = $(".hit");
    await click(".hit");
    await click(".odd");
    expect(text(".shown")).toBe("xy");
    await click(".hit");
    await click(".odd");
    expect(text(".shown")).toBe("plain");
    await click(".hit");
    expect(text(".n")).toBe("3");
    expect($(".hit")).toBe(hit);
    expectQuietConsole();
  });

  it("toggles a boolean attribute on an element that also has a handler", async () => {
    app.mount({
      "src/components/Box.html": `<div class="box"><button type="button" class="hit" disabled="{busy}" onclick="setBusy(true)">{busy ? 'busy' : 'go'}</button>
        <button type="button" class="free" onclick="setBusy(false)">f</button>
        <script>const [busy, setBusy] = pp.state(false);</script></div>`,
      "src/app/index.html": host(`<x-box></x-box>`),
    });
    const morphed = recordMorphedComponents();
    await click(".hit");
    expect($<HTMLButtonElement>(".hit").disabled).toBe(true);
    expect(text(".hit")).toBe("busy");
    await click(".free");
    expect($<HTMLButtonElement>(".hit").disabled).toBe(false);
    expect(morphed.filter((id) => id.startsWith("box_"))).toEqual([]);
    expectQuietConsole();
  });

  it("binds a handler on the component's own root together with the ones in its body", async () => {
    app.mount({
      "src/components/Box.html": `<div class="box" onclick="setRoot(root + 1)"><b class="root">{root}</b><b class="n">{n}</b>
        <button type="button" class="hit" onclick="event.stopPropagation(); setN(n + 1)">h</button>
        <script>const [root, setRoot] = pp.state(0); const [n, setN] = pp.state(0);</script></div>`,
      "src/app/index.html": host(`<x-box></x-box>`),
    });
    await click(".hit");
    await click(".root");
    await click(".root");
    expect(text(".n")).toBe("1");
    expect(text(".root")).toBe("2");
    expectQuietConsole();
  });

  it("binds the handlers of a component remounted under a new key", async () => {
    app.mount({
      "src/components/Box.html": `<div class="box"><b class="n">{pp.props.name}{n}</b>
        <button type="button" class="hit" onclick="setN(n + 1)">h</button>
        <script>
          const [n, setN] = pp.state(0);
          pp.effect(() => () => { (globalThis.__log ??= []).push('unmount ' + pp.props.name); }, []);
        </script></div>`,
      "src/app/index.html": host(`<x-box key="{which}" name="{which}"></x-box>`),
    });
    await click(".hit");
    expect(text(".n")).toBe("a1");
    await click("#swap");
    await settle();
    expect(text(".n")).toBe("b0");
    await click(".hit");
    await click(".hit");
    expect(text(".n")).toBe("b2");
    expect((globalThis as any).__log).toEqual(["unmount a"]);
    expectQuietConsole();
  });

  it("renders text beside its elements, and markup the direct write cannot express", async () => {
    // Static text between elements is fine; a binding beside elements, a
    // comment or an entity keeps the ordinary render. All must look the same.
    app.mount({
      "src/components/Box.html": `<div class="box">plain <b class="n">{n}</b> and <i class="m">{n * 2}</i> end
        <button type="button" class="hit" onclick="setN(n + 1)">h</button>
        <script>const [n, setN] = pp.state(1);</script></div>`,
      "src/components/Mixed.html": `<div class="mixed">{n} beside <b>{n}</b><!-- note --> &lt;tag&gt; &#123;x&#125;
        <button type="button" class="mhit" onclick="setN(n + 1)">h</button>
        <script>const [n, setN] = pp.state(1);</script></div>`,
      "src/app/index.html": host(`<x-box></x-box><x-mixed></x-mixed>`).replace(
        `<!-- import Box from "@/components/Box.html" -->`,
        `<!-- import Box from "@/components/Box.html" --><!-- import Mixed from "@/components/Mixed.html" -->`,
      ),
    });
    await click(".hit");
    await click(".mhit");
    expect(text(".box")).toBe("plain 2 and 4 end h");
    expect(text(".mixed")).toBe("2 beside 2 <tag> {x} h");
    expectQuietConsole();
  });
});

describe("rows whose components are passed children", () => {
  const PANEL = `<section class="panel"><div class="body"><slot /></div></section>`;
  const page = (row: string, script = "") => `<!-- import Panel from "@/components/Panel.html" -->
    <main><button id="inc" onclick="setCount(count + 1)">{count}</button>
    <button id="other" onclick="setOther(other + 1)">{other}</button>
    <button id="reverse" onclick="setItems([...items].reverse())">r</button>
    <output id="picked">{picked}</output>
    <div><template pp-for="item in items">${row}</template></div>
    <script>
      const [items, setItems] = pp.state(['a', 'b', 'c']);
      const [count, setCount] = pp.state(0);
      const [other, setOther] = pp.state(0);
      const [picked, setPicked] = pp.state('none');
      ${script}
    </script></main>`;

  it("reuses rows whose children are only text", async () => {
    app.mount({ "src/components/Panel.html": PANEL, "src/app/index.html": page(`<x-panel key="{item}">{item}-{count}</x-panel>`) });
    await click("#other");
    const emissions = recordLoopEmissions();
    await click("#other");
    expect(emissions).toEqual([]);
    await click("#inc");
    await click("#reverse");
    expect(texts(".body")).toEqual(["c-1", "b-1", "a-1"]);
    expectQuietConsole();
  });

  it("keeps two components with children in one row apart", async () => {
    app.mount({
      "src/components/Panel.html": PANEL,
      "src/app/index.html": page(`<article class="row" key="{item}">
        <x-panel><em class="first">{item}{count}</em></x-panel>
        <x-panel><em class="second">{item.toUpperCase()}{other}</em></x-panel>
      </article>`),
    });
    await click("#inc");
    await click("#other");
    await click("#other");
    await click("#reverse");
    expect(texts(".first")).toEqual(["c1", "b1", "a1"]);
    expect(texts(".second")).toEqual(["C2", "B2", "A2"]);
    expectQuietConsole();
  });

  it("renders a loop written in the children, per row", async () => {
    // Children holding a loop of their own are not reused; they must still
    // follow both the row's item and the parent's state.
    app.mount({
      "src/components/Panel.html": PANEL,
      "src/app/index.html": page(
        `<x-panel key="{item}"><template pp-for="n in marks"><i class="mark">{item}{n}</i></template></x-panel>`,
        `const marks = pp.memo(() => Array.from({ length: count + 1 }, (_, i) => i), [count]);`,
      ),
    });
    expect(texts(".mark")).toEqual(["a0", "b0", "c0"]);
    await click("#inc");
    expect(texts(".mark")).toEqual(["a0", "a1", "b0", "b1", "c0", "c1"]);
    await click("#reverse");
    expect(texts(".mark")).toEqual(["c0", "c1", "b0", "b1", "a0", "a1"]);
    expectQuietConsole();
  });

  it("runs a handler in the children after the rows were reused and moved", async () => {
    app.mount({
      "src/components/Panel.html": PANEL,
      "src/app/index.html": page(`<x-panel key="{item}"><button class="pick" onclick="setPicked(item + count + other)">{item}</button></x-panel>`),
    });
    await click("#other");
    await click("#other");
    await click("#reverse");
    await click("#inc");
    expect(await pickAll()).toEqual(["c12", "b12", "a12"]);
    expectQuietConsole();
  });
});

describe("a component with a bound key outside a loop", () => {
  // <Form key={userId} />: the same key keeps the component, a new key
  // replaces it. The parent emits the key as written, so the morph has to
  // compare its value, not its text.
  const BOX = `<div class="box"><b class="n">{pp.props.name}{n}</b>
    <button type="button" class="hit" onclick="setN(n + 1)">h</button>
    <script>
      const [n, setN] = pp.state(0);
      pp.effect(() => {
        (globalThis.__log ??= []).push('mount ' + pp.props.name);
        return () => globalThis.__log.push('unmount ' + pp.props.name);
      }, []);
    </script></div>`;
  const page = (markup: string) => `<!-- import Box from "@/components/Box.html" -->
    <main><button id="tick" onclick="setTick(tick + 1)">{tick}</button>
    <button id="swap" onclick="setWhich(which === 'a' ? 'b' : 'a')">s</button>
    <button id="unset" onclick="setWhich(null)">u</button>
    ${markup}
    <script>
      const [which, setWhich] = pp.state('a');
      const [tick, setTick] = pp.state(0);
      const other = which === 'a' ? 'b' : 'a';
    </script></main>`;
  const mount = (markup: string) => app.mount({ "src/components/Box.html": BOX, "src/app/index.html": page(markup) });

  const SHAPES: Array<[string, string]> = [
    ["beside markup that changes", `<section><p>before {tick}</p><x-box key="{which}" name="{which}"></x-box><p>after</p></section>`],
    ["on its own", `<x-box key="{which}" name="{which}"></x-box>`],
  ];

  it.each(SHAPES)("keeps the component and its state while the key holds, %s", async (_label, markup) => {
    mount(markup);
    await settle();
    const box = $(".box");
    await click(".hit");
    await click(".hit");
    await click("#tick");
    await click("#tick");
    expect($(".box")).toBe(box);
    expect(text(".n")).toBe("a2");
    await click(".hit");
    expect(text(".n")).toBe("a3");
    expect((globalThis as any).__log).toEqual(["mount a"]);
    expectQuietConsole();
  });

  it.each(SHAPES)("replaces the component when the key changes, %s", async (_label, markup) => {
    mount(markup);
    await settle();
    const box = $(".box");
    await click(".hit");
    await click("#swap");
    await settle();
    expect($(".box")).not.toBe(box);
    expect($$(".box")).toHaveLength(1);
    expect(text(".n")).toBe("b0");
    await click(".hit");
    await click("#tick");
    expect(text(".n")).toBe("b1");
    await click("#swap");
    await settle();
    expect(text(".n")).toBe("a0");
    expect((globalThis as any).__log).toEqual(["mount a", "unmount a", "mount b", "unmount b", "mount a"]);
    expectQuietConsole();
  });

  it("replaces both of two components whose keys trade places", async () => {
    // Each `<x-box>` written in the markup is its own component, so a key
    // moving from one to the other is a new key for both. (React would move
    // the instances; here state does not travel between two call sites.)
    mount(`<section><x-box key="{which}" name="{which}"></x-box><x-box key="{other}" name="{other}"></x-box></section>`);
    await settle();
    await click(".hit", 0);
    await click(".hit", 1);
    await click(".hit", 1);
    expect(texts(".n")).toEqual(["a1", "b2"]);
    await click("#swap");
    await settle();
    expect(texts(".n")).toEqual(["b0", "a0"]);
    expect($$(".box")).toHaveLength(2);
    expect([...(globalThis as any).__log].sort()).toEqual(
      ["mount a", "mount a", "mount b", "mount b", "unmount a", "unmount b"],
    );
    await click(".hit", 0);
    await click("#tick");
    expect(texts(".n")).toEqual(["b1", "a0"]);
    expectQuietConsole();
  });

  it("replaces the component when its key goes away", async () => {
    mount(`<section><p>{tick}</p><x-box key="{which}" name="{which ?? 'none'}"></x-box></section>`);
    await settle();
    await click(".hit");
    await click("#unset");
    await settle();
    expect(text(".n")).toBe("none0");
    await click(".hit");
    await click("#tick");
    expect(text(".n")).toBe("none1");
    expectQuietConsole();
  });
});

describe("escaped markup written as text", () => {
  const page = (body: string) => `<main><section class="doc">${body}</section>
    <button id="inc" onclick="setN(n + 1)">i</button>
    <script>const [n, setN] = pp.state(1);</script></main>`;

  it("shows an escaped tag the author did not close without adding a closing tag", async () => {
    // A brace after an escaped tag is read as part of the sample, so it stays
    // as written; what must not happen is a closing tag nobody wrote.
    app.mount({ "src/app/index.html": page(`<p class="a">use &lt;x-card&gt; here {n}</p><p class="b">{n}</p>`) });
    expect(text(".a")).toBe("use <x-card> here {n}");
    await click("#inc");
    expect(text(".a")).toBe("use <x-card> here {n}");
    expect(text(".b")).toBe("2");
    expectQuietConsole();
  });

  it("keeps braces inside an escaped element literal and evaluates the ones outside it", async () => {
    app.mount({ "src/app/index.html": page(`<p class="a">{n} then &lt;b title="{x}"&gt;{y}&lt;/b&gt; then {n}</p>`) });
    expect(text(".a")).toBe(`1 then <b title="{x}">{y}</b> then 1`);
    await click("#inc");
    expect(text(".a")).toBe(`2 then <b title="{x}">{y}</b> then 2`);
    expectQuietConsole();
  });
});

describe("a <select> no binding controls, its options written by loops", () => {
  const picked = (id: string) => $<HTMLSelectElement>(`#${id}`).value;

  it("starts on its first option, and keeps what it shows as options come", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <select id="flat"><template pp-for="o in list"><option key="{o}" value="{o}">{o}</option></template></select>
        <select id="after"><option value="none">none</option><template pp-for="o in list"><option key="{o}">{o}</option></template></select>
        <select id="groups"><template pp-for="g in groups"><optgroup key="{g.name}" label="{g.name}"><template pp-for="o in g.list"><option key="{o}">{o}</option></template></optgroup></template></select>
        <button id="more" onclick="setList(['z', ...list, 'd'])">more</button>
        <script>
          const [list, setList] = pp.state(["a", "b", "c"]);
          const groups = [{ name: "one", list: ["g1", "g2"] }, { name: "two", list: ["g3"] }];
        </script>
      </main>`,
    });
    expect([picked("flat"), picked("after"), picked("groups")]).toEqual(["a", "none", "g1"]);

    await click("#more");
    expect(Array.from($<HTMLSelectElement>("#flat").options, (o) => o.value)).toEqual(["z", "a", "b", "c", "d"]);
    expect(picked("flat")).toBe("a");
    expectQuietConsole();
  });

  it("starts on its first option when the options arrive later", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <select id="late"><template pp-for="o in list"><option key="{o}">{o}</option></template></select>
        <button id="load" onclick="setList(['a', 'b', 'c'])">load</button>
        <script>const [list, setList] = pp.state([]);</script>
      </main>`,
    });
    await click("#load");
    expect(picked("late")).toBe("a");
    expectQuietConsole();
  });
});

it("puts new rows between the rows that stay, in order", async () => {
  app.mount({
    "src/app/index.html": `<ul>
      <template pp-for="n in list"><li key="{n}">{n}</li></template>
      <li><button id="fill" onclick="setList([0, 1, 2, 3, 4, 5, 6])">fill</button></li>
      <script>const [list, setList] = pp.state([5, 2]);</script>
    </ul>`,
  });
  const rows = () => $$("li").slice(0, -1).map((row) => row.textContent);
  const [five, two] = $$("li");
  expect(rows()).toEqual(["5", "2"]);
  await click("#fill");
  expect(rows()).toEqual(["0", "1", "2", "3", "4", "5", "6"]);
  expect([$$("li")[5], $$("li")[2]]).toEqual([five, two]);
  expectQuietConsole();
});

it("finds a row's inner loop and bindings behind a provider that holds several elements", async () => {
  app.mount({
    "src/app/index.html": `<main>
      <template pp-for="row in rows"><section key="{row.id}">
        <globalThis.RowTone.Provider value="{row.id}"><b title="b-{row.id}">b</b><i title="{row.id}">i</i></globalThis.RowTone.Provider>
        <template pp-for="n in row.list"><u key="{n}" title="{n}">{n}</u></template>
      </section></template>
      <script>
        globalThis.RowTone ??= pp.createContext("none");
        const rows = [{ id: "a", list: [1, 2] }, { id: "b", list: [3] }];
      </script>
    </main>`,
  });
  await settle();
  expect($$("section *").map((element) => `${element.localName} ${element.getAttribute("title")}`)).toEqual([
    "b b-a", "i a", "u 1", "u 2", "b b-b", "i b", "u 3",
  ]);
  expect(texts("u")).toEqual(["1", "2", "3"]);
  expectQuietConsole();
});
