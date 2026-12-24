import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts, type } from "./fixtures/app-harness.js";

// Trees that grow: a page whose children write children, with props that
// change at the top, state held in the middle and at the leaves, subtrees
// that come and go, rows that move, and native controls (a <dialog>, a
// <select>, inputs) deep inside. Each test ends with nothing said in the
// console and, through the harness, nothing written on the page its author
// did not write.

const app = createAppHarness();
const log = () => (globalThis as any).edgeLog as string[];

// jsdom has no `showModal` or `close`; these do what the page sees of them
// (the browser's own run in the live /edge route).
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
    (globalThis as any).EdgeTheme = undefined;
  }
});

/** A five-level chain: page → shell → section → row → leaf. */
const CHAIN = {
  "src/components/Shell.html": `<div class="shell">
    <h2 class="shell-title">{pp.props.title}</h2>
    <x-section label="{pp.props.title + ' / section'}" count="{pp.props.count}" on-bump="{pp.props.onBump}"></x-section>
  </div>`,
  "src/components/Section.html": `<section class="section">
    <button class="section-toggle" onclick="setOpen(!open)">{open ? "open" : "closed"}</button>
    <x-row value="{pp.props.count * 10}" open="{open}" on-bump="{pp.props.onBump}"></x-row>
    <script>const [open, setOpen] = pp.state(true);</script>
  </section>`,
  "src/components/Row.html": `<div class="row" data-open="{pp.props.open ? 'yes' : 'no'}">
    <x-leaf value="{pp.props.value + 1}" on-bump="{pp.props.onBump}"></x-leaf>
  </div>`,
  "src/components/Leaf.html": `<p class="leaf">
    <span class="leaf-value">{pp.props.value}</span>
    <span class="leaf-own">{own}</span>
    <button class="leaf-own-inc" onclick="setOwn(own + 1)">own</button>
    <button class="leaf-bump" onclick="pp.props.onBump(5)">bump</button>
    <script>
      const [own, setOwn] = pp.state(0);
      pp.effect(() => { edgeLog.push("leaf mount"); return () => edgeLog.push("leaf unmount"); }, []);
    </script>
  </p>`,
  "src/app/index.html": `<main>
    <button class="page-inc" onclick="setCount(count + 1)">{count}</button>
    <button class="page-title" onclick="setTitle(title + '!')">title</button>
    <x-shell title="{title}" count="{count}" on-bump="{(by) => setCount(count + by)}"></x-shell>
    <script>
      const [count, setCount] = pp.state(1);
      const [title, setTitle] = pp.state("Deep");
    </script>
  </main>`,
};

describe("a five-level tree", () => {
  it("threads a changing prop from the page to the leaf", async () => {
    app.mount(CHAIN);
    await settle();
    expect(text(".leaf-value")).toBe("11");
    await click(".page-inc");
    expect(text(".leaf-value")).toBe("21");
    await click(".page-inc");
    await click(".page-inc");
    expect(text(".leaf-value")).toBe("41");
    expect(text(".shell-title")).toBe("Deep");
  });

  it("keeps state in the middle and at the leaf while props change above", async () => {
    app.mount(CHAIN);
    await settle();
    await click(".leaf-own-inc");
    await click(".leaf-own-inc");
    await click(".section-toggle");
    expect(text(".section-toggle")).toBe("closed");
    expect($(".row").getAttribute("data-open")).toBe("no");

    await click(".page-inc");
    await click(".page-title");
    expect(text(".leaf-own")).toBe("2");
    expect(text(".section-toggle")).toBe("closed");
    expect(text(".shell-title")).toBe("Deep!");
    expect(text(".leaf-value")).toBe("21");
    // The leaf mounted once: a parent render is no remount.
    expect(log()).toEqual(["leaf mount"]);
  });

  it("calls a callback passed down four levels, and the new value comes back down", async () => {
    app.mount(CHAIN);
    await settle();
    await click(".leaf-bump");
    expect(text(".page-inc")).toBe("6");
    expect(text(".leaf-value")).toBe("61");
    // The callback the leaf holds calls the newest one: a second bump adds to 6.
    await click(".leaf-bump");
    expect(text(".page-inc")).toBe("11");
    expect(text(".leaf-value")).toBe("111");
  });

  it("settles many updates in one turn to the last value", async () => {
    app.mount(CHAIN);
    await settle();
    const inc = $(".page-inc");
    for (let i = 0; i < 25; i++) inc.click();
    await settle();
    expect(text(".page-inc")).toBe("26");
    expect(text(".leaf-value")).toBe("261");
  });
});

describe("a subtree that comes and goes", () => {
  const FILES = {
    "src/components/Panel.html": `<div class="panel">
      <span class="panel-n">{n}</span>
      <button class="panel-inc" onclick="setN(n + 1)">+</button>
      <x-ticker label="{pp.props.label}"></x-ticker>
      <script>
        const [n, setN] = pp.state(0);
        pp.effect(() => { edgeLog.push("panel in " + pp.props.label); return () => edgeLog.push("panel out " + pp.props.label); }, []);
      </script>
    </div>`,
    "src/components/Ticker.html": `<em class="ticker">
      {pp.props.label}
      <script>
        pp.effect(() => {
          const t = setInterval(() => edgeLog.push("tick"), 1);
          return () => { clearInterval(t); edgeLog.push("ticker out " + pp.props.label); };
        }, []);
      </script>
    </em>`,
    "src/app/index.html": `<main>
      <button class="toggle" onclick="setShow(!show)">toggle</button>
      <button class="rename" onclick="setLabel(label + '+')">rename</button>
      <template pp-for="item in show ? [label] : []">
        <x-panel key="panel" label="{item}"></x-panel>
      </template>
      <script>
        const [show, setShow] = pp.state(true);
        const [label, setLabel] = pp.state("a");
      </script>
    </main>`,
  };

  it("tears the whole subtree down, child first, and builds it fresh again", async () => {
    app.mount(FILES);
    await settle();
    await click(".panel-inc");
    expect(text(".panel-n")).toBe("1");

    await click(".toggle");
    expect($$(".panel")).toHaveLength(0);
    const events = log().filter((e) => e !== "tick");
    expect(events).toEqual(["panel in a", "ticker out a", "panel out a"]);

    log().length = 0;
    await new Promise((r) => setTimeout(r, 10));
    expect(log()).not.toContain("tick");

    await click(".toggle");
    expect(text(".panel-n")).toBe("0");
    expect(text(".ticker")).toBe("a");
  });

  it("keeps the subtree when only its props change", async () => {
    app.mount(FILES);
    await settle();
    await click(".panel-inc");
    await click(".rename");
    await click(".rename");
    expect(text(".ticker")).toBe("a++");
    expect(text(".panel-n")).toBe("1");
    expect(log().filter((e) => e !== "tick")).toEqual(["panel in a"]);
  });

  it("survives toggling many times in a row", async () => {
    app.mount(FILES);
    await settle();
    const toggle = $(".toggle");
    for (let i = 0; i < 9; i++) toggle.click();
    await settle();
    expect($$(".panel")).toHaveLength(0);
    toggle.click();
    await settle();
    expect($$(".panel")).toHaveLength(1);
    const events = log().filter((e) => e !== "tick");
    expect(events.filter((e) => e.startsWith("panel in")).length).toBe(events.filter((e) => e.startsWith("panel out")).length + 1);
  });
});

describe("keyed rows of components that hold components", () => {
  const FILES = {
    "src/components/Card.html": `<li class="card">
      <b class="card-name">{pp.props.item.name}</b>
      <x-counter-box tag="{pp.props.item.id}"></x-counter-box>
      <input class="card-note" value="{note}" oninput="setNote(event.target.value)">
      <script>const [note, setNote] = pp.state("");</script>
    </li>`,
    "src/components/CounterBox.html": `<span class="box">
      <span class="box-n">{n}</span>
      <button class="box-inc" onclick="setN(n + 1)">+</button>
      <script>
        const [n, setN] = pp.state(0);
        pp.effect(() => { edgeLog.push("in " + pp.props.tag); return () => edgeLog.push("out " + pp.props.tag); }, []);
      </script>
    </span>`,
    "src/app/index.html": `<main>
      <button class="reverse" onclick="setItems([...items].reverse())">reverse</button>
      <button class="drop-middle" onclick="setItems(items.filter((x, i) => i !== 1))">drop</button>
      <button class="add-front" onclick="setItems([{ id: 'z', name: 'Zed' }, ...items])">add</button>
      <button class="rename-all" onclick="setItems(items.map((x) => ({ ...x, name: x.name.toUpperCase() })))">upper</button>
      <ul>
        <template pp-for="item in items">
          <x-card key="{item.id}" item="{item}"></x-card>
        </template>
      </ul>
      <script>
        const [items, setItems] = pp.state([
          { id: "a", name: "Ada" },
          { id: "b", name: "Bob" },
          { id: "c", name: "Cy" },
        ]);
      </script>
    </main>`,
  };

  it("moves each row's nested state with its key", async () => {
    app.mount(FILES);
    await settle();
    await click(".box-inc", 0);
    await click(".box-inc", 2);
    await click(".box-inc", 2);
    await type(".card-note", "first", 0);
    expect(texts(".box-n")).toEqual(["1", "0", "2"]);

    await click(".reverse");
    expect(texts(".card-name")).toEqual(["Cy", "Bob", "Ada"]);
    expect(texts(".box-n")).toEqual(["2", "0", "1"]);
    expect($$<HTMLInputElement>(".card-note").map((i) => i.value)).toEqual(["", "", "first"]);
    expect(log()).toEqual(["in a", "in b", "in c"]);
  });

  it("retires only the removed row's subtree and mounts only the added one", async () => {
    app.mount(FILES);
    await settle();
    await click(".box-inc", 2);
    log().length = 0;
    await click(".drop-middle");
    expect(texts(".card-name")).toEqual(["Ada", "Cy"]);
    expect(log()).toEqual(["out b"]);
    log().length = 0;
    await click(".add-front");
    expect(texts(".card-name")).toEqual(["Zed", "Ada", "Cy"]);
    expect(texts(".box-n")).toEqual(["0", "0", "1"]);
    expect(log()).toEqual(["in z"]);
  });

  it("writes new props into every row without remounting any", async () => {
    app.mount(FILES);
    await settle();
    const first = $(".card");
    await click(".box-inc", 1);
    log().length = 0;
    await click(".rename-all");
    expect(texts(".card-name")).toEqual(["ADA", "BOB", "CY"]);
    expect(texts(".box-n")).toEqual(["0", "1", "0"]);
    expect($(".card")).toBe(first);
    expect(log()).toEqual([]);
  });

  it("keeps focus in a row's input when the rows move", async () => {
    app.mount(FILES);
    await settle();
    const input = $$<HTMLInputElement>(".card-note")[0];
    input.focus();
    await type(".card-note", "typing", 0);
    await click(".reverse");
    expect($$<HTMLInputElement>(".card-note")[2]).toBe(input);
    expect(input.value).toBe("typing");
  });
});

describe("a component that writes itself", () => {
  const FILES = {
    "src/components/TreeNode.html": `<li class="node">
      <button class="node-name" onclick="setOpen(!open)">{pp.props.node.name}{open ? "" : " (closed)"}</button>
      <ul hidden="{!open}">
        <template pp-for="child in pp.props.node.children ?? []">
          <x-tree-node key="{child.name}" node="{child}" depth="{pp.props.depth + 1}"></x-tree-node>
        </template>
      </ul>
      <script>const [open, setOpen] = pp.state(true);</script>
    </li>`,
    "src/app/index.html": `<main>
      <button class="grow" onclick="setTree(grow(tree))">grow</button>
      <button class="prune" onclick="setTree({ ...tree, children: tree.children.slice(1) })">prune</button>
      <ul><x-tree-node node="{tree}" depth="{0}"></x-tree-node></ul>
      <script>
        const make = (name, depth) => ({ name, children: depth ? [make(name + ".0", depth - 1), make(name + ".1", depth - 1)] : [] });
        const [tree, setTree] = pp.state(make("r", 4));
        function grow(node) {
          if (!node.children.length) return { ...node, children: [{ name: node.name + ".new", children: [] }] };
          return { ...node, children: node.children.map(grow) };
        }
      </script>
    </main>`,
  };

  it("renders a recursive tree, grows every leaf, and keeps each node's state", async () => {
    app.mount(FILES);
    await settle();
    expect($$(".node")).toHaveLength(31);
    // Close one node deep in the tree.
    const deep = $$(".node-name").find((b) => b.textContent?.trim() === "r.1.0.1")!;
    deep.click();
    await settle();
    expect(deep.textContent?.trim()).toBe("r.1.0.1 (closed)");

    await click(".grow");
    expect($$(".node")).toHaveLength(31 + 16);
    expect(deep.isConnected).toBe(true);
    expect(deep.textContent?.trim()).toBe("r.1.0.1 (closed)");

    await click(".prune");
    expect($$(".node")).toHaveLength(1 + 23);
    expect(deep.textContent?.trim()).toBe("r.1.0.1 (closed)");
  });
});

describe("children passed down three tags", () => {
  const FILES = {
    "src/components/Outer.html": `<div class="outer"><x-middle tone="{pp.props.tone}"><slot /></x-middle></div>`,
    "src/components/Middle.html": `<div class="middle" data-tone="{pp.props.tone}">
      <span class="middle-n">{n}</span>
      <button class="middle-inc" onclick="setN(n + 1)">+</button>
      <x-inner><slot /></x-inner>
      <script>const [n, setN] = pp.state(0);</script>
    </div>`,
    "src/components/Inner.html": `<div class="inner"><slot /></div>`,
    "src/app/index.html": `<main>
      <button class="page-inc" onclick="setCount(count + 1)">+</button>
      <x-outer tone="{count % 2 ? 'odd' : 'even'}">
        <p class="passed">count {count}</p>
        <template pp-for="i in Array.from({ length: count }, (_, k) => k)">
          <span class="passed-row" key="{i}">{i}</span>
        </template>
      </x-outer>
      <script>const [count, setCount] = pp.state(1);</script>
    </main>`,
  };

  it("updates the page's children where the innermost slot holds them, the middle's state kept", async () => {
    app.mount(FILES);
    await settle();
    expect(text(".inner .passed")).toBe("count 1");
    await click(".middle-inc");
    await click(".page-inc");
    await click(".page-inc");
    expect(text(".inner .passed")).toBe("count 3");
    expect(texts(".inner .passed-row")).toEqual(["0", "1", "2"]);
    expect($(".middle").getAttribute("data-tone")).toBe("odd");
    expect(text(".middle-n")).toBe("1");
  });
});

describe("context through a deep tree", () => {
  const FILES = {
    "src/components/Level.html": `<div class="level">
      <x-theme-read where="{pp.props.where}"></x-theme-read>
      <template pp-for="d in pp.props.depth > 0 ? [pp.props.depth - 1] : []">
        <x-level key="next" depth="{d}" where="{pp.props.where}"></x-level>
      </template>
    </div>`,
    "src/components/ThemeRead.html": `<i class="theme-{pp.props.where}">{theme}<script>const theme = pp.context(globalThis.EdgeTheme);</script></i>`,
    "src/app/index.html": `<main>
      <button class="outer-flip" onclick="setOuter(outer === 'dark' ? 'light' : 'dark')">flip</button>
      <button class="inner-flip" onclick="setInner(inner === 'red' ? 'blue' : 'red')">flip</button>
      <globalThis.EdgeTheme.Provider value="{outer}">
        <x-level depth="{3}" where="outer"></x-level>
        <globalThis.EdgeTheme.Provider value="{inner}">
          <x-level depth="{2}" where="inner"></x-level>
        </globalThis.EdgeTheme.Provider>
      </globalThis.EdgeTheme.Provider>
      <x-level depth="{1}" where="none"></x-level>
      <script>
        globalThis.EdgeTheme ??= pp.createContext("default");
        const [outer, setOuter] = pp.state("dark");
        const [inner, setInner] = pp.state("red");
      </script>
    </main>`,
  };

  it("gives each depth the nearest provider's value, and follows both as they change", async () => {
    app.mount(FILES);
    await settle();
    expect(texts(".theme-outer")).toEqual(["dark", "dark", "dark", "dark"]);
    expect(texts(".theme-inner")).toEqual(["red", "red", "red"]);
    expect(texts(".theme-none")).toEqual(["default", "default"]);
    await click(".outer-flip");
    expect(texts(".theme-outer")).toEqual(["light", "light", "light", "light"]);
    expect(texts(".theme-inner")).toEqual(["red", "red", "red"]);
    await click(".inner-flip");
    expect(texts(".theme-inner")).toEqual(["blue", "blue", "blue"]);
    expect(texts(".theme-outer")).toEqual(["light", "light", "light", "light"]);
  });
});

describe("controls inside a <dialog> inside components", () => {
  const FILES = {
    "src/components/Modal.html": `<dialog class="modal" pp-ref="box" onclose="pp.props.onClose()">
      <slot />
      <script>
        const box = pp.ref(null);
        pp.effect(() => {
          if (pp.props.open && !box.current.open) box.current.showModal();
          if (!pp.props.open && box.current.open) box.current.close();
        }, [pp.props.open]);
      </script>
    </dialog>`,
    "src/components/NameField.html": `<label class="name-field">{pp.props.label}
      <input class="name-input" value="{pp.props.value}" oninput="pp.props.onChange(event.target.value)">
    </label>`,
    "src/components/SizePick.html": `<select class="size" value="{pp.props.value}" onchange="pp.props.onChange(event.target.value)">
      <template pp-for="s in pp.props.sizes">
        <option key="{s}" value="{s}">{s.toUpperCase()}</option>
      </template>
    </select>`,
    "src/app/index.html": `<main>
      <button class="open" onclick="setOpen(true)">open</button>
      <p class="summary">{name || "nobody"} wears {size}</p>
      <x-modal open="{open}" on-close="{() => setOpen(false)}">
        <form method="dialog" class="modal-form">
          <x-name-field label="Name" value="{name}" on-change="{(v) => setName(v.slice(0, 8))}"></x-name-field>
          <x-size-pick value="{size}" sizes="{sizes}" on-change="{(v) => setSize(v)}"></x-size-pick>
          <button type="button" class="more-sizes" onclick="setSizes([...sizes, 'xl'])">more</button>
          <button type="button" class="fewer-sizes" onclick="setSizes(sizes.filter((s) => s !== size))">fewer</button>
          <button class="close">close</button>
        </form>
      </x-modal>
      <script>
        const [open, setOpen] = pp.state(false);
        const [name, setName] = pp.state("");
        const [size, setSize] = pp.state("m");
        const [sizes, setSizes] = pp.state(["s", "m", "l"]);
      </script>
    </main>`,
  };

  it("writes the page's state from a field two components deep inside the dialog", async () => {
    app.mount(FILES);
    await settle();
    await click(".open");
    expect(($(".modal") as HTMLDialogElement).open).toBe(true);
    await type(".name-input", "Ada");
    expect(text(".summary")).toBe("Ada wears m");
  });

  it("keeps the field at what the parent took when it refuses part of the edit", async () => {
    app.mount(FILES);
    await settle();
    await click(".open");
    await type(".name-input", "Bartholomew");
    expect(text(".summary")).toBe("Bartholo wears m");
    expect($<HTMLInputElement>(".name-input").value).toBe("Bartholo");
  });

  it("follows a <select> two components deep, also when its options change", async () => {
    app.mount(FILES);
    await settle();
    await click(".open");
    const select = $<HTMLSelectElement>(".size");
    expect(select.value).toBe("m");
    select.value = "l";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(text(".summary")).toBe("nobody wears l");

    await click(".more-sizes");
    expect($$<HTMLOptionElement>(".size option").map((o) => o.value)).toEqual(["s", "m", "l", "xl"]);
    expect(select.value).toBe("l");

    select.value = "xl";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(text(".summary")).toBe("nobody wears xl");
    expect($$(".size option")[3].textContent).toBe("XL");
  });

  it("keeps what was typed through a close and a reopen", async () => {
    app.mount(FILES);
    await settle();
    await click(".open");
    await type(".name-input", "Cy");
    ($(".modal") as HTMLDialogElement).close();
    await settle();
    expect(($(".modal") as HTMLDialogElement).open).toBe(false);
    await click(".open");
    expect($<HTMLInputElement>(".name-input").value).toBe("Cy");
    expect(text(".summary")).toBe("Cy wears m");
  });
});

describe("table rows written by components", () => {
  const FILES = {
    "src/components/Rows.html": `<tbody>
      <template pp-for="r in pp.props.rows">
        <tr key="{r.id}" class="tr">
          <td class="cell-name">{r.name}</td>
          <td><x-cell-count start="{r.start}"></x-cell-count></td>
        </tr>
      </template>
    </tbody>`,
    "src/components/CellCount.html": `<span class="cc"><b class="cc-n">{n}</b><button class="cc-inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(pp.props.start);</script></span>`,
    "src/app/index.html": `<main>
      <button class="sort" onclick="setRows([...rows].sort((a, b) => a.name.localeCompare(b.name)))">sort</button>
      <button class="drop" onclick="setRows(rows.slice(1))">drop</button>
      <table><x-rows rows="{rows}"></x-rows></table>
      <script>
        const [rows, setRows] = pp.state([
          { id: 1, name: "pear", start: 10 },
          { id: 2, name: "apple", start: 20 },
          { id: 3, name: "fig", start: 30 },
        ]);
      </script>
    </main>`,
  };

  it("sorts rows that hold components and keeps each one's count", async () => {
    app.mount(FILES);
    await settle();
    expect(texts(".cc-n")).toEqual(["10", "20", "30"]);
    await click(".cc-inc", 0);
    await click(".sort");
    expect(texts(".cell-name")).toEqual(["apple", "fig", "pear"]);
    expect(texts(".cc-n")).toEqual(["20", "30", "11"]);
    // Every row is still a row of the table's own body.
    for (const tr of $$("tr")) expect(tr.closest("table")).not.toBeNull();
    await click(".drop");
    expect(texts(".cell-name")).toEqual(["fig", "pear"]);
    expect(texts(".cc-n")).toEqual(["30", "11"]);
  });
});

describe("an error deep in the tree", () => {
  const FILES = {
    "src/components/Guard.html": `<div class="guard">
      <p class="guard-msg">{error ? "caught: " + error.message : "fine"}</p>
      <button class="guard-reset" onclick="reset()">reset</button>
      <slot />
      <script>const [error, reset] = pp.errorBoundary();</script>
    </div>`,
    "src/components/Mid.html": `<div class="mid"><x-bomb data="{pp.props.data}"></x-bomb></div>`,
    "src/components/Bomb.html": `<span class="bomb">{pp.props.data.value.toFixed(1)}</span>`,
    "src/app/index.html": `<main>
      <button class="break" onclick="setData(null)">break</button>
      <button class="fix" onclick="setData({ value: 2 })">fix</button>
      <button class="side-inc" onclick="setSide(side + 1)">{side}</button>
      <x-guard><x-mid data="{data}"></x-mid></x-guard>
      <script>
        const [data, setData] = pp.state({ value: 1 });
        const [side, setSide] = pp.state(0);
      </script>
    </main>`,
  };

  it("is caught by the nearest boundary while the rest of the page keeps working", async () => {
    app.mount(FILES);
    await settle();
    expect(text(".bomb")).toBe("1.0");
    await click(".break");
    expect(text(".guard-msg")).toMatch(/^caught: /);
    app.console.length = 0;
    await click(".side-inc");
    expect(text(".side-inc")).toBe("1");
    await click(".fix");
    await click(".guard-reset");
    expect(text(".guard-msg")).toBe("fine");
    expect(text(".bomb")).toBe("2.0");
    app.console.length = 0;
  });
});

describe("timing at the edges of a component's life", () => {
  it("drops a state update a child schedules after it is gone", async () => {
    app.mount({
      "src/components/Late.html": `<span class="late">{v}<script>
        const [v, setV] = pp.state("early");
        pp.effect(() => { setTimeout(() => setV("late"), 5); }, []);
      </script></span>`,
      "src/app/index.html": `<main>
        <button class="hide" onclick="setShow(false)">hide</button>
        <template pp-for="x in show ? [1] : []"><x-late key="late"></x-late></template>
        <script>const [show, setShow] = pp.state(true);</script>
      </main>`,
    });
    await settle();
    await click(".hide");
    await new Promise((r) => setTimeout(r, 15));
    await settle();
    expect($$(".late")).toHaveLength(0);
  });

  it("lets a child tell its parent while it mounts, with no render loop", async () => {
    app.mount({
      "src/components/Reporter.html": `<i class="reporter">{pp.props.name}<script>
        pp.effect(() => { pp.props.onReady(pp.props.name); }, []);
      </script></i>`,
      "src/app/index.html": `<main>
        <p class="ready">{ready.join(",")}</p>
        <template pp-for="n in names"><x-reporter key="{n}" name="{n}" on-ready="{(v) => setReady((r) => [...r, v])}"></x-reporter></template>
        <script>
          const names = ["a", "b", "c"];
          const [ready, setReady] = pp.state([]);
        </script>
      </main>`,
    });
    await settle();
    expect(text(".ready")).toBe("a,b,c");
  });

  it("keeps a component's state when a script moves its element", async () => {
    app.mount({
      "src/components/Keep.html": `<span class="keep"><b class="keep-n">{n}</b><button class="keep-inc" onclick="setN(n + 1)">+</button><script>
        const [n, setN] = pp.state(0);
        pp.effect(() => () => edgeLog.push("keep out"), []);
      </script></span>`,
      "src/app/index.html": `<main><div class="left"><x-keep></x-keep></div><div class="right"></div></main>`,
    });
    await settle();
    await click(".keep-inc");
    $(".right").appendChild($("x-keep"));
    await settle();
    await click(".keep-inc");
    expect($(".right .keep-n").textContent).toBe("2");
    expect(log()).toEqual([]);
  });
});

describe("props that change shape", () => {
  it("renders a prop as it goes from an object to nothing, to a number, to a string", async () => {
    app.mount({
      "src/components/Shape.html": `<p class="shape">{pp.props.value == null ? "none" : typeof pp.props.value === "object" ? pp.props.value.label : String(pp.props.value)}</p>`,
      "src/app/index.html": `<main>
        <button class="next" onclick="setI((i + 1) % values.length)">next</button>
        <x-shape value="{values[i]}"></x-shape>
        <script>
          const values = [{ label: "obj" }, undefined, 0, "", null, "text", { label: "again" }];
          const [i, setI] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    const seen = [text(".shape")];
    for (let k = 0; k < 6; k++) {
      await click(".next");
      seen.push(text(".shape"));
    }
    expect(seen).toEqual(["obj", "none", "0", "", "none", "text", "again"]);
  });

  it("keeps sibling instances of one component apart", async () => {
    app.mount({
      "src/components/Tally.html": `<span class="tally"><b>{n}</b><button onclick="setN(n + pp.props.step)">+</button><script>const [n, setN] = pp.state(0);</script></span>`,
      "src/app/index.html": `<main><x-tally step="{1}"></x-tally><x-tally step="{10}"></x-tally><x-tally step="{100}"></x-tally></main>`,
    });
    await settle();
    await click(".tally button", 0);
    await click(".tally button", 1);
    await click(".tally button", 2);
    await click(".tally button", 2);
    expect(texts(".tally b")).toEqual(["1", "10", "200"]);
  });
});

describe("keys that change or clash", () => {
  const FILES = {
    "src/components/Item.html": `<li class="item"><b class="item-n">{n}</b><button class="item-inc" onclick="setN(n + 1)">+</button><script>
      const [n, setN] = pp.state(0);
      pp.effect(() => { edgeLog.push("in " + pp.props.name); return () => edgeLog.push("out " + pp.props.name); }, []);
    </script></li>`,
    "src/app/index.html": `<main>
      <button class="rekey" onclick="setVersion(version + 1)">rekey</button>
      <ul>
        <template pp-for="name in names">
          <x-item key="{name + version}" name="{name}"></x-item>
        </template>
      </ul>
      <script>
        const names = ["a", "b"];
        const [version, setVersion] = pp.state(0);
      </script>
    </main>`,
  };

  it("mounts a row afresh when its key changes, as React does", async () => {
    app.mount(FILES);
    await settle();
    await click(".item-inc", 0);
    log().length = 0;
    await click(".rekey");
    expect(texts(".item-n")).toEqual(["0", "0"]);
    expect([...log()].sort()).toEqual(["in a", "in b", "out a", "out b"]);
  });

  it("says once that two rows share a key, and still renders both", async () => {
    app.mount({
      "src/components/Item.html": FILES["src/components/Item.html"],
      "src/app/index.html": `<main><ul>
        <template pp-for="name in ['x', 'x', 'y']"><x-item key="{name}" name="{name}"></x-item></template>
      </ul></main>`,
    });
    await settle();
    const warned = app.console.filter((line) => line.includes("Duplicate key"));
    expect(warned).toHaveLength(1);
    expect($$(".item")).toHaveLength(3);
    app.console.length = 0;
  });
});

describe("a component chosen by a value", () => {
  it("swaps the component under <x-dynamic> and starts the new one's state fresh", async () => {
    app.mount({
      "src/components/Apple.html": `<p class="apple">{pp.props.word} apple {n}<button class="apple-inc" onclick="setN(n + 1)">+</button><script>
        const [n, setN] = pp.state(0);
        pp.effect(() => () => edgeLog.push("apple out"), []);
      </script></p>`,
      "src/components/Plum.html": `<p class="plum">{pp.props.word} plum</p>`,
      "src/app/index.html": `<!-- import { Apple, Plum } from "@/components" -->
      <main>
        <button class="swap" onclick="setKind(kind === 'Apple' ? 'Plum' : 'Apple')">swap</button>
        <button class="word" onclick="setWord(word + '!')">word</button>
        <x-dynamic is="{kind}" word="{word}"></x-dynamic>
        <script>
          const [kind, setKind] = pp.state("Apple");
          const [word, setWord] = pp.state("an");
        </script>
      </main>`,
    });
    await settle();
    await click(".apple-inc");
    await click(".word");
    expect(text(".apple")).toBe("an! apple 1+");
    await click(".swap");
    expect($$(".apple")).toHaveLength(0);
    expect(text(".plum")).toBe("an! plum");
    expect(log()).toEqual(["apple out"]);
    await click(".swap");
    expect(text(".apple")).toBe("an! apple 0+");
  });
});

describe("a render prop whose rows hold state", () => {
  it("keeps the state of what each row renders when the items reorder", async () => {
    app.mount({
      "src/components/Each.html": `<ol class="each">
        <template pp-for="(item, i) in pp.props.items">
          <li key="{item}"><slot item="{item}" index="{i}" /></li>
        </template>
      </ol>`,
      "src/components/Pill.html": `<span class="pill">{pp.props.text}:{n}<button class="pill-inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></span>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setItems([...items].reverse())">flip</button>
        <button class="tick" onclick="setSuffix(suffix + '.')">tick</button>
        <x-each items="{items}">
          <template let="item, index"><x-pill text="{index + item + suffix}"></x-pill></template>
        </x-each>
        <script>
          const [items, setItems] = pp.state(["a", "b", "c"]);
          const [suffix, setSuffix] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    await click(".pill-inc", 0);
    await click(".tick");
    expect(texts(".pill")).toEqual(["0a.:1+", "1b.:0+", "2c.:0+"]);
    await click(".flip");
    expect(texts(".pill")).toEqual(["0c.:0+", "1b.:0+", "2a.:1+"]);
  });
});

describe("children a holder shows only sometimes", () => {
  it("builds the passed children again each time the holder shows them", async () => {
    app.mount({
      "src/components/Fold.html": `<div class="fold">
        <button class="fold-toggle" onclick="setOpen(!open)">{open ? "hide" : "show"}</button>
        <template pp-for="x in open ? [1] : []"><div key="body" class="fold-body"><slot /></div></template>
        <script>const [open, setOpen] = pp.state(false);</script>
      </div>`,
      "src/components/Pill.html": `<span class="pill">{pp.props.text}:{n}<button class="pill-inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></span>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-fold><p class="fold-text">count {count}</p><x-pill text="{'p' + count}"></x-pill></x-fold>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect($$(".fold-text")).toHaveLength(0);
    await click(".fold-toggle");
    expect(text(".fold-text")).toBe("count 0");
    await click(".page-inc");
    expect(text(".fold-text")).toBe("count 1");
    expect(text(".pill")).toBe("p1:0+");
    await click(".pill-inc");
    await click(".fold-toggle");
    expect($$(".fold-text")).toHaveLength(0);
    await click(".page-inc");
    await click(".fold-toggle");
    expect(text(".fold-text")).toBe("count 2");
    expect(text(".pill")).toBe("p2:0+");
  });
});

describe("a row that removes itself", () => {
  it("lets a row's handler remove the row and finish without an error", async () => {
    app.mount({
      "src/components/Chip.html": `<li class="chip">{pp.props.name}<button class="chip-x" onclick="remove()">x</button><script>
        const [clicks, setClicks] = pp.state(0);
        function remove() {
          pp.props.onRemove(pp.props.name);
          setClicks(clicks + 1);
        }
      </script></li>`,
      "src/app/index.html": `<main><ul>
        <template pp-for="name in names"><x-chip key="{name}" name="{name}" on-remove="{(n) => setNames(names.filter((x) => x !== n))}"></x-chip></template>
      </ul>
      <p class="left">{names.length}</p>
      <script>const [names, setNames] = pp.state(["a", "b", "c"]);</script></main>`,
    });
    await settle();
    await click(".chip-x", 1);
    expect(texts(".chip")).toEqual(["ax", "cx"]);
    await click(".chip-x", 0);
    await click(".chip-x", 0);
    expect($$(".chip")).toHaveLength(0);
    expect(text(".left")).toBe("0");
  });
});

describe("a <select> whose chosen option goes away", () => {
  it("shows the state's value again once its option is back", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <button class="drop" onclick="setSizes(sizes.filter((s) => s !== 'm'))">drop</button>
        <button class="back" onclick="setSizes(['s', 'm', 'l'])">back</button>
        <select class="size" value="{size}" onchange="setSize(event.target.value)">
          <template pp-for="s in sizes"><option key="{s}" value="{s}">{s}</option></template>
        </select>
        <p class="size-state">{size}</p>
        <script>
          const [size, setSize] = pp.state("m");
          const [sizes, setSizes] = pp.state(["s", "m", "l"]);
        </script>
      </main>`,
    });
    await settle();
    expect($<HTMLSelectElement>(".size").value).toBe("m");
    await click(".drop");
    expect($$<HTMLOptionElement>(".size option").map((o) => o.value)).toEqual(["s", "l"]);
    expect(text(".size-state")).toBe("m");
    await click(".back");
    expect($<HTMLSelectElement>(".size").value).toBe("m");
  });

  it("holds a <select multiple> at the array its value says, also after the user picked", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <select class="multi" multiple value="{picked}" onchange="setPicked([...event.target.selectedOptions].map((o) => o.value))">
          <template pp-for="s in ['a', 'b', 'c']"><option key="{s}" value="{s}">{s}</option></template>
        </select>
        <button class="clear" onclick="setPicked([])">clear</button>
        <p class="picked">{picked.join(",")}</p>
        <script>const [picked, setPicked] = pp.state(["b"]);</script>
      </main>`,
    });
    await settle();
    const options = $$<HTMLOptionElement>(".multi option");
    expect(options.map((o) => o.selected)).toEqual([false, true, false]);
    options[2].selected = true;
    $(".multi").dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(text(".picked")).toBe("b,c");
    await click(".clear");
    expect(options.map((o) => o.selected)).toEqual([false, false, false]);
  });
});

describe("table rows that are components", () => {
  it("keeps a <tr> component's nested state through a sort", async () => {
    app.mount({
      "src/components/FruitRow.html": `<tr class="fruit">
        <td class="fruit-name">{pp.props.name}</td>
        <td><x-cell-count start="{pp.props.start}"></x-cell-count></td>
      </tr>`,
      "src/components/CellCount.html": `<span class="cc"><b class="cc-n">{n}</b><button class="cc-inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(pp.props.start);</script></span>`,
      "src/app/index.html": `<main>
        <button class="sort" onclick="setRows([...rows].reverse())">sort</button>
        <table><tbody>
          <template pp-for="r in rows"><x-fruit-row key="{r.id}" name="{r.name}" start="{r.start}"></x-fruit-row></template>
        </tbody></table>
        <script>const [rows, setRows] = pp.state([{ id: 1, name: "pear", start: 1 }, { id: 2, name: "fig", start: 5 }]);</script>
      </main>`,
    });
    await settle();
    await click(".cc-inc", 0);
    await click(".sort");
    expect(texts(".fruit-name")).toEqual(["fig", "pear"]);
    expect(texts(".cc-n")).toEqual(["5", "2"]);
    for (const td of $$(".fruit-name")) expect(td.closest("tbody")?.parentElement?.localName).toBe("table");
  });
});

describe("an error thrown by a handler deep in the tree", () => {
  it("is reported, and the tree keeps working", async () => {
    app.mount({
      "src/components/Faulty.html": `<div class="faulty"><button class="throw" onclick="boom()">throw</button><b class="faulty-n">{n}</b><button class="faulty-inc" onclick="setN(n + 1)">+</button><script>
        const [n, setN] = pp.state(0);
        function boom() { throw new Error("handler broke"); }
      </script></div>`,
      "src/components/Wrap.html": `<section class="wrap"><x-faulty></x-faulty></section>`,
      "src/app/index.html": `<main><x-wrap></x-wrap></main>`,
    });
    await settle();
    const thrown: unknown[] = [];
    const onError = (event: ErrorEvent) => {
      thrown.push(event.error);
      event.preventDefault();
    };
    window.addEventListener("error", onError);
    try {
      await click(".throw");
    } finally {
      window.removeEventListener("error", onError);
    }
    const said = [...app.console, ...thrown.map(String)].join("\n");
    expect(said).toContain("handler broke");
    app.console.length = 0;
    await click(".faulty-inc");
    expect(text(".faulty-n")).toBe("1");
  });
});

describe("teardown that reaches back up", () => {
  it("lets a leaf's cleanup set its ancestor's state while the middle of the tree goes", async () => {
    app.mount({
      "src/components/Holder.html": `<div class="holder"><x-reporting on-gone="{pp.props.onGone}"></x-reporting></div>`,
      "src/components/Reporting.html": `<i class="reporting">here<script>
        pp.effect(() => () => pp.props.onGone(), []);
      </script></i>`,
      "src/app/index.html": `<main>
        <button class="hide" onclick="setShow(false)">hide</button>
        <p class="gone">{gone}</p>
        <template pp-for="x in show ? [1] : []"><x-holder key="h" on-gone="{() => setGone((g) => g + 1)}"></x-holder></template>
        <script>
          const [show, setShow] = pp.state(true);
          const [gone, setGone] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    await click(".hide");
    await settle();
    expect($$(".reporting")).toHaveLength(0);
    expect(text(".gone")).toBe("1");
  });
});

describe("rows that move between groups", () => {
  it("starts a row afresh in the group it moves to, and keeps the rows that stay", async () => {
    app.mount({
      "src/components/Entry.html": `<li class="entry">{pp.props.name}:{n}<button class="entry-inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></li>`,
      "src/app/index.html": `<main>
        <button class="move" onclick="move()">move</button>
        <template pp-for="g in groups">
          <ul class="group" key="{g.id}">
            <template pp-for="name in g.items"><x-entry key="{name}" name="{name}"></x-entry></template>
          </ul>
        </template>
        <script>
          const [groups, setGroups] = pp.state([{ id: "l", items: ["a", "b"] }, { id: "r", items: ["c"] }]);
          function move() {
            setGroups([{ id: "l", items: ["b"] }, { id: "r", items: ["c", "a"] }]);
          }
        </script>
      </main>`,
    });
    await settle();
    await click(".entry-inc", 0);
    await click(".entry-inc", 1);
    await click(".entry-inc", 2);
    await click(".move");
    expect($$(".group").map(squashText)).toEqual(["b:1+", "c:1+a:0+"]);
  });
});

describe("a tree as deep as the data says", () => {
  it("renders a 40-level chain and writes a change at the top into the bottom", async () => {
    app.mount({
      "src/components/Link.html": `<div class="link">
        <template pp-for="d in pp.props.depth > 0 ? [pp.props.depth - 1] : []"><x-link key="next" depth="{d}" word="{pp.props.word}"></x-link></template>
        <template pp-for="w in pp.props.depth === 0 ? [pp.props.word] : []"><b class="bottom" key="b">{w}</b></template>
      </div>`,
      "src/app/index.html": `<main>
        <button class="change" onclick="setWord(word + '!')">change</button>
        <x-link depth="{39}" word="{word}"></x-link>
        <script>const [word, setWord] = pp.state("deep");</script>
      </main>`,
    });
    await settle();
    expect($$(".link")).toHaveLength(40);
    expect(text(".bottom")).toBe("deep");
    await click(".change");
    expect(text(".bottom")).toBe("deep!");
  });
});

describe("a long keyed list shuffled", () => {
  it("ends in the shuffled order with each row's state where its key went", async () => {
    app.mount({
      "src/components/Num.html": `<li class="num" data-id="{pp.props.id}"><b>{n}</b><script>const [n] = pp.state(pp.props.id * 2);</script></li>`,
      "src/app/index.html": `<main>
        <button class="shuffle" onclick="shuffle()">shuffle</button>
        <ul><template pp-for="id in ids"><x-num key="{id}" id="{id}"></x-num></template></ul>
        <script>
          const [ids, setIds] = pp.state(Array.from({ length: 300 }, (_, i) => i));
          let seed = 7;
          const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
          function shuffle() {
            const next = ids.filter(() => random() > 0.1);
            for (let i = next.length - 1; i > 0; i--) {
              const j = Math.floor(random() * (i + 1));
              const held = next[i];
              next[i] = next[j];
              next[j] = held;
            }
            next.push(1000 + ids.length, 2000 + ids.length);
            globalThis.edgeExpected = next;
            setIds(next);
          }
        </script>
      </main>`,
    });
    await settle();
    const before = new Map($$(".num").map((el) => [el.getAttribute("data-id"), el]));
    for (let round = 0; round < 3; round++) {
      await click(".shuffle");
      const expected = (globalThis as any).edgeExpected as number[];
      const rows = $$(".num");
      expect(rows.map((el) => Number(el.getAttribute("data-id")))).toEqual(expected);
      expect(rows.map((el) => Number(el.textContent))).toEqual(expected.map((id) => id * 2));
    }
    // A row that stayed throughout is the element it was.
    for (const el of $$(".num")) {
      const was = before.get(el.getAttribute("data-id"));
      if (was) expect(was).toBe(el);
    }
    (globalThis as any).edgeExpected = undefined;
  });
});

function squashText(el: Element): string {
  return (el.textContent ?? "").replace(/\s+/g, "");
}
