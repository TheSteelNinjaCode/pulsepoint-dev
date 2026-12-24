import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// What throws in a growing tree, and where it is caught: a boundary component
// around the children it is given, several components down, in rows, in a
// modal, in a layout; a script, a binding, an effect, a cleanup, a handler, a
// callback prop; a retry, and what the tree around the failure goes on doing.
// A test that expects something said takes it out of the console; each ends
// with nothing else said.

const app = createAppHarness();
const log = () => (globalThis as any).edgeLog as string[];
const said = () => app.console.splice(0);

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
    (globalThis as any).edgeLog = [];
  }
});

/** A boundary as an app writes one: the children it is given, or what it shows instead. */
const BOUNDARY = `<section class="boundary">
  <template pp-for="k in (error ? [1] : [])"><p class="fallback">{pp.props.label ?? "caught"}: {String(error?.message ?? error)} <button class="retry" onclick="reset()">retry</button></p></template>
  <template pp-for="k in (error ? [] : [1])"><slot /></template>
  <script>const [error, reset] = pp.errorBoundary();</script>
</section>`;

/** Throws from its script while `armed`. */
const BOMB = `<p class="bomb">{pp.props.name ?? "bomb"} ok {n}<button class="bomb-inc" onclick="setN(n + 1)">+</button><script>
  const [n, setN] = pp.state(0);
  if (pp.props.armed) throw new Error("boom " + (pp.props.name ?? ""));
</script></p>`;

const COUNTER = `<button class="counter" onclick="setN(n + 1)">{pp.props.label ?? "n"} {n}<script>const [n, setN] = pp.state(0);</script></button>`;

describe("a boundary component around the children it is given", () => {
  const page = (armed: boolean) => ({
    "src/components/Boundary.html": BOUNDARY,
    "src/components/Bomb.html": BOMB,
    "src/components/Counter.html": COUNTER,
    "src/app/index.html": `<main>
      <button class="arm" onclick="setArmed(true)">arm</button>
      <button class="disarm" onclick="setArmed(false)">disarm</button>
      <x-counter label="beside"></x-counter>
      <x-boundary label="B"><x-bomb armed="{armed}" name="one"></x-bomb><x-counter label="inside"></x-counter></x-boundary>
      <script>const [armed, setArmed] = pp.state(${armed});</script>
    </main>`,
  });

  it("shows its fallback for a child that throws while mounting", async () => {
    app.mount(page(true));
    await settle();
    expect(text(".fallback")).toBe("B: boom one retry");
    expect($(".bomb")).toBeNull();
    expect(texts(".counter")).toEqual(["beside 0"]);
  });

  it("shows its fallback for a child that throws on a later render, and the tree beside it goes on", async () => {
    app.mount(page(false));
    await settle();
    await click(".counter", 0);
    await click(".counter", 1);
    await click(".arm");
    expect(text(".fallback")).toBe("B: boom one retry");
    expect(texts(".counter")).toEqual(["beside 1"]);
    await click(".counter", 0);
    expect(texts(".counter")).toEqual(["beside 2"]);
  });

  it("mounts the children anew on a retry once what threw is fixed", async () => {
    app.mount(page(false));
    await settle();
    await click(".bomb-inc");
    await click(".counter", 1);
    expect(text(".bomb")).toBe("one ok 1+");
    await click(".arm");
    await click(".disarm");
    expect(text(".fallback")).toBe("B: boom one retry");
    await click(".retry");
    expect($(".fallback")).toBeNull();
    expect(text(".bomb")).toBe("one ok 0+");
    expect(texts(".counter")).toEqual(["beside 0", "inside 0"]);
  });

  it("shows its fallback again for every retry that still throws, however many", async () => {
    app.mount(page(true));
    await settle();
    for (let attempt = 0; attempt < 8; attempt++) {
      await click(".retry");
      expect(text(".fallback")).toBe("B: boom one retry");
    }
    await click(".disarm");
    await click(".retry");
    expect(text(".bomb")).toBe("one ok 0+");
  });
});

describe("a throw several components down", () => {
  const FILES = {
    "src/components/Boundary.html": BOUNDARY,
    "src/components/Bomb.html": BOMB,
    "src/components/Counter.html": COUNTER,
    "src/components/Shell.html": `<div class="shell"><x-counter label="shell"></x-counter><x-panel armed="{pp.props.armed}"><slot /></x-panel></div>`,
    "src/components/Panel.html": `<div class="panel"><slot /><x-row armed="{pp.props.armed}"></x-row></div>`,
    "src/components/Row.html": `<div class="row"><x-cell armed="{pp.props.armed}"></x-cell></div>`,
    "src/components/Cell.html": `<div class="cell"><x-bomb armed="{pp.props.armed}" name="deep"></x-bomb></div>`,
    "src/app/index.html": `<main>
      <button class="arm" onclick="setArmed(true)">arm</button>
      <button class="disarm" onclick="setArmed(false)">disarm</button>
      <x-boundary label="outer">
        <x-counter label="outer"></x-counter>
        <x-boundary label="inner"><x-shell armed="{armed}"><x-counter label="passed"></x-counter></x-shell></x-boundary>
      </x-boundary>
      <script>const [armed, setArmed] = pp.state(false);</script>
    </main>`,
  };

  it("is caught by the boundary nearest to it, and the one around that keeps what it holds", async () => {
    app.mount(FILES);
    await settle();
    await click(".counter", 0);
    expect(texts(".counter")).toEqual(["outer 1", "shell 0", "passed 0"]);
    await click(".arm");
    expect(texts(".fallback")).toEqual(["inner: boom deep retry"]);
    expect(texts(".counter")).toEqual(["outer 1"]);
    await click(".counter", 0);
    expect(texts(".counter")).toEqual(["outer 2"]);
  });

  it("comes back whole on a retry", async () => {
    app.mount(FILES);
    await settle();
    await click(".arm");
    await click(".disarm");
    await click(".retry");
    expect(texts(".counter")).toEqual(["outer 0", "shell 0", "passed 0"]);
    expect(text(".bomb")).toBe("deep ok 0+");
    await click(".counter", 2);
    expect(texts(".counter")).toEqual(["outer 0", "shell 0", "passed 1"]);
  });

  it("is caught the same when it throws while the page first mounts", async () => {
    app.mount({ ...FILES, "src/app/index.html": FILES["src/app/index.html"].replace("pp.state(false)", "pp.state(true)") });
    await settle();
    expect(texts(".fallback")).toEqual(["inner: boom deep retry"]);
    expect(texts(".counter")).toEqual(["outer 0"]);
  });
});

describe("many children throwing in one render", () => {
  it("is one fallback, and the boundary is not worn out", async () => {
    app.mount({
      "src/components/Boundary.html": BOUNDARY,
      "src/components/Bomb.html": BOMB,
      "src/app/index.html": `<main>
        <button class="arm" onclick="setArmed(true)">arm</button>
        <button class="disarm" onclick="setArmed(false)">disarm</button>
        <x-boundary label="list"><ul><template pp-for="n in rows"><li key="{n}"><x-bomb armed="{armed}" name="{'row' + n}"></x-bomb></li></template></ul></x-boundary>
        <script>const [armed, setArmed] = pp.state(false); const rows = Array.from({ length: 20 }, (_, i) => i);</script>
      </main>`,
    });
    await settle();
    expect($$(".bomb").length).toBe(20);
    await click(".arm");
    expect(texts(".fallback").length).toBe(1);
    expect(text(".fallback")).toMatch(/^list: boom row\d+ retry$/);
    await click(".retry");
    expect(texts(".fallback").length).toBe(1);
    await click(".disarm");
    await click(".retry");
    expect($$(".bomb").length).toBe(20);
  });

  it("is each boundary's own fallback when they stand side by side", async () => {
    app.mount({
      "src/components/Boundary.html": BOUNDARY,
      "src/components/Bomb.html": BOMB,
      "src/app/index.html": `<main>
        <button class="arm" onclick="setArmed('b')">arm</button>
        <template pp-for="name in ['a', 'b', 'c']"><x-boundary key="{name}" label="{name}"><x-bomb armed="{armed === name}" name="{name}"></x-bomb></x-boundary></template>
        <script>const [armed, setArmed] = pp.state("");</script>
      </main>`,
    });
    await settle();
    await click(".bomb-inc", 2);
    await click(".arm");
    expect(texts(".boundary")).toEqual(["a ok 0+", "b: boom b retry", "c ok 1+"]);
  });
});

describe("what is thrown", () => {
  const thrower = (thrown: string) => ({
    "src/components/Boundary.html": BOUNDARY,
    "src/components/Thrower.html": `<p class="thrower">fine<script>if (pp.props.armed) throw ${thrown};</script></p>`,
    "src/app/index.html": `<main>
      <button class="arm" onclick="setArmed(true)">arm</button>
      <button class="disarm" onclick="setArmed(false)">disarm</button>
      <x-boundary><x-thrower armed="{armed}"></x-thrower></x-boundary>
      <script>const [armed, setArmed] = pp.state(false);</script>
    </main>`,
  });

  it.each([
    ["a string", `"just text"`, "caught: just text retry"],
    ["an object", `{ message: "an object" }`, "caught: an object retry"],
    ["a number", `404`, "caught: 404 retry"],
  ])("is the boundary's error when it is %s", async (_what, thrown, shown) => {
    app.mount(thrower(thrown));
    await settle();
    await click(".arm");
    expect(text(".fallback")).toBe(shown);
    await click(".disarm");
    await click(".retry");
    expect(text(".thrower")).toBe("fine");
  });

  it.each([["null", "null"], ["undefined", "undefined"], ["zero", "0"], ["an empty string", `""`]])(
    "is caught when it is %s, which says no error by itself",
    async (_what, thrown) => {
      app.mount(thrower(thrown));
      await settle();
      await click(".arm");
      expect($$(".fallback").length).toBe(1);
      expect($(".thrower")).toBeNull();
      await click(".disarm");
      await click(".retry");
      expect(text(".thrower")).toBe("fine");
    },
  );
});

describe("a throw outside a render", () => {
  const FILES = (child: string) => ({
    "src/components/Boundary.html": BOUNDARY,
    "src/components/Counter.html": COUNTER,
    "src/components/Child.html": child,
    "src/components/Wrap.html": `<div class="wrap"><slot /></div>`,
    "src/app/index.html": `<main>
      <button class="arm" onclick="setArmed(true)">arm</button>
      <button class="disarm" onclick="setArmed(false)">disarm</button>
      <button class="hide" onclick="setShow(false)">hide</button>
      <x-counter label="beside"></x-counter>
      <x-boundary><x-wrap><template pp-for="k in (show ? [1] : [])"><x-child armed="{armed}" on-tell="{() => { throw new Error('page refused'); }}"></x-child></template></x-wrap></x-boundary>
      <script>const [armed, setArmed] = pp.state(false); const [show, setShow] = pp.state(true);</script>
    </main>`,
  });

  it("in an effect is caught by the boundary around the component", async () => {
    app.mount(FILES(`<p class="child">child<script>pp.effect(() => { if (pp.props.armed) throw new Error("effect failed"); }, [pp.props.armed]);</script></p>`));
    await settle();
    await click(".arm");
    expect(text(".fallback")).toBe("caught: effect failed retry");
    await click(".disarm");
    await click(".retry");
    expect(text(".child")).toBe("child");
  });

  it("in a layout effect is caught by the boundary around the component", async () => {
    app.mount(FILES(`<p class="child">child<script>pp.layoutEffect(() => { if (pp.props.armed) throw new Error("layout failed"); }, [pp.props.armed]);</script></p>`));
    await settle();
    await click(".arm");
    expect(text(".fallback")).toBe("caught: layout failed retry");
  });

  it("in a cleanup that runs for a changed dependency is caught by the boundary", async () => {
    app.mount(FILES(`<p class="child">child<script>pp.effect(() => () => { throw new Error("cleanup failed"); }, [pp.props.armed]);</script></p>`));
    await settle();
    await click(".arm");
    expect(text(".fallback")).toBe("caught: cleanup failed retry");
    said();
  });

  it("in a cleanup that runs as the component goes is said, and the component is gone all the same", async () => {
    app.mount(FILES(`<p class="child">child<x-counter label="within"></x-counter><script>
      pp.effect(() => () => { edgeLog.push("first"); throw new Error("cleanup failed"); }, []);
      pp.effect(() => () => { edgeLog.push("second"); }, []);
    </script></p>`));
    await settle();
    await click(".hide");
    expect($(".child")).toBeNull();
    expect(log()).toEqual(["first", "second"]);
    expect($(".fallback")).toBeNull();
    expect(said()).toEqual([expect.stringMatching(/^error: \[PP-ERROR\] An effect cleanup of <x-child> .* threw while it was removed/)]);
    await click(".counter", 0);
    expect(texts(".counter")).toEqual(["beside 1"]);
  });

  it("in a handler is said, changes what it set before it threw, and the tree goes on", async () => {
    app.mount(FILES(`<p class="child"><button class="go" onclick="setN(n + 1); nothing.here()">go {n}</button><script>const [n, setN] = pp.state(0);</script></p>`));
    await settle();
    await click(".go");
    expect(said()).toEqual([expect.stringMatching(/^error: \[PP-ERROR\] Handler failed: setN\(n \+ 1\); nothing\.here\(\) in <x-child>/)]);
    expect(text(".go")).toBe("go 1");
    expect($(".fallback")).toBeNull();
    await click(".go");
    expect(text(".go")).toBe("go 2");
    said();
  });

  it("in a callback prop the page wrote is said as the handler that called it", async () => {
    app.mount(FILES(`<p class="child"><button class="go" onclick="pp.props.onTell()">go</button></p>`));
    await settle();
    await click(".go");
    expect(said()).toEqual([expect.stringMatching(/^error: \[PP-ERROR\] Handler failed: pp\.props\.onTell\(\) in <x-child>.*page refused/)]);
    expect($(".fallback")).toBeNull();
    expect(text(".child")).toBe("go");
  });

  it("in a callback prop called from the child's effect is caught by the boundary around the child", async () => {
    app.mount(FILES(`<p class="child">child<script>pp.effect(() => { if (pp.props.armed) pp.props.onTell(); }, [pp.props.armed]);</script></p>`));
    await settle();
    await click(".arm");
    expect(text(".fallback")).toBe("caught: page refused retry");
  });

  it("in a state initializer or a memo is caught as a render's", async () => {
    app.mount(FILES(`<p class="child">{value}<script>const value = pp.memo(() => { if (pp.props.armed) throw new Error("memo failed"); return "fine"; }, [pp.props.armed]);</script></p>`));
    await settle();
    expect(text(".child")).toBe("fine");
    await click(".arm");
    expect(text(".fallback")).toBe("caught: memo failed retry");
  });
});

describe("a throw with no boundary around it", () => {
  const FILES = {
    "src/components/Bomb.html": BOMB,
    "src/components/Counter.html": COUNTER,
    "src/components/Wrap.html": `<div class="wrap"><x-counter label="wrap"></x-counter><slot /></div>`,
    "src/app/index.html": `<main>
      <button class="arm" onclick="setArmed(true)">arm</button>
      <button class="disarm" onclick="setArmed(false)">disarm</button>
      <p class="armed">{armed ? "armed" : "safe"}</p>
      <x-wrap><x-bomb armed="{armed}" name="lone"></x-bomb><x-counter label="after"></x-counter></x-wrap>
      <script>const [armed, setArmed] = pp.state(false);</script>
    </main>`,
  };

  it("is said once per failed render, and everything around the component goes on", async () => {
    app.mount(FILES);
    await settle();
    await click(".counter", 1);
    await click(".arm");
    expect(said()).toEqual([expect.stringMatching(/^error: \[PP-ERROR\] Render of <x-bomb> \(src\/components\/Bomb\.html\) failed/)]);
    expect(text(".armed")).toBe("armed");
    expect(texts(".counter")).toEqual(["wrap 0", "after 1"]);
    await click(".counter", 0);
    expect(texts(".counter")).toEqual(["wrap 1", "after 1"]);
  });

  it("renders the component again once its props no longer make it throw", async () => {
    app.mount(FILES);
    await settle();
    await click(".bomb-inc");
    await click(".arm");
    said();
    await click(".disarm");
    expect(text(".bomb")).toBe("lone ok 1+");
    await click(".bomb-inc");
    expect(text(".bomb")).toBe("lone ok 2+");
  });

  it("mounts the siblings written after a component that throws while mounting", async () => {
    app.mount({ ...FILES, "src/app/index.html": FILES["src/app/index.html"].replace("pp.state(false)", "pp.state(true)") });
    await settle();
    expect(said()).toEqual([expect.stringMatching(/^error: \[PP-ERROR\] Render of <x-bomb>/)]);
    expect(texts(".counter")).toEqual(["wrap 0", "after 0"]);
    await click(".disarm");
    expect(text(".bomb")).toBe("lone ok 0+");
  });
});

describe("a component that threw and renders again", () => {
  const HOOKED = `<p class="hooked">{label}:{n}:{doubled}<button class="hooked-inc" onclick="setN(n + 1)">+</button><script>
    const [n, setN] = pp.state(1);
    const label = pp.memo(() => "L" + pp.props.name, [pp.props.name]);
    pp.effect(() => { edgeLog.push("before " + n); return () => edgeLog.push("undo before " + n); }, [n]);
    if (pp.props.armed) throw new Error("mid script");
    const doubled = pp.memo(() => n * 2, [n]);
    const [m] = pp.state("m");
    pp.effect(() => { edgeLog.push("after " + n); }, [n]);
  </script></p>`;
  const FILES = (armed: boolean) => ({
    "src/components/Hooked.html": HOOKED,
    "src/components/Shown.html": `<i class="shown">{pp.props.armed ? "armed" : "safe"}</i>`,
    "src/app/index.html": `<main>
      <button class="arm" onclick="setArmed(true)">arm</button>
      <button class="disarm" onclick="setArmed(false)">disarm</button>
      <x-shown armed="{armed}"></x-shown><x-hooked armed="{armed}" name="h"></x-hooked><x-shown armed="{armed}"></x-shown>
      <script>const [armed, setArmed] = pp.state(${armed});</script>
    </main>`,
  });

  it("keeps the state of every hook, those after where it threw too, and warns of no hook order", async () => {
    app.mount(FILES(false));
    await settle();
    await click(".hooked-inc");
    expect(text(".hooked")).toBe("Lh:2:4+");
    await click(".arm");
    expect(said()).toEqual([expect.stringMatching(/^error: \[PP-ERROR\] Render of <x-hooked>/)]);
    expect(texts(".shown")).toEqual(["armed", "armed"]);
    await click(".disarm");
    expect(text(".hooked")).toBe("Lh:2:4+");
    expect(texts(".shown")).toEqual(["safe", "safe"]);
    await click(".hooked-inc");
    expect(text(".hooked")).toBe("Lh:3:6+");
    expect(log()).toEqual(["before 1", "after 1", "undo before 1", "before 2", "after 2", "undo before 2", "before 3", "after 3"]);
  });

  it("mounts whole when it threw the first time it rendered", async () => {
    app.mount(FILES(true));
    await settle();
    expect(said()).toEqual([expect.stringMatching(/^error: \[PP-ERROR\] Render of <x-hooked>/)]);
    expect(texts(".shown")).toEqual(["armed", "armed"]);
    await click(".disarm");
    expect(text(".hooked")).toBe("Lh:1:2+");
    await click(".hooked-inc");
    expect(text(".hooked")).toBe("Lh:2:4+");
    expect(log()).toEqual(["before 1", "after 1", "undo before 1", "before 2", "after 2"]);
  });
});

describe("a boundary that resets itself", () => {
  it("shows its children again when the key it is given changes", async () => {
    app.mount({
      "src/components/Bomb.html": BOMB,
      "src/components/Boundary.html": `<section class="boundary">
        <template pp-for="k in (error ? [1] : [])"><p class="fallback">caught: {error.message}</p></template>
        <template pp-for="k in (error ? [] : [1])"><slot /></template>
        <script>
          const [error, reset] = pp.errorBoundary();
          pp.effect(() => { reset(); }, [pp.props.resetKey]);
        </script>
      </section>`,
      "src/app/index.html": `<main>
        <button class="next" onclick="setId(id + 1)">next</button>
        <x-boundary reset-key="{id}"><x-bomb armed="{id % 2 === 1}" name="{'item' + id}"></x-bomb></x-boundary>
        <script>const [id, setId] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(text(".bomb")).toBe("item0 ok 0+");
    await click(".next");
    expect(text(".fallback")).toBe("caught: boom item1");
    await click(".next");
    expect($(".fallback")).toBeNull();
    expect(text(".bomb")).toBe("item2 ok 0+");
    await click(".next");
    expect(text(".fallback")).toBe("caught: boom item3");
    await click(".next");
    expect(text(".bomb")).toBe("item4 ok 0+");
  });

  it("renders nothing for a list whose source throws, says so, and shows the list once it can", async () => {
    app.mount({
      "src/components/List.html": `<ul class="list"><template pp-for="item in pp.props.items.filter((item) => item.on)"><li key="{item.id}" class="item">{item.id}</li></template></ul>`,
      "src/app/index.html": `<main>
        <button class="lose" onclick="setItems(null)">lose</button>
        <button class="find" onclick="setItems([{ id: 'c', on: true }])">find</button>
        <x-list items="{items}"></x-list>
        <script>const [items, setItems] = pp.state([{ id: "a", on: true }, { id: "b", on: false }]);</script>
      </main>`,
    });
    await settle();
    expect(texts(".item")).toEqual(["a"]);
    await click(".lose");
    expect(said().length).toBe(1);
    await click(".find");
    expect(texts(".item")).toEqual(["c"]);
  });
});

describe("a fallback that throws itself", () => {
  it("is caught by the boundary around that one", async () => {
    app.mount({
      "src/components/Boundary.html": BOUNDARY,
      "src/components/Bomb.html": BOMB,
      "src/components/Broken.html": `<section class="broken">
        <template pp-for="k in (error ? [1] : [])"><p>{nothing.here}</p></template>
        <template pp-for="k in (error ? [] : [1])"><slot /></template>
        <script>const [error] = pp.errorBoundary(); if (error) throw new Error("fallback failed");</script>
      </section>`,
      "src/app/index.html": `<main>
        <button class="arm" onclick="setArmed(true)">arm</button>
        <x-boundary label="outer"><x-broken><x-bomb armed="{armed}"></x-bomb></x-broken></x-boundary>
        <script>const [armed, setArmed] = pp.state(false);</script>
      </main>`,
    });
    await settle();
    await click(".arm");
    expect(text(".fallback")).toBe("outer: fallback failed retry");
    expect($(".broken")).toBeNull();
  });
});

describe("a boundary where trees get deep", () => {
  it("shows its fallback inside the open modal the failure is in, and the modal still closes", async () => {
    app.mount({
      "src/components/Boundary.html": BOUNDARY,
      "src/components/Bomb.html": BOMB,
      "src/components/Modal.html": `<dialog pp-ref="dialog" onclose="pp.props.onClose()"><slot /><button class="close" onclick="pp.props.onClose()">close</button><script>
        const dialog = pp.ref(null);
        pp.effect(() => {
          if (pp.props.open && !dialog.current.open) dialog.current.showModal();
          if (!pp.props.open && dialog.current.open) dialog.current.close();
        }, [pp.props.open]);
      </script></dialog>`,
      "src/app/index.html": `<main>
        <button class="open" onclick="setOpen(true)">open</button>
        <x-modal open="{open}" on-close="{() => setOpen(false)}">
          <x-boundary label="modal"><x-bomb armed="{armed}"></x-bomb><button class="arm" onclick="setArmed(true)">arm</button></x-boundary>
        </x-modal>
        <script>const [open, setOpen] = pp.state(false); const [armed, setArmed] = pp.state(false);</script>
      </main>`,
    });
    await settle();
    await click(".open");
    expect($<HTMLDialogElement>("dialog").open).toBe(true);
    await click(".arm");
    expect(text("dialog .fallback")).toBe("modal: boom retry");
    expect($<HTMLDialogElement>("dialog").open).toBe(true);
    await click(".close");
    expect($<HTMLDialogElement>("dialog").open).toBe(false);
  });

  it("catches the component an <x-dynamic> chose, and shows the next one chosen after a retry", async () => {
    app.mount({
      "src/components/Boundary.html": BOUNDARY,
      "src/components/Bomb.html": BOMB,
      "src/components/Counter.html": COUNTER,
      "src/app/index.html": `<!-- import { Bomb, Counter } from "@/components" -->
      <main>
        <button class="pick" onclick="setPicked('Counter')">pick</button>
        <x-boundary><x-dynamic is="{picked}" armed></x-dynamic></x-boundary>
        <script>const [picked, setPicked] = pp.state("Bomb");</script>
      </main>`,
    });
    await settle();
    expect(text(".fallback")).toBe("caught: boom retry");
    await click(".pick");
    await click(".retry");
    expect(text(".counter")).toBe("n 0");
  });

  it("catches a consumer that throws for the value a provider above the boundary gives it", async () => {
    app.mount({
      "src/components/Boundary.html": BOUNDARY,
      "src/components/Reader.html": `<p class="reader">{user.name}<script>const user = pp.context(globalThis.User);</script></p>`,
      "src/components/Wrap.html": `<div class="wrap"><slot /></div>`,
      "src/app/index.html": `<main>
        <button class="out" onclick="setUser(null)">out</button>
        <button class="in" onclick="setUser({ name: 'Bo' })">in</button>
        <globalThis.User.Provider value="{user}"><x-boundary><x-wrap><x-reader></x-reader></x-wrap></x-boundary></globalThis.User.Provider>
        <script>globalThis.User ??= pp.createContext(null); const [user, setUser] = pp.state({ name: "Ada" });</script>
      </main>`,
    });
    await settle();
    expect(text(".reader")).toBe("Ada");
    await click(".out");
    expect($$(".fallback").length).toBe(1);
    await click(".in");
    await click(".retry");
    expect(text(".reader")).toBe("Bo");
  });

  it("catches a binding among passed children in the boundary around the component that wrote it", async () => {
    app.mount({
      "src/components/Boundary.html": BOUNDARY,
      "src/components/Card.html": `<div class="card"><x-boundary label="inner"><p class="name">{pp.props.user.name}</p></x-boundary></div>`,
      "src/app/index.html": `<main>
        <button class="out" onclick="setUser(null)">out</button>
        <button class="in" onclick="setUser({ name: 'Bo' })">in</button>
        <x-boundary label="outer"><x-card user="{user}"></x-card></x-boundary>
        <script>const [user, setUser] = pp.state({ name: "Ada" });</script>
      </main>`,
    });
    await settle();
    expect(text(".name")).toBe("Ada");
    await click(".out");
    expect(texts(".fallback").map((shown) => shown.split(":")[0])).toEqual(["outer"]);
    await click(".in");
    await click(".retry");
    expect(text(".name")).toBe("Bo");
  });

  it("catches a row that throws as it is added to a list already on the page", async () => {
    app.mount({
      "src/components/Boundary.html": BOUNDARY,
      "src/components/Bomb.html": BOMB,
      "src/app/index.html": `<main>
        <button class="add" onclick="setRows([...rows, { id: rows.length, bad: rows.length === 2 }])">add</button>
        <button class="mend" onclick="setRows(rows.map((row) => ({ ...row, bad: false })))">mend</button>
        <x-boundary><ul><template pp-for="row in rows"><li key="{row.id}"><x-bomb armed="{row.bad}" name="{'r' + row.id}"></x-bomb></li></template></ul></x-boundary>
        <script>const [rows, setRows] = pp.state([{ id: 0, bad: false }]);</script>
      </main>`,
    });
    await settle();
    await click(".add");
    expect($$(".bomb").length).toBe(2);
    await click(".add");
    expect(text(".fallback")).toBe("caught: boom r2 retry");
    await click(".mend");
    await click(".retry");
    expect(texts(".bomb")).toEqual(["r0 ok 0+", "r1 ok 0+", "r2 ok 0+"]);
  });
});

describe("a layout that catches what its pages throw", () => {
  const FILES = {
    "src/app/layout.html": `<div class="shell">
      <p class="path">{path}</p>
      <template pp-for="k in (error ? [1] : [])"><p class="fallback">page failed: {error.message}</p></template>
      <template pp-for="k in (error ? [] : [1])"><slot /></template>
      <script>
        const path = pp.pathname();
        const [error, reset] = pp.errorBoundary();
        pp.effect(() => { reset(); }, [path]);
      </script>
    </div>`,
    "src/app/index.html": `<main class="home">home</main>`,
    "src/app/bad/index.html": `<main class="bad">bad<script>throw new Error("bad page");</script></main>`,
    "src/app/good/index.html": `<main class="good">good</main>`,
  };

  it("shows the next page after one that threw, once it resets for the new path", async () => {
    app.mount(FILES);
    await settle();
    await app.navigate("/bad");
    expect(text(".fallback")).toBe("page failed: bad page");
    await app.navigate("/good");
    expect($(".fallback")).toBeNull();
    expect(text("main")).toBe("good");
    expect(text(".path")).toBe("/good");
    await app.back();
    expect(text(".fallback")).toBe("page failed: bad page");
    await app.back();
    expect(text("main")).toBe("home");
  });

  it("shows its fallback for a page that throws on first load, and the next page after a navigation", async () => {
    app.mount(FILES, "/bad");
    await settle();
    expect(text(".fallback")).toBe("page failed: bad page");
    await app.navigate("/good");
    expect(text("main")).toBe("good");
  });
});
