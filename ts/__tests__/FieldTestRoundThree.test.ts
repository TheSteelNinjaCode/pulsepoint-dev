import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness } from "./fixtures/app-harness.js";

// Shapes the third five-application field test found broken, written as an
// app writes them, under a root layout. A brace meant as text is written
// `&#123;`, as the server writes a value it interpolates.

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 40));
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

const texts = (selector: string) =>
  Array.from(document.querySelectorAll(selector)).map((el) =>
    el.textContent?.trim(),
  );

const app = createAppHarness();

const LAYOUT = { "src/app/layout.html": `<div><slot /></div>` };

describe("field test, round 3", () => {
  afterEach(() => app.teardown());

  it("keeps escaped braces as text in owned children of a component in a loop row", async () => {
    // COURIER-01, ATELIER-01, CAMPUS-04, BEACON-03: text in a component's
    // children inside a `pp-for` row was compiled again by the receiving
    // component, so `{origin}` read `window.origin` and `{zzz}` threw.
    const text =
      "Gate &#123;origin&#125; / &#123;name&#125; · a@&#123;stop&#125; · c@&#123;zzz&#125; · $&#123;x&#125; · t{tick}";
    app.mount({
      ...LAYOUT,
      "src/components/Card.html": `<figure><pre class="{pp.props.kind}"><slot /></pre></figure>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><button id="tick" onclick="setTick(tick + 1)">tick</button><ul><template pp-for="row in rows"><li key="{row.id}" class="plain">${text}</li></template></ul><template pp-for="row in rows"><x-card key="{row.id}" kind="card">${text}</x-card></template><x-card kind="static">${text}</x-card><script>const [tick, setTick] = pp.state(0); const rows = [{ id: 1 }, { id: 2 }];</script></main>`,
    });
    await flush();

    const expected = (t: number) =>
      `Gate {origin} / {name} · a@{stop} · c@{zzz} · \${x} · t${t}`;
    expect(texts(".plain")).toEqual([expected(0), expected(0)]);
    expect(texts(".static")).toEqual([expected(0)]);
    expect(texts(".card")).toEqual([expected(0), expected(0)]);

    for (const t of [1, 2]) {
      (document.getElementById("tick") as HTMLButtonElement).click();
      await flush();
      expect(texts(".plain")).toEqual([expected(t), expected(t)]);
      expect(texts(".card")).toEqual([expected(t), expected(t)]);
    }
    expect(app.console).toEqual([]);
  });

  it("gives a component used as an SVG loop row its row's props", async () => {
    // ATELIER-06, REEL-03, CAMPUS-03, BEACON-01, COURIER-12: a component
    // rooted in `<g>` as a `pp-for` row inside `<svg>` was bootstrapped
    // with its `{row}` props evaluated in the page's scope, not the row's.
    app.mount({
      ...LAYOUT,
      "src/components/Bar.html": `<g><rect class="bar" x="{pp.props.index * 20}" height="{pp.props.row.h + local}"></rect><text class="label">{pp.props.row.label}</text><script>const [local] = pp.state(1);</script></g>`,
      "src/components/Item.html": `<li><span class="item">{pp.props.row.label}</span><script></script></li>`,
      "src/app/index.html": `<!-- import Bar from "@/components/Bar.html" -->
        <!-- import Item from "@/components/Item.html" -->
        <main><button id="tick" onclick="setTick(tick + 1)">tick</button><svg viewBox="0 0 300 100"><template pp-for="(row, index) in rows"><x-bar key="{row.id}" row="{row}" index="{index}"></x-bar></template></svg><ul><template pp-for="row in rows"><x-item key="{row.id}" row="{row}"></x-item></template></ul><script>const [tick, setTick] = pp.state(0); const rows = [1, 2, 3].map((id) => ({ id, h: id * 10 + tick, label: "r" + id + "t" + tick }));</script></main>`,
    });
    await flush();

    const heights = () =>
      Array.from(document.querySelectorAll("svg rect.bar")).map((r) =>
        r.getAttribute("height"),
      );
    const xs = () =>
      Array.from(document.querySelectorAll("svg rect.bar")).map((r) =>
        r.getAttribute("x"),
      );
    for (const t of [0, 1, 2]) {
      if (t > 0) {
        (document.getElementById("tick") as HTMLButtonElement).click();
        await flush();
      }
      expect(heights()).toEqual([1, 2, 3].map((id) => String(id * 10 + t + 1)));
      expect(xs()).toEqual(["0", "20", "40"]);
      expect(texts("svg text.label")).toEqual(["r1t" + t, "r2t" + t, "r3t" + t]);
      expect(texts(".item")).toEqual(["r1t" + t, "r2t" + t, "r3t" + t]);
    }
    // The row's root is the component's own <g>, in the SVG namespace.
    const g = document.querySelector("svg > g");
    expect(g?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(g?.getAttribute("row")).not.toBe("{row}");
    expect(app.console).toEqual([]);
  });
});
