import { afterEach, expect, it } from "vitest";

import { $, $$, click, createAppHarness, text } from "./fixtures/app-harness.js";

// Another script changed a component's body under it: a node the plan writes
// was taken away, or one was put among those it reads by position. The next
// render mounts the body again from the component's definition, as at first;
// the component and its state stay. Nothing renders through a string.

const app = createAppHarness();
afterEach(() => app.teardown());

it("mounts the body again with its state, and its handlers run", async () => {
  app.mount({
    "src/components/Counter.html": `<div class="counter"><b class="n">{n}</b><button type="button" class="up" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></div>`,
    "src/app/index.html": `<!-- import Counter from "@/components/Counter.html" --><main><x-counter></x-counter></main>`,
  });
  await click(".up");
  expect(text(".n")).toBe("1");
  $(".n").remove();
  await click(".up");
  expect(text(".n")).toBe("2");
  const up = $(".up");
  await click(".up");
  expect([text(".n"), $(".up")]).toEqual(["3", up]);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("mounts a body with a loop again when a row was taken away", async () => {
  app.mount({
    "src/app/index.html": `<main><ul class="l"><template pp-for="item in items"><li key="{item}">{item}{n}</li></template></ul>
      <button id="inc" onclick="setN(n + 1)">+</button>
      <script>const items = ["a", "b"]; const [n, setN] = pp.state(0);</script></main>`,
  });
  $$(".l li")[0].remove();
  await click("#inc");
  expect($$(".l li").map((li) => li.textContent)).toEqual(["a1", "b1"]);
  await click("#inc");
  expect($$(".l li").map((li) => li.textContent)).toEqual(["a2", "b2"]);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("mounts the components in it afresh", async () => {
  app.mount({
    "src/components/Tally.html": `<span class="tally" onclick="setT(t + 1)">{t}<script>const [t, setT] = pp.state(0);</script></span>`,
    "src/app/index.html": `<!-- import Tally from "@/components/Tally.html" -->
      <main><p class="n">{n}</p><x-tally></x-tally><button id="inc" onclick="setN(n + 1)">+</button>
      <script>const [n, setN] = pp.state(0);</script></main>`,
  });
  await click(".tally");
  expect(text(".tally")).toBe("1");
  $(".n").remove();
  await click("#inc");
  expect([text(".n"), text(".tally")]).toEqual(["1", "0"]);
  await click(".tally");
  expect(text(".tally")).toBe("1");
  expect($$(".tally")).toHaveLength(1);
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});

it("leaves a node another script put beside the nodes a loop body holds", async () => {
  app.mount({
    "src/app/index.html": `<main><ul class="l"><template pp-for="item in items"><li key="{item}">{item}{n}</li></template></ul>
      <button id="inc" onclick="setN(n + 1)">+</button>
      <script>const items = ["a"]; const [n, setN] = pp.state(0);</script></main>`,
  });
  const li = $(".l li");
  $(".l").append(document.createElement("hr"));
  await click("#inc");
  expect([$(".l li"), text(".l li"), !!$(".l hr")]).toEqual([li, "a1", true]);
  $(".l hr").remove();
  expect(app.stringRendered).toEqual([]);
  expect(app.console).toEqual([]);
});
