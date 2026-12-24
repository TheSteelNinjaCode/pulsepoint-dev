import { afterEach, expect, it } from "vitest";

import { $$, click, createAppHarness } from "./fixtures/app-harness.js";

// A loop's row that is nothing but another loop: `<x-dynamic>`, a loop of
// zero or one row, written as the whole row
// (`rows.map((row) => <Tag kind={row.kind}>…</Tag>)`), or a loop over each
// item's own list. Each outer item gives that loop's rows, which render as
// nodes, told apart by the outer row's position and their own key.

const app = createAppHarness();
afterEach(() => app.teardown());

const FILES = {
  "src/components/Card.html": `<section class="card"><slot /><button type="button" class="up" onclick="setN(n + 1)">{n}</button><script>const [n, setN] = pp.state(0);</script></section>`,
  "src/components/Note.html": `<aside class="note"><slot /></aside>`,
};

it("renders the component each row chooses, and mounts afresh only the row whose choice changes", async () => {
  app.mount({
    ...FILES,
    "src/app/index.html": `<!-- import Card from "@/components/Card.html" --><!-- import Note from "@/components/Note.html" -->
      <main><template pp-for="row in rows"><x-dynamic is="{row.kind}"><b class="kid">{row.name}:{n}</b></x-dynamic></template>
      <button id="n" onclick="setN(n + 1)">n</button>
      <button id="swap" onclick="setRows(rows.map((row, i) => i === 1 ? { ...row, kind: 'Note' } : row))">swap</button>
      <button id="add" onclick="setRows([...rows, { name: 'Cy', kind: 'Note' }])">add</button>
      <script>
        const [rows, setRows] = pp.state([{ name: "Ann", kind: "Card" }, { name: "Bob", kind: "Card" }]);
        const [n, setN] = pp.state(0);
      </script></main>`,
  });
  const kids = () => $$(".kid").map((kid) => kid.textContent);
  expect(kids()).toEqual(["Ann:0", "Bob:0"]);
  const [ann, bob] = $$(".card");
  await click(".up", 0);
  await click("#n");
  expect(kids()).toEqual(["Ann:1", "Bob:1"]);
  expect($$(".card")).toEqual([ann, bob]);
  expect($$(".up").map((up) => up.textContent)).toEqual(["1", "0"]);

  await click("#swap");
  // The first row kept its component and its state; the second is a Note.
  expect($$(".card")).toEqual([ann]);
  expect($$(".up").map((up) => up.textContent)).toEqual(["1"]);
  expect(bob.isConnected).toBe(false);
  expect($$(".note .kid").map((kid) => kid.textContent)).toEqual(["Bob:1"]);

  await click("#add");
  expect(kids()).toEqual(["Ann:1", "Bob:1", "Cy:1"]);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("renders nothing for a row whose choice names no component", async () => {
  app.mount({
    ...FILES,
    "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
      <main><template pp-for="row in rows"><x-dynamic is="{row.on ? 'Card' : ''}"><b class="kid">{row.name}</b></x-dynamic></template>
      <button id="on" onclick="setRows(rows.map((row) => ({ ...row, on: true })))">on</button>
      <script>const [rows, setRows] = pp.state([{ name: "Ann", on: true }, { name: "Bob", on: false }]);</script></main>`,
  });
  expect($$(".kid").map((kid) => kid.textContent)).toEqual(["Ann"]);
  await click("#on");
  expect($$(".kid").map((kid) => kid.textContent)).toEqual(["Ann", "Bob"]);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("renders a loop written as a whole row, each item's own list in turn", async () => {
  app.mount({
    "src/app/index.html": `<main><p class="cells"><template pp-for="(row, r) in rows"><template pp-for="cell in row.cells"><span key="{cell}" class="cell">{r}{cell}</span></template></template></p>
      <button id="more" onclick="setRows(rows.map((row) => ({ cells: [...row.cells, 'z'] })))">more</button>
      <script>const [rows, setRows] = pp.state([{ cells: ["a", "b"] }, { cells: ["c"] }]);</script></main>`,
  });
  const cells = () => $$(".cell").map((cell) => cell.textContent);
  expect(cells()).toEqual(["0a", "0b", "1c"]);
  const [a] = $$(".cell");
  await click("#more");
  expect(cells()).toEqual(["0a", "0b", "0z", "1c", "1z"]);
  expect($$(".cell")[0]).toBe(a);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});
