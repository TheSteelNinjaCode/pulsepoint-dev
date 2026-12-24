import { afterEach, describe, expect, it, vi } from "vitest";

import { createAppHarness, type AppFiles } from "./fixtures/app-harness.js";

// A row is its loop's: two `pp-for`s written under one parent element may
// use the same keys, and each keeps, moves, adds and removes its own rows.

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 40));
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

const texts = (selector: string) =>
  Array.from(document.querySelectorAll(selector)).map((el) =>
    el.textContent?.trim(),
  );

const nodes = (selector: string) =>
  Array.from(document.querySelectorAll(selector));

const LISTS = `const [tick, setTick] = pp.state(0);
  const [left, setLeft] = pp.state([{ id: 1, name: "a1" }, { id: 2, name: "a2" }, { id: 3, name: "a3" }]);
  const [right, setRight] = pp.state([{ id: 1, name: "b1" }, { id: 2, name: "b2" }, { id: 3, name: "b3" }]);`;

const BUTTONS = `<button id="tick" onclick="setTick(tick + 1)">tick</button><button id="reverse" onclick="setLeft([...left].reverse())">reverse</button><button id="add" onclick="setLeft([{ id: 9, name: 'a9' }, ...left])">add</button><button id="drop" onclick="setLeft(left.filter((row) => row.id !== 1))">drop</button><button id="rename" onclick="setRight(right.map((row) => row.id === 2 ? { id: 2, name: 'b2!' } : row))">rename</button>`;

// A page under a root layout; `components` are the files it imports.
const page = (body: string, script = LISTS, components: AppFiles = {}): AppFiles => ({
  ...components,
  "src/app/layout.html": `<div><slot /></div>`,
  "src/app/index.html": `${Object.keys(components)
    .map((file) => `<!-- import ${file.slice(file.lastIndexOf("/") + 1, -".html".length)} from "@/${file.slice("src/".length)}" -->`)
    .join("")}<main>${BUTTONS}${body}<script>${script}</script></main>`,
});

const app = createAppHarness();

const click = async (id: string) => {
  (document.getElementById(id) as HTMLButtonElement).click();
  await flush();
};

const mount = async (files: AppFiles) => {
  app.mount(files);
  await flush();
};

describe("a row belongs to its loop", () => {
  afterEach(() => app.teardown());

  // Neither a warning nor an error was logged.
  const quiet = () => {
    expect(app.console).toEqual([]);
  };

  it("keeps, moves, adds and removes the rows of two sibling loops apart", async () => {
    await mount(
      page(
        `<ul><template pp-for="row in left"><li key="{row.id}" class="l">{row.name} {tick}</li></template><template pp-for="row in right"><li key="{row.id}" class="r">{row.name} {tick}</li></template></ul>`,
      ),
    );
    expect(texts(".l")).toEqual(["a1 0", "a2 0", "a3 0"]);
    expect(texts(".r")).toEqual(["b1 0", "b2 0", "b3 0"]);
    const [l1, l2, l3] = nodes(".l");
    const rights = nodes(".r");
    (l1 as any).mine = "left 1";
    (rights[0] as any).mine = "right 1";

    await click("tick");
    expect(texts(".l")).toEqual(["a1 1", "a2 1", "a3 1"]);
    expect(texts(".r")).toEqual(["b1 1", "b2 1", "b3 1"]);
    expect(nodes(".l")).toEqual([l1, l2, l3]);
    expect(nodes(".r")).toEqual(rights);

    await click("reverse");
    expect(nodes(".l")).toEqual([l3, l2, l1]);
    expect(nodes(".r")).toEqual(rights);
    expect(texts(".r")).toEqual(["b1 1", "b2 1", "b3 1"]);

    await click("add");
    expect(texts(".l")).toEqual(["a9 1", "a3 1", "a2 1", "a1 1"]);
    expect(nodes(".l").slice(1)).toEqual([l3, l2, l1]);
    expect(nodes(".r")).toEqual(rights);

    // Row 1 leaves the first loop; the second loop's row 1 is not taken
    // for it and keeps what it holds.
    await click("drop");
    expect(texts(".l")).toEqual(["a9 1", "a3 1", "a2 1"]);
    expect(l1.isConnected).toBe(false);
    expect(nodes(".r")).toEqual(rights);
    expect((rights[0] as any).mine).toBe("right 1");

    await click("rename");
    expect(texts(".r")).toEqual(["b1 1", "b2! 1", "b3 1"]);
    expect(nodes(".r")).toEqual(rights);
    await click("tick");
    expect(texts(".l")).toEqual(["a9 2", "a3 2", "a2 2"]);
    expect(texts(".r")).toEqual(["b1 2", "b2! 2", "b3 2"]);
    expect(nodes(".r")).toEqual(rights);

    const list = document.querySelector("ul")!;
    expect(Array.from(list.children).map((el) => el.className)).toEqual([
      "l", "l", "l", "r", "r", "r",
    ]);
    quiet();
  });

  it("still warns about a key written twice in one loop, and only that", async () => {
    await mount(
      page(
        `<ul><template pp-for="row in left"><li key="{row.id}" class="l">{row.name}</li></template><template pp-for="row in twice"><li key="{row.id}" class="r">{row.name}</li></template></ul>`,
        `${LISTS} const twice = [{ id: 1, name: "x" }, { id: 1, name: "y" }, { id: 2, name: "z" }];`,
      ),
    );
    await click("tick");
    expect(texts(".r")).toEqual(["x", "y", "z"]);
    const duplicates = vi
      .mocked(console.warn)
      .mock.calls.map((call: unknown[]) => String(call[0]).replace(/ in <[\s\S]*$/, ""))
      .filter((message: string) => message.includes("Duplicate key"));
    expect(duplicates.length).toBeGreaterThan(0);
    expect(new Set(duplicates)).toEqual(
      new Set(["[PP-WARN] Duplicate key values detected: 1"]),
    );
  });

  it("keeps a loop apart from keyed elements written beside it", async () => {
    await mount(
      page(
        `<ul><li key="1" class="fixed">first {tick}</li><template pp-for="row in left"><li key="{row.id}" class="l">{row.name} {tick}</li></template><li key="2" class="fixed">last {tick}</li></ul>`,
      ),
    );
    const fixed = nodes(".fixed");
    const rows = nodes(".l");
    await click("tick");
    await click("drop");
    await click("reverse");
    expect(texts(".fixed")).toEqual(["first 1", "last 1"]);
    expect(nodes(".fixed")).toEqual(fixed);
    expect(texts(".l")).toEqual(["a3 1", "a2 1"]);
    expect(nodes(".l")).toEqual([rows[2], rows[1]]);
    expect(
      Array.from(document.querySelector("ul")!.children).map((el) => el.className),
    ).toEqual(["fixed", "l", "l", "fixed"]);
    quiet();
  });

  it("keeps sibling loops apart inside every row of an outer loop", async () => {
    await mount(
      page(
        `<template pp-for="group in groups"><section key="{group}" class="g"><template pp-for="row in left"><i key="{row.id}" class="l">{group}{row.name}</i></template><template pp-for="row in right"><i key="{row.id}" class="r">{group}{row.name} {tick}</i></template></section></template>`,
        `${LISTS} const groups = ["x", "y"];`,
      ),
    );
    const rights = nodes(".r");
    await click("drop");
    await click("tick");
    await click("reverse");
    expect(texts(".l")).toEqual(["xa3", "xa2", "ya3", "ya2"]);
    expect(texts(".r")).toEqual(["xb1 1", "xb2 1", "xb3 1", "yb1 1", "yb2 1", "yb3 1"]);
    expect(nodes(".r")).toEqual(rights);
    quiet();
  });

  it("keeps the state of component rows of two sibling loops apart", async () => {
    const counter = (cls: string, list: string) =>
      `<template pp-for="row in ${list}"><x-counter key="{row.id}" side="${cls}" label="{row.name}"></x-counter></template>`;
    await mount(
      page(`<div class="box">${counter("l", "left")}${counter("r", "right")}</div>`, LISTS, {
        "src/components/Counter.html": `<span class="{pp.props.side}"><b class="count">{pp.props.label}:{count}</b><button class="up" onclick="setCount(count + 1)">+</button><script>const [count, setCount] = pp.state(0);</script></span>`,
      }),
    );
    expect(texts(".count")).toEqual(["a1:0", "a2:0", "a3:0", "b1:0", "b2:0", "b3:0"]);

    // Left row 1 and right row 1 share a key and count on their own.
    (document.querySelector(".l .up") as HTMLButtonElement).click();
    (document.querySelector(".r .up") as HTMLButtonElement).click();
    (document.querySelector(".r .up") as HTMLButtonElement).click();
    await flush();
    expect(texts(".count")).toEqual(["a1:1", "a2:0", "a3:0", "b1:2", "b2:0", "b3:0"]);

    await click("reverse");
    expect(texts(".count")).toEqual(["a3:0", "a2:0", "a1:1", "b1:2", "b2:0", "b3:0"]);
    await click("drop");
    await click("rename");
    await click("tick");
    expect(texts(".count")).toEqual(["a3:0", "a2:0", "b1:2", "b2!:0", "b3:0"]);
    // Each row is its tag's element, holding the component's root.
    expect(
      Array.from(document.querySelector(".box")!.children).map(
        (el) => `${el.localName} ${el.firstElementChild!.className}`,
      ),
    ).toEqual(["x-counter l", "x-counter l", "x-counter r", "x-counter r", "x-counter r"]);
    quiet();
  });

  it("keeps sibling loops apart inside svg and in a table section", async () => {
    await mount(
      page(
        `<svg viewBox="0 0 9 9"><template pp-for="row in left"><circle key="{row.id}" class="l" r="{row.id + tick}"></circle></template><template pp-for="row in right"><rect key="{row.id}" class="r" width="{row.id + tick}"></rect></template></svg><table><tbody><template pp-for="row in left"><tr key="{row.id}" class="tl"><td>{row.name} {tick}</td></tr></template><template pp-for="row in right"><tr key="{row.id}" class="tr"><td>{row.name} {tick}</td></tr></template></tbody></table>`,
      ),
    );
    const rects = nodes(".r");
    const rightRows = nodes(".tr");
    await click("tick");
    await click("drop");
    await click("reverse");
    await click("tick");
    expect(nodes(".l").map((el) => el.getAttribute("r"))).toEqual(["5", "4"]);
    expect(nodes(".r").map((el) => el.getAttribute("width"))).toEqual(["3", "4", "5"]);
    expect(nodes(".r")).toEqual(rects);
    expect(texts(".tl")).toEqual(["a3 2", "a2 2"]);
    expect(texts(".tr")).toEqual(["b1 2", "b2 2", "b3 2"]);
    expect(nodes(".tr")).toEqual(rightRows);
    expect(nodes("tbody").length).toBe(1);
    quiet();
  });

  it("writes no mark for a loop, alone in its parent or beside another", async () => {
    await mount(
      page(
        `<ul class="alone"><template pp-for="row in left"><li key="{row.id}" class="l">{row.name} {tick}</li></template></ul><ol class="shared"><template pp-for="row in left"><li key="{row.id}">{row.name}</li></template><template pp-for="row in right"><li key="{row.id}">{row.name}</li></template></ol>`,
      ),
    );
    const alone = document.querySelector(".alone")!;
    const rows = nodes(".l");
    await click("tick");
    await click("reverse");
    expect(
      Array.from(alone.childNodes).every((node) => node.nodeType === Node.ELEMENT_NODE),
    ).toBe(true);
    expect(nodes(".l")).toEqual([rows[2], rows[1], rows[0]]);
    expect(texts(".l")).toEqual(["a3 1", "a2 1", "a1 1"]);
    // Two loops under one parent are told apart by the rows each holds.
    const marks = Array.from(document.querySelector(".shared")!.childNodes).filter(
      (node) => node.nodeType === Node.COMMENT_NODE,
    );
    expect(marks).toEqual([]);
    quiet();
  });

  it("keeps a component's own loop apart from a loop in the children it places", async () => {
    await mount(
      page(
        `<x-list><template pp-for="row in left"><li key="{row.id}" class="l">{row.name} {tick}</li></template></x-list>`,
        LISTS,
        {
          "src/components/List.html": `<ul class="host"><template pp-for="n in own"><li key="{n}" class="own">own {n}</li></template><slot /><script>const own = [1, 2];</script></ul>`,
        },
      ),
    );
    expect(texts(".own")).toEqual(["own 1", "own 2"]);
    expect(texts(".l")).toEqual(["a1 0", "a2 0", "a3 0"]);
    const own = nodes(".own");
    await click("tick");
    await click("drop");
    await click("reverse");
    expect(texts(".own")).toEqual(["own 1", "own 2"]);
    expect(nodes(".own")).toEqual(own);
    expect(texts(".l")).toEqual(["a3 1", "a2 1"]);
    quiet();
  });

  it("patches loops that share a parent while other lists use the same keys", async () => {
    // Lists elsewhere in the component hold rows with keys 1 to 3 too; the
    // marks, not the position among those lists, say whose row is whose.
    await mount(
      page(
        `<ol><template pp-for="row in right"><li key="{row.id}" class="o">{row.name + " " + tick}</li></template></ol><div><template pp-for="row in right"><p key="{row.id}" class="p">{row.name}</p></template></div><ul><template pp-for="row in left"><li key="{row.id}" class="l">{row.name + " " + tick}</li></template><template pp-for="row in right"><li key="{row.id}" class="r">{row.name + " " + tick}</li></template></ul>`,
      ),
    );
    const rights = nodes(".r");
    for (const step of ["tick", "reverse", "drop", "tick", "tick", "rename", "tick"]) {
      await click(step);
    }
    expect(texts(".l")).toEqual(["a3 4", "a2 4"]);
    expect(texts(".r")).toEqual(["b1 4", "b2! 4", "b3 4"]);
    expect(texts(".o")).toEqual(["b1 4", "b2! 4", "b3 4"]);
    expect(nodes(".r")).toEqual(rights);
    quiet();
  });
});
