import { afterEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// Children are markup of the file they are written in: they read that file's
// script and, in a loop, that row, however many components pass them on.

const app = createAppHarness();

afterEach(() => app.teardown());

describe("children of a tag in a loop row, passed on through other components", () => {
  // function Page() { return items.map(item => <Panel><Tooltip tip="t"><span>{item.name}:{count}</span></Tooltip></Panel>) }
  // function Panel({ children }) { return <section><Surface>{children}</Surface></section> }
  it("follow the row and the page's state without reading a row that is not there", async () => {
    app.mount({
      "src/components/Surface.html": `<div class="surface"><slot /><script>const s = 1;</script></div>`,
      "src/components/Panel.html": `<!-- import Surface from "@/components/Surface.html" -->
        <section><x-surface><slot /></x-surface><script>const p = 1;</script></section>`,
      "src/components/Tooltip.html": `<span class="tt"><slot /><i hidden="{!show}">{pp.props.tip}</i>
        <script>const [show] = pp.state(false);</script></span>`,
      "src/app/index.html": `<!-- import Panel from "@/components/Panel.html" -->
        <!-- import Tooltip from "@/components/Tooltip.html" -->
        <main><ul><template pp-for="item in items"><li key="{item.id}">
          <x-panel><x-tooltip tip="{'t ' + item.name}"><span class="probe">{item.name}:{count}</span></x-tooltip></x-panel>
        </li></template></ul>
        <button id="up" onclick="setCount(count + 1)">u</button>
        <button id="rename" onclick="setItems(items.map((item) => ({ ...item, name: item.name + '!' })))">r</button>
        <script>
          const [count, setCount] = pp.state(0);
          const [items, setItems] = pp.state([{ id: 1, name: "one" }, { id: 2, name: "two" }]);
        </script></main>`,
    });
    await settle();
    expect(texts(".probe")).toEqual(["one:0", "two:0"]);

    await click("#up");
    expect(texts(".probe")).toEqual(["one:1", "two:1"]);

    await click("#rename");
    expect(texts(".probe")).toEqual(["one!:1", "two!:1"]);
    expect(texts(".tt i")).toEqual(["t one!", "t two!"]);
    expect(app.console).toEqual([]);
  });
});

describe("a file whose root is a component's tag", () => {
  // function Page() { const [v, setV] = useState(1); return <Wrap><p>{v}</p></Wrap> }
  it("keeps its script inside that root, as any file does, and its children read it", async () => {
    app.mount({
      "src/components/Wrap.html": `<section class="wrap"><slot /><i class="own">{own}</i><script>const own = "wrap";</script></section>`,
      "src/app/index.html": `<!-- import Wrap from "@/components/Wrap.html" -->
        <x-wrap>
          <p class="v">{v}</p><button id="up" onclick="setV(v + 1)">u</button>
          <script>const [v, setV] = pp.state(1);</script>
        </x-wrap>`,
    });
    await settle();
    expect(text(".v")).toBe("1");
    expect(text(".own")).toBe("wrap");

    await click("#up");
    expect(text(".v")).toBe("2");
    // The script is the page's, not a child the tag was passed.
    expect($(".wrap").querySelector("script")).toBeNull();
    expect(app.console).toEqual([]);
  });

  it("does the same for a component that returns another", async () => {
    app.mount({
      "src/components/Wrap.html": `<section class="wrap"><slot /></section>`,
      "src/components/Counter.html": `<!-- import Wrap from "@/components/Wrap.html" -->
        <x-wrap><button class="n" onclick="setN(n + 1)">{pp.props.label}:{n}</button>
        <script>const [n, setN] = pp.state(0);</script></x-wrap>`,
      "src/app/index.html": `<!-- import Counter from "@/components/Counter.html" -->
        <main><x-counter label="a"></x-counter><x-counter label="b"></x-counter></main>`,
    });
    await settle();
    await click(".n", 1);
    expect(texts(".n")).toEqual(["a:0", "b:1"]);
    expect(app.console).toEqual([]);
  });
});

describe("a <script> among the children of a tag that is not the file's root", () => {
  it("is refused by name, so its author is not left with a binding that is 'not defined'", async () => {
    app.mount({
      "src/components/Frame.html": `<div class="frame"><slot /></div>`,
      "src/app/index.html": `<!-- import Frame from "@/components/Frame.html" -->
        <main><p id="n">{n}</p>
          <x-frame><div><p class="b">{b}</p><script>const b = 2;</script></div></x-frame>
          <script>const [n] = pp.state(1);</script></main>`,
    });
    await settle();

    const errors = app.console.filter((line) => line.startsWith("error: "));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("[PP-ERROR]");
    expect(errors[0]).toContain("<x-frame> has a <script> among its children");
    expect(errors[0]).not.toContain("is not defined");
  });
});
