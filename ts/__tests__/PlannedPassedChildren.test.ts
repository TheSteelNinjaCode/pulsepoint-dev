import { afterEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// A component that passes its children on beside markup of its own:
//   function Titled({ title, children }) {
//     const [n, setN] = useState(0);
//     return <Frame><h3>{title}: {n}</h3><button onClick={() => setN(n + 1)}>+</button>{children}</Frame>;
//   }
// Frame holds both: Titled's markup, in Titled's scope, and the page's
// children, in the page's. Each is rendered as nodes.

const app = createAppHarness();
afterEach(() => app.teardown());

const quiet = () => expect(app.console).toEqual([]);

const files = (children = `<b class="kid">{count}</b>`, frame = `<div class="frame"><slot /></div>`) => ({
  "src/components/Frame.html": frame,
  "src/components/Titled.html": `<!-- import Frame from "./Frame.html" -->
    <section class="titled"><x-frame><h3 class="own">{pp.props.title}:{n}</h3><button class="own-inc" onclick="setN(n + 1)">+</button><slot /></x-frame>
    <script>const [n, setN] = pp.state(0);</script></section>`,
  "src/app/index.html": `<!-- import Titled from "@/components/Titled.html" -->
    <main><x-titled title="T">${children}</x-titled>
    <button id="inc" onclick="setCount(count + 1)">inc</button>
    <script>const [count, setCount] = pp.state(0);</script></main>`,
});

describe("children passed on beside a component's own markup", () => {
  it("names the binding and writer when a forwarded form control has two values", async () => {
    app.mount({
      ...files(`<textarea value="other">{count}</textarea>`),
      "src/components/Titled.html": `<div><x-frame><dialog><form><slot /></form></dialog></x-frame></div>`,
    });
    await settle();
    expect(app.console).toHaveLength(1);
    expect(app.console[0]).toContain("Component <x-frame>");
    expect(app.console[0]).toContain("Parent <x-titled> (src/components/Titled.html)");
    expect(app.console[0]).toContain("Called from <pulse-route-0> (src/app/index.html)");
    expect(app.console[0]).toContain("Writer <pulse-route-0> (src/app/index.html)");
    expect(app.console[0]).toContain("<textarea> with {count}");
    expect(app.console[0]).toContain("use one value binding");
  });

  it("forwards page children through a dialog and a form", async () => {
    app.mount({
      ...files(),
      "src/components/Frame.html": `<div class="frame"><slot /></div>`,
      "src/components/Titled.html": `<div><x-frame open="{pp.props.open}"><dialog open><form><slot /></form></dialog></x-frame></div>`,
    });
    await settle();
    quiet();
    expect(text(".frame dialog form .kid")).toBe("0");
    await click("#inc");
    expect(text(".frame dialog form .kid")).toBe("1");
  });

  it("renders both, each in its own writer's scope, as nodes", async () => {
    app.mount(files());
    await settle();
    expect([...$(".frame").children].map((el) => el.localName)).toEqual(["h3", "button", "b"]);
    expect(text(".own")).toBe("T:0");
    expect(text(".kid")).toBe("0");
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("writes the page's state into the children it passed, keeping them", async () => {
    app.mount(files());
    await settle();
    const kid = $(".kid");
    const own = $(".own");
    await click("#inc");
    await click("#inc");
    expect(text(".kid")).toBe("2");
    expect($(".kid")).toBe(kid);
    expect($(".own")).toBe(own);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("writes the passing component's state into its own markup, keeping the children", async () => {
    app.mount(files());
    await settle();
    const kid = $(".kid");
    await click(".own-inc");
    expect(text(".own")).toBe("T:1");
    expect($(".kid")).toBe(kid);
    await click("#inc");
    expect(texts(".frame > *")).toEqual(["T:1", "+", "1"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("renders a loop among the passed children in the page's scope", async () => {
    app.mount(files(`<template pp-for="n in [count, count + 1]"><i class="kid" key="{n}">{n}</i></template>`));
    await settle();
    expect(texts(".kid")).toEqual(["0", "1"]);
    await click("#inc");
    expect(texts(".kid")).toEqual(["1", "2"]);
    quiet();
  });

  it("places what the `<slot>` holds itself when the page passes nothing", async () => {
    app.mount({
      ...files(""),
      "src/components/Titled.html": `<!-- import Frame from "./Frame.html" -->
        <section class="titled"><x-frame><h3 class="own">{pp.props.title}:{n}</h3><slot><em class="fallback">none</em></slot></x-frame>
        <script>const [n, setN] = pp.state(0);</script></section>`,
    });
    await settle();
    expect(texts(".frame > *")).toEqual(["T:0", "none"]);
    quiet();
  });
});
