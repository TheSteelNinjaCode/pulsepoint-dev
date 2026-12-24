import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts, type } from "./fixtures/app-harness.js";

// Effects, renders and native events in a growing tree: the order handlers
// run in as an event bubbles through components, events that do not bubble,
// a handler that removes what it bubbles through, how often each script and
// effect runs when state changes somewhere else in the tree, callbacks kept
// from an earlier render, and effects that read the children placed in them.
// Each test ends with nothing said in the console.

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

const fire = async (selector: string, event: Event, index = 0) => {
  $$(selector)[index].dispatchEvent(event);
  await settle();
};

describe("an event bubbling up through components", () => {
  const FILES = {
    "src/components/Leaf.html": `<button class="leaf" onclick="edgeLog.push('leaf'); pp.props.onPick?.(event.type)">leaf</button>`,
    "src/components/Mid.html": `<div class="mid" onclick="edgeLog.push('mid'); if (pp.props.stop) event.stopPropagation()"><x-leaf on-pick="{pp.props.onPick}"></x-leaf><slot /></div>`,
    "src/components/Top.html": `<section class="top" onclick="edgeLog.push('top')"><x-mid stop="{pp.props.stop}" on-pick="{pp.props.onPick}"><slot /></x-mid></section>`,
    "src/app/index.html": `<main onclick="edgeLog.push('page')">
      <button class="stop" onclick="event.stopPropagation(); setStop(!stop)">stop</button>
      <p class="said">{said}</p>
      <x-top stop="{stop}" on-pick="{(kind) => setSaid(said + kind)}"><em class="kid" onclick="edgeLog.push('kid')">kid</em></x-top>
      <script>const [stop, setStop] = pp.state(false); const [said, setSaid] = pp.state("");</script>
    </main>`,
  };

  it("runs each component's handler innermost first, then the page's", async () => {
    app.mount(FILES);
    await settle();
    await click(".leaf");
    expect(log()).toEqual(["leaf", "mid", "top", "page"]);
    expect(text(".said")).toBe("click");
  });

  it("runs a handler written on passed children before the handlers of the components holding them", async () => {
    app.mount(FILES);
    await settle();
    await click(".kid");
    expect(log()).toEqual(["kid", "mid", "top", "page"]);
  });

  it("stops where a component in the middle stops it", async () => {
    app.mount(FILES);
    await settle();
    await click(".stop");
    expect(log()).toEqual([]);
    await click(".leaf");
    expect(log()).toEqual(["leaf", "mid"]);
  });
});

describe("events that do not bubble, deep in the tree", () => {
  it("reach the handler written on the element, in a leaf and on passed children", async () => {
    app.mount({
      "src/components/Field.html": `<label class="field"><input class="field-input" onfocus="pp.props.onNote('focus')" onblur="pp.props.onNote('blur')" onmouseenter="pp.props.onNote('enter')" onmouseleave="pp.props.onNote('leave')"><slot /></label>`,
      "src/components/Wrap.html": `<div class="wrap"><x-field on-note="{pp.props.onNote}"><slot /></x-field></div>`,
      "src/app/index.html": `<main>
        <p class="said">{notes.join(",")}</p>
        <x-wrap on-note="{(note) => setNotes([...notes, note])}">
          <details class="more" ontoggle="setNotes([...notes, 'toggle'])"><summary>more</summary></details>
          <img class="pic" alt="" onerror="setNotes([...notes, 'error'])" onload="setNotes([...notes, 'load'])">
          <div class="pane" onscroll="setNotes([...notes, 'scroll'])"></div>
        </x-wrap>
        <script>const [notes, setNotes] = pp.state([]);</script>
      </main>`,
    });
    await settle();
    await fire(".field-input", new Event("focus"));
    await fire(".field-input", new Event("blur"));
    await fire(".field-input", new Event("mouseenter"));
    await fire(".field-input", new Event("mouseleave"));
    await fire(".more", new Event("toggle"));
    await fire(".pic", new Event("error"));
    await fire(".pic", new Event("load"));
    await fire(".pane", new Event("scroll"));
    expect(text(".said")).toBe("focus,blur,enter,leave,toggle,error,load,scroll");
  });
});

describe("a handler that removes what the event is bubbling through", () => {
  // A discrete event commits what the handlers below it set before the next
  // handler runs, so the panel is gone by the time the click reaches it: its
  // handler is dropped with it, and the page still hears the click.
  it("drops the handler of the component it removed, and the page hears the event once", async () => {
    app.mount({
      "src/components/Close.html": `<button class="close" onclick="edgeLog.push('close'); pp.props.onClose()">x</button>`,
      "src/components/Panel.html": `<aside class="panel" onclick="edgeLog.push('panel ' + n); setN(n + 1)"><x-close on-close="{pp.props.onClose}"></x-close><slot /><script>
        const [n, setN] = pp.state(0);
        pp.effect(() => () => edgeLog.push("panel out"), []);
      </script></aside>`,
      "src/app/index.html": `<main onclick="edgeLog.push('page')">
        <button class="show" onclick="event.stopPropagation(); setShown(true)">show</button>
        <template pp-for="x in shown ? [1] : []"><x-panel key="p" on-close="{() => setShown(false)}"><b class="kid">kid</b></x-panel></template>
        <script>const [shown, setShown] = pp.state(true);</script>
      </main>`,
    });
    await settle();
    await click(".close");
    expect($$(".panel")).toHaveLength(0);
    expect(log()).toEqual(["close", "panel out", "page"]);
    await click(".show");
    await click(".kid");
    expect(log().slice(3)).toEqual(["panel 0", "page"]);
  });
});

describe("how often scripts and effects run across the tree", () => {
  const COUNTED = {
    "src/components/Leaf.html": `<i class="leaf">{pp.props.label}:{n}<button class="leaf-inc" onclick="setN(n + 1)">+</button><script>
      edgeLog.push("leaf script " + pp.props.label);
      const [n, setN] = pp.state(0);
    </script></i>`,
    "src/components/Box.html": `<div class="box"><span class="box-n">{n}</span><button class="box-inc" onclick="setN(n + 1)">+</button><slot /><script>
      edgeLog.push("box script");
      const [n, setN] = pp.state(0);
    </script></div>`,
    "src/components/Outer.html": `<section class="outer"><x-box><div class="outer-in"><slot /></div></x-box><script>edgeLog.push("outer script");</script></section>`,
  };

  // As in React, a component given other components as children renders
  // when their writer does; what it holds renders only for changed props.
  it("runs the scripts of the component that changed and of those it changed the props of", async () => {
    app.mount({
      ...COUNTED,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">{count}</button>
        <button class="page-other" onclick="setOther(other + 1)">{other}</button>
        <x-outer><x-leaf label="{'a' + count}"></x-leaf><x-leaf label="fixed"></x-leaf></x-outer>
        <script>
          edgeLog.push("page script");
          const [count, setCount] = pp.state(0);
          const [other, setOther] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    expect([...log()].sort()).toEqual(["box script", "leaf script a0", "leaf script fixed", "outer script", "page script"]);
    log().length = 0;

    await click(".leaf-inc", 1);
    expect(log()).toEqual(["leaf script fixed"]);
    log().length = 0;

    await click(".box-inc");
    expect(log()).toEqual(["box script"]);
    log().length = 0;

    await click(".page-other");
    expect(log()).toEqual(["page script", "box script"]);
    log().length = 0;

    await click(".page-inc");
    expect(log()).toEqual(["page script", "box script", "leaf script a1"]);
    expect(texts(".leaf")).toEqual(["a1:0+", "fixed:1+"]);
  });

  // One handler's state changes are one batch, rendered from the page down: the
  // child is rendered by its parent, with its new props and its new state at once.
  it("renders the page, the holder and a deep child once each when one handler sets the child's state and the page's", async () => {
    app.mount({
      ...COUNTED,
      "src/components/Both.html": `<button class="both" onclick="setN(n + 1); pp.props.onBump(); setN((x) => x + 1); pp.props.onBump()">{n}<script>
        edgeLog.push("both script");
        const [n, setN] = pp.state(0);
      </script></button>`,
      "src/app/index.html": `<main>
        <p class="count">{count}</p>
        <x-outer><x-both on-bump="{() => setCount((c) => c + 1)}"></x-both></x-outer>
        <script>
          edgeLog.push("page script");
          const [count, setCount] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    log().length = 0;
    await click(".both");
    expect(text(".both")).toBe("2");
    expect(text(".count")).toBe("2");
    expect(log()).toEqual(["page script", "box script", "both script"]);
  });
});

describe("state set in several components at once", () => {
  const TREE = {
    "src/components/Cell.html": `<button class="cell" onclick="setN(n + 1); pp.props.onTouch?.()">{pp.props.name}{n}<script>
      const [n, setN] = pp.state(0);
      edgeLog.push("cell " + pp.props.name + n);
      pp.effect(() => () => edgeLog.push("cell out " + pp.props.name), []);
    </script></button>`,
    "src/components/Mid.html": `<div class="mid"><x-cell name="{pp.props.name}" on-touch="{pp.props.onTouch}"></x-cell><script>edgeLog.push("mid " + pp.props.name);</script></div>`,
  };

  it("renders a grandchild that set its own state once when the page above renders the same props again", async () => {
    app.mount({
      ...TREE,
      "src/app/index.html": `<main>
        <p class="count">{count}</p>
        <x-mid name="a" on-touch="{touch}"></x-mid>
        <script>
          const [count, setCount] = pp.state(0);
          const touch = pp.memo(() => () => setCount((c) => c + 1), []);
          edgeLog.push("page " + count);
        </script>
      </main>`,
    });
    await settle();
    log().length = 0;
    await click(".cell");
    expect(log()).toEqual(["page 1", "cell a1"]);
    expect(text(".cell")).toBe("a1");
    expect(text(".count")).toBe("1");
  });

  it("does not render a child whose own state changed in the handler that had its parent remove it", async () => {
    app.mount({
      ...TREE,
      "src/app/index.html": `<main>
        <p class="left">{rows.join("")}</p>
        <template pp-for="row in rows"><x-mid key="{row}" name="{row}" on-touch="{() => setRows(rows.filter((r) => r !== row))}"></x-mid></template>
        <script>const [rows, setRows] = pp.state(["a", "b", "c"]);</script>
      </main>`,
    });
    await settle();
    log().length = 0;
    await click(".cell", 1);
    expect(log()).toEqual(["cell out b"]);
    expect(texts(".cell")).toEqual(["a0", "c0"]);
    expect(text(".left")).toBe("ac");
  });

  it("renders two siblings and their parent once each when one handler reaches all three", async () => {
    app.mount({
      "src/components/Meter.html": `<i class="meter">{pp.props.name}{n}<script>
        const [n, setN] = pp.state(0);
        edgeLog.push("meter " + pp.props.name + n);
        pp.imperativeHandle(pp.props.handle, () => ({ bump: () => setN((x) => x + 1) }), []);
      </script></i>`,
      "src/app/index.html": `<main>
        <button class="all" onclick="right.current.bump(); left.current.bump(); setCount(count + 1); left.current.bump()">{count}</button>
        <x-meter name="l" handle="{left}"></x-meter>
        <x-meter name="r" handle="{right}"></x-meter>
        <script>
          const left = pp.ref(null); const right = pp.ref(null);
          const [count, setCount] = pp.state(0);
          edgeLog.push("page " + count);
        </script>
      </main>`,
    });
    await settle();
    log().length = 0;
    await click(".all");
    expect(log()).toEqual(["page 1", "meter r1", "meter l2"]);
    expect(texts(".meter")).toEqual(["l2", "r1"]);
  });

  it("settles when every child tells its parent from an effect as it mounts and as it goes", async () => {
    app.mount({
      "src/components/Item.html": `<li class="item">{pp.props.name}<script>
        pp.effect(() => { pp.props.onCount(1); return () => pp.props.onCount(-1); }, []);
      </script></li>`,
      "src/components/Group.html": `<section class="group"><h3 class="group-n">{pp.props.name}:{n}</h3>
        <globalThis.EdgeCount.Provider value="{count}"><ul><slot /></ul></globalThis.EdgeCount.Provider>
        <x-item name="own" on-count="{count}"></x-item>
        <script>
          globalThis.EdgeCount ??= pp.createContext(null);
          const [n, setN] = pp.state(0);
          const count = pp.memo(() => (by) => { setN((x) => x + by); pp.props.onCount?.(by); }, []);
        </script>
      </section>`,
      "src/components/Linked.html": `<x-item name="{pp.props.name}" on-count="{count}"><script>const count = pp.context(globalThis.EdgeCount);</script></x-item>`,
      "src/app/index.html": `<main>
        <p class="total">{total}</p>
        <button class="more" onclick="setRows([...rows, rows.length])">more</button>
        <button class="fewer" onclick="setRows(rows.slice(1))">fewer</button>
        <x-group name="g" on-count="{(by) => setTotal((t) => t + by)}">
          <template pp-for="row in rows"><x-linked key="{row}" name="{'row' + row}"></x-linked></template>
        </x-group>
        <script>
          globalThis.EdgeCount ??= pp.createContext(null);
          const [rows, setRows] = pp.state([0, 1, 2]); const [total, setTotal] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    expect(text(".group-n")).toBe("g:4");
    expect(text(".total")).toBe("4");
    await click(".more");
    await click(".more");
    await click(".fewer");
    await settle();
    expect(text(".group-n")).toBe("g:5");
    expect(text(".total")).toBe("5");
    (globalThis as any).EdgeCount = undefined;
  });

  it("shows a state set after an await in the middle of other components' renders", async () => {
    app.mount({
      "src/components/Loader.html": `<p class="loader">{pp.props.name}:{data ?? "…"}<script>
        const [data, setData] = pp.state(null);
        pp.effect(() => {
          let live = true;
          Promise.resolve().then(() => { if (live) { setData(pp.props.name.toUpperCase()); pp.props.onLoaded(pp.props.name); } });
          return () => { live = false; };
        }, [pp.props.name]);
      </script></p>`,
      "src/components/Shell.html": `<div class="shell"><slot /></div>`,
      "src/app/index.html": `<main>
        <p class="loaded">{loaded.join(",")}</p>
        <button class="swap" onclick="setNames(['c', 'a'])">swap</button>
        <x-shell><template pp-for="name in names"><x-shell key="{name}"><x-loader name="{name}" on-loaded="{(n) => setLoaded((l) => [...l, n])}"></x-loader></x-shell></template></x-shell>
        <script>const [names, setNames] = pp.state(["a", "b"]); const [loaded, setLoaded] = pp.state([]);</script>
      </main>`,
    });
    await settle();
    expect(texts(".loader")).toEqual(["a:A", "b:B"]);
    expect(text(".loaded")).toBe("a,b");
    await click(".swap");
    await settle();
    expect(texts(".loader")).toEqual(["c:C", "a:A"]);
    expect(text(".loaded")).toBe("a,b,c");
  });
});

describe("effects and what they depend on", () => {
  it("runs an effect again for an object or a function made anew each render, and not for a memoized one", async () => {
    app.mount({
      "src/components/Watch.html": `<i class="watch"><script>
        pp.effect(() => { edgeLog.push("options " + pp.props.name); }, [pp.props.options]);
        pp.effect(() => { edgeLog.push("callback " + pp.props.name); }, [pp.props.onDone]);
      </script></i>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">{count}</button>
        <button class="resize" onclick="setSize(size + 1)">size</button>
        <x-watch name="inline" options="{({ size })}" on-done="{() => count}"></x-watch>
        <x-watch name="memo" options="{kept}" on-done="{done}"></x-watch>
        <script>
          const [count, setCount] = pp.state(0);
          const [size, setSize] = pp.state(1);
          const kept = pp.memo(() => ({ size }), [size]);
          const done = pp.memo(() => () => size, [size]);
        </script>
      </main>`,
    });
    await settle();
    expect([...log()].sort()).toEqual(["callback inline", "callback memo", "options inline", "options memo"]);
    log().length = 0;
    await click(".page-inc");
    expect([...log()].sort()).toEqual(["callback inline", "options inline"]);
    log().length = 0;
    await click(".resize");
    expect([...log()].sort()).toEqual(["callback inline", "callback memo", "options inline", "options memo"]);
  });

  it("cleans up with the old prop before running with the new one, child before parent", async () => {
    app.mount({
      "src/components/Sub.html": `<i class="sub"><script>
        pp.effect(() => { edgeLog.push("sub on " + pp.props.topic); return () => edgeLog.push("sub off " + pp.props.topic); }, [pp.props.topic]);
      </script></i>`,
      "src/components/Hub.html": `<div class="hub"><slot /><x-sub topic="{pp.props.topic + '/in'}"></x-sub><script>
        pp.effect(() => { edgeLog.push("hub on " + pp.props.topic); return () => edgeLog.push("hub off " + pp.props.topic); }, [pp.props.topic]);
      </script></div>`,
      "src/app/index.html": `<main>
        <button class="next" onclick="setTopic(topic + 1)">next</button>
        <x-hub topic="{'t' + topic}"><x-sub topic="{'t' + topic + '/kid'}"></x-sub></x-hub>
        <script>const [topic, setTopic] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(log().indexOf("hub on t0")).toBe(2);
    expect([...log()].sort()).toEqual(["hub on t0", "sub on t0/in", "sub on t0/kid"]);
    log().length = 0;
    await click(".next");
    const said = log();
    expect([...said].sort()).toEqual(["hub off t0", "hub on t1", "sub off t0/in", "sub off t0/kid", "sub on t1/in", "sub on t1/kid"]);
    for (const name of ["/in", "/kid", ""]) {
      const off = said.indexOf(`${name === "" ? "hub" : "sub"} off t0${name}`);
      const on = said.indexOf(`${name === "" ? "hub" : "sub"} on t1${name}`);
      expect(off).toBeLessThan(on);
    }
    expect(said.indexOf("sub on t1/in")).toBeLessThan(said.indexOf("hub on t1"));
  });

  it("releases what the effect took with the prop, through every change of it and when the component goes", async () => {
    (globalThis as any).edgeRooms = new Map<string, number>();
    app.mount({
      "src/components/Room.html": `<i class="room">{pp.props.id}<script>
        pp.effect(() => {
          edgeRooms.set(pp.props.id, (edgeRooms.get(pp.props.id) ?? 0) + 1);
          return () => edgeRooms.set(pp.props.id, edgeRooms.get(pp.props.id) - 1);
        }, [pp.props.id]);
        pp.layoutEffect(() => {
          edgeLog.push("in " + pp.props.id);
          return () => edgeLog.push("out " + pp.props.id + " " + pp.props.note);
        }, [pp.props.id]);
      </script></i>`,
      "src/components/Wrap.html": `<div class="wrap"><x-room id="{pp.props.id}" note="{pp.props.note}"></x-room><slot /></div>`,
      "src/app/index.html": `<main>
        <button class="next" onclick="setRoom(room + 1)">next</button>
        <button class="note" onclick="setNote(note + 1)">note</button>
        <button class="leave" onclick="setHere(false)">leave</button>
        <template pp-for="x in here ? [1] : []"><x-wrap key="w" id="{'r' + room}" note="{'n' + note}"><x-room id="{'kid' + room}" note="{'n' + note}"></x-room></x-wrap></template>
        <script>const [room, setRoom] = pp.state(0); const [note, setNote] = pp.state(0); const [here, setHere] = pp.state(true);</script>
      </main>`,
    });
    await settle();
    const rooms = () => Object.fromEntries((globalThis as any).edgeRooms);
    expect(rooms()).toEqual({ r0: 1, kid0: 1 });
    await click(".note");
    await click(".next");
    await click(".next");
    expect(rooms()).toEqual({ r0: 0, kid0: 0, r1: 0, kid1: 0, r2: 1, kid2: 1 });
    // The cleanup read the props its effect ran with: the room it left and the note of then.
    expect(log().filter((line) => line.startsWith("out r"))).toEqual(["out r0 n0", "out r1 n1"]);
    await click(".note");
    await click(".leave");
    expect(rooms()).toEqual({ r0: 0, kid0: 0, r1: 0, kid1: 0, r2: 0, kid2: 0 });
    // At removal a cleanup reads the last props the component had.
    expect(log().filter((line) => line.startsWith("out r")).at(-1)).toBe("out r2 n2");
    delete (globalThis as any).edgeRooms;
  });

  it("runs layout effects before effects, innermost first, also for children two holders down", async () => {
    app.mount({
      "src/components/Mark.html": `<i class="mark"><slot /><script>
        pp.layoutEffect(() => { edgeLog.push("layout " + pp.props.name); }, []);
        pp.effect(() => { edgeLog.push("effect " + pp.props.name); }, []);
      </script></i>`,
      "src/components/Outer.html": `<section class="outer"><x-mark name="holder"><div><slot /></div></x-mark><script>
        pp.layoutEffect(() => { edgeLog.push("layout outer"); }, []);
        pp.effect(() => { edgeLog.push("effect outer"); }, []);
      </script></section>`,
      "src/app/index.html": `<main><x-outer><x-mark name="kid"></x-mark></x-outer></main>`,
    });
    await settle();
    const said = log();
    expect([...said].sort()).toEqual(["effect holder", "effect kid", "effect outer", "layout holder", "layout kid", "layout outer"]);
    expect(said.slice(0, 3).every((line) => line.startsWith("layout"))).toBe(true);
    expect(said.indexOf("layout kid")).toBeLessThan(said.indexOf("layout holder"));
    expect(said.indexOf("layout holder")).toBeLessThan(said.indexOf("layout outer"));
    expect(said.indexOf("effect kid")).toBeLessThan(said.indexOf("effect holder"));
    expect(said.indexOf("effect holder")).toBeLessThan(said.indexOf("effect outer"));
  });

  it("finds the children placed in it from an effect, at mount and after they change", async () => {
    app.mount({
      "src/components/Count.html": `<div class="count" pp-ref="root"><p class="count-said">{found}</p><ul><slot /></ul><script>
        const root = pp.ref(null);
        const [found, setFound] = pp.state(-1);
        pp.effect(() => { setFound(root.current.querySelectorAll("li").length); }, [pp.props.of]);
      </script></div>`,
      "src/app/index.html": `<main>
        <button class="more" onclick="setItems([...items, items.length])">more</button>
        <x-count of="{items.length}"><template pp-for="item in items"><li key="{item}">{item}</li></template></x-count>
        <script>const [items, setItems] = pp.state([0, 1]);</script>
      </main>`,
    });
    await settle();
    expect(text(".count-said")).toBe("2");
    await click(".more");
    await settle();
    expect(text(".count-said")).toBe("3");
  });
});

describe("a callback kept from an earlier render", () => {
  // `pp.props` is the newest props wherever it is read, so a listener set up
  // once calls the parent's newest callback; a callback it kept in a variable
  // is the one of the render it was kept in, as a React closure is.
  it("calls the parent's newest closure from a listener set up once, three levels down, and the kept one as it was", async () => {
    app.mount({
      "src/components/Ear.html": `<button class="ear">ear<script>
        pp.effect(() => {
          const kept = pp.props.onHear;
          const hear = () => pp.props.onHear("heard");
          const hearKept = () => kept("kept");
          document.addEventListener("edge-ping", hear);
          document.addEventListener("edge-kept", hearKept);
          return () => {
            document.removeEventListener("edge-ping", hear);
            document.removeEventListener("edge-kept", hearKept);
          };
        }, []);
      </script></button>`,
      "src/components/Mid.html": `<div class="mid"><x-ear {...pp.props}></x-ear></div>`,
      "src/components/Top.html": `<section class="top"><x-mid on-hear="{pp.props.onHear}"></x-mid></section>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">{count}</button>
        <p class="said">{said}</p>
        <x-top on-hear="{(word) => setSaid(word + ' at ' + count)}"></x-top>
        <script>const [count, setCount] = pp.state(0); const [said, setSaid] = pp.state("");</script>
      </main>`,
    });
    await settle();
    await click(".page-inc");
    await click(".page-inc");
    document.dispatchEvent(new Event("edge-ping"));
    await settle();
    expect(text(".said")).toBe("heard at 2");
    document.dispatchEvent(new Event("edge-kept"));
    await settle();
    expect(text(".said")).toBe("kept at 0");
  });

  it("leaves one listener per row, and none once the rows are gone", async () => {
    let listening = 0;
    const add = document.addEventListener.bind(document);
    const remove = document.removeEventListener.bind(document);
    document.addEventListener = ((name: string, ...rest: [any]) => {
      if (name === "edge-ping") listening++;
      return add(name, ...rest);
    }) as typeof document.addEventListener;
    document.removeEventListener = ((name: string, ...rest: [any]) => {
      if (name === "edge-ping") listening--;
      return remove(name, ...rest);
    }) as typeof document.removeEventListener;
    try {
      app.mount({
        "src/components/Ear.html": `<i class="ear">{pp.props.name}<script>
          pp.effect(() => {
            const hear = () => edgeLog.push("heard " + pp.props.name);
            document.addEventListener("edge-ping", hear);
            return () => document.removeEventListener("edge-ping", hear);
          }, []);
        </script></i>`,
        "src/components/Frame.html": `<div class="frame"><slot /></div>`,
        "src/app/index.html": `<main>
          <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
          <button class="fewer" onclick="setRows(rows.slice(1))">fewer</button>
          <button class="none" onclick="setRows([])">none</button>
          <x-frame><template pp-for="row in rows"><x-frame key="{row}"><x-ear name="{row}"></x-ear></x-frame></template></x-frame>
          <script>const [rows, setRows] = pp.state(["a", "b", "c"]);</script>
        </main>`,
      });
      await settle();
      expect(listening).toBe(3);
      await click(".flip");
      expect(listening).toBe(3);
      await click(".fewer");
      expect(listening).toBe(2);
      document.dispatchEvent(new Event("edge-ping"));
      expect([...log()].sort()).toEqual(["heard a", "heard b"]);
      await click(".none");
      expect(listening).toBe(0);
    } finally {
      document.addEventListener = add;
      document.removeEventListener = remove;
    }
  });
});

describe("a handler that waits", () => {
  it("sets its own state and tells its parent after an await, also when it was removed meanwhile", async () => {
    app.mount({
      "src/components/Saver.html": `<button class="saver" onclick="save()">{status}<script>
        const [status, setStatus] = pp.state("idle");
        async function save() {
          setStatus("saving");
          await new Promise((done) => setTimeout(done, 5));
          setStatus("saved");
          pp.props.onSaved(pp.props.name);
        }
      </script></button>`,
      "src/app/index.html": `<main>
        <p class="said">{saved.join(",")}</p>
        <button class="drop" onclick="setRows(rows.slice(1))">drop</button>
        <template pp-for="row in rows"><x-saver key="{row}" name="{row}" on-saved="{(name) => setSaved([...saved, name])}"></x-saver></template>
        <script>const [rows, setRows] = pp.state(["a", "b"]); const [saved, setSaved] = pp.state([]);</script>
      </main>`,
    });
    await settle();
    $$(".saver")[0].click();
    $$(".saver")[1].click();
    await settle();
    expect(texts(".saver")).toEqual(["saving", "saving"]);
    await click(".drop");
    await new Promise((done) => setTimeout(done, 20));
    await settle();
    expect(texts(".saver")).toEqual(["saved"]);
    expect(text(".said")).toBe("a,b");
  });
});

describe("keyboard and form events through components", () => {
  it("hands the page a key and a value from a field three components down, and can prevent the default", async () => {
    app.mount({
      "src/components/Field.html": `<input class="field" value="{pp.props.value}" oninput="pp.props.onChange(event.target.value)" onkeydown="pp.props.onKey(event)">`,
      "src/components/Row.html": `<div class="row"><x-field value="{pp.props.value}" on-change="{pp.props.onChange}" on-key="{pp.props.onKey}"></x-field></div>`,
      "src/components/Form.html": `<form class="form" onsubmit="pp.props.onSubmit(event)"><slot /><button class="send">send</button></form>`,
      "src/app/index.html": `<main>
        <p class="said">{said.join(",")}</p>
        <x-form on-submit="{(event) => { event.preventDefault(); setSaid([...said, 'submit ' + draft]); }}">
          <x-row value="{draft}" on-change="{(v) => setDraft(v)}" on-key="{(event) => { if (event.key === 'Escape') { event.preventDefault(); setDraft(''); } }}"></x-row>
        </x-form>
        <script>const [draft, setDraft] = pp.state(""); const [said, setSaid] = pp.state([]);</script>
      </main>`,
    });
    await settle();
    await type(".field", "hello");
    const submit = new Event("submit", { bubbles: true, cancelable: true });
    await fire(".form", submit);
    expect(submit.defaultPrevented).toBe(true);
    expect(text(".said")).toBe("submit hello");
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await fire(".field", escape);
    expect(escape.defaultPrevented).toBe(true);
    expect($<HTMLInputElement>(".field").value).toBe("");
  });
});
