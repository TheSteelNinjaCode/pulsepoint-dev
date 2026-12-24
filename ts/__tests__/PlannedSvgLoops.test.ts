import { afterEach, expect, it, vi } from "vitest";

import { $, $$, click, createAppHarness } from "./fixtures/app-harness.js";

// A loop inside `<svg>`: there the parser makes SVG's own `<template>`, whose
// rows are its children rather than its content. Its rows are SVG elements,
// kept by their keys, and written as nodes as an HTML loop's are.

const app = createAppHarness();
afterEach(() => app.teardown());

const SVG = "http://www.w3.org/2000/svg";

it("renders a keyed loop of shapes inside svg, and keeps each row by its key", async () => {
  app.mount({
    "src/app/index.html": `<main>
      <svg class="chart" viewBox="0 0 100 100">
        <template pp-for="bar in bars"><rect key="{bar.id}" class="bar" x="{bar.x}" width="8" height="{bar.h}"></rect></template>
      </svg>
      <button id="grow" onclick="setBars(bars.map((bar) => ({ ...bar, h: bar.h + 1 })))">grow</button>
      <button id="rev" onclick="setBars([...bars].reverse())">reverse</button>
      <button id="add" onclick="setBars([...bars, { id: 'c', x: 20, h: 5 }])">add</button>
      <script>const [bars, setBars] = pp.state([{ id: "a", x: 0, h: 10 }, { id: "b", x: 10, h: 20 }]);</script>
    </main>`,
  });
  const heights = () => $$(".bar").map((bar) => bar.getAttribute("height"));
  const [a, b] = $$(".bar");
  expect(a.namespaceURI).toBe(SVG);
  expect(heights()).toEqual(["10", "20"]);
  // The svg holds the rows and nothing of the loop.
  expect($(".chart").querySelector("template")).toBeNull();

  await click("#grow");
  expect(heights()).toEqual(["11", "21"]);
  expect($$(".bar")).toEqual([a, b]);
  await click("#rev");
  expect($$(".bar")).toEqual([b, a]);
  await click("#add");
  expect($$(".bar").length).toBe(3);
  expect($$(".bar")[2].namespaceURI).toBe(SVG);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("renders a row of several shapes and text in a component's svg", async () => {
  app.mount({
    "src/components/Legend.html": `<svg class="legend" viewBox="0 0 100 40">
      <template pp-for="(item, i) in pp.props.items"><circle key="{item}" cx="{i * 20}" r="3"></circle><text x="{i * 20 + 5}">{item}</text></template>
    </svg>`,
    "src/app/index.html": `<!-- import Legend from "@/components/Legend.html" -->
      <main><x-legend items="{items}"></x-legend>
      <button id="more" onclick="setItems([...items, 'gamma'])">more</button>
      <script>const [items, setItems] = pp.state(["alpha", "beta"]);</script></main>`,
  });
  const labels = () => $$(".legend text").map((label) => [label.getAttribute("x"), label.textContent]);
  expect(labels()).toEqual([["5", "alpha"], ["25", "beta"]]);
  const first = $(".legend circle");
  await click("#more");
  expect(labels()).toEqual([["5", "alpha"], ["25", "beta"], ["45", "gamma"]]);
  expect($(".legend circle")).toBe(first);
  expect($$(".legend circle").every((circle) => circle.namespaceURI === SVG)).toBe(true);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("never copies a binding's text onto an element of the page's document", async () => {
  // The browser parses an SVG length or a number field's value as soon as an
  // element of the page's document has it, and logs an error for `{…}`.
  const raw: string[] = [];
  const cloneNode = Node.prototype.cloneNode;
  const spy = vi.spyOn(Node.prototype, "cloneNode").mockImplementation(function (this: Node, deep?: boolean) {
    const copy = cloneNode.call(this, deep);
    if (copy.ownerDocument === document && copy instanceof Element) {
      for (const element of [copy, ...copy.querySelectorAll("*")]) {
        for (const { name, value } of element.attributes) {
          if (value.includes("{") && name !== "pp-for") raw.push(`${element.localName} ${name}=${value}`);
        }
      }
    }
    return copy;
  });
  try {
    app.mount({
      "src/app/index.html": `<main>
        <svg viewBox="0 0 100 100">
          <template pp-for="line in lines">
            <g key="{line.id}" class="line at-{line.id}">
              <template pp-for="x in line.xs"><circle key="{x}" cx="{x}" cy="{line.y}" r="3"></circle></template>
            </g>
          </template>
        </svg>
        <template pp-for="line in lines"><input key="{line.id}" type="number" value="{line.y}" readonly></template>
        <button id="more" onclick="setLines([...lines, { id: 'c', y: 30, xs: [7, 8] }])">more</button>
        <script>const [lines, setLines] = pp.state([{ id: "a", y: 10, xs: [1, 2] }, { id: "b", y: 20, xs: [3] }]);</script>
      </main>`,
    });
    await click("#more");
  } finally {
    spy.mockRestore();
  }

  expect($$("circle").map((dot) => [dot.getAttribute("cx"), dot.getAttribute("cy")])).toEqual([
    ["1", "10"], ["2", "10"], ["3", "20"], ["7", "30"], ["8", "30"],
  ]);
  expect($$("g").map((line) => line.getAttribute("class"))).toEqual(["line at-a", "line at-b", "line at-c"]);
  expect($$<HTMLInputElement>("input").map((field) => field.value)).toEqual(["10", "20", "30"]);
  expect(raw).toEqual([]);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});
