import { afterEach, expect, it } from "vitest";

import { $, $$, click, createAppHarness, text } from "./fixtures/app-harness.js";

// Children written in a loop's row and passed on through other components,
// as in `rows.map((row) => <Outer key={row.id}><Inner><Score name={row.name} /></Inner></Outer>)`:
// each tag between the row and the one that reads it carries the row on to
// the next, by reference, and all of it renders as nodes.

const app = createAppHarness();
afterEach(() => app.teardown());

const FILES = {
  "src/components/Score.html": `<div class="score"><span class="name">{pp.props.name}</span> <button type="button" class="up" onclick="setN(n + 1)">{n}</button><script>const [n, setN] = pp.state(0);</script></div>`,
  "src/components/Outer.html": `<div class="outer"><slot /></div>`,
  "src/components/Inner.html": `<div class="inner"><slot /></div>`,
};

const mount = (row: string) =>
  app.mount({
    ...FILES,
    "src/app/index.html": `<!-- import Score from "@/components/Score.html" --><!-- import Outer from "@/components/Outer.html" --><!-- import Inner from "@/components/Inner.html" -->
      <main><template pp-for="team in teams">${row}</template>
      <button id="rev" onclick="setTeams([...teams].reverse())">rev</button>
      <button id="ren" onclick="setTeams(teams.map((team) => ({ ...team, name: team.name + '!' })))">ren</button>
      <script>const [teams, setTeams] = pp.state([{ id: 1, name: "Engines" }, { id: 2, name: "Compilers" }]);</script></main>`,
  });

it("renders a row's children passed on through two components, and moves them with the row", async () => {
  mount(`<div key="{team.id}" class="row"><x-outer><x-inner><x-score name="{team.name}"></x-score></x-inner></x-outer></div>`);
  const names = () => $$(".name").map((name) => name.textContent);
  expect(names()).toEqual(["Engines", "Compilers"]);
  const [first, second] = $$(".score");
  await click(".up", 1);
  await click("#rev");
  expect($$(".score")).toEqual([second, first]);
  expect(names()).toEqual(["Compilers", "Engines"]);
  expect(text(".up")).toBe("1");
  await click("#ren");
  expect(names()).toEqual(["Compilers!", "Engines!"]);
  expect($$(".score")).toEqual([second, first]);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("renders them when the row is the outer component's own tag", async () => {
  mount(`<x-outer key="{team.id}"><x-inner><b class="kid">{team.name}</b></x-inner></x-outer>`);
  expect($$(".kid").map((kid) => kid.textContent)).toEqual(["Engines", "Compilers"]);
  await click("#ren");
  expect($$(".kid").map((kid) => kid.textContent)).toEqual(["Engines!", "Compilers!"]);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("keeps a data block in a body as written, braces and all", async () => {
  app.mount({
    "src/app/index.html": `<main><script type="application/json" id="data">{"a": {"b": 1}}</script><p class="n">{n}</p>
      <button id="inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(1);</script></main>`,
  });
  expect($("#data").textContent).toBe(`{"a": {"b": 1}}`);
  await click("#inc");
  expect(text(".n")).toBe("2");
  expect(JSON.parse($("#data").textContent!)).toEqual({ a: { b: 1 } });
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});
