import {
  afterEach,
  describe,
  expect,
  it,
} from "vitest";

import { $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// A loop row reaches a value it cannot bake into markup — the loop variables a
// handler reads, an object or callback prop of a component — through a capture
// id written into the row. These cover the two halves of that contract: the id
// names the row, so a reorder leaves the row's markup (and the row) alone; and
// a reused row still sees the value the latest parent render captured.

const app = createAppHarness();

afterEach(() => app.teardown());

const expectQuietConsole = () => expect(app.console).toEqual([]);

/** The components that could not be rendered: none may be, as nodes write every row. */
function recordLoopEmissions(): string[] {
  return app.stringRendered;
}

const ROW = `<li class="row"><span class="label">{pp.props.label}</span><b class="n">{n}</b>
  <button type="button" class="inc" onclick="setN(n + 1)">+</button>
  <button type="button" class="del" onclick="pp.props.onRemove()">x</button>
  <script>const [n, setN] = pp.state(0);</script></li>`;

const LIST = `<!-- import Row from "@/components/Row.html" -->
  <main><button id="tick" onclick="setTick(tick + 1)">{tick}</button>
  <button id="reverse" onclick="setTodos([...todos].reverse())">r</button>
  <button id="prepend" onclick="setTodos([{ id: 99, label: 'new' }, ...todos])">p</button>
  <button id="relabel" onclick="setTodos(todos.map((t) => t.id === 2 ? { ...t, label: 'two!' } : t))">l</button>
  <ul><template pp-for="todo in todos">
    <x-row key="{todo.id}" label="{todo.label}" on-remove="{() => setTodos(todos.filter((t) => t.id !== todo.id))}"></x-row>
  </template></ul>
  <script>
    const [tick, setTick] = pp.state(0);
    const [todos, setTodos] = pp.state(Array.from({ length: 6 }, (_, i) => ({ id: i, label: 'item ' + i })));
  </script></main>`;

describe("component rows with a callback prop", () => {
  it("reuses every row when the list is reordered or grows at the front", async () => {
    // todos.map(t => <Row key={t.id} onRemove={() => remove(t.id)} />)
    app.mount({ "src/components/Row.html": ROW, "src/app/index.html": LIST });
    await click(".inc", 1);
    await click("#reverse");
    const rows = $$(".row");

    const emissions = recordLoopEmissions();
    await click("#reverse");
    await click("#prepend");

    // Neither render wrote markup for the loop: the rows it had were moved,
    // and the prepended one was made from the row's own element.
    expect(emissions).toEqual([]);
    expect(texts(".label")).toEqual(["new", "item 0", "item 1", "item 2", "item 3", "item 4", "item 5"]);
    expect($$(".row").slice(1)).toEqual([...rows].reverse());
    expect(texts(".n")).toEqual(["0", "0", "1", "0", "0", "0", "0"]);
    expectQuietConsole();
  });

  it("removes the row that was clicked after the rows moved", async () => {
    app.mount({ "src/components/Row.html": ROW, "src/app/index.html": LIST });
    await click("#reverse");
    await click("#prepend");
    await click(".del", 2);
    expect(texts(".label")).toEqual(["new", "item 5", "item 3", "item 2", "item 1", "item 0"]);
    await click(".del", 0);
    expect(texts(".label")).toEqual(["item 5", "item 3", "item 2", "item 1", "item 0"]);
    expectQuietConsole();
  });

  it("calls the latest closure after parent renders that left the row untouched", async () => {
    // The callback closes over `todos`; a stale one would undo the relabel.
    app.mount({ "src/components/Row.html": ROW, "src/app/index.html": LIST });
    await click("#tick");
    await click("#tick");
    await click("#relabel");
    await click("#tick");
    await click(".del", 4);
    expect(texts(".label")).toEqual(["item 0", "item 1", "two!", "item 3", "item 5"]);
    expectQuietConsole();
  });

  it("reads current parent state in a callback when no row markup ever changes", async () => {
    // ids.map(id => <Add key={id} onAdd={() => setTotal(total + id)} />)
    app.mount({
      "src/components/Add.html": `<li><button type="button" class="add" onclick="pp.props.onAdd()">+</button></li>`,
      "src/app/index.html": `<!-- import Add from "@/components/Add.html" -->
        <main><output id="total">{total}</output>
        <ul><template pp-for="id in ids"><x-add key="{id}" on-add="{() => setTotal(total + id)}"></x-add></template></ul>
        <script>const ids = [1, 2, 3, 4]; const [total, setTotal] = pp.state(0);</script></main>`,
    });
    for (let i = 0; i < 4; i++) await click(".add", i);
    expect(text("#total")).toBe("10");
    expectQuietConsole();
  });

  it("does not re-render rows because the parent re-created their callbacks", async () => {
    app.mount({
      "src/components/Row.html": `<li class="row">{pp.props.label}<button type="button" class="del" onclick="pp.props.onRemove()">x</button>
        <script>globalThis.__rowRenders = (globalThis.__rowRenders ?? 0) + 1;</script></li>`,
      "src/app/index.html": LIST,
    });
    await settle();
    const rendersAfterMount = (globalThis as any).__rowRenders;
    await click("#tick");
    await click("#reverse");
    expect((globalThis as any).__rowRenders).toBe(rendersAfterMount);
    delete (globalThis as any).__rowRenders;
    expectQuietConsole();
  });
});

describe("component rows with an object prop", () => {
  const SHOW = `<li class="row"><span class="label">{pp.props.item.label}</span>
    <script>globalThis.__showRenders = (globalThis.__showRenders ?? 0) + 1;</script></li>`;
  const PAGE = `<!-- import Show from "@/components/Show.html" -->
    <main><button id="tick" onclick="setTick(tick + 1)">{tick}</button>
    <button id="relabel" onclick="setTodos(todos.map((t) => t.id === 2 ? { ...t, label: 'two!' } : t))">l</button>
    <ul><template pp-for="todo in todos"><x-show key="{todo.id}" item="{todo}"></x-show></template></ul>
    <script>
      const [tick, setTick] = pp.state(0);
      const [todos, setTodos] = pp.state(Array.from({ length: 6 }, (_, i) => ({ id: i, label: 'item ' + i })));
    </script></main>`;

  afterEach(() => {
    delete (globalThis as any).__showRenders;
  });

  it("re-renders the row whose object was replaced, and only that row", async () => {
    // todos.map(t => <Show key={t.id} item={t} />) with an immutable update
    app.mount({ "src/components/Show.html": SHOW, "src/app/index.html": PAGE });
    await click("#tick");
    const before = (globalThis as any).__showRenders;
    await click("#relabel");
    expect(texts(".label")).toEqual(["item 0", "item 1", "two!", "item 3", "item 4", "item 5"]);
    expect((globalThis as any).__showRenders).toBe(before + 1);
    expectQuietConsole();
  });

  it("leaves every row alone while the objects keep their identity", async () => {
    app.mount({ "src/components/Show.html": SHOW, "src/app/index.html": PAGE });
    await settle();
    const before = (globalThis as any).__showRenders;
    await click("#tick");
    await click("#tick");
    expect((globalThis as any).__showRenders).toBe(before);
    expectQuietConsole();
  });
});

describe("plain rows whose handler reads the loop variable", () => {
  const PAGE = `<main>
    <button id="reverse" onclick="setTodos([...todos].reverse())">r</button>
    <button id="prepend" onclick="setTodos([{ id: 99, label: 'new' }, ...todos])">p</button>
    <ul><template pp-for="todo in todos">
      <li class="row" key="{todo.id}"><span class="label">{todo.label}</span>
        <button class="del" onclick="setTodos(todos.filter((t) => t.id !== todo.id))">x</button></li>
    </template></ul>
    <script>const [todos, setTodos] = pp.state(Array.from({ length: 6 }, (_, i) => ({ id: i, label: 'item ' + i })));</script></main>`;

  it("reuses the rows across a reorder and still removes the clicked one", async () => {
    app.mount({ "src/app/index.html": PAGE });
    await click("#reverse");
    const rows = $$(".row");

    const emissions = recordLoopEmissions();
    await click("#reverse");
    await click("#prepend");
    expect(emissions).toEqual([]);
    expect($$(".row").slice(1)).toEqual([...rows].reverse());

    await click(".del", 3);
    expect(texts(".label")).toEqual(["new", "item 0", "item 1", "item 3", "item 4", "item 5"]);
    expectQuietConsole();
  });

  it("keeps each row's handler on its own item when two rows share a key", async () => {
    app.mount({
      "src/app/index.html": `<main><output id="picked">{picked}</output>
        <ul><template pp-for="item in items">
          <li key="{item.group}"><button class="pick" onclick="setPicked(item.name)">{item.name}</button></li>
        </template></ul>
        <script>
          const items = [{ group: 'a', name: 'one' }, { group: 'a', name: 'two' }, { group: 'b', name: 'three' }];
          const [picked, setPicked] = pp.state('none');
        </script></main>`,
    });
    await click(".pick", 0);
    expect(text("#picked")).toBe("one");
    await click(".pick", 1);
    expect(text("#picked")).toBe("two");
    await click(".pick", 2);
    expect(text("#picked")).toBe("three");
  });

  it("keeps handlers apart when a row arrives ahead of one that shares its key", async () => {
    // The existing row renders the markup it rendered before; the newcomer in
    // front of it must not end up with the same capture ids.
    app.mount({
      "src/app/index.html": `<main><output id="picked">{picked}</output>
        <button id="tick" onclick="setTick(tick + 1)">{tick}</button>
        <button id="front" onclick="setItems([{ group: 'a', name: 'zero' }, ...items])">f</button>
        <ul><template pp-for="item in items">
          <li key="{item.group}"><button class="pick" onclick="setPicked(item.name)">{item.name}</button></li>
        </template></ul>
        <script>
          const [items, setItems] = pp.state([{ group: 'a', name: 'one' }, { group: 'b', name: 'two' }]);
          const [picked, setPicked] = pp.state('none');
          const [tick, setTick] = pp.state(0);
        </script></main>`,
    });
    await click("#tick");
    await click("#front");
    await click("#tick");
    for (const [index, name] of [[0, "zero"], [1, "one"], [2, "two"]] as const) {
      await click(".pick", index);
      expect(text("#picked")).toBe(name);
    }
  });

  it("runs the right handler in rows with no key, through quiet renders and changes", async () => {
    app.mount({
      "src/app/index.html": `<main><output id="picked">{picked}</output>
        <button id="tick" onclick="setTick(tick + 1)">{tick}</button>
        <button id="front" onclick="setItems(['zero', ...items])">f</button>
        <ul><template pp-for="item in items">
          <li><button class="pick" onclick="setPicked(item + ':' + tick)">{item}</button></li>
        </template></ul>
        <script>
          const [items, setItems] = pp.state(['one', 'two', 'three']);
          const [picked, setPicked] = pp.state('none');
          const [tick, setTick] = pp.state(0);
        </script></main>`,
    });
    await click("#tick");
    await click("#tick");
    await click(".pick", 1);
    expect(text("#picked")).toBe("two:2");
    await click("#front");
    await click("#tick");
    for (const [index, name] of [[0, "zero"], [1, "one"], [3, "three"]] as const) {
      await click(".pick", index);
      expect(text("#picked")).toBe(name + ":3");
    }
    expectQuietConsole();
  });
});

describe("children passed to a wrapper in a loop", () => {
  it("still delivers changed children after renders that offered the same ones", async () => {
    // items.map(i => <Tile key={i}><em>{i}{count}</em></Tile>), Tile passing children on.
    app.mount({
      "src/components/Panel.html": `<section class="panel"><div class="body"><slot /></div></section>`,
      "src/components/Tile.html": `<!-- import Panel from "./Panel.html" -->
        <div class="tile"><button type="button" class="tinc" onclick="setClicks(clicks + 1)">{clicks}</button>
        <x-panel><slot /></x-panel>
        <script>const [clicks, setClicks] = pp.state(0);</script></div>`,
      "src/app/index.html": `<!-- import Tile from "@/components/Tile.html" -->
        <main><button id="inc" onclick="setCount(count + 1)">{count}</button>
        <button id="other" onclick="setOther(other + 1)">{other}</button>
        <div><template pp-for="item in items">
          <x-tile key="{item}"><em class="kid">{item}{count}</em></x-tile>
        </template></div>
        <script>
          const items = ['a', 'b', 'c'];
          const [count, setCount] = pp.state(0);
          const [other, setOther] = pp.state(0);
        </script></main>`,
    });
    await click("#other");
    await click("#other");
    expect(texts(".kid")).toEqual(["a0", "b0", "c0"]);
    await click("#inc");
    await click(".tinc", 1);
    await click("#other");
    expect(texts(".kid")).toEqual(["a1", "b1", "c1"]);
    await click("#inc");
    expect(texts(".kid")).toEqual(["a2", "b2", "c2"]);
    expect(texts(".tinc")).toEqual(["0", "1", "0"]);
    expectQuietConsole();
  });
});
