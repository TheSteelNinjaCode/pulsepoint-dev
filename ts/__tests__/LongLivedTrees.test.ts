import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { nodeOf } from "../ComponentTree.js";
import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// A tree that lives long: components that come and go a thousand times, rows
// that churn, pages left and come back to. What has gone is let go of (its
// element and its component are collected, the listeners and observers it
// took are given back) and what stays does not grow.
// Each test ends with nothing said in the console.

setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;

const app = createAppHarness();
const log = () => (globalThis as any).edgeLog as string[];

const dialog = HTMLDialogElement.prototype as { showModal?: () => void; close?: () => void };
const had = { showModal: dialog.showModal, close: dialog.close };

beforeEach(() => {
  (globalThis as any).edgeLog = [];
  dialog.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  dialog.close ??= function (this: HTMLDialogElement) {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});

afterEach(() => {
  Object.assign(dialog, had);
  try {
    expect(app.console.join("\n")).toBe("");
  } finally {
    app.teardown();
    vi.unstubAllGlobals();
    (globalThis as any).edgeLog = [];
    for (const name of ["Theme", "store", "held"]) delete (globalThis as any)[name];
  }
});

/** Weak references to each element matching `selector` and to the component it is. */
const watch = (selector: string): WeakRef<object>[] =>
  $$(selector).flatMap((element) => {
    const component = nodeOf(element);
    return component ? [new WeakRef(element), new WeakRef(component)] : [new WeakRef(element)];
  });

/** How many of `refs` are still held by something, after the collector ran. */
const held = async (refs: WeakRef<object>[]): Promise<number> => {
  for (let turn = 0; turn < 6; turn++) {
    await settle();
    collect();
  }
  return refs.filter((ref) => ref.deref() !== undefined).length;
};

describe("a component that has gone", () => {
  const toggled = (child: string, extra: Record<string, string> = {}, inner = `<x-child></x-child>`) => ({
    "src/components/Child.html": child,
    ...extra,
    "src/app/index.html": `<main>
      <button class="toggle" onclick="setShow(!show)">toggle</button>
      <button class="bump" onclick="setN(n + 1)">bump {n}</button>
      <globalThis.Theme.Provider value="{n}">
        <template pp-for="k in (show ? [1] : [])">${inner}</template>
      </globalThis.Theme.Provider>
      <script>
        globalThis.Theme ??= pp.createContext(0);
        const [show, setShow] = pp.state(true);
        const [n, setN] = pp.state(0);
        const handle = pp.ref(null);
      </script>
    </main>`,
  });

  const gone = async (selector: string) => {
    const refs = watch(selector);
    expect(refs.length).toBeGreaterThan(0);
    await click(".toggle");
    expect($(selector)).toBeNull();
    await click(".bump");
    expect(await held(refs)).toBe(0);
  };

  it("is collected when it held state, an effect and a handler", async () => {
    app.mount(toggled(`<button class="child" onclick="setN(n + 1)">{n}<script>
      const [n, setN] = pp.state(0);
      pp.effect(() => { const timer = setInterval(() => {}, 1000); return () => clearInterval(timer); }, []);
    </script></button>`));
    await settle();
    await click(".child");
    await gone("x-child");
  });

  it("is collected when it read a context", async () => {
    app.mount(toggled(`<p class="child">{theme}<script>const theme = pp.context(globalThis.Theme);</script></p>`));
    await settle();
    await click(".bump");
    expect(text(".child")).toBe("1");
    await gone("x-child");
  });

  it("is collected when it held children the page wrote, and so are they", async () => {
    app.mount(
      toggled(
        `<section class="child"><slot /></section>`,
        { "src/components/Leaf.html": `<i class="leaf">{pp.props.n}</i>` },
        `<x-child><b class="passed">{n}</b><x-leaf n="{n}"></x-leaf></x-child>`,
      ),
    );
    await settle();
    await click(".bump");
    expect(text(".child")).toBe("11");
    const refs = [...watch("x-child"), ...watch("x-leaf"), ...watch(".passed")];
    await click(".toggle");
    await click(".bump");
    expect(await held(refs)).toBe(0);
  });

  it("is collected when it handed a ref of the page its handle", async () => {
    app.mount(
      toggled(
        `<p class="child">child<script>pp.imperativeHandle(pp.props.handle, () => ({ hello: () => "hi" }), []);</script></p>`,
        {},
        `<x-child handle="{handle}"></x-child>`,
      ),
    );
    await settle();
    await gone("x-child");
  });

  it("is collected when it was an open modal", async () => {
    app.mount(toggled(`<dialog class="child" pp-ref="dialog">modal<script>
      const dialog = pp.ref(null);
      pp.effect(() => { dialog.current.showModal(); }, []);
    </script></dialog>`));
    await settle();
    expect($<HTMLDialogElement>("dialog").open).toBe(true);
    await gone("x-child");
  });

  it("is collected when it followed a store outside the tree, once its effect let go", async () => {
    const listeners = new Set<() => void>();
    (globalThis as any).store = {
      subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)),
    };
    app.mount(toggled(`<p class="child">{ticks}<script>
      const [ticks, setTicks] = pp.state(0);
      pp.effect(() => store.subscribe(() => setTicks((now) => now + 1)), []);
    </script></p>`));
    await settle();
    listeners.forEach((listener) => listener());
    await settle();
    expect(text(".child")).toBe("1");
    const refs = watch("x-child");
    await click(".toggle");
    expect(listeners.size).toBe(0);
    await click(".bump");
    const left = await held(refs);
    expect([left, refs.map((ref) => ref.deref()?.constructor.name ?? "-")]).toEqual([0, ["-", "-"]]);
  });

  it("is collected when an <x-dynamic> chose it", async () => {
    const files = toggled(`<p class="child">chosen</p>`, {}, `<x-dynamic is="{'Child'}"></x-dynamic>`);
    files["src/app/index.html"] = `<!-- import { Child } from "@/components" -->\n${files["src/app/index.html"]}`;
    app.mount(files);
    await settle();
    expect(text(".child")).toBe("chosen");
    const refs = [...watch("x-dynamic"), ...watch(".child")];
    await click(".toggle");
    await click(".bump");
    expect(await held(refs)).toBe(0);
  });

  it("is collected when it threw and a boundary took it out", async () => {
    app.mount({
      "src/components/Bomb.html": `<p class="bomb">ok<script>if (pp.props.armed) throw new Error("boom");</script></p>`,
      "src/components/Boundary.html": `<section class="boundary">
        <template pp-for="k in (error ? [1] : [])"><p class="fallback">caught <button class="retry" onclick="reset()">retry</button></p></template>
        <template pp-for="k in (error ? [] : [1])"><slot /></template>
        <script>const [error, reset] = pp.errorBoundary();</script>
      </section>`,
      "src/app/index.html": `<main>
        <button class="arm" onclick="setArmed(!armed)">arm</button>
        <x-boundary><x-bomb armed="{armed}"></x-bomb></x-boundary>
        <script>const [armed, setArmed] = pp.state(false);</script>
      </main>`,
    });
    await settle();
    const refs = watch("x-bomb");
    await click(".arm");
    expect(text(".fallback")).toBe("caught retry");
    await click(".arm");
    await click(".retry");
    expect(text(".bomb")).toBe("ok");
    expect(await held(refs)).toBe(0);
  });

  it("is collected when a script made its element and took it out again", async () => {
    app.mount({
      "src/components/Child.html": `<p class="child">{pp.props.label}<script>pp.effect(() => () => {}, []);</script></p>`,
      "src/app/index.html": `<main><div class="box"><x-child label="first"></x-child></div></main>`,
    });
    await settle();
    // In a function of its own, so that nothing here holds the element after.
    const make = () => {
      const made = document.createElement("x-child") as HTMLElement & { props: unknown };
      made.props = { label: "made" };
      $(".box").append(made);
    };
    make();
    await settle();
    expect(texts(".child")).toEqual(["first", "made"]);
    const refs = watch("x-child").slice(2);
    expect(refs.length).toBe(2);
    $$("x-child")[1].remove();
    await settle();
    expect(await held(refs)).toBe(0);
  });
});

describe("rows that churn", () => {
  const FILES = {
    "src/components/Row.html": `<li class="row"><button class="pick" onclick="pp.props.onPick(pp.props.row.id)">{pp.props.row.id}:{theme}:{n}</button><slot /><script>
      const theme = pp.context(globalThis.Theme);
      const [n, setN] = pp.state(0);
      pp.effect(() => { edgeLog.push("+"); return () => edgeLog.push("-"); }, []);
    </script></li>`,
    "src/app/index.html": `<main>
      <button class="next" onclick="setGen(gen + 1)">next</button>
      <p class="picked">{picked}</p>
      <globalThis.Theme.Provider value="{gen}">
        <ul><template pp-for="row in rows"><x-row key="{row.id}" row="{row}" on-pick="{(id) => setPicked(id)}"><i class="kid">{row.id}/{gen}</i></x-row></template></ul>
      </globalThis.Theme.Provider>
      <script>
        globalThis.Theme ??= pp.createContext(0);
        const [gen, setGen] = pp.state(0);
        const [picked, setPicked] = pp.state("");
        const rows = Array.from({ length: 5 }, (_, index) => ({ id: "g" + gen + "r" + index }));
      </script>
    </main>`,
  };

  it("leaves none of a hundred generations of rows held", async () => {
    app.mount(FILES);
    await settle();
    const refs: WeakRef<object>[] = [];
    for (let generation = 0; generation < 100; generation++) {
      if (generation % 10 === 0) refs.push(...watch("x-row"), ...watch(".kid"));
      $(".next").click();
      await settle();
    }
    expect(texts(".kid")).toEqual(["g100r0/100", "g100r1/100", "g100r2/100", "g100r3/100", "g100r4/100"]);
    expect(log().filter((entry) => entry === "+").length).toBe(505);
    expect(log().filter((entry) => entry === "-").length).toBe(500);
    expect(await held(refs)).toBe(0);
    await click(".pick", 2);
    expect(text(".picked")).toBe("g100r2");
  });

  it("gives back every listener and observer the generations took", async () => {
    app.mount(FILES);
    await settle();
    for (let generation = 0; generation < 5; generation++) await click(".next");

    // What the document, the window and the body are listened to with, which
    // outlive every row: a listener kept for one that has gone would stay.
    const outlives = (target: EventTarget) => target === document || target === window || target === document.body || target === document.documentElement;
    const kept = new Map<EventTarget, Set<unknown>>();
    const passing = (options: unknown) => typeof options === "object" && options !== null && ((options as AddEventListenerOptions).once === true || (options as AddEventListenerOptions).signal !== undefined);
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation(function (this: EventTarget, type: string, listener: unknown, options?: unknown) {
      if (outlives(this) && !passing(options)) kept.set(this, (kept.get(this) ?? new Set()).add(listener));
      return add.call(this, type, listener as EventListener, options as AddEventListenerOptions);
    });
    vi.spyOn(EventTarget.prototype, "removeEventListener").mockImplementation(function (this: EventTarget, type: string, listener: unknown, options?: unknown) {
      kept.get(this)?.delete(listener);
      return remove.call(this, type, listener as EventListener, options as EventListenerOptions);
    });
    const observing = new Set<MutationObserver>();
    const observe = MutationObserver.prototype.observe;
    const disconnect = MutationObserver.prototype.disconnect;
    vi.spyOn(MutationObserver.prototype, "observe").mockImplementation(function (this: MutationObserver, target: Node, options?: MutationObserverInit) {
      if (target === document || target === document.body || target === document.documentElement) observing.add(this);
      return observe.call(this, target, options);
    });
    vi.spyOn(MutationObserver.prototype, "disconnect").mockImplementation(function (this: MutationObserver) {
      observing.delete(this);
      return disconnect.call(this);
    });

    for (let generation = 0; generation < 50; generation++) await click(".next");
    await click(".pick", 0);
    vi.mocked(EventTarget.prototype.addEventListener).mockRestore();
    vi.mocked(EventTarget.prototype.removeEventListener).mockRestore();
    vi.mocked(MutationObserver.prototype.observe).mockRestore();
    vi.mocked(MutationObserver.prototype.disconnect).mockRestore();

    const left = [...kept.values()].reduce((sum, listeners) => sum + listeners.size, 0);
    expect(left).toBe(0);
    expect(observing.size).toBe(0);
    expect($$("x-row").length).toBe(5);
  });
});

describe("what the document holds for its components", () => {
  const rules = () => document.adoptedStyleSheets.flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText));

  it("is one set of rules however often a styled component and a table's rows come and go", async () => {
    app.mount({
      "src/components/Badge.html": `<span class="badge">{pp.props.label}<style>.badge { color: red; }</style></span>`,
      "src/components/Cells.html": `<td class="cell">{pp.props.label}</td><td class="cell"><x-badge label="{pp.props.label}"></x-badge></td>`,
      "src/app/index.html": `<main>
        <button class="next" onclick="setGen(gen + 1)">next</button>
        <table><tbody><template pp-for="row in rows"><tr key="{row}"><x-cells label="{row}"></x-cells></tr></template></tbody></table>
        <script>
          const [gen, setGen] = pp.state(0);
          const rows = gen % 2 === 0 ? ["a" + gen, "b" + gen] : [];
        </script>
      </main>`,
    });
    await settle();
    const first = rules();
    expect(first.length).toBeGreaterThan(0);
    const sheets = document.adoptedStyleSheets.length;
    for (let generation = 0; generation < 40; generation++) await click(".next");
    expect(texts(".cell")).toEqual(["a40", "a40", "b40", "b40"]);
    expect(rules()).toEqual(first);
    expect(document.adoptedStyleSheets.length).toBe(sheets);
    expect($$("style").length).toBe(0);
  });
});

describe("pages left and come back to", () => {
  const FILES = {
    "src/components/Widget.html": `<p class="widget">{pp.props.label}:{n}<script>
      const [n, setN] = pp.state(0);
      pp.effect(() => { edgeLog.push("+" + pp.props.label); return () => edgeLog.push("-" + pp.props.label); }, []);
    </script></p>`,
    "src/app/layout.html": `<div class="shell"><x-widget label="shell"></x-widget><slot /></div>`,
    "src/app/index.html": `<main class="home"><x-widget label="home"></x-widget></main>`,
    "src/app/other/index.html": `<main class="other"><x-widget label="other"></x-widget><ul><template pp-for="n in [1, 2, 3]"><li key="{n}"><x-widget label="{'row' + n}"></x-widget></li></template></ul></main>`,
  };

  it("holds nothing of a page it left, through forty navigations", async () => {
    app.mount(FILES);
    await settle();
    const refs: WeakRef<object>[] = [];
    const kept = new WeakRef($(".shell x-widget"));
    // The first navigation gives the test document the head a served page has.
    await app.navigate("/other");
    await app.navigate("/");
    const head = document.head.childNodes.length;
    const entries = history.length;
    for (let round = 0; round < 20; round++) {
      if (round % 5 === 0) refs.push(...watch(".home x-widget"), ...watch("main"));
      await app.navigate("/other");
      if (round % 5 === 0) refs.push(...watch(".other x-widget"), ...watch("main"));
      await app.navigate("/");
    }
    expect(texts(".widget")).toEqual(["shell:0", "home:0"]);
    expect(kept.deref()).toBe($(".shell x-widget"));
    expect(document.head.childNodes.length).toBe(head);
    expect(history.length).toBe(entries + 40);
    expect(document.body.children.length).toBe(1);
    expect(log().filter((entry) => entry === "+shell").length).toBe(1);
    expect(log().filter((entry) => entry.startsWith("+")).length - log().filter((entry) => entry.startsWith("-")).length).toBe(2);
    expect(await held(refs)).toBe(0);
  });
});
