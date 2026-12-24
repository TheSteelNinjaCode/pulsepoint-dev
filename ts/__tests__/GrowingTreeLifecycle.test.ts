import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts, type } from "./fixtures/app-harness.js";

// The edges of a growing tree's life: a child that removes itself or its
// siblings while it mounts or handles an event, siblings that answer each
// other through their parent, teardown order through passed children, tables
// and selects built from components several levels deep, props handed to an
// element by a script, and a component chosen by a value in every row. Each
// test ends with nothing said in the console.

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

const PILL = {
  "src/components/Pill.html": `<span class="pill">{pp.props.text}:{n}<button class="pill-inc" onclick="setN(n + 1)">+</button><script>
    const [n, setN] = pp.state(0);
    pp.effect(() => { edgeLog.push("in " + pp.props.text); return () => edgeLog.push("out " + pp.props.text); }, []);
  </script></span>`,
};

describe("a child that changes the tree around it", () => {
  it("is removed by the parent it told while mounting", async () => {
    app.mount({
      "src/components/Splash.html": `<p class="splash">splash<script>
        pp.effect(() => { edgeLog.push("splash in"); pp.props.onReady(); return () => edgeLog.push("splash out"); }, []);
      </script></p>`,
      "src/app/index.html": `<main>
        <p class="state">{ready ? "ready" : "loading"}</p>
        <button class="again" onclick="setReady(false)">again</button>
        <template pp-for="x in ready ? [] : [1]"><x-splash key="s" on-ready="{() => setReady(true)}"></x-splash></template>
        <script>const [ready, setReady] = pp.state(false);</script>
      </main>`,
    });
    await settle();
    expect(text(".state")).toBe("ready");
    expect($$(".splash")).toHaveLength(0);
    expect(log()).toEqual(["splash in", "splash out"]);
    await click(".again");
    await settle();
    expect(text(".state")).toBe("ready");
    expect(log()).toEqual(["splash in", "splash out", "splash in", "splash out"]);
  });

  it("removes itself through a callback, then sets its own state in the same handler", async () => {
    app.mount({
      "src/components/Toast.html": `<div class="toast">{pp.props.text} {closing ? "closing" : ""}<button class="toast-close" onclick="close()">x</button><script>
        const [closing, setClosing] = pp.state(false);
        function close() { pp.props.onClose(pp.props.id); setClosing(true); }
        pp.effect(() => () => edgeLog.push("toast out " + pp.props.id), []);
      </script></div>`,
      "src/app/index.html": `<main>
        <template pp-for="toast in toasts"><x-toast key="{toast.id}" id="{toast.id}" text="{toast.text}" on-close="{(id) => setToasts(toasts.filter((t) => t.id !== id))}"></x-toast></template>
        <script>const [toasts, setToasts] = pp.state([{ id: 1, text: "one" }, { id: 2, text: "two" }, { id: 3, text: "three" }]);</script>
      </main>`,
    });
    await settle();
    await click(".toast-close", 1);
    expect(texts(".toast")).toEqual(["one x", "three x"]);
    await click(".toast-close", 0);
    await click(".toast-close", 0);
    expect($$(".toast")).toHaveLength(0);
    expect(log()).toEqual(["toast out 2", "toast out 1", "toast out 3"]);
  });

  it("empties the list it is a row of from inside its own effect", async () => {
    app.mount({
      "src/components/Fuse.html": `<i class="fuse">{pp.props.n}<script>
        pp.effect(() => { if (pp.props.n === 3) pp.props.onBlow(); return () => edgeLog.push("fuse out " + pp.props.n); }, []);
      </script></i>`,
      "src/app/index.html": `<main>
        <button class="add" onclick="setFuses([...fuses, fuses.length + 1])">add</button>
        <p class="count">{fuses.length}</p>
        <template pp-for="n in fuses"><x-fuse key="{n}" n="{n}" on-blow="{() => setFuses([])}"></x-fuse></template>
        <script>const [fuses, setFuses] = pp.state([1, 2]);</script>
      </main>`,
    });
    await settle();
    expect(text(".count")).toBe("2");
    await click(".add");
    await settle();
    expect(text(".count")).toBe("0");
    expect($$(".fuse")).toHaveLength(0);
    expect(log().sort()).toEqual(["fuse out 1", "fuse out 2", "fuse out 3"]);
  });
});

describe("siblings that answer each other through their parent", () => {
  it("settles a value one sibling derives from the other's, with no loop", async () => {
    app.mount({
      "src/components/Celsius.html": `<label class="c"><input class="c-in" value="{pp.props.value}" oninput="pp.props.onChange(Number(event.target.value))"></label>`,
      "src/components/Fahrenheit.html": `<output class="f">{f}<script>
        const f = pp.props.celsius * 9 / 5 + 32;
        pp.effect(() => { pp.props.onDerived(f); }, [f]);
      </script></output>`,
      "src/app/index.html": `<main>
        <x-celsius value="{c}" on-change="{(v) => setC(v)}"></x-celsius>
        <x-fahrenheit celsius="{c}" on-derived="{(v) => setSeen(v)}"></x-fahrenheit>
        <p class="seen">{seen}</p>
        <script>const [c, setC] = pp.state(0); const [seen, setSeen] = pp.state(null);</script>
      </main>`,
    });
    await settle();
    expect(text(".seen")).toBe("32");
    await type(".c-in", "100");
    await settle();
    expect(text(".f")).toBe("212");
    expect(text(".seen")).toBe("212");
  });
});

describe("teardown through children a component was passed", () => {
  it("runs every cleanup once, children before the components holding them, when an ancestor goes", async () => {
    app.mount({
      ...PILL,
      "src/components/Box.html": `<div class="box"><slot /><script>pp.effect(() => () => edgeLog.push("box out " + pp.props.name), []);</script></div>`,
      "src/components/Wrap.html": `<section class="wrap"><x-box name="inner"><div class="wrap-in"><slot /></div></x-box><script>pp.effect(() => () => edgeLog.push("wrap out"), []);</script></section>`,
      "src/app/index.html": `<main>
        <button class="toggle" onclick="setShown(!shown)">toggle</button>
        <template pp-for="x in shown ? [1] : []">
          <x-box key="outer" name="outer"><x-wrap><x-pill text="a"></x-pill><template pp-for="t in ['b', 'c']"><x-pill key="{t}" text="{t}"></x-pill></template></x-wrap></x-box>
        </template>
        <script>const [shown, setShown] = pp.state(true);</script>
      </main>`,
    });
    await settle();
    expect(log()).toEqual(["in a", "in b", "in c"]);
    await click(".toggle");
    const outs = log().slice(3);
    expect([...outs].sort()).toEqual(["box out inner", "box out outer", "out a", "out b", "out c", "wrap out"]);
    expect(outs.indexOf("out a")).toBeLessThan(outs.indexOf("box out inner"));
    expect(outs.indexOf("box out inner")).toBeLessThan(outs.indexOf("wrap out"));
    expect(outs.indexOf("wrap out")).toBeLessThan(outs.indexOf("box out outer"));
    await click(".toggle");
    expect(texts(".pill")).toEqual(["a:0+", "b:0+", "c:0+"]);
  });
});

describe("a table built from components three levels deep", () => {
  const FILES = {
    "src/components/Cell.html": `<td class="cell">{pp.props.value}<button class="cell-inc" onclick="setN(n + 1)">{n}</button><script>const [n, setN] = pp.state(0);</script></td>`,
    "src/components/Line.html": `<tr class="line" data-id="{pp.props.row.id}">
      <template pp-for="col in pp.props.cols"><x-cell key="{col}" value="{pp.props.row[col]}"></x-cell></template>
      <td><button class="line-drop" onclick="pp.props.onDrop(pp.props.row.id)">x</button></td>
    </tr>`,
    "src/components/Sheet.html": `<table class="sheet">
      <thead><tr><template pp-for="col in pp.props.cols"><th key="{col}" class="head">{col}</th></template></tr></thead>
      <tbody><template pp-for="row in pp.props.rows"><x-line key="{row.id}" row="{row}" cols="{pp.props.cols}" on-drop="{pp.props.onDrop}"></x-line></template></tbody>
      <tfoot><tr><td class="foot" colspan="{pp.props.cols.length + 1}"><slot /></td></tr></tfoot>
    </table>`,
    "src/app/index.html": `<main>
      <button class="sort" onclick="setRows([...rows].sort((a, b) => a.name.localeCompare(b.name)))">sort</button>
      <button class="wider" onclick="setCols([...cols, 'age'])">wider</button>
      <button class="older" onclick="setRows(rows.map((r) => ({ ...r, age: r.age + 1 })))">older</button>
      <x-sheet rows="{rows}" cols="{cols}" on-drop="{(id) => setRows(rows.filter((r) => r.id !== id))}"><b class="total">{rows.length} rows</b></x-sheet>
      <script>
        const [rows, setRows] = pp.state([{ id: 1, name: "Cy", age: 3 }, { id: 2, name: "Ada", age: 5 }, { id: 3, name: "Bo", age: 4 }]);
        const [cols, setCols] = pp.state(["name"]);
      </script>
    </main>`,
  };
  const cells = () => $$(".line").map((line) => Array.from(line.querySelectorAll(".cell"), (cell) => cell.textContent).join("|"));

  it("stands in the table: rows in the body, cells in the rows, the page's children in the foot", async () => {
    app.mount(FILES);
    await settle();
    const table = $<HTMLTableElement>(".sheet");
    expect(table.tBodies).toHaveLength(1);
    expect($$(".sheet > tbody tr")).toHaveLength(3);
    // A cell with no binding on its root is the `<td>` itself, a child of its row.
    expect($$<HTMLTableRowElement>(".line").map((row) => row.cells.length)).toEqual([2, 2, 2]);
    expect(text(".sheet > tfoot .foot .total")).toBe("3 rows");
  });

  it("sorts, widens, updates and drops rows, each cell keeping its count", async () => {
    app.mount(FILES);
    await settle();
    await click(".cell-inc", 0);
    await click(".sort");
    expect(cells()).toEqual(["Ada0", "Bo0", "Cy1"]);
    await click(".wider");
    expect(texts(".head")).toEqual(["name", "age"]);
    expect(cells()).toEqual(["Ada0|50", "Bo0|40", "Cy1|30"]);
    await click(".older");
    expect(cells()).toEqual(["Ada0|60", "Bo0|50", "Cy1|40"]);
    await click(".line-drop", 1);
    expect(cells()).toEqual(["Ada0|60", "Cy1|40"]);
    expect(text(".foot .total")).toBe("2 rows");
    expect($<HTMLTableCellElement>(".foot").colSpan).toBe(3);
  });
});

describe("a <select> whose options a component two levels down writes", () => {
  it("follows the page's value as the groups and options change", async () => {
    app.mount({
      "src/components/Choice.html": `<label class="choice">{pp.props.label}
        <select class="choice-select" value="{pp.props.value}" onchange="pp.props.onChange(event.target.value)">
          <template pp-for="group in pp.props.groups">
            <optgroup key="{group.name}" label="{group.name}">
              <template pp-for="item in group.items"><option key="{item}" value="{item}">{item.toUpperCase()}</option></template>
            </optgroup>
          </template>
        </select>
      </label>`,
      "src/components/Filter.html": `<div class="filter"><x-choice label="{pp.props.label}" value="{pp.props.value}" groups="{pp.props.groups}" on-change="{pp.props.onChange}"></x-choice></div>`,
      "src/app/index.html": `<main>
        <p class="said">{picked}</p>
        <button class="grow" onclick="setGroups([...groups, { name: 'new', items: ['z'] }])">grow</button>
        <button class="shrink" onclick="setGroups(groups.slice(1))">shrink</button>
        <x-filter label="Pick" value="{picked}" groups="{groups}" on-change="{(v) => setPicked(v)}"></x-filter>
        <script>
          const [picked, setPicked] = pp.state("b");
          const [groups, setGroups] = pp.state([{ name: "first", items: ["a", "b"] }, { name: "second", items: ["c"] }]);
        </script>
      </main>`,
    });
    await settle();
    const select = $<HTMLSelectElement>(".choice-select");
    expect(select.value).toBe("b");
    select.value = "c";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(text(".said")).toBe("c");
    await click(".grow");
    expect(Array.from(select.options, (o) => o.value)).toEqual(["a", "b", "c", "z"]);
    expect(select.value).toBe("c");
    await click(".shrink");
    expect(Array.from(select.options, (o) => o.value)).toEqual(["c", "z"]);
    expect(select.value).toBe("c");
    expect(Array.from(select.querySelectorAll("optgroup"), (g) => g.label)).toEqual(["second", "new"]);
  });
});

describe("props a script hands a component deep in the tree", () => {
  it("renders an element a script made inside another component, and follows el.props", async () => {
    app.mount({
      ...PILL,
      "src/components/Dock.html": `<div class="dock"><span class="dock-n">{n}</span><button class="dock-inc" onclick="setN(n + 1)">+</button><div class="dock-host" pp-ref="host"></div><script>
        const [n, setN] = pp.state(0);
        const host = pp.ref(null);
        pp.effect(() => {
          const pill = document.createElement("x-pill");
          pill.props = { text: "made" };
          host.current.append(pill);
          return () => pill.remove();
        }, []);
      </script></div>`,
      "src/app/index.html": `<main><x-dock></x-dock><x-pill text="written"></x-pill></main>`,
    });
    await settle();
    expect(texts(".pill")).toEqual(["made:0+", "written:0+"]);
    await click(".pill-inc", 0);
    await click(".dock-inc");
    expect(text(".dock-n")).toBe("1");
    expect(texts(".pill")).toEqual(["made:1+", "written:0+"]);
    ($(".dock-host x-pill") as any).props = { text: "handed" };
    await settle();
    expect(texts(".pill")).toEqual(["handed:1+", "written:0+"]);
  });
});

describe("a component chosen by a value in every row", () => {
  it("keeps each row's component and state through a reorder, and swaps one row's kind alone", async () => {
    app.mount({
      ...PILL,
      "src/components/Chip.html": `<em class="chip">[{pp.props.text}]</em>`,
      "src/app/index.html": `<!-- import { Pill, Chip } from "@/components" -->
      <main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="turn" onclick="setRows(rows.map((r) => r.id === 2 ? { ...r, kind: r.kind === 'Pill' ? 'Chip' : 'Pill' } : r))">turn</button>
        <ul><template pp-for="row in rows"><li key="{row.id}" class="row"><x-dynamic is="{row.kind}" text="{row.kind + row.id}"></x-dynamic></li></template></ul>
        <script>const [rows, setRows] = pp.state([{ id: 1, kind: "Pill" }, { id: 2, kind: "Chip" }, { id: 3, kind: "Pill" }]);</script>
      </main>`,
    });
    await settle();
    expect(texts(".row")).toEqual(["Pill1:0+", "[Chip2]", "Pill3:0+"]);
    await click(".pill-inc", 1);
    await click(".flip");
    expect(texts(".row")).toEqual(["Pill3:1+", "[Chip2]", "Pill1:0+"]);
    await click(".turn");
    expect(texts(".row")).toEqual(["Pill3:1+", "Pill2:0+", "Pill1:0+"]);
    await click(".turn");
    expect(texts(".row")).toEqual(["Pill3:1+", "[Chip2]", "Pill1:0+"]);
    expect(log().filter((line) => line.startsWith("out"))).toEqual(["out Pill2"]);
  });
});

describe("a component chosen by a value the page was not sent", () => {
  it("renders nothing, and says once which import the name needs", async () => {
    app.mount({
      ...PILL,
      "src/app/index.html": `<main>
        <button class="tick" onclick="setN(n + 1)">{n}</button>
        <x-dynamic is="{kind}" text="x"></x-dynamic>
        <script>const kind = "Pill"; const [n, setN] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    await click(".tick");
    expect($$(".pill")).toHaveLength(0);
    expect(app.console).toEqual([
      `warn: [PP-WARN] <x-dynamic is="Pill"> in src/app/index.html names no component this page was sent, so it renders nothing. Import it where the tag is written: <!-- import { Pill } from "@/components" -->.`,
    ]);
    app.console.length = 0;
  });
});

describe("props spread down three levels", () => {
  it("carries values and a callback to the leaf, a prop written by name winning at each level", async () => {
    app.mount({
      "src/components/Leaf.html": `<button class="leaf {pp.props.tone}" disabled="{pp.props.disabled}" onclick="pp.props.onPick(pp.props.label)">{pp.props.label}/{pp.props.tone}</button>`,
      "src/components/Mid.html": `<div class="mid"><x-leaf {...rest} tone="{tone ?? 'plain'}"></x-leaf><script>const { tone, ...rest } = pp.props;</script></div>`,
      "src/components/Top.html": `<section class="top"><x-mid {...pp.props} label="{pp.props.label + '!'}"></x-mid></section>`,
      "src/app/index.html": `<main>
        <p class="said">{picked}</p>
        <button class="lock" onclick="setLocked(!locked)">lock</button>
        <template pp-for="item in items"><x-top key="{item.label}" {...item} disabled="{locked}" on-pick="{(label) => setPicked(label)}"></x-top></template>
        <script>
          const [picked, setPicked] = pp.state("");
          const [locked, setLocked] = pp.state(false);
          const items = [{ label: "a", tone: "warm" }, { label: "b" }];
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".leaf")).toEqual(["a!/warm", "b!/plain"]);
    await click(".leaf", 1);
    expect(text(".said")).toBe("b!");
    await click(".lock");
    expect($$<HTMLButtonElement>(".leaf").map((leaf) => leaf.disabled)).toEqual([true, true]);
    await click(".lock");
    await click(".leaf", 0);
    expect(text(".said")).toBe("a!");
  });
});

describe("a value-handing slot among children a component passes on", () => {
  it("hosts the page's render prop inside another component, with values from the middle one", async () => {
    app.mount({
      ...PILL,
      "src/components/Frame.html": `<div class="frame"><span class="frame-n">{n}</span><button class="frame-inc" onclick="setN(n + 1)">+</button><slot /><script>const [n, setN] = pp.state(0);</script></div>`,
      "src/components/Counter.html": `<div class="counter"><button class="counter-inc" onclick="setN(n + 1)">+</button>
        <x-frame><p class="counter-in"><slot count="{n}" double="{n * 2}" /></p></x-frame>
        <script>const [n, setN] = pp.state(1);</script>
      </div>`,
      "src/app/index.html": `<main>
        <button class="tick" onclick="setSuffix(suffix + '.')">tick</button>
        <x-counter><template let="count, double"><b class="shown">{count}x2={double}{suffix}</b><x-pill text="{'c' + count}"></x-pill></template></x-counter>
        <script>const [suffix, setSuffix] = pp.state("");</script>
      </main>`,
    });
    await settle();
    expect(text(".counter-in .shown")).toBe("1x2=2");
    await click(".pill-inc");
    await click(".counter-inc");
    await click(".tick");
    expect(text(".counter-in .shown")).toBe("2x2=4.");
    expect(text(".counter-in .pill")).toBe("c2:1+");
    await click(".frame-inc");
    expect(text(".counter-in .shown")).toBe("2x2=4.");
  });
});
