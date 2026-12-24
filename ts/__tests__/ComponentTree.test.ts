import { afterEach, describe, expect, it } from "vitest";

import { componentOf } from "../Component.js";
import { $, $$, click, createAppHarness, settle } from "./fixtures/app-harness.js";

// A component holds the one above it and those right below it, by
// reference: the tree its teardown, error boundaries and context refreshes
// walk is the components themselves, not ids.

const app = createAppHarness();

declare global {
  // eslint-disable-next-line no-var
  var gone: string[];
}

afterEach(() => app.teardown());

const files = {
  "src/components/Leaf.html": `<span class="leaf">{pp.props.name}<script>
    pp.effect(() => () => { gone.push("leaf " + pp.props.name); }, []);
  </script></span>`,
  "src/components/Panel.html": `<!-- import Leaf from "@/components/Leaf.html" -->
    <section class="panel">
    <template pp-for="name in pp.props.names"><x-leaf key="{name}" name="{name}"></x-leaf></template>
    <script>pp.effect(() => () => { gone.push("panel"); }, []);</script></section>`,
  "src/app/index.html": `<!-- import Panel from "@/components/Panel.html" -->
    <main><button id="drop" onclick="setNames(['a'])">drop</button>
    <button id="hide" onclick="setShown(false)">hide</button>
    <template pp-for="on in shown ? [1] : []"><x-panel key="{on}" names="{names}"></x-panel></template>
    <script>const [names, setNames] = pp.state(["a", "b"]);
      const [shown, setShown] = pp.state(true);</script></main>`,
};

describe("the component tree", () => {
  it("holds parent and children by reference, and tears down deepest first", async () => {
    globalThis.gone = [];
    app.mount(files);
    await settle();

    const page = componentOf($("pulse-route-0"))!;
    const panel = componentOf($("x-panel"))!;
    const leaves = $$("x-leaf").map((el) => componentOf(el)!);
    expect(panel.parent).toBe(page);
    expect([...page.children]).toEqual([panel]);
    expect(leaves.map((leaf) => leaf.parent)).toEqual([panel, panel]);
    expect([...panel.children]).toEqual(leaves);

    await click("#drop");
    expect([...panel.children]).toEqual([leaves[0]]);
    expect(leaves[1].destroyed).toBe(true);
    expect(globalThis.gone).toEqual(["leaf b"]);

    await click("#hide");
    expect(globalThis.gone).toEqual(["leaf b", "leaf a", "panel"]);
    expect(page.children.size).toBe(0);
    expect(panel.parent).toBe(null);
  });

  it("holds each place in the context tree by reference, a provider's among them", async () => {
    app.mount({
      "src/components/Shade.html": `<b class="shade"><script>const shade = pp.context(pp.props.token);</script>{shade}</b>`,
      "src/components/Row.html": `<!-- import Shade from "@/components/Shade.html" -->
        <div class="row"><script>const Theme = pp.props.token;</script>
        <theme.provider value="{pp.props.row + '-theme'}"><x-shade token="{Theme}"></x-shade></theme.provider></div>`,
      "src/app/index.html": `<!-- import Shade from "@/components/Shade.html" -->
        <!-- import Row from "@/components/Row.html" -->
        <main><button id="drop-row" onclick="setRows([])">drop</button>
        <button id="lighten" onclick="setOuter('light')">lighten</button>
        <script>const Theme = pp.createContext("none");
          const [outer, setOuter] = pp.state("dark");
          const [rows, setRows] = pp.state(["a"]);</script>
        <theme.provider value="{outer}">
          <x-shade token="{Theme}"></x-shade>
          <template pp-for="row in rows"><x-row key="{row}" row="{row}" token="{Theme}"></x-row></template>
        </theme.provider></main>`,
    });
    await settle();

    const page = componentOf($("pulse-route-0"))!;
    const [outside, inRow] = $$("x-shade").map((el) => componentOf(el)!);
    const row = componentOf($("x-row"))!;
    expect($$(".shade").map((el) => el.textContent)).toEqual(["dark", "a-theme"]);
    // Each reads the provider right above it; the providers hang from the
    // component that writes them.
    const outerProvider = outside.contextNode.parent!;
    expect(outerProvider.consumer).toBe(null);
    expect(outerProvider.parent).toBe(page.contextNode);
    expect(row.contextNode.parent).toBe(outerProvider);
    expect(inRow.contextNode.parent!.parent).toBe(row.contextNode);

    await click("#drop-row");
    expect(inRow.destroyed).toBe(true);
    expect(inRow.contextNode.consumed).toBe(null);

    await click("#lighten");
    expect($$(".shade").map((el) => el.textContent)).toEqual(["light"]);
  });
});
