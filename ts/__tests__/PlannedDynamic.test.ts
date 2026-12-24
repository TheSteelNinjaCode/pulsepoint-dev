import { afterEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// A component chosen by a value, as React writes
//   const Tag = kind === "a" ? A : B; return <Tag label={label} />
// `<x-dynamic is="{kind}">` is rendered as nodes: another name unmounts the
// component it was and mounts the one it names, in a new element.

const app = createAppHarness();
afterEach(() => app.teardown());

const quiet = () => expect(app.console).toEqual([]);

const files = (dynamic = `<x-dynamic is="{kind}" label="{label}"></x-dynamic>`) => ({
  "src/components/A.html": `<b class="a">A:{pp.props.label}:{n}<button class="a-inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></b>`,
  "src/components/B.html": `<i class="b">B:{pp.props.label}</i>`,
  "src/app/index.html": `<!-- import A from "@/components/A.html" --><!-- import B from "@/components/B.html" -->
    <main><div id="d">${dynamic}</div>
    <button id="swap" onclick="setKind(kind === 'A' ? 'B' : 'A')">swap</button>
    <button id="label" onclick="setLabel(label + '!')">label</button>
    <script>const [kind, setKind] = pp.state("A"); const [label, setLabel] = pp.state("x");</script></main>`,
});

describe("<x-dynamic> in a planned body", () => {
  it("renders the component its value names, as nodes", async () => {
    app.mount(files());
    await settle();
    expect(text("#d")).toBe("A:x:0+");
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("hands the component new props in the same element", async () => {
    app.mount(files());
    await settle();
    const element = $("#d").firstElementChild;
    await click(".a-inc");
    await click("#label");
    expect(text("#d")).toBe("A:x!:1+");
    expect($("#d").firstElementChild).toBe(element);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("swaps the element when the value names another component, its state starting fresh", async () => {
    app.mount(files());
    await settle();
    const element = $("#d").firstElementChild;
    await click(".a-inc");
    await click("#swap");
    expect(text("#d")).toBe("B:x");
    expect($("#d").firstElementChild).not.toBe(element);
    await click("#swap");
    expect(text("#d")).toBe("A:x:0+");
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("renders nothing for a name that is no component's", async () => {
    app.mount({
      ...files(),
      "src/app/index.html": files()["src/app/index.html"].replace(`pp.state("A")`, `pp.state("")`),
    });
    await settle();
    expect(text("#d")).toBe("");
    await click("#swap");
    expect(text("#d")).toBe("A:x:0+");
    quiet();
  });
});
