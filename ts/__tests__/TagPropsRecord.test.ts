import { afterEach, describe, expect, it } from "vitest";

import { $$, click, createAppHarness, settle } from "./fixtures/app-harness.js";

// What a tag writes reaches its component as one record its writer's scope
// builds, as `createElement(Kid, { label, n, ...rest })` does in React. No
// prop is an attribute of its own on the way, so no text a prop holds can be
// read as markup, as a binding or as a name of the loop around the tag.

const app = createAppHarness();

const KID = `<p class="kid">{pp.props.label}|{pp.props.note}|{pp.props.mix}|{typeof pp.props.n}|{pp.props.json}|{String(pp.props.disabled)}|{pp.props.lit}</p>`;

describe("the record of props a tag hands its component", () => {
  afterEach(() => app.teardown());

  it("keeps text as text and values as values, in a loop and out of one", async () => {
    app.mount({
      "src/components/Kid.html": KID,
      "src/app/index.html": `<!-- import Kid from "@/components/Kid.html" -->
        <main><button id="go" onclick="setK(k + 1)">g</button>
        <template pp-for="item in items"><x-kid key="{item.n}" label="item" note="it's &quot;q&quot; &amp; &lt;b&gt; \\ end" mix="a {item.n} b {k}" n="{item.n}" json='{"a":1}' disabled lit="&#123;item&#125;"></x-kid></template>
        <x-kid label="items" note="it's &quot;q&quot; &amp; &lt;b&gt; \\ end" mix="a {k} b" n="5" json='{"a":1}' disabled="" lit="&#123;k&#125; {k}"></x-kid>
        <script>const [k, setK] = pp.state(0); const items = [{ n: 1 }, { n: 2 }];</script></main>`,
    });
    await settle();
    await click("#go");

    expect($$(".kid").map((el) => el.textContent)).toEqual([
      `item|it's "q" & <b> \\ end|a 1 b 1|number|{"a":1}|true|{item}`,
      `item|it's "q" & <b> \\ end|a 2 b 1|number|{"a":1}|true|{item}`,
      `items|it's "q" & <b> \\ end|a 1 b|string|{"a":1}|true|{k} 1`,
    ]);
    expect(app.console).toEqual([]);
  });

  it("re-renders a row's component only when one of its props changed", async () => {
    app.mount({
      "src/components/Row.html": `<li class="row"><b>{pp.props.name}</b><i class="renders">{renders.current}</i>
        <button class="pick" onclick="pp.props.onPick(pp.props.name)">p</button>
        <script>const renders = pp.ref(0); renders.current++;</script></li>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><output id="picked">{picked}</output>
        <button id="tick" onclick="setTick(tick + 1)">t</button>
        <button id="rename" onclick="setRows(rows.map((row) => row.id === 2 ? { ...row, name: 'Bea' } : row))">r</button>
        <ul><template pp-for="row in rows"><x-row key="{row.id}" name="{row.name}" on-pick="{(name) => setPicked(name + tick)}"></x-row></template></ul>
        <script>
          const [tick, setTick] = pp.state(0);
          const [picked, setPicked] = pp.state("");
          const [rows, setRows] = pp.state([{ id: 1, name: "Ada" }, { id: 2, name: "Bob" }]);
        </script></main>`,
    });
    await settle();
    const renders = () => $$(".renders").map((el) => el.textContent);
    expect(renders()).toEqual(["1", "1"]);

    // The parent rendered and wrote a new callback for every row: no prop of
    // a row changed, and the callback each row holds calls the newest one.
    await click("#tick");
    expect(renders()).toEqual(["1", "1"]);
    ($$(".pick")[0] as HTMLElement).click();
    await settle();
    expect($$("#picked")[0].textContent).toBe("Ada1");

    const before = renders();
    await click("#rename");
    expect($$(".row b").map((el) => el.textContent)).toEqual(["Ada", "Bea"]);
    expect(renders()[0]).toBe(before[0]);
    expect(Number(renders()[1])).toBe(Number(before[1]) + 1);
    expect(app.console).toEqual([]);
  });
});
