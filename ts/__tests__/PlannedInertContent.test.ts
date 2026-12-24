import { afterEach, expect, it } from "vitest";

import { $, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// Content a body holds as written beside its bindings: raw text, embedded
// documents and an inert `<template>`. Each renders as nodes, and so does
// author text that only reads like runtime markup. Nothing is a string.

const app = createAppHarness();
afterEach(() => app.teardown());

const page = (body: string) => ({
  "src/app/index.html": `<main>${body}<button id="inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></main>`,
});

it.each([
  ["an <xmp>, whose text is raw", `<xmp>a {n}</xmp><b>{n}</b>`, "xmp", "a 1"],
  ["an <iframe>", `<iframe title="t{n}" src="about:blank"></iframe><b>{n}</b>`, "iframe", ""],
  ["SVG's <title>", `<svg><title>t{n}</title></svg><b>{n}</b>`, "svg title", "t1"],
  ["an <object>", `<object data-n="{n}"></object><b>{n}</b>`, "object", ""],
  ["an <embed>", `<embed data-n="{n}"><b>{n}</b>`, "embed", ""],
  ["text that reads pp-ref", `<p>write pp-ref here</p><b>{n}</b>`, "p", "write pp-ref here"],
  ["text that reads .provider", `<p>a.provider</p><b>{n}</b>`, "p", "a.provider"],
])("renders a body holding %s as nodes", async (_name, body, selector, shown) => {
  app.mount(page(body));
  const b = $("main b");
  await click("#inc");
  expect([text("main b"), $("main b") === b, text(selector)]).toEqual(["1", true, shown]);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("writes the attributes of an embedded document's element", async () => {
  app.mount(page(`<iframe title="t{n}" src="about:blank"></iframe><object data-n="{n}"></object>`));
  const frame = $("iframe");
  await click("#inc");
  expect([$("iframe") === frame, $("iframe").title, $("object").getAttribute("data-n")]).toEqual([true, "t1", "1"]);
  expect(app.stringRendered).toEqual([]);
});

it("keeps an inert <template> as written, its content untouched", async () => {
  app.mount(page(`<template id="t"><i class="later">x</i></template><b>{n}</b>`));
  await click("#inc");
  const template = $<HTMLTemplateElement>("#t");
  expect([text("main b"), template.content.querySelector(".later")?.textContent, $(".later")]).toEqual(["1", "x", null]);
  expect(app.stringRendered).toEqual([]);
});

it("renders a page left with nothing after a tag in it was refused", async () => {
  app.mount({
    "src/components/Frame.html": `<div class="frame"><slot /></div>`,
    "src/app/index.html": `<!-- import Frame from "@/components/Frame.html" -->
      <main><x-frame><div><script>const b = 2;</script></div></x-frame><script>const [n] = pp.state(1);</script></main>`,
  });
  await settle();
  expect(app.console).toEqual([expect.stringContaining("has a <script> among its children")]);
  expect(app.stringRendered).toEqual([]);
});
