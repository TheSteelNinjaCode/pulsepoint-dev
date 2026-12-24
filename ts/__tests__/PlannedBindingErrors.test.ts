import { afterEach, expect, it } from "vitest";

import { $$, click, createAppHarness, text } from "./fixtures/app-harness.js";

// A binding that throws, rendered as nodes: it renders nothing and is
// reported (to the nearest `pp.errorBoundary`, else the console), while the
// bindings beside it keep rendering. A loop reports it once however many
// rows it fails in; children a tag passes name the file that wrote them.

const app = createAppHarness();
afterEach(() => app.teardown());

const failures = () => app.console.filter((line) => line.startsWith("error: [PP-ERROR] Template Expression Failed"));

it("renders nothing for the failing binding, the rest as written, and reports it each render", async () => {
  app.mount({
    "src/app/index.html": `<main><p class="a">{user.name.toUpperCase()}</p><p class="n">{n}</p>
      <button id="inc" onclick="setN(n + 1)">+</button><button id="fix" onclick="setUser({ name: 'ada' })">fix</button>
      <script>const [n, setN] = pp.state(1); const [user, setUser] = pp.state({ name: null });</script></main>`,
  });
  expect([text(".a"), text(".n")]).toEqual(["", "1"]);
  expect(failures()).toHaveLength(1);
  await click("#inc");
  expect([text(".a"), text(".n")]).toEqual(["", "2"]);
  expect(failures()).toHaveLength(2);
  await click("#fix");
  expect(text(".a")).toBe("ADA");
  expect(failures()).toHaveLength(2);
  expect(app.stringRendered).toEqual([]);
  app.console.length = 0;
});

it("renders every row of a loop, reporting a binding that fails in several once", async () => {
  app.mount({
    "src/app/index.html": `<main><ul><template pp-for="row in rows"><li key="{row.id}"><b>{row.id}</b> <i>{row.tag.label}</i></li></template></ul>
      <button id="add" onclick="setRows([...rows, { id: 3, tag: { label: 'ok' } }])">add</button>
      <script>const [rows, setRows] = pp.state([{ id: 1 }, { id: 2 }]);</script></main>`,
  });
  expect($$("li b").map((b) => b.textContent)).toEqual(["1", "2"]);
  expect($$("li i").map((i) => i.textContent)).toEqual(["", ""]);
  expect(failures()).toHaveLength(1);
  await click("#add");
  expect($$("li i").map((i) => i.textContent)).toEqual(["", "", "ok"]);
  expect(failures()).toHaveLength(2);
  expect(app.stringRendered).toEqual([]);
  app.console.length = 0;
});

it("hands a failing binding to the nearest error boundary, which renders its fallback", async () => {
  app.mount({
    "src/components/Risky.html": `<p class="risky">{pp.props.user.name.toUpperCase()}</p>`,
    "src/app/index.html": `<!-- import Risky from "@/components/Risky.html" -->
      <main><p id="status">{error ? "fallback: " + error.message : "healthy"}</p><x-risky user="{user}"></x-risky>
      <button id="break" onclick="setUser({ name: null })">break</button>
      <script>const [error] = pp.errorBoundary(); const [user, setUser] = pp.state({ name: "ada" });</script></main>`,
  });
  expect([text("#status"), text(".risky")]).toEqual(["healthy", "ADA"]);
  await click("#break");
  expect(text("#status")).toMatch(/^fallback: /);
  // The boundary caught it: nothing reached the console.
  expect(failures()).toEqual([]);
  expect(app.stringRendered).toEqual([]);
});
