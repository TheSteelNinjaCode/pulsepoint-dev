import { afterEach, expect, it } from "vitest";

import { $, $$, click, createAppHarness, text } from "./fixtures/app-harness.js";

// Text the author means as text, rendered as nodes: escaped markup is a
// sample, whose braces stay as written, and `${…}` is the characters an
// author wrote. Bindings beside either are written as any other.

const app = createAppHarness();
afterEach(() => app.teardown());

const page = (body: string) => ({
  "src/app/index.html": `<main>${body}<button id="inc" onclick="setN(n + 1)">+</button>
    <script>const [n, setN] = pp.state(1); const [items, setItems] = pp.state(["a", "b"]);</script></main>`,
});

it("keeps the braces of an escaped sample and writes the bindings around it", async () => {
  app.mount(page(`<p class="a">{n} then &lt;b title="{x}"&gt;{y}&lt;/b&gt; then {n}</p><code class="c">&lt;x-card&gt; {n}</code>`));
  const p = $(".a");
  expect(text(".a")).toBe(`1 then <b title="{x}">{y}</b> then 1`);
  await click("#inc");
  expect(text(".a")).toBe(`2 then <b title="{x}">{y}</b> then 2`);
  // A sample the author did not close runs to the end of its text.
  expect(text(".c")).toBe("<x-card> {n}");
  expect($(".a")).toBe(p);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("shows an escaped sample beside elements, in a loop's rows", async () => {
  app.mount(
    page(`<ul><template pp-for="item in items"><li key="{item}">&lt;i&gt;{item}&lt;/i&gt; <b>{item}{n}</b></li></template></ul>
      <button id="add" onclick="setItems([...items, 'c'])">add</button>`),
  );
  expect($$("li").map((li) => li.textContent)).toEqual(["<i>{item}</i> a1", "<i>{item}</i> b1"]);
  await click("#add");
  await click("#inc");
  expect($$("li").map((li) => li.textContent)).toEqual(["<i>{item}</i> a2", "<i>{item}</i> b2", "<i>{item}</i> c2"]);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("leaves ${…} as the text the author wrote, beside a live binding", async () => {
  app.mount(page(`<p class="d">\${n} costs {"$"}{n}</p>`));
  expect(text(".d")).toBe("${n} costs $1");
  await click("#inc");
  expect(text(".d")).toBe("${n} costs $2");
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});
