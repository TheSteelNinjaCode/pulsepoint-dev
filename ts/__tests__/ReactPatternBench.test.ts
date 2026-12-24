import { writeFileSync } from "node:fs";
import inspector from "node:inspector";
import { setImmediate as nodeImmediate } from "node:timers";
import { afterEach, it as vitestIt } from "vitest";

import { $, $$, createAppHarness } from "./fixtures/app-harness.js";

// Timings for React-pattern workloads: a list of stateful components with a
// callback prop, plain keyed rows with handlers, wrappers passing children on,
// and context consumers. Skipped unless asked for, so `npm test` stays fast:
//
//   PP_BENCH=1 npx vitest run ts/__tests__/ReactPatternBench.test.ts
//
// PP_N sets the row count (default 1000), PP_OUT a path for the results as
// JSON, and PP_PROFILE a comma-separated list of scenario names whose measured
// operation is written as `<name>.cpuprofile` into PP_PROFILE_DIR.
//
// jsdom makes DOM work several times dearer than a browser does, so read these
// as before/after ratios for one change, not as frame times.

const it = process.env.PP_BENCH ? vitestIt : vitestIt.skip;

// setTimeout(0) costs ~15ms on Windows; setImmediate has no clamp.
async function settle(): Promise<void> {
  for (let r = 0; r < 3; r++) {
    for (let i = 0; i < 8; i++) await Promise.resolve();
    await new Promise((resolve) => nodeImmediate(resolve));
  }
}

const app = createAppHarness();
afterEach(() => app.teardown());

const N = Number(process.env.PP_N ?? 1000);
const OUT = process.env.PP_OUT ?? "";
const PROFILE = process.env.PP_PROFILE ?? "";
const results: Record<string, number> = {};

async function profiled<T>(name: string, fn: () => Promise<T>): Promise<T> {
  if (!PROFILE.split(",").includes(name)) return fn();
  const session = new inspector.Session();
  session.connect();
  const post = (m: string, p?: object) =>
    new Promise<any>((res, rej) => session.post(m as any, p as any, (e: any, r: any) => (e ? rej(e) : res(r))));
  await post("Profiler.enable");
  await post("Profiler.setSamplingInterval", { interval: 100 });
  await post("Profiler.start");
  const out = await fn();
  const { profile } = await post("Profiler.stop");
  writeFileSync(`${process.env.PP_PROFILE_DIR}/${name}.cpuprofile`, JSON.stringify(profile));
  session.disconnect();
  return out;
}

/**
 * Times a click on what `target` finds: the lookup runs before the clock
 * starts, so a document-wide query is not counted as the render's cost.
 */
/** DOM insertions and removals since the counter was installed: what a render moved, made or dropped. */
let domOps = 0;
{
  const proto = Node.prototype as any;
  for (const method of ["insertBefore", "appendChild", "removeChild", "replaceChild"]) {
    const original = proto[method];
    proto[method] = function (this: Node, ...args: unknown[]) {
      domOps++;
      return original.apply(this, args);
    };
  }
}

async function measure(name: string, target: () => HTMLElement, reps = 9) {
  const times: number[] = [];
  const ops: number[] = [];
  await profiled(name, async () => {
    for (let i = 0; i < reps; i++) {
      const el = target();
      const before = domOps;
      const t = performance.now();
      el.click();
      await settle();
      times.push(performance.now() - t);
      ops.push(domOps - before);
    }
  });
  times.sort((a, b) => a - b);
  ops.sort((a, b) => a - b);
  results[name] = times[Math.floor(times.length / 2)];
  domCounts[name] = ops[Math.floor(ops.length / 2)];
}
const domCounts: Record<string, number> = {};

const TODO_ROW = `<li class="row">
  <span class="label">{pp.props.label}</span><b class="n">{n}</b>
  <button type="button" class="inc" onclick="setN(n + 1)">+</button>
  <button type="button" class="rm" onclick="pp.props.onRemove()">x</button>
  <script>const [n, setN] = pp.state(0);</script></li>`;

const LIST_PAGE = `<!-- import Row from "@/components/Row.html" -->
<main>
  <button id="tick" onclick="setTick(tick + 1)">{tick}</button>
  <button id="rev" onclick="setTodos([...todos].reverse())">r</button>
  <button id="one" onclick="setTodos(todos.map((t, i) => i === 5 ? { ...t, label: t.label + '!' } : t))">o</button>
  <button id="all" onclick="setTodos(todos.map((t) => ({ ...t, label: t.label + '!' })))">a</button>
  <button id="add" onclick="setTodos([...todos, { id: todos.length + 100000 + tick, label: 'new' }])">+</button>
  <button id="pre" onclick="setTodos([{ id: todos.length + 200000 + tick, label: 'new' }, ...todos])">p</button>
  <button id="swap" onclick="setTodos(todos.map((t, i) => i === 1 ? todos[todos.length - 2] : i === todos.length - 2 ? todos[1] : t))">s</button>
  <button id="move" onclick="setTodos([todos[0], ...todos.slice(2, -1), todos[1], todos[todos.length - 1]])">m</button>
  <ul><template pp-for="todo in todos">
    <x-row key="{todo.id}" label="{todo.label}" on-remove="{() => setTodos(todos.filter((t) => t.id !== todo.id))}"></x-row>
  </template></ul>
  <script>
    const [tick, setTick] = pp.state(0);
    const [todos, setTodos] = pp.state(Array.from({ length: ${N} }, (_, i) => ({ id: i, label: 'item ' + i })));
  </script>
</main>`;

it("list of stateful components", { timeout: 300000 }, async () => {
  const files = { "src/components/Row.html": TODO_ROW, "src/app/index.html": LIST_PAGE };
  await profiled("list.mount", async () => {
    const t = performance.now();
    app.mount(files);
    await settle();
    results["list.mount"] = performance.now() - t;
  });
  if ($$(".row").length !== N) throw new Error("rows " + $$(".row").length);
  await measure("list.parentUnrelatedState", () => $("#tick"));
  await measure("list.childOwnState", () => $$(".inc")[7]);
  if ($$(".n")[7].textContent !== "9") throw new Error("child state did not update");
  await measure("list.onePropChange", () => $("#one"));
  await measure("list.allPropsChange", () => $("#all"));
  await measure("list.swapTwo", () => $("#swap"));
  await measure("list.moveOne", () => $("#move"));
  await measure("list.reverse", () => $("#rev"));
  await measure("list.append", () => $("#add"));
  await measure("list.prepend", () => $("#pre"));
  await measure("list.removeOne", () => $$(".rm")[3]);
  // The callback each surviving row holds must still remove that row.
  const target = $$(".label")[40].textContent;
  $$(".rm")[40].click();
  await settle();
  if ($$(".label").some((el) => el.textContent === target)) throw new Error("stale remove callback");
});

it("plain keyed rows with handlers", { timeout: 300000 }, async () => {
  const files = {
    "src/app/index.html": `<main>
      <button id="rev" onclick="setTodos([...todos].reverse())">r</button>
      <button id="pre" onclick="setTodos([{ id: todos.length + 100000, label: 'new' }, ...todos])">p</button>
      <button id="swap" onclick="setTodos(todos.map((t, i) => i === 1 ? todos[todos.length - 2] : i === todos.length - 2 ? todos[1] : t))">s</button>
      <ul><template pp-for="todo in todos">
        <li class="prow" key="{todo.id}"><span class="plabel">{todo.label}</span><button class="prm" onclick="setTodos(todos.filter((t) => t.id !== todo.id))">x</button></li>
      </template></ul>
      <script>const [todos, setTodos] = pp.state(Array.from({ length: ${N} }, (_, i) => ({ id: i, label: 'item ' + i })));</script></main>`,
  };
  app.mount(files);
  await settle();
  await measure("plain.swapTwo", () => $("#swap"));
  await measure("plain.reverse", () => $("#rev"));
  await measure("plain.prepend", () => $("#pre"));
  await measure("plain.removeOne", () => $$(".prm")[3]);
  if ($$(".prow").length !== N) throw new Error("plain rows " + $$(".prow").length);
  const target = $$(".plabel")[40].textContent;
  $$(".prm")[40].click();
  await settle();
  if ($$(".plabel").some((el) => el.textContent === target)) throw new Error("stale row handler");
});

it("two lists that share key values", { timeout: 300000 }, async () => {
  // Ids from two tables: every key appears once in each list.
  const list = (name: string) => `<ul id="${name}"><template pp-for="t in ${name}">
      <li class="trow" key="{t.id}"><span class="tlabel">{t.label}</span><button class="tpick" onclick="set${name.toUpperCase()}(${name}.filter((x) => x.id !== t.id))">x</button></li>
    </template></ul>`;
  const files = {
    "src/app/index.html": `<main>
      <button id="one" onclick="setB(b.map((t, i) => i === 5 ? { ...t, label: t.label + '!' } : t))">o</button>
      <button id="all" onclick="setB(b.map((t) => ({ ...t, label: t.label + '!' })))">a</button>
      ${list("a")}${list("b")}
      <script>
        const seed = (p) => Array.from({ length: ${Math.round(N / 2)} }, (_, i) => ({ id: i, label: p + i }));
        const [a, setA] = pp.state(seed('a'));
        const [b, setB] = pp.state(seed('b'));
      </script></main>`,
  };
  app.mount(files);
  await settle();
  await measure("twin.onePropChange", () => $("#one"));
  await measure("twin.allPropsChange", () => $("#all"));
  if (!$$("#b .tlabel")[5].textContent!.endsWith("!!!!!!!!!!!!!!!!!!")) throw new Error("twin stale " + $$("#b .tlabel")[5].textContent);
  if ($$("#a .tlabel")[5].textContent !== "a5") throw new Error("twin leaked " + $$("#a .tlabel")[5].textContent);
});

it("components with children in a loop", { timeout: 300000 }, async () => {
  const files = {
    "src/components/Panel.html": `<section class="panel"><h3>{pp.props.title}</h3><div class="body"><slot /></div></section>`,
    "src/components/Tile.html": `<!-- import Panel from "./Panel.html" -->
      <div class="tile"><button type="button" class="tinc" onclick="setClicks(clicks + 1)">{clicks}</button>
      <x-panel title="{pp.props.title}"><slot /></x-panel>
      <script>const [clicks, setClicks] = pp.state(0);</script></div>`,
    "src/app/index.html": `<!-- import Tile from "@/components/Tile.html" -->
      <main><button id="inc" onclick="setCount(count + 1)">{count}</button>
      <button id="noop" onclick="setOther(other + 1)">{other}</button>
      <div><template pp-for="item in items">
        <x-tile key="{item}" title="{item}"><em class="kid">{item}{count}</em></x-tile>
      </template></div>
      <script>
        const items = pp.memo(() => Array.from({ length: ${Math.round(N / 2)} }, (_, i) => 'k' + i), []);
        const [count, setCount] = pp.state(0);
        const [other, setOther] = pp.state(0);
      </script></main>`,
  };
  await profiled("slot.mount", async () => {
    const t = performance.now();
    app.mount(files);
    await settle();
    results["slot.mount"] = performance.now() - t;
  });
  if ($$(".kid").length !== Math.round(N / 2)) throw new Error("kids " + $$(".kid").length);
  await measure("slot.parentStateInChildren", () => $("#inc"));
  await measure("slot.parentUnrelatedState", () => $("#noop"));
  await measure("slot.wrapperOwnState", () => $$(".tinc")[4]);
  if (!$$(".kid")[3].textContent!.endsWith("9")) throw new Error("slot content stale: " + $$(".kid")[3].textContent);
});

it("context consumers and prop drilling", { timeout: 300000 }, async () => {
  const files = {
    "src/components/Label.html": `<span class="lbl">{theme}:{pp.props.name}<script>const theme = pp.context(globalThis.BTheme);</script></span>`,
    "src/components/Leaf.html": `<b class="leaf">{pp.props.value}</b>`,
    "src/components/Mid.html": `<!-- import Leaf from "./Leaf.html" --><i class="mid"><x-leaf value="{pp.props.value}"></x-leaf></i>`,
    "src/app/index.html": `<!-- import Label from "@/components/Label.html" -->
      <!-- import Mid from "@/components/Mid.html" -->
      <main><button id="theme" onclick="setTheme(theme + 'x')">t</button>
      <button id="val" onclick="setVal(val + 1)">v</button>
      <button id="noop" onclick="setOther(other + 1)">{other}</button>
      <globalThis.BTheme.Provider value="{theme}">
        <div><template pp-for="name in names"><x-label key="{name}" name="{name}"></x-label></template></div>
      </globalThis.BTheme.Provider>
      <div><template pp-for="name in names"><x-mid key="{name}" value="{name + val}"></x-mid></template></div>
      <script>
        globalThis.BTheme ??= pp.createContext('none');
        const names = pp.memo(() => Array.from({ length: ${Math.round(N / 2)} }, (_, i) => 'n' + i), []);
        const [theme, setTheme] = pp.state('dark');
        const [val, setVal] = pp.state(0);
        const [other, setOther] = pp.state(0);
      </script></main>`,
  };
  await profiled("ctx.mount", async () => {
    const t = performance.now();
    app.mount(files);
    await settle();
    results["ctx.mount"] = performance.now() - t;
  });
  await measure("ctx.providerValueChange", () => $("#theme"));
  await measure("ctx.drilledPropChange", () => $("#val"));
  await measure("ctx.parentUnrelatedState", () => $("#noop"));
  if (!$$(".lbl")[2].textContent!.startsWith("darkxxxxxxxxx:")) throw new Error("ctx stale " + $$(".lbl")[2].textContent);
  if ($$(".leaf")[2].textContent !== "n29") throw new Error("drill stale " + $$(".leaf")[2].textContent);
});

it("report", () => {
  const lines = Object.entries(results).map(
    ([k, v]) => `${k.padEnd(32)} ${v.toFixed(1).padStart(9)} ms${k in domCounts ? `${String(domCounts[k]).padStart(8)} DOM ops` : ""}`,
  );
  const report = lines.join("\n");
  if (OUT) writeFileSync(OUT, JSON.stringify({ ...results, domOps: domCounts }, null, 2));
  process.stdout.write(`\nN=${N}\n${report}\n`);
});
