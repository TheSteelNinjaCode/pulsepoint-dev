import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness } from "./fixtures/app-harness.js";

// Shapes the second five-application field test found broken, written as
// an app writes them.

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

const errors = () => app.console.filter((line) => line.startsWith("error: "));

describe("field test, round 2", () => {
  afterEach(() => app.teardown());

  it("mounts a pp-for inside <svg> in a block that also writes owned children", async () => {
    // ATLAS-07, FIELDKIT-02, LEDGER-10: an SVG-namespace <template> has no
    // `.content`; its rows are live children of the <svg>.
    app.mount({
      "src/components/Layer.html": `<div class="layer"><slot /><script></script></div>`,
      "src/app/index.html": `<!-- import Layer from "@/components/Layer.html" -->
        <section><button id="tick" onclick="setTick(tick + 1)">tick {tick}</button><x-layer><b class="owned">owned {tick}</b></x-layer><svg viewBox="0 0 400 120"><g><template pp-for="b in bars"><rect key="{b.id}" x="{b.x}" y="0" width="18" height="{b.h}"></rect></template></g></svg><script>const [tick, setTick] = pp.state(0); const bars = [1, 2, 3].map((id) => ({ id, x: id * 30, h: 10 + id * tick }));</script></section>`,
    });
    await flush();

    const heights = () =>
      Array.from(document.querySelectorAll("svg rect")).map((r) => r.getAttribute("height"));
    expect(heights()).toEqual(["10", "10", "10"]);
    expect(texts(".owned")).toEqual(["owned 0"]);

    (document.getElementById("tick") as HTMLButtonElement).click();
    await flush();
    expect(heights()).toEqual(["11", "12", "13"]);
    expect(texts(".owned")).toEqual(["owned 1"]);
    expect(document.querySelector("svg rect")?.namespaceURI).toBe(
      "http://www.w3.org/2000/svg",
    );
    expect(errors()).toEqual([]);
  });

  it("keeps owned children whose rendered text holds a brace when their writer re-renders", async () => {
    // CLINIC-03: adding a row to a loop whose rows hold a component with
    // children makes the writer render again from scratch. A `{` in other
    // rendered children (data, or a callback prop on a component inside
    // them) then made it take the receiver's live body for uncompiled
    // markup and put the children's inert source back, blanking it for good.
    app.mount({
      "src/app/layout.html": `<div><slot /></div>`,
      "src/components/Card.html": `<section class="card"><h2>{pp.props.title}</h2><slot /></section>`,
      "src/components/Row.html": `<div class="row"><p>row</p><slot /></div>`,
      "src/components/Probe.html": `<span class="probe"><i class="j-i">{shown}</i><script>const shown = "v:" + pp.props.value;</script></span>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <!-- import Row from "@/components/Row.html" -->
        <!-- import Probe from "@/components/Probe.html" -->
        <main><button id="add" onclick="add()">add</button><div class="a"><x-card title="A"><template pp-for="r in rows"><div key="{r.id}"><x-row><b class="a-b">{r.label}</b></x-row></div></template><p class="a-count">count {rows.length}</p></x-card></div><div class="k"><x-card title="K"><em class="k-em">{"{" + label}</em></x-card></div><div class="j"><x-card title="J"><x-probe value="{label}" on-change="{setLabel}"></x-probe><em class="j-em">{label}</em></x-card></div><script>const [rows, setRows] = pp.state([]); const [label, setLabel] = pp.state("x"); function add() { setRows((list) => [...list, { id: list.length + 1, label: "row " + (list.length + 1) }]); setLabel((value) => value + "x"); }</script></main>`,
    });
    await flush();

    expect(texts(".k-em")).toEqual(["{x"]);
    expect(texts(".j-em")).toEqual(["x"]);
    expect(texts(".j-i")).toEqual(["v:x"]);

    for (const [n, expected] of [[1, "xx"], [2, "xxx"]] as const) {
      (document.getElementById("add") as HTMLButtonElement).click();
      await flush();
      expect(texts(".k-em")).toEqual(["{" + expected]);
      expect(texts(".j-em")).toEqual([expected]);
      expect(texts(".j-i")).toEqual(["v:" + expected]);
      expect(texts(".a-count")).toEqual(["count " + n]);
      expect(texts(".a-b")).toEqual(["row 1", "row 2"].slice(0, n));
    }
    expect(errors()).toEqual([]);
  });

});
