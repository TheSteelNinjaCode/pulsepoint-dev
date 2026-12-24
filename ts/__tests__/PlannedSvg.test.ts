import { afterEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// SVG and MathML in a body, as React writes
//   <svg viewBox={box}><circle r={r} /></svg>
//   <svg><Shapes /></svg>   where Shapes returns <><circle /><rect /></>
//   <math><mi>{x}</mi></math>
// render as nodes, created in their own namespaces.

const app = createAppHarness();
afterEach(() => app.teardown());

const SVG = "http://www.w3.org/2000/svg";
const MATHML = "http://www.w3.org/1998/Math/MathML";

describe("SVG and MathML in a body", () => {
  it("writes bindings inside an <svg>, keeping an attribute's case", async () => {
    app.mount({
      "src/app/index.html": `<main><svg id="s" viewBox="{box}" width="40"><circle id="c" r="{r}" class="dot {tone}"></circle><text id="t">{label}</text></svg>
        <button id="grow" onclick="setR(r + 1)">grow</button>
        <script>const [r, setR] = pp.state(4); const box = "0 0 40 40"; const tone = "warm"; const label = "dot";</script></main>`,
    });
    await settle();
    const circle = $("#c");
    expect([$("#s").namespaceURI, circle.namespaceURI]).toEqual([SVG, SVG]);
    expect($("#s").getAttribute("viewBox")).toBe("0 0 40 40");
    expect([circle.getAttribute("r"), circle.getAttribute("class"), text("#t")]).toEqual(["4", "dot warm", "dot"]);
    await click("#grow");
    expect(circle.getAttribute("r")).toBe("5");
    expect($("#c")).toBe(circle);
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });

  it("renders a component whose element is SVG's <g> as nodes, with its own state", async () => {
    app.mount({
      "src/components/Shapes.html": `<circle class="circle" r="{r}" viewBox="0 0 {r} {r}" onclick="setR(r + 2)"></circle><rect class="rect" width="{r}" height="2"></rect><script>const [r, setR] = pp.state(10);</script>`,
      "src/app/index.html": `<!-- import Shapes from "@/components/Shapes.html" --><main><svg id="s"><x-shapes></x-shapes></svg></main>`,
    });
    await settle();
    const circle = $(".circle");
    expect([circle.parentElement!.localName, circle.namespaceURI, $(".rect").namespaceURI]).toEqual(["g", SVG, SVG]);
    expect(circle.getAttribute("viewBox")).toBe("0 0 10 10");
    circle.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    expect([$(".circle").getAttribute("r"), $(".rect").getAttribute("width")]).toEqual(["12", "12"]);
    expect($(".circle")).toBe(circle);
    expect($("#s").querySelector("script")).toBe(null);
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });

  it("writes bindings inside a <math>", async () => {
    app.mount({
      "src/app/index.html": `<main><math id="m"><mi id="x">{name}</mi><mn id="n">{n}</mn></math>
        <button id="inc" onclick="setN(n + 1)">inc</button>
        <script>const [n, setN] = pp.state(1); const name = "x";</script></main>`,
    });
    await settle();
    const mn = $("#n");
    expect([$("#m").namespaceURI, mn.namespaceURI, text("#x"), text("#n")]).toEqual([MATHML, MATHML, "x", "1"]);
    await click("#inc");
    expect(text("#n")).toBe("2");
    expect($("#n")).toBe(mn);
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });
});

describe("a ref on an element inside an <svg>", () => {
  it("renders the component and holds the element", async () => {
    app.mount({
      "src/components/Board.html": `<div class="board"><svg viewBox="0 0 10 10" pp-ref="{board}"><circle r="{r}"></circle></svg><button id="grow" onclick="setR(r + 1)">grow</button><b id="tag">{tag}</b><script>const board = pp.ref(null); const [r, setR] = pp.state(2); const [tag, setTag] = pp.state(""); pp.effect(() => { setTag(board.current?.localName ?? "none"); }, []);</script></div>`,
      "src/app/index.html": `<!-- import Board from "@/components/Board.html" --><main><x-board></x-board></main>`,
    });
    await settle();
    expect(app.console).toEqual([]);
    expect($("circle").getAttribute("r")).toBe("2");
    expect($("#tag").textContent).toBe("svg");
    await click("#grow");
    expect($("circle").getAttribute("r")).toBe("3");
  });
});
