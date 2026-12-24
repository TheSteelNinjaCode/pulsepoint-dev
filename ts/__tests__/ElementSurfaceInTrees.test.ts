import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// A component is its element, so plain JavaScript reaches it as it reaches
// any element: `el.props`, attributes, `createElement` and `innerHTML`,
// `cloneNode`, moves, the methods of its handle and native events. Here that
// surface is used inside trees: components that write components, loop rows,
// children passed through slots. Each test ends with nothing in the console.

const app = createAppHarness();
const log = () => (globalThis as any).surfaceLog as string[];

type Comp = HTMLElement & { props: Record<string, any> | null } & Record<string, any>;

beforeEach(() => {
  (globalThis as any).surfaceLog = [];
});

afterEach(async () => {
  try {
    expect(app.console.join("\n")).toBe("");
  } finally {
    app.teardown();
    // Cleanups of what the teardown removed have run before the next test reads the log.
    await settle();
    (globalThis as any).surfaceLog = [];
    delete (globalThis as any).surfaceData;
  }
});

const PILL = {
  "src/components/Pill.html": `<span class="pill">{pp.props.text}:{n}<button class="pill-inc" onclick="setN(n + 1)">+</button><script>
    const [n, setN] = pp.state(0);
    pp.effect(() => { surfaceLog.push("in " + pp.props.text); return () => surfaceLog.push("out " + pp.props.text); }, []);
  </script></span>`,
};

const BOX = {
  "src/components/Box.html": `<div class="box"><slot /></div>`,
};

/** A component that writes components and offers scripts an empty container of its own. */
const DOCK = {
  ...PILL,
  ...BOX,
  "src/components/Dock.html": `<section class="dock"><span class="dock-n">{n}</span><button class="dock-inc" onclick="setN(n + 1)">+</button>
    <x-box><x-pill text="{pp.props.name + n}"></x-pill><slot /></x-box>
    <div class="dock-host" pp-ref="host"></div>
    <script>
      const [n, setN] = pp.state(0);
      const host = pp.ref(null);
    </script></section>`,
};

const make = (tag: string, props?: Record<string, unknown>, attributes: Record<string, string> = {}): Comp => {
  const el = document.createElement(tag) as Comp;
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  if (props) el.props = props;
  return el;
};

describe("el.props at depth", () => {
  it("reads the values a chain of tags handed a leaf, by identity and with their types", async () => {
    const data = { name: "Ada" };
    const when = new Date(2020, 0, 1);
    const index = new Map([["a", 1]]);
    (globalThis as any).surfaceData = { data, when, index };
    app.mount({
      "src/components/Leaf.html": `<i class="leaf">{pp.props.data.name}/{pp.props.when.getFullYear()}/{pp.props.index.get("a")}/{String(pp.props.count)}/{String(pp.props.on)}</i>`,
      "src/components/Mid.html": `<div class="mid"><x-leaf data="{pp.props.data}" when="{pp.props.when}" index="{pp.props.index}" count="{pp.props.count}" on on-pick="{pp.props.onPick}"></x-leaf></div>`,
      "src/components/Outer.html": `<section class="outer"><x-mid data="{pp.props.data}" when="{pp.props.when}" index="{pp.props.index}" count="{pp.props.count}" on-pick="{pp.props.onPick}"></x-mid></section>`,
      "src/app/index.html": `<main>
        <x-outer data="{surfaceData.data}" when="{surfaceData.when}" index="{surfaceData.index}" count="{count}" on-pick="{(value) => setPicked(value)}"></x-outer>
        <p class="picked">{picked}</p><button class="more" onclick="setCount(count + 1)">more</button>
        <script>const [picked, setPicked] = pp.state("none"); const [count, setCount] = pp.state(1);</script>
      </main>`,
    });
    await settle();
    expect(text(".leaf")).toBe("Ada/2020/1/1/true");
    const leaf = $<Comp>("x-leaf");
    expect(leaf.props!.data).toBe(data);
    expect(leaf.props!.when).toBe(when);
    expect(leaf.props!.index).toBe(index);
    expect(leaf.props!.count).toBe(1);
    expect(leaf.props!.on).toBe(true);
    leaf.props!.onPick("from a script");
    await settle();
    expect(text(".picked")).toBe("from a script");
    await click(".more");
    expect($("x-leaf")).toBe(leaf);
    expect(leaf.props!.count).toBe(2);
    expect($<Comp>("x-mid").props!.count).toBe(2);
    expect($<Comp>("x-outer").props!.data).toBe(data);
  });

  it("lets a script add to the props of a loop row inside another component, through reorders and both writers' renders", async () => {
    app.mount({
      "src/components/Tag.html": `<b class="tag">{pp.props.text}|{pp.props.extra?.note ?? "-"}|{n}<button class="tag-inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></b>`,
      "src/components/List.html": `<ul class="list"><template pp-for="row in pp.props.rows"><li key="{row.id}"><x-tag text="{row.name + suffix}"></x-tag></li></template>
        <button class="list-mark" onclick="setSuffix(suffix + '!')">mark</button>
        <script>const [suffix, setSuffix] = pp.state("");</script></ul>`,
      "src/app/index.html": `<main><x-list rows="{rows}"></x-list>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="rename" onclick="setRows(rows.map((r) => ({ ...r, name: r.name.toUpperCase() })))">rename</button>
        <script>const [rows, setRows] = pp.state([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);</script></main>`,
    });
    await settle();
    const second = $$<Comp>("x-tag")[1];
    expect(second.props).toEqual({ text: "b" });
    const extra = { note: "mine" };
    second.props = { extra, text: "ignored" };
    await settle();
    expect(texts(".tag")).toEqual(["a|-|0+", "b|mine|0+", "c|-|0+"]);
    await click(".tag-inc", 1);
    await click(".flip");
    expect(texts(".tag")).toEqual(["c|-|0+", "b|mine|1+", "a|-|0+"]);
    expect($$("x-tag")[1]).toBe(second);
    await click(".list-mark");
    expect(texts(".tag")).toEqual(["c!|-|0+", "b!|mine|1+", "a!|-|0+"]);
    await click(".rename");
    expect(texts(".tag")).toEqual(["C!|-|0+", "B!|mine|1+", "A!|-|0+"]);
    expect(second.props!.extra).toBe(extra);
    expect(second.props!.text).toBe("B!");
  });

  it("lets a script add to the props of a tag among children passed two components down, kept through each one's render", async () => {
    app.mount({
      ...DOCK,
      "src/components/Tag.html": `<b class="tag">{pp.props.text}|{pp.props.extra ?? "-"}</b>`,
      "src/app/index.html": `<main><x-dock name="d"><x-tag text="{label}"></x-tag></x-dock>
        <button class="relabel" onclick="setLabel(label + '*')">relabel</button>
        <script>const [label, setLabel] = pp.state("kid");</script></main>`,
    });
    await settle();
    const tag = $<Comp>(".box x-tag");
    tag.props = { extra: "added" };
    await settle();
    expect(text(".tag")).toBe("kid|added");
    await click(".dock-inc");
    expect(text(".tag")).toBe("kid|added");
    await click(".relabel");
    expect(text(".tag")).toBe("kid*|added");
    expect($(".box x-tag")).toBe(tag);
    expect(tag.props).toEqual({ text: "kid*", extra: "added" });
  });

  it("shows the last record of props handed twice in one task", async () => {
    app.mount({
      ...DOCK,
      "src/components/Meter.html": `<i class="meter">{pp.props.level ?? "none"}<script>surfaceLog.push("render " + pp.props.level);</script></i>`,
      "src/app/index.html": `<main><x-dock name="d"></x-dock><x-meter level="page"></x-meter></main>`,
    });
    await settle();
    const meter = make("x-meter", { level: 1 });
    $(".dock-host").append(meter);
    await settle();
    log().length = 0;
    meter.props = { level: 2 };
    meter.props = { level: 3 };
    await settle();
    expect(texts(".dock-host .meter")).toEqual(["3"]);
    expect(log().at(-1)).toBe("render 3");
  });

  it("takes props set before, between and after connects of an element inside another component", async () => {
    const pick = { calls: [] as string[] };
    app.mount({
      ...DOCK,
      "src/components/Chooser.html": `<button class="chooser" onclick="pp.props.onPick(pp.props.item.id)">{pp.props.item.id}@{pp.props.when.getTime()}/{pp.props.seen.size}</button>`,
      "src/app/index.html": `<main><x-dock name="d"><x-chooser item="{({ id: 'page' })}" when="{new Date(5)}" seen="{new Set()}" on-pick="{() => {}}"></x-chooser></x-dock></main>`,
    });
    await settle();
    const first = { id: "first" };
    const chooser = make("x-chooser", { item: first, when: new Date(7), seen: new Set([1, 2]), onPick: (id: string) => pick.calls.push(id) });
    $(".dock-host").append(chooser);
    await settle();
    expect(text(".dock-host .chooser")).toBe("first@7/2");
    expect(chooser.props!.item).toBe(first);
    await click(".dock-host .chooser");
    chooser.remove();
    await settle();
    // No component while it is out of the page: the record waits on the element.
    chooser.props = { item: { id: "second" }, when: new Date(9), seen: new Set(), onPick: (id: string) => pick.calls.push("later " + id) };
    $(".dock-host").append(chooser);
    await settle();
    expect(text(".dock-host .chooser")).toBe("second@9/0");
    await click(".dock-host .chooser");
    await click(".dock-inc");
    expect(text(".dock-host .chooser")).toBe("second@9/0");
    expect(pick.calls).toEqual(["first", "later second"]);
  });
});

describe("attributes of a script-made element inside another component", () => {
  it("reads kebab-case names as camelCase props and renders once for many changes in one task", async () => {
    app.mount({
      ...DOCK,
      "src/components/Card.html": `<article class="card">{pp.props.userName ?? "?"}/{pp.props.dataLevel ?? "?"}/{pp.props.wide ?? "?"}/{pp.props.ariaLabel ?? "?"}<script>surfaceLog.push("render");</script></article>`,
      "src/app/index.html": `<main><x-dock name="d"></x-dock><x-card user-name="page"></x-card></main>`,
    });
    await settle();
    const card = make("x-card", undefined, { "user-name": "Ada" });
    $(".dock-host").append(card);
    await settle();
    expect(text(".dock-host .card")).toBe("Ada/?/?/?");
    log().length = 0;
    card.setAttribute("user-name", "Grace");
    card.setAttribute("data-level", "3");
    card.setAttribute("wide", "yes");
    card.setAttribute("aria-label", "named");
    await settle();
    expect(text(".dock-host .card")).toBe("Grace/3/yes/named");
    expect(log()).toEqual(["render"]);
    card.removeAttribute("user-name");
    card.toggleAttribute("wide");
    await settle();
    expect(text(".dock-host .card")).toBe("?/3/?/named");
    await click(".dock-inc");
    expect(text(".dock-host .card")).toBe("?/3/?/named");
    expect(card.props).toEqual({ dataLevel: "3", ariaLabel: "named" });
  });

  it("leaves the props of a tag-written element to its writer when a script changes an attribute of it", async () => {
    app.mount({
      ...DOCK,
      "src/app/index.html": `<main><x-dock name="{name}"></x-dock><button class="rename" onclick="setName('e')">rename</button>
        <script>const [name, setName] = pp.state("d");</script></main>`,
    });
    await settle();
    const pill = $<Comp>(".box x-pill");
    pill.setAttribute("text", "hijacked");
    pill.setAttribute("data-mark", "1");
    await settle();
    expect(text(".box .pill")).toBe("d0:0+");
    await click(".dock-inc");
    await click(".rename");
    expect(text(".box .pill")).toBe("e1:0+");
    expect($(".box x-pill")).toBe(pill);
    expect(pill.props!.text).toBe("e1");
    // What the script wrote is its own, and stays.
    expect(pill.getAttribute("data-mark")).toBe("1");
  });
});

describe("elements a script makes in a tree", () => {
  it("mounts each one where append, prepend, insertBefore and replaceWith put it, and keeps them through the holder's renders", async () => {
    app.mount({ ...DOCK, "src/app/index.html": `<main><x-dock name="d"></x-dock></main>` });
    await settle();
    const host = $(".dock-host");
    const b = make("x-pill", { text: "b" });
    host.append(b);
    host.prepend(make("x-pill", { text: "a" }));
    const d = make("x-pill", { text: "d" });
    host.append(d);
    host.insertBefore(make("x-pill", { text: "c" }), d);
    await settle();
    expect(texts(".dock-host .pill")).toEqual(["a:0+", "b:0+", "c:0+", "d:0+"]);
    await click(".dock-host .pill-inc", 1);
    await click(".dock-inc");
    expect(texts(".dock-host .pill")).toEqual(["a:0+", "b:1+", "c:0+", "d:0+"]);
    log().length = 0;
    d.replaceWith(make("x-pill", { text: "e" }));
    await settle();
    expect(texts(".dock-host .pill")).toEqual(["a:0+", "b:1+", "c:0+", "e:0+"]);
    expect([...log()].sort()).toEqual(["in e", "out d"]);
    host.replaceChildren(make("x-pill", { text: "only" }));
    await settle();
    expect(texts(".dock-host .pill")).toEqual(["only:0+"]);
    expect(log().filter((line) => line.startsWith("out")).sort()).toEqual(["out a", "out b", "out c", "out d", "out e"]);
    host.replaceChildren();
    await settle();
    expect(log().filter((line) => line === "out only")).toHaveLength(1);
  });

  it("mounts the tags of an innerHTML string and of insertAdjacentHTML inside another component", async () => {
    app.mount({ ...DOCK, "src/app/index.html": `<main><x-dock name="d"></x-dock></main>` });
    await settle();
    const host = $(".dock-host");
    host.innerHTML = `<x-pill text="a"></x-pill>`;
    await settle();
    expect(texts(".dock-host .pill")).toEqual(["a:0+"]);
    host.insertAdjacentHTML("beforeend", `<x-pill text="b"></x-pill><p class="plain">plain</p><x-pill text="c"></x-pill>`);
    host.insertAdjacentHTML("afterbegin", `<x-pill text="z"></x-pill>`);
    await settle();
    expect(texts(".dock-host .pill")).toEqual(["z:0+", "a:0+", "b:0+", "c:0+"]);
    await click(".dock-host .pill-inc", 2);
    await click(".dock-inc");
    expect(texts(".dock-host .pill")).toEqual(["z:0+", "a:0+", "b:1+", "c:0+"]);
    expect(text(".dock-host .plain")).toBe("plain");
    host.innerHTML = "";
    await settle();
    expect(log().filter((line) => line.startsWith("out")).sort()).toEqual(["out a", "out b", "out c", "out z"]);
  });

  it("mounts a component with the components its own markup writes, from one tag in a string", async () => {
    app.mount({ ...DOCK, "src/app/index.html": `<main><x-dock name="page"></x-dock><div id="spot"></div></main>` });
    await settle();
    $("#spot").innerHTML = `<x-dock name="made"></x-dock>`;
    await settle();
    expect(texts("#spot .pill")).toEqual(["made0:0+"]);
    await click("#spot .pill-inc");
    await click("#spot .dock-inc");
    expect(texts("#spot .pill")).toEqual(["made1:1+"]);
    $("#spot x-dock").setAttribute("name", "again");
    await settle();
    expect(texts("#spot .pill")).toEqual(["again1:1+"]);
    expect(texts("main > x-dock .pill")).toEqual(["page0:0+"]);
  });

  it("mounts an element connected with the detached tree a script built around it", async () => {
    app.mount({ ...DOCK, "src/app/index.html": `<main><x-dock name="d"></x-dock></main>` });
    await settle();
    const wrap = document.createElement("div");
    wrap.className = "wrap";
    const inner = document.createElement("p");
    inner.append(make("x-pill", { text: "deep" }));
    wrap.append(inner, make("x-pill", undefined, { text: "flat" }));
    const fragment = document.createDocumentFragment();
    fragment.append(wrap);
    expect(log()).toEqual(["in d0"]);
    $(".dock-host").append(fragment);
    await settle();
    expect(texts(".wrap .pill")).toEqual(["deep:0+", "flat:0+"]);
    wrap.remove();
    await settle();
    expect(log().slice(1).sort()).toEqual(["in deep", "in flat", "out deep", "out flat"]);
  });
});

describe("a bare attribute of a script-made element", () => {
  it("is true for a name HTML knows as a boolean attribute, and gone when toggled off", async () => {
    app.mount({
      ...DOCK,
      "src/components/Flag.html": `<i class="flag">{String(pp.props.disabled)}/{String(pp.props.open)}</i>`,
      "src/app/index.html": `<main><x-dock name="d"></x-dock><x-flag disabled open></x-flag></main>`,
    });
    await settle();
    $(".dock-host").innerHTML = `<x-flag disabled open></x-flag>`;
    await settle();
    expect(texts(".flag")).toEqual(["true/true", "true/true"]);
    $(".dock-host x-flag").toggleAttribute("open");
    await settle();
    expect(texts(".flag")).toEqual(["true/undefined", "true/true"]);
  });
});

describe("a copy of a component's element", () => {
  it("is a component of its own when a deep clone of a script-made element is put in the page", async () => {
    app.mount({
      ...DOCK,
      "src/components/Named.html": `<span class="named" id="{id}">{pp.props.text}:{n}<button class="named-inc" onclick="setN(n + 1)">+</button><script>
        const id = pp.id();
        const [n, setN] = pp.state(0);
        pp.effect(() => { surfaceLog.push("in " + pp.props.text); return () => surfaceLog.push("out " + pp.props.text); }, []);
      </script></span>`,
      "src/app/index.html": `<main><x-dock name="d"></x-dock><x-named text="page"></x-named><div id="spot"></div></main>`,
    });
    await settle();
    const original = make("x-named", undefined, { text: "made" });
    $(".dock-host").append(original);
    await settle();
    await click(".dock-host .named-inc");
    log().length = 0;
    const copy = original.cloneNode(true) as Comp;
    $("#spot").append(copy);
    await settle();
    expect(texts("#spot .named")).toEqual(["made:0+"]);
    expect(texts(".dock-host .named")).toEqual(["made:1+"]);
    expect(log()).toEqual(["in made"]);
    await click("#spot .named-inc");
    await click("#spot .named-inc");
    expect(texts(".named")).toEqual(["made:1+", "page:0+", "made:2+"]);
    const ids = $$(".named").map((el) => el.id);
    expect(new Set(ids).size).toBe(3);
    copy.setAttribute("text", "copy");
    await settle();
    expect(texts(".named")).toEqual(["made:1+", "page:0+", "copy:2+"]);
    await click(".dock-inc");
    expect(texts(".named")).toEqual(["made:1+", "page:0+", "copy:2+"]);
  });

  it("is a component with no props when cloned from an element a tag wrote, deep or shallow, the original untouched", async () => {
    app.mount({
      ...DOCK,
      "src/app/index.html": `<main><x-dock name="d"></x-dock><div id="spot"></div></main>`,
    });
    await settle();
    const original = $<Comp>(".box x-pill");
    await click(".box .pill-inc");
    const deep = original.cloneNode(true) as Comp;
    const shallow = original.cloneNode(false) as Comp;
    $("#spot").append(deep, shallow);
    await settle();
    expect(texts("#spot .pill")).toEqual([":0+", ":0+"]);
    expect(deep.props).toEqual({});
    deep.props = { text: "deep" };
    await click("#spot .pill-inc", 1);
    await click(".dock-inc");
    expect(texts(".pill")).toEqual(["d1:1+", "deep:0+", ":1+"]);
    expect($(".box x-pill")).toBe(original);
  });

  it("renders what its markup writes, once, when a deep clone holds the elements of nested components", async () => {
    app.mount({ ...DOCK, "src/app/index.html": `<main><x-dock name="page"></x-dock><div id="spot"></div></main>` });
    await settle();
    const original = make("x-dock", undefined, { name: "made" });
    $("#spot").append(original);
    await settle();
    await click("#spot .pill-inc");
    await click("#spot .dock-inc");
    expect(texts("#spot .pill")).toEqual(["made1:1+"]);
    log().length = 0;
    const copy = document.importNode(original, true) as Comp;
    $("#spot").append(copy);
    await settle();
    expect(texts("#spot .pill")).toEqual(["made1:1+", "made0:0+"]);
    expect($$("#spot .dock")).toHaveLength(2);
    expect($$("#spot .box")).toHaveLength(2);
    expect(log().filter((line) => line.includes("made"))).toEqual(["in made0"]);
    await click("#spot .dock-inc", 1);
    expect(texts("#spot .pill")).toEqual(["made1:1+", "made1:0+"]);
  });
});

describe("a component's element a script moves", () => {
  it("keeps its state and effects, and those of the components in it, when moved between two components in one task", async () => {
    app.mount({
      ...DOCK,
      "src/app/index.html": `<main><div id="one"><x-dock name="one"></x-dock></div><div id="two"><x-dock name="two"></x-dock></div></main>`,
    });
    await settle();
    const moved = make("x-dock", undefined, { name: "moved" });
    $("#one .dock-host").append(moved);
    await settle();
    await click("#one .dock-host .pill-inc");
    await click("#one .dock-host .dock-inc");
    log().length = 0;
    moved.remove();
    $("#two .dock-host").append(moved);
    await settle();
    expect(log()).toEqual([]);
    expect(texts("#two .dock-host .pill")).toEqual(["moved1:1+"]);
    await click("#two .dock-host .pill-inc");
    await click("#two .dock-inc");
    await click("#one .dock-inc");
    expect(texts("#two .dock-host .pill")).toEqual(["moved1:2+"]);
    // adoptNode takes it out of its parent: put back in the same task, it is a move too.
    document.adoptNode(moved);
    $("#one .dock-host").prepend(moved);
    moved.setAttribute("name", "back");
    await settle();
    expect(log()).toEqual([]);
    expect(texts("#one .dock-host .pill")).toEqual(["back1:2+"]);
  });

  it("starts afresh, every cleanup run once, when put back in a later task", async () => {
    app.mount({ ...DOCK, "src/app/index.html": `<main><x-dock name="page"></x-dock><div id="spot"></div></main>` });
    await settle();
    const made = make("x-dock", undefined, { name: "made" });
    $("#spot").append(made);
    await settle();
    await click("#spot .pill-inc");
    log().length = 0;
    made.remove();
    await settle();
    expect(log()).toEqual(["out made0"]);
    $(".dock-host").append(made);
    await settle();
    expect(log()).toEqual(["out made0", "in made0"]);
    expect(texts(".dock-host .pill")).toEqual(["made0:0+"]);
    expect($$(".dock-host .dock")).toHaveLength(1);
  });

  it("keeps rendering the other rows of a loop when a script removed one row's component, each cleanup run once", async () => {
    app.mount({
      ...PILL,
      "src/components/List.html": `<ul class="list"><template pp-for="row in pp.props.rows"><li key="{row}"><x-pill text="{row + n}"></x-pill></li></template>
        <button class="list-inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></ul>`,
      "src/app/index.html": `<main><x-list rows="{rows}"></x-list><button class="drop" onclick="setRows(['a', 'c'])">drop</button>
        <button class="all" onclick="setRows(['c', 'b', 'a'])">all</button>
        <script>const [rows, setRows] = pp.state(["a", "b", "c"]);</script></main>`,
    });
    await settle();
    await click(".pill-inc", 0);
    log().length = 0;
    const others = () => texts(".pill").filter((said) => !said.startsWith("b"));
    $$("x-pill")[1].remove();
    await settle();
    expect(log()).toEqual(["out b0"]);
    await click(".list-inc");
    expect(others()).toEqual(["a1:1+", "c1:0+"]);
    await click(".drop");
    expect(texts(".pill")).toEqual(["a1:1+", "c1:0+"]);
    await click(".list-inc");
    expect(texts(".pill")).toEqual(["a2:1+", "c2:0+"]);
    // The row written again is a new row, with its component.
    await click(".all");
    expect(texts(".pill")).toEqual(["c2:0+", "b2:0+", "a2:1+"]);
    const outs = log().filter((line) => line.startsWith("out"));
    expect(new Set(outs).size).toBe(outs.length);
  });
});

describe("the methods of a handle, on elements in a tree", () => {
  const COUNTER = {
    "src/components/Counter.html": `<b class="counter">{pp.props.name}={n}<script>
      const [n, setN] = pp.state(0);
      pp.imperativeHandle(pp.props.handle ?? null, () => ({ bump: () => setN(n + 1), value: () => pp.props.name + n }), [n, pp.props.name]);
    </script></b>`,
  };

  it("stay with each row of a loop through a reorder, three components down", async () => {
    app.mount({
      ...COUNTER,
      ...BOX,
      "src/components/List.html": `<ul class="list"><template pp-for="row in pp.props.rows"><li key="{row}"><x-box><x-counter name="{row}"></x-counter></x-box></li></template></ul>`,
      "src/app/index.html": `<main><x-list rows="{rows}"></x-list><button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <script>const [rows, setRows] = pp.state(["a", "b", "c"]);</script></main>`,
    });
    await settle();
    const [a, b, c] = $$<Comp>("x-counter");
    a.bump();
    c.bump();
    await settle();
    c.bump();
    await settle();
    expect(texts(".counter")).toEqual(["a=1", "b=0", "c=2"]);
    await click(".flip");
    expect($$("x-counter").map((el) => [a, b, c].indexOf(el as Comp))).toEqual([2, 1, 0]);
    expect([a.value(), b.value(), c.value()]).toEqual(["a1", "b0", "c2"]);
    b.bump();
    await settle();
    expect(texts(".counter")).toEqual(["c=2", "b=1", "a=1"]);
  });

  it("follow the handle as its dependencies change what it offers", async () => {
    app.mount({
      "src/components/Player.html": `<b class="player">{mode}<script>
        const [mode, setMode] = pp.state("stopped");
        pp.imperativeHandle(null, () => mode === "stopped" ? { play: () => setMode("playing") } : { stop: () => setMode("stopped"), mode: () => mode }, [mode]);
      </script></b>`,
      ...BOX,
      "src/app/index.html": `<main><x-box><x-box><x-player></x-player></x-box></x-box></main>`,
    });
    await settle();
    const player = $<Comp>("x-player");
    expect([typeof player.play, typeof player.stop, "mode" in player]).toEqual(["function", "undefined", false]);
    player.play();
    await settle();
    expect(text(".player")).toBe("playing");
    expect([typeof player.play, typeof player.stop, player.mode()]).toEqual(["undefined", "function", "playing"]);
    player.stop();
    await settle();
    expect([typeof player.play, "stop" in player, "mode" in player]).toEqual(["function", false, false]);
  });

  it("are on the element <x-dynamic> is, and change with the component it names", async () => {
    app.mount({
      ...COUNTER,
      "src/components/Lamp.html": `<i class="lamp">{lit ? "lit" : "dark"}<script>
        const [lit, setLit] = pp.state(false);
        pp.imperativeHandle(null, () => ({ light: () => setLit(true) }), []);
      </script></i>`,
      "src/app/index.html": `<!-- import { Counter, Lamp } from "@/components" -->
        <main><ul><template pp-for="kind in kinds"><li key="{kind}"><x-dynamic is="{which[kind]}" name="{kind}"></x-dynamic></li></template></ul>
        <button class="swap" onclick="setWhich({ ...which, first: 'Lamp' })">swap</button>
        <script>const kinds = ["first", "second"]; const [which, setWhich] = pp.state({ first: "Counter", second: "Counter" });</script></main>`,
    });
    await settle();
    const [first, second] = $$<Comp>("x-dynamic");
    first.bump();
    second.bump();
    await settle();
    expect(texts("li")).toEqual(["first=1", "second=1"]);
    await click(".swap");
    const swapped = $$<Comp>("x-dynamic")[0];
    expect("bump" in first).toBe(false);
    expect(typeof swapped.light).toBe("function");
    expect("bump" in swapped).toBe(false);
    swapped.light();
    await settle();
    expect(texts("li")).toEqual(["lit", "second=1"]);
    expect(second.value()).toBe("second1");
  });

  it("are callable on a script-made element inside another component as soon as it is in the page", async () => {
    app.mount({ ...DOCK, ...COUNTER, "src/app/index.html": `<main><x-dock name="d"></x-dock><x-counter name="page"></x-counter></main>` });
    await settle();
    const made = make("x-counter", { name: "made" });
    $(".dock-host").append(made);
    // It mounted as it connected: its methods are there in the same task.
    expect(made.value()).toBe("made0");
    made.bump();
    await settle();
    await click(".dock-inc");
    expect(made.value()).toBe("made1");
    made.props = { name: "renamed" };
    await settle();
    expect(made.value()).toBe("renamed1");
    made.remove();
    await settle();
    expect("bump" in made).toBe(false);
  });
});

describe("native events through a tree", () => {
  const SENDER = {
    "src/components/Sender.html": `<button class="sender" pp-ref="root" onclick="send()">{pp.props.name}<script>
      const root = pp.ref(null);
      function send() {
        root.current.dispatchEvent(new CustomEvent("pick", { bubbles: true, detail: { from: pp.props.name, stop: pp.props.stop ?? false } }));
      }
    </script></button>`,
  };

  it("bubble from a leaf passed as children through two components to listeners each level added in an effect", async () => {
    app.mount({
      ...SENDER,
      ...BOX,
      "src/components/Panel.html": `<section class="panel" pp-ref="root"><x-box><slot /></x-box><p class="panel-heard">{heard.join(",")}</p><script>
        const root = pp.ref(null);
        const [heard, setHeard] = pp.state([]);
        pp.effect(() => {
          const hear = (event) => {
            surfaceLog.push("panel " + event.detail.from + " via " + event.composedPath().filter((el) => el.localName?.startsWith("x-")).map((el) => el.localName).join(">"));
            setHeard((list) => [...list, event.detail.from]);
            if (event.detail.stop) event.stopPropagation();
          };
          root.current.addEventListener("pick", hear);
          return () => root.current?.removeEventListener("pick", hear);
        }, []);
      </script></section>`,
      "src/app/index.html": `<main pp-ref="root">
        <x-panel><template pp-for="name in names"><x-sender key="{name}" name="{name}" stop="{name === 'quiet'}"></x-sender></template></x-panel>
        <p class="page-heard">{heard.join(",")}</p>
        <button class="flip" onclick="setNames([...names].reverse())">flip</button>
        <script>
          const root = pp.ref(null);
          const [names, setNames] = pp.state(["loud", "quiet"]);
          const [heard, setHeard] = pp.state([]);
          pp.effect(() => {
            const hear = (event) => { surfaceLog.push("page " + event.detail.from + " at " + event.target.localName + " in " + event.currentTarget.localName); setHeard((list) => [...list, event.detail.from]); };
            root.current.addEventListener("pick", hear);
            return () => root.current?.removeEventListener("pick", hear);
          }, []);
        </script></main>`,
    });
    await settle();
    await click(".sender", 0);
    expect(log()).toEqual(["panel loud via x-sender>x-box>x-panel", "page loud at button in main"]);
    await click(".sender", 1);
    expect(text(".panel-heard")).toBe("loud,quiet");
    expect(text(".page-heard")).toBe("loud");
    await click(".flip");
    await click(".sender", 1);
    await click(".sender", 0);
    expect(text(".panel-heard")).toBe("loud,quiet,loud,quiet");
    expect(text(".page-heard")).toBe("loud,loud");
  });

  it("are heard once by a listener an effect takes away and adds again as its dependency changes", async () => {
    app.mount({
      ...SENDER,
      ...BOX,
      "src/components/Ear.html": `<div class="ear" pp-ref="root"><slot /><button class="ear-mode" onclick="setMode(mode + 1)">{mode}</button><script>
        const root = pp.ref(null);
        const [mode, setMode] = pp.state(0);
        pp.effect(() => {
          const hear = (event) => surfaceLog.push("mode " + mode + " heard " + event.detail.from);
          root.current.addEventListener("pick", hear);
          return () => root.current.removeEventListener("pick", hear);
        }, [mode]);
      </script></div>`,
      "src/app/index.html": `<main><x-ear><x-box><x-sender name="s"></x-sender></x-box></x-ear></main>`,
    });
    await settle();
    await click(".sender");
    await click(".ear-mode");
    await click(".ear-mode");
    await click(".sender");
    expect(log()).toEqual(["mode 0 heard s", "mode 2 heard s"]);
  });

  it("reach a listener an ancestor added in a layout effect when a leaf dispatches while it mounts", async () => {
    app.mount({
      ...BOX,
      "src/components/Herald.html": `<i class="herald" pp-ref="root">{pp.props.name}<script>
        const root = pp.ref(null);
        pp.effect(() => { root.current.dispatchEvent(new CustomEvent("ready", { bubbles: true, detail: pp.props.name })); }, []);
      </script></i>`,
      "src/components/Stage.html": `<section class="stage" pp-ref="root"><x-box><slot /></x-box><script>
        const root = pp.ref(null);
        pp.layoutEffect(() => {
          const hear = (event) => surfaceLog.push("ready " + event.detail);
          root.current.addEventListener("ready", hear);
          return () => root.current?.removeEventListener("ready", hear);
        }, []);
      </script></section>`,
      "src/app/index.html": `<main><x-stage><template pp-for="name in names"><x-herald key="{name}" name="{name}"></x-herald></template></x-stage>
        <button class="more" onclick="setNames([...names, 'c'])">more</button>
        <script>const [names, setNames] = pp.state(["a", "b"]);</script></main>`,
    });
    await settle();
    expect(log()).toEqual(["ready a", "ready b"]);
    await click(".more");
    expect(log()).toEqual(["ready a", "ready b", "ready c"]);
  });

  it("from a script-made element inside another component reach that component's listener, and stop when it is taken out", async () => {
    app.mount({
      ...SENDER,
      "src/components/Dock.html": `<section class="dock"><div class="dock-host" pp-ref="host"></div><p class="dock-heard">{heard}</p><script>
        const host = pp.ref(null);
        const [heard, setHeard] = pp.state("");
        pp.effect(() => {
          const hear = (event) => setHeard((was) => was + event.detail.from);
          host.current.addEventListener("pick", hear);
          return () => host.current?.removeEventListener("pick", hear);
        }, []);
      </script></section>`,
      "src/app/index.html": `<main><x-dock></x-dock><x-sender name="page"></x-sender></main>`,
    });
    await settle();
    const made = make("x-sender", { name: "m" });
    $(".dock-host").append(made);
    await settle();
    await click(".dock-host .sender");
    await click("main > x-sender .sender");
    expect(text(".dock-heard")).toBe("m");
    made.remove();
    await settle();
    (made.querySelector(".sender") as HTMLElement | null)?.click();
    await settle();
    expect(text(".dock-heard")).toBe("m");
  });
});

describe("what the platform says of a component's element", () => {
  it("is an instance of the class its tag is defined with, at every depth and in a loop row", async () => {
    app.mount({
      ...DOCK,
      "src/app/index.html": `<main><x-dock name="d"><template pp-for="n in [1, 2]"><x-pill key="{n}" text="{'kid' + n}"></x-pill></template></x-dock></main>`,
    });
    await settle();
    for (const tag of ["x-dock", "x-box", "x-pill"]) {
      const Class = customElements.get(tag)!;
      expect(Class.prototype).toBeInstanceOf(HTMLElement);
      const elements = $$(tag);
      expect(elements.length).toBeGreaterThan(0);
      for (const el of elements) {
        expect(el.constructor).toBe(Class);
        expect(el).toBeInstanceOf(HTMLElement);
        expect([el.localName, el.isConnected]).toEqual([tag, true]);
      }
      await expect(customElements.whenDefined(tag)).resolves.toBe(Class);
    }
    expect($$("x-pill")).toHaveLength(3);
    // Each tag has a class of its own, so no element passes for another's.
    expect($("x-pill")).not.toBeInstanceOf(customElements.get("x-box")!);
    // One a script makes is of the same class before it is in the page.
    expect(document.createElement("x-pill")).toBeInstanceOf(customElements.get("x-pill")!);
  });

  it("tells a script waiting with whenDefined once the page defines the tag", async () => {
    let defined = false;
    const waiting = customElements.whenDefined("x-surface-late").then((Class) => {
      defined = true;
      return Class;
    });
    await settle();
    expect(defined).toBe(false);
    app.mount({
      ...BOX,
      "src/components/SurfaceLate.html": `<i class="late">{pp.props.text}</i>`,
      "src/app/index.html": `<main><x-box><x-surface-late text="here"></x-surface-late></x-box></main>`,
    });
    await settle();
    expect(defined).toBe(true);
    expect($("x-surface-late")).toBeInstanceOf(await waiting);
    expect(text(".late")).toBe("here");
  });

  it("is the element the parser places for a row, an option and an SVG group, each of its own native class", async () => {
    app.mount({
      "src/components/Trow.html": `<tr class="trow"><td>{pp.props.n}</td></tr>`,
      "src/components/Opt.html": `<option>{pp.props.label}</option>`,
      "src/components/Dot.html": `<circle class="dot" r="{pp.props.r}"></circle>`,
      "src/components/Sheet.html": `<div class="sheet">
        <table><tbody><template pp-for="n in pp.props.rows"><x-trow key="{n}" n="{n}"></x-trow></template></tbody></table>
        <select><template pp-for="n in pp.props.rows"><x-opt key="{n}" label="{'o' + n}"></x-opt></template></select>
        <svg><template pp-for="n in pp.props.rows"><x-dot key="{n}" r="{n}"></x-dot></template></svg>
      </div>`,
      "src/app/index.html": `<main><x-sheet rows="{rows}"></x-sheet><button class="more" onclick="setRows([...rows, rows.length + 1])">more</button>
        <script>const [rows, setRows] = pp.state([1, 2]);</script></main>`,
    });
    await settle();
    await click(".more");
    const rows = $$<Comp>("tbody > tr");
    const options = $$<Comp>("select > option");
    const groups = Array.from(document.querySelectorAll("svg > g")) as unknown as Comp[];
    expect([rows.length, options.length, groups.length]).toEqual([3, 3, 3]);
    expect(rows.every((el) => el instanceof HTMLTableRowElement && el.constructor === HTMLTableRowElement)).toBe(true);
    expect(options.every((el) => el instanceof HTMLOptionElement)).toBe(true);
    expect(groups.every((el) => el instanceof SVGElement && el.localName === "g")).toBe(true);
    expect($<HTMLSelectElement>("select").options).toHaveLength(3);
    expect(rows.map((el) => el.props!.n)).toEqual([1, 2, 3]);
    expect(options.map((el) => el.props!.label)).toEqual(["o1", "o2", "o3"]);
    expect(groups.map((el) => el.props!.r)).toEqual([1, 2, 3]);
    expect(document.querySelector("x-trow, x-opt, x-dot")).toBeNull();
  });
});

class Frame extends HTMLElement {
  item: unknown = null;
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `<header></header><slot></slot>`;
  }
  static observedAttributes = ["heading"];
  attributeChangedCallback(_name: string, _old: string | null, value: string | null) {
    this.shadowRoot!.querySelector("header")!.textContent = value ?? "";
  }
  pick() {
    this.dispatchEvent(new CustomEvent("frame-pick", { detail: this.getAttribute("heading") }));
  }
}
customElements.define("acme-frame", Frame);

/** A light-DOM element that writes its own children, as an icon or a formatter does. */
class Glyph extends HTMLElement {
  static observedAttributes = ["name"];
  connectedCallback() {
    this.draw();
  }
  attributeChangedCallback() {
    if (this.isConnected) this.draw();
  }
  draw() {
    this.innerHTML = `<svg class="glyph-art" data-name="${this.getAttribute("name") ?? ""}"></svg>`;
  }
}
customElements.define("acme-glyph", Glyph);

describe("another library's element in a tree", () => {
  it("holds a component in its light DOM in each row of a loop, with its property, attribute and event", async () => {
    app.mount({
      ...PILL,
      "src/components/Gallery.html": `<div class="gallery">
        <template pp-for="row in pp.props.rows">
          <acme-frame key="{row.id}" heading="{row.name + mark}" item="{row}" onframe-pick="pp.props.onPick(row.id + ':' + event.detail)"><x-pill text="{row.name + mark}"></x-pill></acme-frame>
        </template>
        <button class="gallery-mark" onclick="setMark(mark + '!')">mark</button>
        <script>const [mark, setMark] = pp.state("");</script></div>`,
      "src/app/index.html": `<main><x-gallery rows="{rows}" on-pick="{(what) => setPicked(what)}"></x-gallery><p class="picked">{picked}</p>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <script>const [rows, setRows] = pp.state([{ id: 1, name: "a" }, { id: 2, name: "b" }]); const [picked, setPicked] = pp.state("");</script></main>`,
    });
    await settle();
    const [a, b] = $$<Frame>("acme-frame");
    expect(texts("acme-frame .pill")).toEqual(["a:0+", "b:0+"]);
    expect([a.getAttribute("heading"), (a.item as { id: number }).id, a.shadowRoot!.querySelector("header")!.textContent]).toEqual(["a", 1, "a"]);
    expect(a.hasAttribute("item")).toBe(false);
    await click("acme-frame .pill-inc", 1);
    await click(".flip");
    expect($$("acme-frame").map((el) => [a, b].indexOf(el as Frame))).toEqual([1, 0]);
    expect(texts("acme-frame .pill")).toEqual(["b:1+", "a:0+"]);
    await click(".gallery-mark");
    expect(texts("acme-frame .pill")).toEqual(["b!:1+", "a!:0+"]);
    expect(b.shadowRoot!.querySelector("header")!.textContent).toBe("b!");
    a.pick();
    await settle();
    expect(text(".picked")).toBe("1:a!");
    expect(a.getAttributeNames()).toEqual(["heading"]);
  });

  it("holds components among children a page passes two components down, reading the page's state", async () => {
    app.mount({
      ...DOCK,
      "src/app/index.html": `<main>
        <x-dock name="d"><template pp-for="row in rows"><acme-frame key="{row}" heading="{row}" item="{({ row, n })}" onframe-pick="setPicked(event.detail + n)"><x-pill text="{row + n}"></x-pill></acme-frame></template></x-dock>
        <p class="picked">{picked}</p><button class="more" onclick="setN(n + 1)">more</button><button class="add" onclick="setRows([...rows, 'z'])">add</button>
        <script>const [rows, setRows] = pp.state(["x", "y"]); const [n, setN] = pp.state(0); const [picked, setPicked] = pp.state("");</script></main>`,
    });
    await settle();
    expect(texts("acme-frame .pill")).toEqual(["x0:0+", "y0:0+"]);
    const first = $<Frame>("acme-frame");
    await click("acme-frame .pill-inc");
    await click(".more");
    await click(".dock-inc");
    await click(".add");
    expect($("acme-frame")).toBe(first);
    expect(texts("acme-frame .pill")).toEqual(["x1:1+", "y1:0+", "z1:0+"]);
    expect(first.item).toEqual({ row: "x", n: 1 });
    $$<Frame>("acme-frame")[2].pick();
    await settle();
    expect(text(".picked")).toBe("z1");
  });

  it("keeps what a light-DOM element drew in itself through the renders of the component that wrote it", async () => {
    app.mount({
      "src/components/Tool.html": `<button class="tool" onclick="setN(n + 1)"><acme-glyph name="{pp.props.icon}"></acme-glyph> {pp.props.label} {n}<script>const [n, setN] = pp.state(0);</script></button>`,
      "src/app/index.html": `<main><template pp-for="tool in tools"><x-tool key="{tool.id}" icon="{tool.icon}" label="{tool.id}"></x-tool></template>
        <button class="swap" onclick="setTools(tools.map((t) => ({ ...t, icon: t.icon + '2' })).reverse())">swap</button>
        <script>const [tools, setTools] = pp.state([{ id: "cut", icon: "scissors" }, { id: "copy", icon: "pages" }]);</script></main>`,
    });
    await settle();
    const glyph = $("acme-glyph");
    const art = $(".glyph-art");
    expect($$(".glyph-art").map((el) => el.dataset.name)).toEqual(["scissors", "pages"]);
    await click(".tool", 0);
    await click(".tool", 0);
    expect(texts(".tool")).toEqual(["cut 2", "copy 0"]);
    expect($("acme-glyph")).toBe(glyph);
    expect($(".glyph-art")).toBe(art);
    await click(".swap");
    expect(texts(".tool")).toEqual(["copy 0", "cut 2"]);
    expect($$(".glyph-art").map((el) => el.dataset.name)).toEqual(["pages2", "scissors2"]);
    expect($$("acme-glyph")[1]).toBe(glyph);
  });
});

const THEME_MOVE = {
  "src/components/ThemeName.html": `<span class="theme-name">{theme}:{n}<button class="theme-inc" onclick="setN(n + 1)">+</button><script>const theme = pp.context(globalThis.SurfaceTheme); const [n, setN] = pp.state(0);</script></span>`,
  "src/app/index.html": `<main>
    <globalThis.SurfaceTheme.Provider value="dark"><div id="one"><x-theme-name></x-theme-name></div></globalThis.SurfaceTheme.Provider>
    <globalThis.SurfaceTheme.Provider value="light"><div id="two"></div></globalThis.SurfaceTheme.Provider>
    <script>globalThis.SurfaceTheme ??= pp.createContext("default");</script></main>`,
};

class Card extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `<slot></slot><footer><slot name="footer"></slot></footer>`;
  }
}
customElements.define("acme-card", Card);

describe("more places a script puts a component's element", () => {
  it("keeps one in each row of a loop with its row through a reorder, and retires it with the row", async () => {
    app.mount({
      ...PILL,
      "src/components/Board.html": `<ul class="board"><template pp-for="row in pp.props.rows"><li key="{row}"><span class="name">{row}{n}</span><div class="row-host"></div></li></template>
        <button class="board-inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></ul>`,
      "src/app/index.html": `<main><x-pill text="page"></x-pill><x-board rows="{rows}"></x-board>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button><button class="drop" onclick="setRows(rows.filter((r) => r !== 'b'))">drop</button>
        <script>const [rows, setRows] = pp.state(["a", "b", "c"]);</script></main>`,
    });
    await settle();
    $$(".row-host").forEach((host, i) => host.append(make("x-pill", { text: "made" + i })));
    await settle();
    await click("li .pill-inc", 1);
    log().length = 0;
    await click(".flip");
    await click(".board-inc");
    expect(texts("li")).toEqual(["c1made2:0+", "b1made1:1+", "a1made0:0+"]);
    expect(log()).toEqual([]);
    await click(".drop");
    expect(texts("li")).toEqual(["c1made2:0+", "a1made0:0+"]);
    expect(log()).toEqual(["out made1"]);
  });

  it("mounts the copies of a <template>'s content, each a component of its own", async () => {
    app.mount({
      ...DOCK,
      "src/components/Named.html": `<span class="named" id="{id}">{pp.props.text}<script>const id = pp.id();</script></span>`,
      "src/app/index.html": `<main><x-dock name="d"></x-dock><x-named text="page"></x-named></main>`,
    });
    await settle();
    const template = document.createElement("template");
    template.innerHTML = `<x-named text="one"></x-named><p><x-named text="two"></x-named></p><x-dock name="made"></x-dock>`;
    log().length = 0;
    $(".dock-host").append(template.content.cloneNode(true), document.importNode(template.content, true));
    await settle();
    expect(texts(".dock-host .named")).toEqual(["one", "two", "one", "two"]);
    expect(texts(".dock-host .pill")).toEqual(["made0:0+", "made0:0+"]);
    expect(log()).toEqual(["in made0", "in made0"]);
    expect(new Set($$(".named").map((el) => el.id)).size).toBe(5);
    await click(".dock-host .dock-inc", 1);
    await click(".dock-inc", 0);
    expect(texts(".dock-host .pill")).toEqual(["made0:0+", "made1:0+"]);
  });

  it("shows a brace in an attribute or a handed value of a script-made element as text, never as a binding", async () => {
    (globalThis as any).surfaceData = { ran: 0 };
    app.mount({ ...DOCK, "src/app/index.html": `<main><x-dock name="d"></x-dock></main>` });
    await settle();
    $(".dock-host").innerHTML = `<x-pill text="{surfaceData.ran++}"></x-pill><x-pill text="a {1 + 1} b"></x-pill>`;
    $(".dock-host").append(make("x-pill", { text: "{n}" }));
    await settle();
    await click(".dock-inc");
    expect(texts(".dock-host .pill")).toEqual(["{surfaceData.ran++}:0+", "a {1 + 1} b:0+", "{n}:0+"]);
    expect((globalThis as any).surfaceData.ran).toBe(0);
  });

  it("mounts one made with the tag's class, in the shadow root of another library's element", async () => {
    app.mount({ ...PILL, "src/app/index.html": `<main><x-pill text="page"></x-pill><acme-frame heading="h"></acme-frame></main>` });
    await settle();
    const Pill = customElements.get("x-pill")!;
    const made = new Pill() as Comp;
    made.props = { text: "shadow" };
    $<Frame>("acme-frame").shadowRoot!.append(made);
    await settle();
    (made.querySelector(".pill-inc") as HTMLElement).click();
    await settle();
    expect(made.textContent).toBe("shadow:1+");
    made.remove();
    await settle();
    expect(log()).toEqual(["in page", "in shadow", "out shadow"]);
  });

  it("retires a tree of elements a script nested three deep when the outermost is taken out, each cleanup once", async () => {
    app.mount({ ...DOCK, "src/app/index.html": `<main><x-dock name="page"></x-dock></main>` });
    await settle();
    const outer = make("x-dock", { name: "one" });
    $(".dock-host").append(outer);
    const middle = make("x-dock", { name: "two" });
    outer.querySelector(".dock-host")!.append(middle);
    middle.querySelector(".dock-host")!.append(make("x-dock", { name: "three" }));
    await settle();
    expect(texts(".pill")).toEqual(["page0:0+", "one0:0+", "two0:0+", "three0:0+"]);
    await click(".dock-inc", 1);
    expect(texts(".pill")).toEqual(["page0:0+", "one1:0+", "two0:0+", "three0:0+"]);
    log().length = 0;
    outer.remove();
    await settle();
    expect([...log()].sort()).toEqual(["out one1", "out three0", "out two0"]);
    await click(".dock-inc");
    expect(texts(".pill")).toEqual(["page1:0+"]);
    expect(log()).toHaveLength(3);
  });

  it("reads a context from the provider around the container it is put in, and follows it", async () => {
    app.mount({
      "src/components/ThemeName.html": `<span class="theme-name">{theme}<script>const theme = pp.context(globalThis.SurfaceTheme);</script></span>`,
      "src/components/Dock.html": `<section class="dock"><div class="dock-host" pp-ref="host"></div><slot /><script>const host = pp.ref(null);</script></section>`,
      "src/app/index.html": `<main>
        <globalThis.SurfaceTheme.Provider value="{theme}"><x-dock><x-theme-name></x-theme-name></x-dock></globalThis.SurfaceTheme.Provider>
        <div id="spot"></div><button class="toggle" onclick="setTheme('light')">toggle</button>
        <script>globalThis.SurfaceTheme ??= pp.createContext("default"); const [theme, setTheme] = pp.state("dark");</script></main>`,
    });
    await settle();
    $(".dock-host").append(document.createElement("x-theme-name"));
    $("#spot").append(document.createElement("x-theme-name"));
    await settle();
    expect(texts(".theme-name")).toEqual(["dark", "dark", "default"]);
    await click(".toggle");
    expect(texts(".theme-name")).toEqual(["light", "light", "default"]);
  });

  it("reads the context of the provider around it anew when put under another one in a later task", async () => {
    app.mount(THEME_MOVE);
    await settle();
    const made = document.createElement("x-theme-name");
    $("#one").append(made);
    await settle();
    await click(".theme-inc", 1);
    expect(texts(".theme-name")).toEqual(["dark:0+", "dark:1+"]);
    made.remove();
    await settle();
    $("#two").append(made);
    await settle();
    expect(texts(".theme-name")).toEqual(["dark:0+", "light:0+"]);
  });
});

describe("names a tag goes by", () => {
  it("shows a script the props <x-dynamic> hands the component it names, and takes more", async () => {
    app.mount({
      "src/components/Chip.html": `<em class="chip">[{pp.props.text}|{pp.props.extra ?? "-"}]</em>`,
      "src/app/index.html": `<!-- import { Chip } from "@/components" -->
        <main><ul><template pp-for="row in rows"><li key="{row}"><x-dynamic is="{'Chip'}" text="{row + n}"></x-dynamic></li></template></ul>
        <button class="more" onclick="setN(n + 1)">more</button>
        <script>const rows = ["a", "b"]; const [n, setN] = pp.state(0);</script></main>`,
    });
    await settle();
    const second = $$<Comp>("x-dynamic")[1];
    expect(second.constructor).toBe(customElements.get("x-dynamic"));
    expect(second.props).toEqual({ text: "b0" });
    second.props = { extra: "added", text: "ignored" };
    await settle();
    await click(".more");
    expect(texts(".chip")).toEqual(["[a1|-]", "[b1|added]"]);
    expect(second.props).toEqual({ text: "b1", extra: "added" });
  });

  it("mounts a script-made element of the name an import gave a file", async () => {
    app.mount({
      ...DOCK,
      "src/components/Chip.html": `<em class="chip">[{pp.props.text}]</em>`,
      "src/app/index.html": `<!-- import { Chip as Token } from "@/components" -->
        <main><x-dock name="d"><x-token text="written"></x-token></x-dock></main>`,
    });
    await settle();
    $(".dock-host").append(make("x-token", { text: "made" }));
    await settle();
    await click(".dock-inc");
    expect(texts(".chip")).toEqual(["[written]", "[made]"]);
  });
});

describe("a named slot of another library's element", () => {
  it("is filled by a plain element among children a page passes through two components", async () => {
    app.mount({
      ...DOCK,
      "src/app/index.html": `<main><x-dock name="d"><acme-card><p>body {n}</p><span class="plain" slot="footer">foot {n}</span></acme-card></x-dock>
        <button class="more" onclick="setN(n + 1)">more</button>
        <script>const [n, setN] = pp.state(0);</script></main>`,
    });
    await settle();
    await click(".more");
    await click(".dock-inc");
    const footer = $<Card>("acme-card").shadowRoot!.querySelector<HTMLSlotElement>('slot[name="footer"]')!;
    expect(footer.assignedElements().map((el) => el.textContent)).toEqual(["foot 1"]);
    expect($(".plain").getAttribute("slot")).toBe("footer");
  });
});

describe("an element taken out before its connectedCallback runs", () => {
  // The browser calls `connectedCallback` for every custom element of a tree
  // put in the page, also for one an earlier callback of the same insertion
  // already took out (the parent filled itself from its definition). Such an
  // element is not connected and no tag wrote it: it must not mount.
  it("mounts no component for the stale copies inside a deep clone of a component's element", async () => {
    app.mount({
      "src/components/Leaf.html": `<i class="leaf">{pp.props.user.name}<script>
        pp.effect(() => { surfaceLog.push("in " + pp.props.user?.name); return () => surfaceLog.push("out " + pp.props.user?.name); }, []);
      </script></i>`,
      "src/components/Wrap.html": `<div class="wrap"><x-leaf user="{pp.props.user}"></x-leaf></div>`,
      "src/app/index.html": `<main><x-wrap user="{({ name: 'Ada' })}"></x-wrap><div id="spot"></div></main>`,
    });
    await settle();
    const copy = $("x-wrap").cloneNode(true) as Comp;
    copy.props = { user: { name: "Bea" } };
    $("#spot").append(copy);
    await settle();
    expect(texts(".leaf")).toEqual(["Ada", "Bea"]);
    expect(log()).toEqual(["in Ada", "in Bea"]);
  });
});

// Children are what a tag passes in the markup of the component that writes
// it. An element a script made mounts from its definition, and what the
// script put in it is replaced: a deep clone holds what the original
// rendered, which nothing tells from children.
describe("what a script puts inside an element it makes", () => {
  it("is replaced by what the component renders, for a tag in an HTML string", async () => {
    app.mount({
      ...PILL,
      "src/components/Box.html": `<div class="box">[<slot />]</div>`,
      "src/app/index.html": `<main><x-box><b>page</b><x-pill text="page"></x-pill></x-box><div id="spot"></div></main>`,
    });
    await settle();
    expect(text("main > x-box .box")).toBe("[pagepage:0+]");
    log().length = 0;
    $("#spot").innerHTML = `<x-box><b>kid</b><x-pill text="in"></x-pill></x-box>`;
    await settle();
    expect(text("#spot .box")).toBe("[]");
    expect(log()).toEqual([]);
  });

  it("is replaced for an element given children before it is put in the page, none of them mounting", async () => {
    app.mount({
      ...PILL,
      "src/components/Box.html": `<div class="box">[<slot />]</div>`,
      "src/app/index.html": `<main><x-box><x-pill text="page"></x-pill></x-box><div id="spot"></div></main>`,
    });
    await settle();
    log().length = 0;
    const box = document.createElement("x-box");
    const kid = document.createElement("b");
    kid.textContent = "kid";
    box.append(kid, make("x-pill", { text: "in" }));
    $("#spot").append(box);
    await settle();
    expect(text("#spot .box")).toBe("[]");
    expect(log()).toEqual([]);
  });
});

describe("a script-made element of a row component in a table", () => {
  it("lays the tag out as its row when a script appends it to a <tbody>", async () => {
    app.mount({
      "src/components/Trow.html": `<tr class="trow"><td>{pp.props.n}</td></tr>`,
      "src/app/index.html": `<main><table><tbody id="body"><x-trow n="1"></x-trow></tbody></table></main>`,
    });
    await settle();
    const row = make("x-trow", undefined, { n: "2" });
    $("#body").append(row);
    await settle();
    expect(texts("#body td")).toEqual(["1", "2"]);
    // The row stands inside its tag here, which needs the rule a tag written in a table gets.
    expect(row.firstElementChild).toBeInstanceOf(HTMLTableRowElement);
    const rules = document.adoptedStyleSheets.flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText));
    expect(rules.some((rule) => rule.includes("x-trow") && rule.includes("display: contents"))).toBe(true);
  });

  it("is not mounted under a <select>, which takes no element but its own, and says so", async () => {
    app.mount({
      "src/components/Opt.html": `<option>{pp.props.label}</option>`,
      "src/app/index.html": `<main><select id="pick"><option>one</option></select><div id="spot"><x-opt label="spare"></x-opt></div></main>`,
    });
    await settle();
    const made = make("x-opt", undefined, { label: "two" });
    $("#pick").append(made);
    await settle();
    expect(made.childNodes).toHaveLength(0);
    expect(app.console).toHaveLength(1);
    expect(app.console[0]).toContain("[PP-ERROR] Component <x-opt> (src/components/Opt.html) was not mounted: <select> takes no element but its own");
    app.console.length = 0;
  });
});

describe("an element moved under another provider", () => {
  it("reads the context of the provider it is moved under in one task, its state kept", async () => {
    app.mount(THEME_MOVE);
    await settle();
    const made = document.createElement("x-theme-name");
    $("#one").append(made);
    await settle();
    await click(".theme-inc", 1);
    expect(texts(".theme-name")).toEqual(["dark:0+", "dark:1+"]);
    $("#two").append(made);
    await settle();
    expect(texts(".theme-name")).toEqual(["dark:0+", "light:1+"]);
  });
});

describe("a component's tag in a named slot of another library's element", () => {
  it("keeps slot on the component's element, so the other element's shadow tree places it in its named slot", async () => {
    app.mount({
      "src/components/Note.html": `<i class="note">{pp.props.text}</i>`,
      "src/app/index.html": `<main><acme-card><p>body</p><span class="plain" slot="footer">plain</span><x-note slot="footer" text="note"></x-note></acme-card></main>`,
    });
    await settle();
    const footer = $<Card>("acme-card").shadowRoot!.querySelector<HTMLSlotElement>('slot[name="footer"]')!;
    expect(text(".note")).toBe("note");
    expect($(".plain").getAttribute("slot")).toBe("footer");
    expect(footer.assignedElements().map((el) => el.localName)).toEqual(["span", "x-note"]);
  });
});
