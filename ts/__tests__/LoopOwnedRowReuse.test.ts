import {
  afterEach,
  describe,
  expect,
  it,
} from "vitest";

import { $$, click, createAppHarness, settle, text, texts, type } from "./fixtures/app-harness.js";

// `items.map(i => <Tile key={i}>…children…</Tile>)`: the children are held
// by each row's element, not written into the row's markup, and read the row
// and their writer's scope from there. So a row whose markup did not change
// is reused instead of being re-parsed and re-morphed on every parent render.
// These hold the reuse, and everything a reused row must still get right.

const app = createAppHarness();

afterEach(() => {
  app.teardown();
  delete (globalThis as any).__log;
});

const expectQuietConsole = () => expect(app.console).toEqual([]);

/** The components that could not be rendered: none may be, as nodes write every row. */
function recordLoopEmissions(): string[] {
  return app.stringRendered;
}

const PANEL = `<section class="panel"><h3 class="ptitle">{pp.props.title}</h3><div class="body"><slot /></div></section>`;

/** A wrapper with state of its own that passes its children on to Panel. */
const TILE = `<!-- import Panel from "./Panel.html" -->
  <div class="tile"><button type="button" class="tinc" onclick="setClicks(clicks + 1)">{clicks}</button>
  <x-panel title="{pp.props.title}"><slot /></x-panel>
  <script>
    const [clicks, setClicks] = pp.state(0);
    pp.effect(() => () => { (globalThis.__log ??= []).push('unmount ' + pp.props.title); }, []);
  </script></div>`;

const page = (children: string, extraScript = "", imports = "") => `<!-- import Tile from "@/components/Tile.html" -->${imports}
  <main><button id="inc" onclick="setCount(count + 1)">{count}</button>
  <button id="other" onclick="setOther(other + 1)">{other}</button>
  <button id="reverse" onclick="setItems([...items].reverse())">r</button>
  <button id="drop" onclick="setItems(items.filter((i) => i !== 'b'))">d</button>
  <button id="clear" onclick="setItems([])">c</button>
  <button id="fill" onclick="setItems(['x', 'y', 'z'])">f</button>
  <output id="picked">{picked}</output>
  <div><template pp-for="item in items">
    <x-tile key="{item}" title="{item}">${children}</x-tile>
  </template></div>
  <script>
    const [items, setItems] = pp.state(['a', 'b', 'c', 'd']);
    const [count, setCount] = pp.state(0);
    const [other, setOther] = pp.state(0);
    const [picked, setPicked] = pp.state('none');
    ${extraScript}
  </script></main>`;

const files = (children: string, extra: Record<string, string> = {}, extraScript = "", imports = "") => ({
  "src/components/Panel.html": PANEL,
  "src/components/Tile.html": TILE,
  "src/app/index.html": page(children, extraScript, imports),
  ...extra,
});

describe("rows of components that are passed children", () => {
  it("reuses every row on a parent render that changes nothing in them", async () => {
    app.mount(files(`<em class="kid">{item}{count}</em>`));
    await click("#other");
    const tiles = $$(".tile");

    const emissions = recordLoopEmissions();
    await click("#other");
    await click("#other");

    // The rows are kept as the elements they are: no render wrote markup for the loop.
    expect(emissions).toEqual([]);
    expect($$(".tile")).toEqual(tiles);
    expect(texts(".kid")).toEqual(["a0", "b0", "c0", "d0"]);
    // Rows made anew are the tag's element, holding what its component renders.
    await click("#fill");
    expect(emissions).toEqual([]);
    expect($$(".tile").some((tile) => tiles.includes(tile))).toBe(false);
    expect(texts(".kid")).toEqual(["x0", "y0", "z0"]);
    expectQuietConsole();
  });

  it("updates the children of every row when parent state they read changes", async () => {
    app.mount(files(`<em class="kid">{item}{count}</em>`));
    await click("#other");
    await click(".tinc", 2);
    await click("#inc");
    await click("#other");
    await click("#inc");
    expect(texts(".kid")).toEqual(["a2", "b2", "c2", "d2"]);
    // The wrapper's own state is untouched by any of it.
    expect(texts(".tinc")).toEqual(["0", "0", "1", "0"]);
    expectQuietConsole();
  });

  it("moves rows on a reorder, keeping each wrapper's state and children", async () => {
    app.mount(files(`<em class="kid">{item}{count}</em>`));
    await click(".tinc", 1);
    await click("#inc");
    const tiles = $$(".tile");

    const emissions = recordLoopEmissions();
    await click("#reverse");

    expect(emissions).toEqual([]);
    expect($$(".tile")).toEqual([...tiles].reverse());
    expect(texts(".kid")).toEqual(["d1", "c1", "b1", "a1"]);
    expect(texts(".tinc")).toEqual(["0", "0", "1", "0"]);
    expect(texts(".ptitle")).toEqual(["d", "c", "b", "a"]);
    expectQuietConsole();
  });

  it("unmounts the component of a removed row while the others are reused", async () => {
    app.mount(files(`<em class="kid">{item}{count}</em>`));
    await click("#other");
    await click("#drop");
    await settle();
    expect(texts(".kid")).toEqual(["a0", "c0", "d0"]);
    expect((globalThis as any).__log).toEqual(["unmount b"]);
    await click("#inc");
    expect(texts(".kid")).toEqual(["a1", "c1", "d1"]);
    expectQuietConsole();
  });

  it("unmounts every row when the list empties, and mounts a new list afterwards", async () => {
    app.mount(files(`<em class="kid">{item}{count}</em>`));
    await click("#other");
    await click("#clear");
    await settle();
    expect($$(".tile")).toHaveLength(0);
    expect([...(globalThis as any).__log].sort()).toEqual(["unmount a", "unmount b", "unmount c", "unmount d"]);
    await click("#fill");
    await click("#inc");
    expect(texts(".kid")).toEqual(["x1", "y1", "z1"]);
    expectQuietConsole();
  });

  it("runs a handler in the children with the row's item and current parent state", async () => {
    app.mount(files(`<button class="pick" onclick="setPicked(item + ':' + count + ':' + other)">{item}</button>`));
    await click("#inc");
    await click("#other");
    await click("#other");
    await click("#reverse");
    await click(".pick", 0);
    expect(text("#picked")).toBe("d:1:2");
    await click("#other");
    await click(".pick", 3);
    expect(text("#picked")).toBe("a:1:3");
    expectQuietConsole();
  });

  it("keeps a component in the children current: its prop and its own state", async () => {
    // <Tile><Badge label={'L' + count} /></Tile>
    app.mount(
      files(
        `<x-badge label="{'L' + count}"></x-badge>`,
        {
          "src/components/Badge.html": `<span class="badge"><b class="binfo">{pp.props.label}</b><i class="bown">{n}</i>
            <button type="button" class="bup" onclick="setN(n + 1)">+</button>
            <script>const [n, setN] = pp.state(0);</script></span>`,
        },
        ``,
        `<!-- import Badge from "@/components/Badge.html" -->`,
      ),
    );
    await click(".bup", 1);
    await click("#other");
    await click("#inc");
    expect(texts(".binfo")).toEqual(["L1", "L1", "L1", "L1"]);
    await click("#other");
    await click("#reverse");
    await click("#inc");
    expect(texts(".binfo")).toEqual(["L2", "L2", "L2", "L2"]);
    expect(texts(".bown")).toEqual(["0", "0", "1", "0"]);
    expectQuietConsole();
  });

  const CHIP = `<span class="chip"><b class="cinfo">{pp.props.info.label}</b><i class="cown">{n}</i>
    <button type="button" class="cup" onclick="setN(n + 1)">+</button>
    <button type="button" class="cpick" onclick="pp.props.onPick(n)">p</button>
    <script>const [n, setN] = pp.state(0);</script></span>`;
  const CHIP_CHILD = `<x-chip info="{info}" on-pick="{(n) => setPicked(item + ':' + count + ':' + n)}"></x-chip>`;
  const CHIP_IMPORT = `<!-- import Chip from "@/components/Chip.html" -->`;
  const INFO = `const info = pp.memo(() => ({ label: 'L' + count }), [count]);`;

  it("passes an object prop and a callback to a component in the children", async () => {
    // items.map(i => <Tile key={i}><Chip info={info} onPick={n => pick(i, count, n)} /></Tile>)
    app.mount(files(CHIP_CHILD, { "src/components/Chip.html": CHIP }, INFO, CHIP_IMPORT));
    expect(texts(".cinfo")).toEqual(["L0", "L0", "L0", "L0"]);
    await click(".cup", 2);
    await click(".cpick", 2);
    expect(text("#picked")).toBe("c:0:1");
    expectQuietConsole();
  });

  it("keeps that component's object prop and callback current across parent renders", async () => {
    app.mount(files(CHIP_CHILD, { "src/components/Chip.html": CHIP }, INFO, CHIP_IMPORT));
    await click(".cup", 1);
    await click("#other");
    await click("#inc");
    expect(texts(".cinfo")).toEqual(["L1", "L1", "L1", "L1"]);
    await click("#other");
    await click("#reverse");
    await click("#inc");
    expect(texts(".cinfo")).toEqual(["L2", "L2", "L2", "L2"]);
    // After the reverse the rows read d, c, b, a; b kept its own state.
    expect(texts(".cown")).toEqual(["0", "0", "1", "0"]);
    await click(".cpick", 2);
    expect(text("#picked")).toBe("b:2:1");
    await click(".cpick", 0);
    expect(text("#picked")).toBe("d:2:0");
    expectQuietConsole();
  });

  it("reuses those rows while the object keeps its identity", async () => {
    app.mount(files(CHIP_CHILD, { "src/components/Chip.html": CHIP }, INFO, CHIP_IMPORT));
    await click("#other");
    const emissions = recordLoopEmissions();
    await click("#other");
    expect(emissions).toEqual([]);
    expectQuietConsole();
  });

  it("compiles a component in the children of a scriptless wrapper in its own scope", async () => {
    // Panel has no script and no bindings of its own; the only script under
    // it belongs to the component in its children.
    app.mount({
      "src/components/Panel.html": `<section class="panel"><div class="body"><slot /></div></section>`,
      "src/components/Chip.html": CHIP,
      "src/app/index.html": `<!-- import Panel from "@/components/Panel.html" -->
        ${CHIP_IMPORT}
        <main><button id="inc" onclick="setCount(count + 1)">{count}</button>
        <output id="picked">{picked}</output>
        <div><template pp-for="item in items">
          <x-panel key="{item}">${CHIP_CHILD}</x-panel>
        </template></div>
        <script>
          const items = ['a', 'b', 'c'];
          const [count, setCount] = pp.state(0);
          const [picked, setPicked] = pp.state('none');
          ${INFO}
        </script></main>`,
    });
    expect(texts(".cinfo")).toEqual(["L0", "L0", "L0"]);
    await click(".cup", 1);
    await click("#inc");
    expect(texts(".cinfo")).toEqual(["L1", "L1", "L1"]);
    expect(texts(".cown")).toEqual(["0", "1", "0"]);
    await click(".cpick", 1);
    expect(text("#picked")).toBe("b:1:1");
    expectQuietConsole();
  });

  /** A wrapper that remounts the component hosting its children on every click. */
  const REMOUNTING_TILE = `<!-- import Panel from "./Panel.html" -->
    <div class="tile"><button type="button" class="tinc" onclick="setClicks(clicks + 1)">{clicks}</button>
    <x-panel key="{clicks}" title="{pp.props.title}"><slot /></x-panel>
    <script>const [clicks, setClicks] = pp.state(0);</script></div>`;
  const COUNT_PAGE_RENDERS = `globalThis.__pageRenders = (globalThis.__pageRenders ?? 0) + 1;`;

  afterEach(() => {
    delete (globalThis as any).__pageRenders;
  });

  it("gives current children to a host its wrapper remounted", async () => {
    // The wrapper passes on what it holds by reference, and those children
    // read the row from their tag's element: the new host renders them as
    // they are now, and the page that wrote them has nothing to render.
    app.mount({
      ...files(`<em class="kid">{item}{count}</em>`, {}, COUNT_PAGE_RENDERS),
      "src/components/Tile.html": REMOUNTING_TILE,
    });
    await click("#inc");
    const renders = (globalThis as any).__pageRenders;

    await click(".tinc", 1);
    expect(texts(".kid")).toEqual(["a1", "b1", "c1", "d1"]);
    expect(texts(".tinc")).toEqual(["0", "1", "0", "0"]);
    expect((globalThis as any).__pageRenders).toBe(renders);

    await click(".tinc", 1);
    await click(".tinc", 3);
    expect(texts(".kid")).toEqual(["a1", "b1", "c1", "d1"]);
    await click("#other");
    await click("#inc");
    expect(texts(".kid")).toEqual(["a2", "b2", "c2", "d2"]);
    expect(texts(".tinc")).toEqual(["0", "2", "0", "1"]);
    expectQuietConsole();
  });

  it("does the same for children the parent never reuses", async () => {
    app.mount({
      ...files(
        `<em class="kid">{item}{count}</em><input class="field" value="{name}" oninput="setName(event.target.value)" />`,
        {},
        `const [name, setName] = pp.state('ann');`,
      ),
      "src/components/Tile.html": REMOUNTING_TILE,
    });
    await click("#inc");
    await click(".tinc", 2);
    expect(texts(".kid")).toEqual(["a1", "b1", "c1", "d1"]);
    expectQuietConsole();
  });

  it("does not render the parent again for a wrapper that only re-renders", async () => {
    app.mount(files(`<em class="kid">{item}{count}</em>`, {}, COUNT_PAGE_RENDERS));
    await click("#inc");
    const renders = (globalThis as any).__pageRenders;
    await click(".tinc", 1);
    await click(".tinc", 1);
    expect((globalThis as any).__pageRenders).toBe(renders);
    expect(texts(".kid")).toEqual(["a1", "b1", "c1", "d1"]);
    expectQuietConsole();
  });
});

describe("rows whose children hold something of the parent's", () => {
  it("keeps a controlled input in the children controlled, in rows it reuses", async () => {
    app.mount(files(`<input class="field" value="{name}" oninput="setName(event.target.value)" /><em class="kid">{name}</em>`, {}, `const [name, setName] = pp.state('ann');`));
    const tiles = $$(".tile");
    const emissions = recordLoopEmissions();
    await click("#other");
    // The rows are kept as the elements they are: no render wrote markup for the loop.
    expect(emissions).toEqual([]);
    expect($$(".tile")).toEqual(tiles);
    expect($$<HTMLInputElement>(".field").map((el) => el.value)).toEqual(["ann", "ann", "ann", "ann"]);

    await type(".field", "bob", 2);
    expect($$<HTMLInputElement>(".field").map((el) => el.value)).toEqual(["bob", "bob", "bob", "bob"]);
    expect(texts(".kid")).toEqual(["bob", "bob", "bob", "bob"]);
    expectQuietConsole();
  });

  it("keeps a ref of the parent's in the children attached, in rows it reuses", async () => {
    app.mount(files(
      `<em class="kid" pp-ref="kidRef">{item}</em>`,
      {},
      `const kidRef = pp.ref(null); globalThis.__kidRef = kidRef;`,
    ));
    const tiles = $$(".tile");
    const emissions = recordLoopEmissions();
    await click("#other");
    // The rows are kept as the elements they are: no render wrote markup for the loop.
    expect(emissions).toEqual([]);
    expect($$(".tile")).toEqual(tiles);
    expect(texts(".kid")).toEqual(["a", "b", "c", "d"]);
    expect($$(".kid")).toContain((globalThis as any).__kidRef.current);
    await click("#reverse");
    expect(texts(".kid")).toEqual(["d", "c", "b", "a"]);
    expect($$(".kid")).toContain((globalThis as any).__kidRef.current);
    (globalThis as any).__kidRef = undefined;
  });
});
