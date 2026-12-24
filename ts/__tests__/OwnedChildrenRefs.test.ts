import { afterEach, describe, expect, it } from "vitest";

import { click, createAppHarness, text } from "./fixtures/app-harness.js";

// `<Panel><input ref={inputRef} /></Panel>`: a ref on an element in the
// children passed to a component is the parent's ref. The component hosting
// those children is the one that binds it, so it has to look the name up in
// the parent's scope, and a loop that compiles the children into its rows has
// to compile the ref with them.

const app = createAppHarness();

afterEach(() => app.teardown());

const expectQuietConsole = () => expect(app.console).toEqual([]);

/** A host with state of its own, so it can re-render without its parent. */
const PANEL = `<section class="panel"><button type="button" class="pinc" onclick="setN(n + 1)">{n}</button>
  <div class="body"><slot /></div><script>const [n, setN] = pp.state(0);</script></section>`;

const page = (markup: string, script = "") => `<!-- import Panel from "@/components/Panel.html" -->
  <main><output id="out">{shown}</output>
  <button id="read" onclick="setShown(read())">r</button>
  <button id="tick" onclick="setTick(tick + 1)">{tick}</button>
  <button id="drop" onclick="setItems(items.filter((i) => i !== 'b'))">d</button>
  ${markup}
  <script>
    const kidRef = pp.ref(null);
    const els = pp.ref({}).current;
    const [items, setItems] = pp.state(['a', 'b', 'c']);
    const [tick, setTick] = pp.state(0);
    const [shown, setShown] = pp.state('-');
    const describeEl = (el) => (el ? el.textContent : 'null');
    function read() { return describeEl(kidRef.current) + '|' + ['a', 'b', 'c'].map((k) => describeEl(els[k])).join(','); }
    ${script}
  </script></main>`;

const mount = (markup: string, extra: Record<string, string> = {}) =>
  app.mount({ "src/components/Panel.html": PANEL, "src/app/index.html": page(markup), ...extra });

const read = async () => {
  await click("#read");
  return text("#out").split("|");
};

describe("a parent's ref in the children of a component", () => {
  for (const [form, attr] of [["by name", `pp-ref="kidRef"`], ["as an expression", `pp-ref="{kidRef}"`]]) {
    it(`binds a ref written ${form}`, async () => {
      mount(`<x-panel><em class="kid" ${attr}>z</em></x-panel>`);
      expect((await read())[0]).toBe("z");
      expectQuietConsole();
    });

    it(`keeps a ref written ${form} through renders of the host and of the parent`, async () => {
      mount(`<x-panel><em class="kid" ${attr}>z{tick}</em></x-panel>`);
      await click(".pinc");
      expect((await read())[0]).toBe("z0");
      await click("#tick");
      await click(".pinc");
      expect((await read())[0]).toBe("z1");
      expectQuietConsole();
    });

    it(`binds a ref written ${form} in a loop's rows, the last row winning`, async () => {
      // As for a ref on a plain loop row: one ref object, set by each row in turn.
      mount(`<div><template pp-for="item in items">
        <x-panel key="{item}"><em class="kid" ${attr}>{item}</em></x-panel>
      </template></div>`);
      expect((await read())[0]).toBe("c");
      await click("#tick");
      await click(".pinc", 0);
      expect((await read())[0]).toBe("c");
      expectQuietConsole();
    });
  }

  it("binds a ref through a wrapper that passes the children on", async () => {
    mount(`<x-tile><em class="kid" pp-ref="kidRef">z</em></x-tile>`, {
      "src/components/Tile.html": `<!-- import Panel from "./Panel.html" -->
        <div class="tile"><x-panel><slot /></x-panel><script>const [c] = pp.state(0);</script></div>`,
      "src/app/index.html": page(`<x-tile><em class="kid" pp-ref="kidRef">z</em></x-tile>`).replace(
        `<!-- import Panel from "@/components/Panel.html" -->`,
        `<!-- import Tile from "@/components/Tile.html" -->`,
      ),
    });
    expect((await read())[0]).toBe("z");
    expectQuietConsole();
  });

  it("calls a callback ref per row with the row's own item", async () => {
    // items.map(i => <Panel key={i}><em ref={el => { els[i] = el }} /></Panel>)
    mount(`<div><template pp-for="item in items">
      <x-panel key="{item}"><em class="kid" pp-ref="{(el) => { els[item] = el; }}">{item}!</em></x-panel>
    </template></div>`);
    expect((await read())[1]).toBe("a!,b!,c!");
    await click("#tick");
    await click(".pinc", 1);
    expect((await read())[1]).toBe("a!,b!,c!");
    await click("#drop");
    expect((await read())[1]).toBe("a!,null,c!");
    expectQuietConsole();
  });

  it("still warns about a name neither the parent nor anyone else defines", async () => {
    mount(`<x-panel><em class="kid" pp-ref="nopeRef">z</em></x-panel>`);
    expect(app.console.some((line) => line.includes(`Could not resolve pp-ref="nopeRef"`))).toBe(true);
  });

  it("leaves a component's own ref to the component", async () => {
    mount(`<x-own></x-own>`, {
      "src/components/Own.html": `<div class="own"><em pp-ref="mine">m</em><button type="button" class="oread" onclick="setSeen(mine.current.textContent)">{seen}</button>
        <script>const mine = pp.ref(null); const [seen, setSeen] = pp.state('-');</script></div>`,
      "src/app/index.html": page(`<x-own></x-own>`).replace(
        `<!-- import Panel from "@/components/Panel.html" -->`,
        `<!-- import Own from "@/components/Own.html" -->`,
      ),
    });
    await click(".oread");
    expect(text(".oread")).toBe("m");
    expect((await read())[0]).toBe("null");
    expectQuietConsole();
  });

  it("leaves a ref on a component's own root to that component inside another's children", async () => {
    // <Panel><Rooted /></Panel> where Rooted's root is `<div pp-ref="rootRef">`.
    mount(`<x-panel><x-rooted></x-rooted></x-panel>`, {
      "src/components/Rooted.html": `<div class="rooted" pp-ref="rootRef"><button type="button" class="rread" onclick="setSeen(rootRef.current ? rootRef.current.className : 'null')">{seen}</button>
        <script>const rootRef = pp.ref(null); const [seen, setSeen] = pp.state('-');</script></div>`,
      "src/app/index.html": page(`<x-panel><x-rooted></x-rooted></x-panel>`).replace(
        `<!-- import Panel from "@/components/Panel.html" -->`,
        `<!-- import Panel from "@/components/Panel.html" --><!-- import Rooted from "@/components/Rooted.html" -->`,
      ),
    });
    await click(".rread");
    expect(text(".rread")).toBe("rooted");
    await click(".pinc");
    await click(".rread");
    expect(text(".rread")).toBe("rooted");
    expectQuietConsole();
  });
});
