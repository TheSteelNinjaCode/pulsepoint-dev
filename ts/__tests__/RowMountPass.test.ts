import { afterEach, describe, expect, it, vi } from "vitest";

import { ChildComponents } from "../ChildComponents.js";
import { $, $$, createAppHarness, settle, texts } from "./fixtures/app-harness.js";

// A render in which rows came and went, and nothing else in the body needs
// the nested pass, mounts the components in the new rows and retires those
// of removed ones without walking the rows that stayed. Whatever else the
// body holds (a provider in a row, a component reading the page's scope
// outside the loop) still gets the full pass.

const app = createAppHarness();

afterEach(() => {
  delete (globalThis as any).__set;
  delete (globalThis as any).__log;
  delete (globalThis as any).RowCtx;
  app.teardown();
});

const ITEM = `<li class="item"><span class="label">{pp.props.label}</span><b class="n">{n}</b><button type="button" class="inc" onclick="setN(n + 1)">+</button>
  <script>
    const [n, setN] = pp.state(0);
    pp.effect(() => {
      globalThis.__log.push("mount " + pp.props.label);
      return () => globalThis.__log.push("unmount " + pp.props.label);
    }, []);
  </script></li>`;

const set = async (next: unknown) => {
  (globalThis as any).__set(next);
  await settle();
};

describe("a render that only made or removed rows", () => {
  it("mounts the new rows' components and retires the removed ones, keeping the rest", async () => {
    (globalThis as any).__log = [];
    app.mount({
      "src/components/Item.html": ITEM,
      "src/app/index.html": `<!-- import Item from "@/components/Item.html" --><main>
        <ul><template pp-for="row in rows"><x-item key="{row}" label="{'r' + row}"></x-item></template></ul>
        <script>const [rows, setRows] = pp.state([1, 2, 3]); globalThis.__set = setRows;</script></main>`,
    });
    await settle();
    $$(".inc")[1].click();
    await settle();
    (globalThis as any).__log.length = 0;
    const kept = $$(".item")[1];

    const sync = vi.spyOn(ChildComponents.prototype, "sync");
    await set([0, 2, 3, 4]);

    expect(texts(".label")).toEqual(["r0", "r2", "r3", "r4"]);
    expect($$(".item")[1]).toBe(kept);
    expect(texts(".n")).toEqual(["0", "1", "0", "0"]);
    expect((globalThis as any).__log.sort()).toEqual(["mount r0", "mount r4", "unmount r1"]);
    // The rows that stayed were not walked again.
    expect(sync).not.toHaveBeenCalled();

    // The new rows are live components.
    $$(".inc")[3].click();
    await settle();
    expect(texts(".n")).toEqual(["0", "1", "0", "1"]);
    expect(app.console).toEqual([]);
  });

  it("mounts the components a loop inside a kept row adds", async () => {
    (globalThis as any).__log = [];
    app.mount({
      "src/components/Item.html": ITEM,
      "src/app/index.html": `<!-- import Item from "@/components/Item.html" --><main>
        <template pp-for="group in groups"><ul key="{group.id}" class="group"><template pp-for="row in group.rows"><x-item key="{row}" label="{group.id + '.' + row}"></x-item></template></ul></template>
        <script>const [groups, setGroups] = pp.state([{ id: "a", rows: [1] }, { id: "b", rows: [1, 2] }]); globalThis.__set = setGroups;</script></main>`,
    });
    await settle();
    await set([{ id: "a", rows: [1, 2] }, { id: "b", rows: [2] }, { id: "c", rows: [1] }]);

    expect(texts(".label")).toEqual(["a.1", "a.2", "b.2", "c.1"]);
    for (const button of $$(".inc")) button.click();
    await settle();
    expect(texts(".n")).toEqual(["1", "1", "1", "1"]);
    expect((globalThis as any).__log).toContain("unmount b.1");
    expect(app.console).toEqual([]);
  });

  it("gives a new row that stands in a provider its context", async () => {
    app.mount({
      "src/components/Shade.html": `<i class="shade">{shade}<script>const shade = pp.context(globalThis.RowCtx);</script></i>`,
      "src/app/index.html": `<!-- import Shade from "@/components/Shade.html" --><main>
        <div><template pp-for="row in rows"><globalThis.RowCtx.Provider key="{row}" value="{'c' + row}"><x-shade></x-shade></globalThis.RowCtx.Provider></template></div>
        <script>globalThis.RowCtx ??= pp.createContext("none"); const [rows, setRows] = pp.state([1, 2]); globalThis.__set = setRows;</script></main>`,
    });
    await settle();
    await set([1, 2, 3]);
    expect(texts(".shade")).toEqual(["c1", "c2", "c3"]);
    expect(app.console).toEqual([]);
  });

  it("still refreshes a component outside the loop that reads the page's scope", async () => {
    app.mount({
      "src/components/Count.html": `<output class="count">{pp.props.of}</output>`,
      "src/components/Item.html": `<li class="item">{pp.props.label}</li>`,
      "src/app/index.html": `<!-- import Count from "@/components/Count.html" --><!-- import Item from "@/components/Item.html" --><main>
        <x-count of="{rows.length}"></x-count>
        <ul><template pp-for="row in rows"><x-item key="{row}" label="{'r' + row}"></x-item></template></ul>
        <script>const [rows, setRows] = pp.state([1, 2]); globalThis.__set = setRows;</script></main>`,
    });
    await settle();
    await set([1, 2, 3]);
    expect($(".count")!.textContent).toBe("3");
    expect(texts(".item")).toEqual(["r1", "r2", "r3"]);
    await set([3]);
    expect($(".count")!.textContent).toBe("1");
    expect(texts(".item")).toEqual(["r3"]);
    expect(app.console).toEqual([]);
  });
});
