import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts, type } from "./fixtures/app-harness.js";

// Children a component passes on to another, where its own `<slot>` stands
// inside markup of its own (`<x-inner><form><slot /></form></x-inner>`): with
// components, loops, handlers and refs among them, under loops, providers,
// render props and <x-dynamic>, through several levels, and in a component
// that writes itself. Each test ends with nothing said in the console.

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
  }
});

const PARTS = {
  "src/components/Pill.html": `<span class="pill">{pp.props.text}:{n}<button class="pill-inc" onclick="setN(n + 1)">+</button><script>
    const [n, setN] = pp.state(0);
    pp.effect(() => { edgeLog.push("pill in"); return () => edgeLog.push("pill out"); }, []);
  </script></span>`,
  "src/components/Frame.html": `<div class="frame" data-label="{pp.props.label ?? ''}"><span class="frame-n">{n}</span><button class="frame-inc" onclick="setN(n + 1)">+</button><slot /><script>const [n, setN] = pp.state(0);</script></div>`,
  "src/components/Sheet.html": `<div class="sheet"><span class="sheet-n">{n}</span><button class="sheet-inc" onclick="setN(n + 1)">+</button>
    <x-frame label="{'sheet ' + n}"><form class="sheet-form"><slot /></form></x-frame>
    <script>const [n, setN] = pp.state(0);</script>
  </div>`,
};

describe("children passed on inside markup of the component passing them", () => {
  it("mounts a component among them, with the page's props and state of its own", async () => {
    app.mount({
      ...PARTS,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-sheet><b class="kid">{count}</b><x-pill text="{'p' + count}"></x-pill></x-sheet>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(text(".sheet-form .kid")).toBe("0");
    expect(text(".sheet-form .pill")).toBe("p0:0+");
    await click(".pill-inc");
    await click(".page-inc");
    expect(text(".sheet-form .pill")).toBe("p1:1+");
    await click(".sheet-inc");
    await click(".frame-inc");
    expect($(".frame").dataset.label).toBe("sheet 1");
    expect(text(".sheet-form .pill")).toBe("p1:1+");
    expect(log()).toEqual(["pill in"]);
  });

  it("renders a loop of components among them, rows added, removed and moved", async () => {
    app.mount({
      ...PARTS,
      "src/app/index.html": `<main>
        <button class="more" onclick="setRows([...rows, 'r' + rows.length])">more</button>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="fewer" onclick="setRows(rows.slice(1))">fewer</button>
        <x-sheet>
          <template pp-for="(row, i) in rows"><x-pill key="{row}" text="{i + row}"></x-pill></template>
        </x-sheet>
        <script>const [rows, setRows] = pp.state(["r0", "r1"]);</script>
      </main>`,
    });
    await settle();
    expect(texts(".sheet-form .pill")).toEqual(["0r0:0+", "1r1:0+"]);
    await click(".pill-inc", 1);
    await click(".more");
    expect(texts(".sheet-form .pill")).toEqual(["0r0:0+", "1r1:1+", "2r2:0+"]);
    await click(".flip");
    expect(texts(".sheet-form .pill")).toEqual(["0r2:0+", "1r1:1+", "2r0:0+"]);
    await click(".fewer");
    expect(texts(".sheet-form .pill")).toEqual(["0r1:1+", "1r0:0+"]);
    expect(log().filter((line) => line === "pill out")).toHaveLength(1);
  });

  it("runs a handler and binds a ref among them in the page's script", async () => {
    app.mount({
      ...PARTS,
      "src/app/index.html": `<main>
        <p class="said">{name}</p>
        <button class="focus" onclick="field.current.focus()">focus</button>
        <x-sheet><input class="field" pp-ref="field" value="{name}" oninput="setName(event.target.value)"><button type="button" class="clear" onclick="setName('')">clear</button></x-sheet>
        <script>
          const field = pp.ref(null);
          const [name, setName] = pp.state("Ada");
        </script>
      </main>`,
    });
    await settle();
    await type(".field", "Bo");
    expect(text(".said")).toBe("Bo");
    await click(".focus");
    expect(document.activeElement).toBe($(".field"));
    await click(".clear");
    expect($<HTMLInputElement>(".field").value).toBe("");
  });

  it("hands the row to children of a tag written in a loop row", async () => {
    app.mount({
      ...PARTS,
      "src/app/index.html": `<main>
        <p class="said">{picked}</p>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="rename" onclick="setRows(rows.map((r) => ({ ...r, name: r.name + '!' })))">rename</button>
        <template pp-for="(row, i) in rows">
          <x-sheet key="{row.id}"><b class="kid">{i}{row.name}</b><x-pill text="{row.name}"></x-pill><button type="button" class="pick" onclick="setPicked(row.name)">pick</button></x-sheet>
        </template>
        <script>
          const [rows, setRows] = pp.state([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
          const [picked, setPicked] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".kid")).toEqual(["0a", "1b"]);
    await click(".pill-inc", 1);
    await click(".sheet-inc", 0);
    await click(".flip");
    expect(texts(".kid")).toEqual(["0b", "1a"]);
    expect(texts(".pill")).toEqual(["b:1+", "a:0+"]);
    expect(texts(".sheet-n")).toEqual(["0", "1"]);
    await click(".rename");
    expect(texts(".kid")).toEqual(["0b!", "1a!"]);
    expect(texts(".pill")).toEqual(["b!:1+", "a!:0+"]);
    await click(".pick", 1);
    expect(text(".said")).toBe("a!");
  });
});

describe("children passed on through three components, each inside its own markup", () => {
  it("keeps a component among them mounted once, current, and its state through every level's render", async () => {
    app.mount({
      ...PARTS,
      "src/components/Wizard.html": `<section class="wizard"><button class="wizard-inc" onclick="setStep(step + 1)">{step}</button>
        <x-sheet><p class="step">step {step}</p><div class="wizard-body"><slot /></div></x-sheet>
        <script>const [step, setStep] = pp.state(1);</script>
      </section>`,
      "src/components/Flow.html": `<article class="flow"><x-wizard><h4 class="flow-title">{pp.props.title}</h4><slot /></x-wizard></article>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-flow title="{'flow ' + count}"><b class="kid">{count}</b><x-pill text="{'p' + count}"></x-pill></x-flow>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(text(".sheet-form .wizard-body")).toBe("flow 00p0:0+");
    await click(".pill-inc");
    await click(".page-inc");
    await click(".wizard-inc");
    await click(".sheet-inc");
    await click(".frame-inc");
    expect(text(".step")).toBe("step 2");
    expect(text(".sheet-form .wizard-body")).toBe("flow 11p1:1+");
    expect(log()).toEqual(["pill in"]);
  });
});

describe("children passed on inside a loop of the component passing them", () => {
  const FILES = {
    ...PARTS,
    "src/components/Tabs.html": `<div class="tabs">
      <template pp-for="tab in pp.props.tabs"><x-frame key="{tab}" label="{tab}"><h5 class="tab-name">{tab}</h5><div class="tab-body"><slot /></div></x-frame></template>
    </div>`,
    "src/app/index.html": `<main>
      <button class="page-inc" onclick="setCount(count + 1)">+</button>
      <button class="more" onclick="setTabs([...tabs, 't' + tabs.length])">more</button>
      <button class="flip" onclick="setTabs([...tabs].reverse())">flip</button>
      <x-tabs tabs="{tabs}"><b class="kid">{count}</b><x-pill text="{'p' + count}"></x-pill></x-tabs>
      <script>
        const [count, setCount] = pp.state(0);
        const [tabs, setTabs] = pp.state(["t0", "t1"]);
      </script>
    </main>`,
  };

  it("places the page's children in every row, each copy with state of its own", async () => {
    app.mount(FILES);
    await settle();
    expect(texts(".tab-body")).toEqual(["0p0:0+", "0p0:0+"]);
    await click(".pill-inc", 1);
    await click(".page-inc");
    expect(texts(".tab-body")).toEqual(["1p1:0+", "1p1:1+"]);
    await click(".more");
    expect(texts(".tab-body")).toEqual(["1p1:0+", "1p1:1+", "1p1:0+"]);
    await click(".flip");
    expect(texts(".tab-name")).toEqual(["t2", "t1", "t0"]);
    expect(texts(".tab-body")).toEqual(["1p1:0+", "1p1:1+", "1p1:0+"]);
  });
});

describe("children passed on under a provider written among them", () => {
  it("gives a consumer the page wrote the value of the provider the middle component wrote", async () => {
    app.mount({
      ...PARTS,
      "src/components/Tone.html": `<span class="tone">{tone}<script>const tone = pp.context(globalThis.Tone);</script></span>`,
      "src/components/Themed.html": `<div class="themed"><button class="themed-next" onclick="setTone(tone + '!')">next</button>
        <x-frame label="themed"><globalThis.Tone.Provider value="{tone}"><div class="themed-in"><slot /></div></globalThis.Tone.Provider></x-frame>
        <script>
          globalThis.Tone ??= pp.createContext("none");
          const [tone, setTone] = pp.state("warm");
        </script>
      </div>`,
      "src/app/index.html": `<main>
        <x-themed><x-tone></x-tone></x-themed>
        <x-tone></x-tone>
        <script>globalThis.Tone ??= pp.createContext("none");</script>
      </main>`,
    });
    await settle();
    expect(texts(".tone")).toEqual(["warm", "none"]);
    await click(".themed-next");
    expect(texts(".tone")).toEqual(["warm!", "none"]);
    await click(".frame-inc");
    expect(texts(".tone")).toEqual(["warm!", "none"]);
  });
});

describe("a render prop passed on through a component", () => {
  const EACH = {
    "src/components/Each.html": `<ol class="each"><template pp-for="(item, i) in pp.props.items"><li key="{item}" class="row"><slot item="{item}" index="{i}" /></li></template></ol>`,
  };

  it("hands the inner rows to the page's children by way of the middle component's own slot", async () => {
    app.mount({
      ...EACH,
      ...PARTS,
      "src/components/Listing.html": `<section class="listing"><h3 class="listing-title">{pp.props.title} ({pp.props.items.length})</h3>
        <x-each items="{pp.props.items}"><template let="item, index"><slot item="{item}" position="{index + 1}" /></template></x-each>
      </section>`,
      "src/app/index.html": `<main>
        <button class="tick" onclick="setSuffix(suffix + '.')">tick</button>
        <button class="flip" onclick="setItems([...items].reverse())">flip</button>
        <button class="more" onclick="setItems([...items, 'c'])">more</button>
        <x-listing title="Letters" items="{items}">
          <template let="item, position"><span class="cell">{position}:{item}{suffix}</span><x-pill text="{item + suffix}"></x-pill></template>
        </x-listing>
        <script>
          const [items, setItems] = pp.state(["a", "b"]);
          const [suffix, setSuffix] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".cell")).toEqual(["1:a", "2:b"]);
    await click(".pill-inc", 0);
    await click(".tick");
    expect(texts(".cell")).toEqual(["1:a.", "2:b."]);
    await click(".more");
    expect(text(".listing-title")).toBe("Letters (3)");
    expect(texts(".cell")).toEqual(["1:a.", "2:b.", "3:c."]);
    await click(".flip");
    expect(texts(".cell")).toEqual(["1:c.", "2:b.", "3:a."]);
    expect(texts(".pill")).toEqual(["c.:0+", "b.:0+", "a.:1+"]);
  });

  it("places plain children of the middle component's writer in every row of a render prop", async () => {
    app.mount({
      ...EACH,
      ...PARTS,
      "src/components/Listing.html": `<section class="listing">
        <x-each items="{pp.props.items}"><template let="item"><i class="item">{item}</i> <slot /></template></x-each>
      </section>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <button class="more" onclick="setItems([...items, 'c'])">more</button>
        <x-listing items="{items}"><b class="kid">{count}</b><x-pill text="{'p' + count}"></x-pill></x-listing>
        <script>
          const [items, setItems] = pp.state(["a", "b"]);
          const [count, setCount] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".row")).toEqual(["a 0p0:0+", "b 0p0:0+"]);
    await click(".pill-inc", 1);
    await click(".page-inc");
    await click(".more");
    expect(texts(".row")).toEqual(["a 1p1:0+", "b 1p1:1+", "c 1p1:0+"]);
  });
});

describe("children passed on to a component chosen by a value", () => {
  it("keeps them current in whichever component holds them", async () => {
    app.mount({
      ...PARTS,
      "src/components/Aside.html": `<aside class="aside"><slot /></aside>`,
      "src/components/Either.html": `<!-- import { Frame, Aside } from "@/components" -->
      <div class="either"><button class="either-swap" onclick="setKind(kind === 'Frame' ? 'Aside' : 'Frame')">swap</button>
        <x-dynamic is="{kind}" label="either"><div class="either-in"><slot /></div></x-dynamic>
        <script>const [kind, setKind] = pp.state("Frame");</script>
      </div>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-either><b class="kid">{count}</b><x-pill text="{'p' + count}"></x-pill></x-either>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(text(".frame .either-in")).toBe("0p0:0+");
    await click(".pill-inc");
    await click(".page-inc");
    expect(text(".frame .either-in")).toBe("1p1:1+");
    await click(".either-swap");
    expect($$(".frame")).toHaveLength(0);
    expect(text(".aside .either-in")).toBe("1p1:0+");
    await click(".page-inc");
    expect(text(".aside .either-in")).toBe("2p2:0+");
    expect(log()).toEqual(["pill in", "pill out", "pill in"]);
  });
});

describe("children passed down a component that writes itself", () => {
  it("reaches the deepest level, and follows the depth as it changes", async () => {
    app.mount({
      ...PARTS,
      "src/components/Onion.html": `<div class="onion" data-depth="{pp.props.depth}">
        <template pp-for="d in pp.props.depth > 1 ? [pp.props.depth - 1] : []"><x-onion key="in" depth="{d}"><em class="layer">{pp.props.depth}</em><slot /></x-onion></template>
        <template pp-for="x in pp.props.depth > 1 ? [] : [1]"><div key="core" class="core"><slot /></div></template>
      </div>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <button class="deeper" onclick="setDepth(depth + 1)">deeper</button>
        <x-onion depth="{depth}"><b class="kid">{count}</b><x-pill text="{'p' + count}"></x-pill></x-onion>
        <script>
          const [count, setCount] = pp.state(0);
          const [depth, setDepth] = pp.state(3);
        </script>
      </main>`,
    });
    await settle();
    expect($$(".onion").map((el) => el.dataset.depth)).toEqual(["3", "2", "1"]);
    expect(text(".core")).toBe("230p0:0+");
    await click(".page-inc");
    expect(text(".core")).toBe("231p1:0+");
    await click(".deeper");
    expect($$(".onion").map((el) => el.dataset.depth)).toEqual(["4", "3", "2", "1"]);
    expect(text(".core")).toBe("2341p1:0+");
  });
});

describe("what a passed-on slot holds itself", () => {
  it("shows the middle component's fallback, with its state, when the page passes nothing", async () => {
    app.mount({
      ...PARTS,
      "src/components/Shell.html": `<div class="shell"><button class="shell-inc" onclick="setN(n + 1)">+</button>
        <x-frame label="shell"><div class="shell-in"><slot><i class="empty">nothing {n}</i><x-pill text="{'fb' + n}"></x-pill></slot></div></x-frame>
        <script>const [n, setN] = pp.state(0);</script>
      </div>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-shell></x-shell>
        <x-shell><b class="kid">{count}</b></x-shell>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(texts(".shell-in")).toEqual(["nothing 0fb0:0+", "0"]);
    await click(".pill-inc");
    await click(".shell-inc", 0);
    await click(".page-inc");
    expect(texts(".shell-in")).toEqual(["nothing 1fb1:1+", "1"]);
  });
});

describe("children passed on inside a loop written among other children", () => {
  const FILES = {
    ...PARTS,
    "src/components/Tabs.html": `<div class="tabs"><button class="tabs-inc" onclick="setN(n + 1)">{n}</button>
      <x-frame label="tabs"><template pp-for="tab in pp.props.tabs"><section key="{tab}" class="tab"><h5 class="tab-name">{tab}/{n}</h5><slot /></section></template></x-frame>
      <script>const [n, setN] = pp.state(0);</script>
    </div>`,
    "src/app/index.html": `<main>
      <p class="said">{picked}</p>
      <button class="page-inc" onclick="setCount(count + 1)">+</button>
      <button class="more" onclick="setTabs([...tabs, 't' + tabs.length])">more</button>
      <button class="none" onclick="setTabs([])">none</button>
      <button class="flip" onclick="setTabs([...tabs].reverse())">flip</button>
      <x-tabs tabs="{tabs}"><b class="kid">{count}</b><x-pill text="{'p' + count}"></x-pill><button class="pick" onclick="setPicked('picked at ' + count)">pick</button></x-tabs>
      <script>
        const [count, setCount] = pp.state(0);
        const [tabs, setTabs] = pp.state(["t0", "t1"]);
        const [picked, setPicked] = pp.state("");
      </script>
    </main>`,
  };

  it("places the page's children in every row inside the other component, kept current", async () => {
    app.mount(FILES);
    await settle();
    expect(texts(".frame .tab .kid")).toEqual(["0", "0"]);
    await click(".page-inc");
    expect(texts(".kid")).toEqual(["1", "1"]);
    expect(texts(".pill")).toEqual(["p1:0+", "p1:0+"]);
    await click(".tabs-inc");
    expect(texts(".tab-name")).toEqual(["t0/1", "t1/1"]);
    await click(".page-inc");
    expect(texts(".kid")).toEqual(["2", "2"]);
    await click(".pick", 1);
    expect(text(".said")).toBe("picked at 2");
  });

  it("keeps each row's copy of a component through rows added, moved and all taken away", async () => {
    app.mount(FILES);
    await settle();
    await click(".pill-inc", 1);
    await click(".more");
    expect(texts(".pill")).toEqual(["p0:0+", "p0:1+", "p0:0+"]);
    await click(".flip");
    expect(texts(".tab-name")).toEqual(["t2/0", "t1/0", "t0/0"]);
    expect(texts(".pill")).toEqual(["p0:0+", "p0:1+", "p0:0+"]);
    await click(".none");
    expect($$(".tab")).toHaveLength(0);
    expect(log().filter((line) => line === "pill out")).toHaveLength(3);
    await click(".page-inc");
    await click(".more");
    expect(texts(".kid")).toEqual(["1"]);
    await click(".page-inc");
    expect(texts(".kid")).toEqual(["2"]);
    expect(texts(".pill")).toEqual(["p2:0+"]);
  });

  it("starts with no rows and follows the page once there are some", async () => {
    app.mount({ ...FILES, "src/app/index.html": FILES["src/app/index.html"].replace(`pp.state(["t0", "t1"])`, `pp.state([])`) });
    await settle();
    expect($$(".kid")).toHaveLength(0);
    await click(".page-inc");
    await click(".more");
    expect(texts(".kid")).toEqual(["1"]);
    await click(".page-inc");
    expect(texts(".kid")).toEqual(["2"]);
  });
});
