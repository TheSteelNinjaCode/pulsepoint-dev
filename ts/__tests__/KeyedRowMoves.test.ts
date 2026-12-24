import { afterEach, describe, expect, it, vi } from "vitest";

import { $, $$, createAppHarness, settle, texts } from "./fixtures/app-harness.js";

// A keyed loop moves only the rows that changed places: the most rows that
// kept their order stay where they stand (a longest increasing subsequence
// of where they stood), and whatever another script did to the rows is put
// right by the pass that follows.

const app = createAppHarness();

afterEach(() => {
  delete (globalThis as any).__rows;
  app.teardown();
});

/** Calls to `insertBefore` while `run` and the render it causes settle. */
async function insertsDuring(run: () => void): Promise<number> {
  const spy = vi.spyOn(Node.prototype, "insertBefore");
  run();
  await settle();
  const count = spy.mock.calls.length;
  spy.mockRestore();
  return count;
}

/** A page whose rows a test sets through `globalThis.__rows(next)`. */
function listPage(rows: string, initial: unknown[], components: Record<string, string> = {}) {
  const imports = Object.keys(components)
    .map((file) => `<!-- import ${file.slice(file.lastIndexOf("/") + 1, -5)} from "@/${file.slice(4)}" -->`)
    .join("");
  return {
    ...components,
    "src/app/index.html": `${imports}<main>
      <ul id="list"><template pp-for="row in rows">${rows}</template></ul>
      <script>
        const [rows, setRows] = pp.state(${JSON.stringify(initial)});
        globalThis.__rows = setRows;
      </script>
    </main>`,
  };
}

const setRows = async (next: unknown[]) => {
  (globalThis as any).__rows(next);
  await settle();
};

const ids = (n: number) => Array.from({ length: n }, (_, i) => i);

/** A seeded generator, so a failing round can be replayed. */
function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

describe("a keyed loop moves only the rows that changed places", () => {
  it("swaps two of two hundred rows by moving two", async () => {
    app.mount(listPage(`<li key="{row}" class="row">{row}</li>`, ids(200)));
    await settle();
    const before = new Map($$(".row").map((el) => [el.textContent, el]));

    const next = ids(200);
    [next[1], next[198]] = [next[198], next[1]];
    const inserts = await insertsDuring(() => (globalThis as any).__rows(next));

    expect(texts(".row")).toEqual(next.map(String));
    // Each row is the element it was.
    for (const el of $$(".row")) expect(el).toBe(before.get(el.textContent));
    // Two rows of up to three nodes each (the row and the white space around it).
    expect(inserts).toBeLessThanOrEqual(6);
    expect(app.console).toEqual([]);
  });

  it("moves one row to the front by moving one", async () => {
    app.mount(listPage(`<li key="{row}" class="row">{row}</li>`, ids(100)));
    await settle();
    const next = [99, ...ids(99)];
    const inserts = await insertsDuring(() => (globalThis as any).__rows(next));
    expect(texts(".row")).toEqual(next.map(String));
    expect(inserts).toBeLessThanOrEqual(3);
  });

  it("keeps the focus in a row that stays while others move around it", async () => {
    app.mount(listPage(`<li key="{row}" class="row"><input class="field" value="{row}" /></li>`, ids(20)));
    await settle();
    const field = $$<HTMLInputElement>(".field")[10];
    field.focus();
    expect(document.activeElement).toBe(field);

    // Rows on both sides of the focused one trade places across it.
    const next = ids(20);
    [next[2], next[17]] = [next[17], next[2]];
    await setRows(next);

    expect($$<HTMLInputElement>(".field").map((el) => el.value)).toEqual(next.map(String));
    expect(document.activeElement).toBe(field);
  });

  it("keeps the focus in the one row that changed places, where the browser has no moveBefore", async () => {
    app.mount(listPage(`<li key="{row}" class="row"><input class="field" value="{row}" /></li>`, ids(20)));
    await settle();
    const field = $$<HTMLInputElement>(".field")[0];
    field.focus();

    // The focused row goes to the end: the others move around it instead.
    await setRows([...ids(20).slice(1), 0]);
    expect($$<HTMLInputElement>(".field").map((el) => el.value)).toEqual([...ids(20).slice(1), 0].map(String));
    expect($$<HTMLInputElement>(".field")[19]).toBe(field);
    expect(document.activeElement).toBe(field);

    // And into the middle of a shuffle.
    const next = [5, 4, 3, 0, 2, 1, ...ids(20).slice(6).reverse()];
    await setRows(next);
    expect($$<HTMLInputElement>(".field").map((el) => el.value)).toEqual(next.map(String));
    expect(document.activeElement).toBe(field);
  });

  it("orders rows rightly through random moves, adds and removals", async () => {
    const next = random(7);
    app.mount(
      listPage(`<x-item key="{row}" label="{'item ' + row}"></x-item>`, ids(60), {
        "src/components/Item.html": `<li class="item"><span class="label">{pp.props.label}</span><b class="n">{n}</b><button type="button" class="inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></li>`,
      }),
    );
    await settle();
    // Every row's own state, so a row that was made again would show it lost.
    for (const button of $$(".inc")) button.click();
    await settle();

    let rows = ids(60);
    let fresh = 1000;
    for (let round = 0; round < 40; round++) {
      const elements = new Map($$(".item").map((el) => [el.querySelector(".label")!.textContent, el]));
      let order = [...rows];
      // Shuffle a part, drop some, add some.
      for (let i = order.length - 1; i > 0; i--) {
        if (next() < 0.3) {
          const j = Math.floor(next() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
      }
      order = order.filter(() => next() > 0.1);
      const added: number[] = [];
      for (let i = 0; i < 5; i++) {
        const at = Math.floor(next() * (order.length + 1));
        order.splice(at, 0, fresh);
        added.push(fresh++);
      }
      await setRows(order);

      expect(texts(".label"), `round ${round}`).toEqual(order.map((row) => `item ${row}`));
      for (const el of $$(".item")) {
        const label = el.querySelector(".label")!.textContent!;
        if (added.includes(Number(label.slice(5)))) {
          expect(el.querySelector(".n")!.textContent).toBe("0");
        } else {
          expect(el, `round ${round}, ${label}`).toBe(elements.get(label));
        }
      }
      rows = order;
    }
    expect(app.console).toEqual([]);
  });

  it("moves rows of several elements as one", async () => {
    app.mount({
      "src/app/index.html": `<main><dl id="list"><template pp-for="row in rows"><dt key="{row}" class="term">{row}</dt><dd class="def">d{row}</dd></template></dl>
        <script>const [rows, setRows] = pp.state(${JSON.stringify(ids(12))}); globalThis.__rows = setRows;</script></main>`,
    });
    await settle();
    const next = [11, 3, 2, 1, 0, 4, 5, 6, 7, 8, 9, 10];
    await setRows(next);
    const names = Array.from($("#list")!.children).map((el) => el.textContent);
    expect(names).toEqual(next.flatMap((row) => [String(row), `d${row}`]));
  });

  it("moves outer rows with their inner loops, and the inner rows inside them", async () => {
    const make = (outer: number[], inner: number[]) => outer.map((id) => ({ id, cells: inner }));
    app.mount({
      "src/app/index.html": `<main><div id="grid"><template pp-for="row in rows"><section key="{row.id}" class="outer"><template pp-for="cell in row.cells"><i key="{cell}" class="cell">{row.id}.{cell}</i></template></section></template></div>
        <script>const [rows, setRows] = pp.state(${JSON.stringify(make([0, 1, 2, 3], [0, 1, 2]))}); globalThis.__rows = setRows;</script></main>`,
    });
    await settle();
    const sections = new Map($$(".outer").map((el) => [el.firstElementChild!.textContent!.split(".")[0], el]));
    await setRows(make([3, 1, 2, 0], [2, 1, 0]));
    expect(texts(".cell")).toEqual(["3.2", "3.1", "3.0", "1.2", "1.1", "1.0", "2.2", "2.1", "2.0", "0.2", "0.1", "0.0"]);
    for (const el of $$(".outer")) expect(el).toBe(sections.get(el.firstElementChild!.textContent!.split(".")[0]));
  });

  it("puts right rows another script moved or took out before the loop renders again", async () => {
    app.mount(listPage(`<li key="{row}" class="row">{row}</li>`, ids(10)));
    await settle();
    const list = $("#list")!;
    const rows = $$(".row");
    // Another script reorders some rows and takes one out of the list.
    list.insertBefore(rows[8], rows[1]);
    list.appendChild(rows[0]);
    rows[5].remove();

    const next = [9, 7, 6, 5, 4, 3, 2, 1, 0, 8];
    await setRows(next);
    expect(texts(".row")).toEqual(next.map(String));
    expect(Array.from(list.children).every((el) => el.classList.contains("row"))).toBe(true);
  });
});

describe("a browser with moveBefore", () => {
  type Moving = { moveBefore?: (node: Node, child: Node | null) => void };
  const proto = Node.prototype as Node & Moving;

  /**
   * A `moveBefore` that records what it moved, then moves it (jsdom has
   * none); with `refuse` it throws, as a browser does for a move it cannot make.
   */
  function installMoveBefore(refuse = false): Node[] {
    const moved: Node[] = [];
    proto.moveBefore = function (this: Node, node: Node, child: Node | null) {
      if (refuse) throw new DOMException("refused", "HierarchyRequestError");
      moved.push(node);
      this.insertBefore(node, child);
    };
    return moved;
  }

  afterEach(() => {
    Reflect.deleteProperty(proto, "moveBefore");
  });

  it("moves rows already in the page with moveBefore, and puts new ones in with insertBefore", async () => {
    app.mount(listPage(`<li key="{row}" class="row">{row}</li>`, ids(50)));
    await settle();
    const rows = $$(".row");
    const moved = installMoveBefore();
    const inserts = vi.spyOn(Node.prototype, "insertBefore");

    const next = ids(50);
    [next[1], next[48]] = [next[48], next[1]];
    next.splice(10, 0, 500);
    await setRows(next);

    expect(texts(".row")).toEqual(next.map(String));
    const movedRows = moved.filter((node) => node.nodeType === Node.ELEMENT_NODE);
    expect(new Set(movedRows)).toEqual(new Set([rows[1], rows[48]]));
    // The new row was not in the page: it is inserted, never moved.
    const inserted = inserts.mock.calls
      .map(([node]) => node as Node)
      .filter((node) => !moved.includes(node) && node.nodeType === Node.ELEMENT_NODE);
    expect(inserted.map((node) => node.textContent)).toEqual(["500"]);
    inserts.mockRestore();
  });

  it("moves a component's row and keeps the component", async () => {
    (globalThis as any).__log = [];
    app.mount(
      listPage(`<x-tile key="{row}" label="{'t' + row}"></x-tile>`, ids(6), {
        "src/components/Tile.html": `<li class="tile">{pp.props.label}:{n}<button type="button" class="inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0); pp.effect(() => () => globalThis.__log.push("unmount " + pp.props.label), []);</script></li>`,
      }),
    );
    await settle();
    $$(".inc")[0].click();
    await settle();
    const moved = installMoveBefore();

    await setRows([5, 1, 2, 3, 4, 0]);

    expect(texts(".tile")).toEqual(["t5:0+", "t1:0+", "t2:0+", "t3:0+", "t4:0+", "t0:1+"]);
    expect(moved.length).toBeGreaterThan(0);
    expect((globalThis as any).__log).toEqual([]);
    Reflect.deleteProperty(globalThis, "__log");
    expect(app.console).toEqual([]);
  });

  it("falls back to insertBefore when the browser refuses the move", async () => {
    app.mount(listPage(`<li key="{row}" class="row">{row}</li>`, ids(8)));
    await settle();
    installMoveBefore(true);
    const next = [7, 6, 5, 4, 3, 2, 1, 0];
    await setRows(next);
    expect(texts(".row")).toEqual(next.map(String));
    expect(app.console).toEqual([]);
  });
});
