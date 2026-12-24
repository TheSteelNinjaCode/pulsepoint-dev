import { afterEach, describe, expect, it } from "vitest";

import { boundaryIdOf } from "../ComponentBoundary.js";
import { $$, click, createAppHarness, settle, texts } from "./fixtures/app-harness.js";

// A component inside each row of a list of components: every row's inner
// component is written at the same site, and every row is asked on each
// render of the list whether children someone else wrote sit below it. That
// answer is remembered between rows (Component's holder ancestors); these
// hold what the remembering must not change.

const app = createAppHarness();

afterEach(() => app.teardown());

const FILES = {
  "src/components/Panel.html": `<section class="panel"><h3>{pp.props.title}</h3><div class="body"><slot /></div></section>`,
  "src/components/Tile.html": `<!-- import Panel from "./Panel.html" -->
    <div class="tile"><button type="button" class="tinc" onclick="setClicks(clicks + 1)">{clicks}</button>
    <x-panel title="{pp.props.title}"><slot /></x-panel>
    <script>const [clicks, setClicks] = pp.state(0);</script></div>`,
  "src/app/index.html": `<!-- import Tile from "@/components/Tile.html" -->
    <main><button id="inc" onclick="setCount(count + 1)">{count}</button>
    <button id="noop" onclick="setOther(other + 1)">{other}</button>
    <button id="drop" onclick="setItems(items.filter((item) => item !== 'k2'))">d</button>
    <button id="add" onclick="setItems([...items, 'n' + items.length])">a</button>
    <div><template pp-for="item in items">
      <x-tile key="{item}" title="{item}"><em class="kid">{item}:{count}</em></x-tile>
    </template></div>
    <script>
      const [items, setItems] = pp.state(Array.from({ length: 6 }, (_, i) => 'k' + i));
      const [count, setCount] = pp.state(0);
      const [other, setOther] = pp.state(0);
    </script></main>`,
};

const panelIds = () => $$("x-panel").map(boundaryIdOf);

describe("a component inside each row of a list of components", () => {
  it("gives every row's inner component an id of its own, through removals and additions", async () => {
    app.mount(FILES);
    await settle();
    expect(new Set(panelIds()).size).toBe(6);

    await click("#drop");
    await click("#add");
    await click("#add");
    const ids = panelIds();
    expect(ids).toHaveLength(7);
    expect(new Set(ids).size).toBe(7);
    expect(texts(".panel h3")).toEqual(["k0", "k1", "k3", "k4", "k5", "n5", "n6"]);

    // Each inner component still answers to its own row.
    await click(".tinc", 5);
    expect(texts(".tinc")).toEqual(["0", "0", "0", "0", "0", "1", "0"]);
    expect(app.console).toEqual([]);
  });

  it("keeps passed-on children current after renders that left the rows alone", async () => {
    app.mount(FILES);
    await settle();

    await click("#noop");
    await click("#noop");
    await click("#inc");
    expect(texts(".kid")).toEqual(["k0:1", "k1:1", "k2:1", "k3:1", "k4:1", "k5:1"]);

    // A row mounted after the others were found unchanged is reached too.
    await click("#noop");
    await click("#add");
    await click("#noop");
    await click("#inc");
    expect(texts(".kid")).toEqual(["k0:2", "k1:2", "k2:2", "k3:2", "k4:2", "k5:2", "n6:2"]);
    expect(app.console).toEqual([]);
  });
});
