import { afterEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness, settle, texts } from "./fixtures/app-harness.js";

// A body is as large as its author writes it: forty bindings, a row of
// thirty-five, a template past 8,192 characters. Each renders as nodes, and
// a render writes the value that changed where it stands.

const app = createAppHarness();
afterEach(() => app.teardown());

const range = (count: number) => Array.from({ length: count }, (_, index) => index);

describe("a large body", () => {
  it("writes forty bindings, each where it stands", async () => {
    const cells = range(40).map((i) => `<i class="v" data-i="{vals[${i}]}">{vals[${i}]}</i>`).join("");
    app.mount({
      "src/components/Big.html": `<div class="big">${cells}<button id="bump" onclick="setVals(vals.map((v, i) => (i === 35 || i === 5 ? v + 100 : v)))">bump</button><script>const [vals, setVals] = pp.state(${JSON.stringify(range(40))});</script></div>`,
      "src/app/index.html": `<!-- import Big from "@/components/Big.html" --><main><x-big></x-big></main>`,
    });
    await settle();
    const before = texts(".v");
    expect(before).toEqual(range(40).map(String));
    await click("#bump");
    expect(texts(".v")).toEqual(range(40).map((i) => String(i === 35 || i === 5 ? i + 100 : i)));
    expect((document.querySelectorAll(".v")[35] as HTMLElement).dataset.i).toBe("135");
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });

  it("writes a loop row of thirty-five bindings", async () => {
    const cells = range(35).map((i) => `<b>{row.n + ${i}}</b>`).join("");
    app.mount({
      "src/app/index.html": `<main><ul id="l"><template pp-for="row in rows"><li key="{row.id}">${cells}</li></template></ul>
        <button id="inc" onclick="setRows(rows.map((r) => (r.id === 2 ? { ...r, n: r.n + 1 } : r)))">inc</button>
        <script>const [rows, setRows] = pp.state([{ id: 1, n: 0 }, { id: 2, n: 10 }]);</script></main>`,
    });
    await settle();
    const rows = Array.from($("#l").children);
    await click("#inc");
    expect(Array.from(rows[1].children).map((b) => b.textContent)).toEqual(range(35).map((i) => String(11 + i)));
    expect(Array.from(rows[0].children).map((b) => b.textContent)).toEqual(range(35).map(String));
    expect(Array.from($("#l").children)).toEqual(rows);
    expect(app.stringRendered).toEqual([]);
  });

  it("renders a body past 8,192 characters as nodes", async () => {
    const filler = range(300).map((i) => `<span class="f">static filler ${i}</span>`).join("");
    app.mount({
      "src/components/Long.html": `<div class="long">${filler}<p id="n">{n}</p><button id="inc" onclick="setN(n + 1)">inc</button><script>const [n, setN] = pp.state(1);</script></div>`,
      "src/app/index.html": `<!-- import Long from "@/components/Long.html" --><main><x-long></x-long></main>`,
    });
    await settle();
    expect($(".long").innerHTML.length).toBeGreaterThan(8192);
    await click("#inc");
    expect($("#n").textContent).toBe("2");
    expect(app.stringRendered).toEqual([]);
  });
});
