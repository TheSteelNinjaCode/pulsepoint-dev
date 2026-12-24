import { afterEach, describe, expect, it } from "vitest";

import { click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// A body is planned from the tree it is, element by element: what it
// refuses is markup a plan cannot write, never text that only reads like it.

const app = createAppHarness();

afterEach(() => app.teardown());

describe("a body planned from its tree", () => {
  it("renders an attribute whose text reads like a directive", async () => {
    app.mount({
      "src/components/Hint.html": `<p class="hint" title="set pp-ref on a field">{pp.props.label}</p>`,
      "src/app/index.html": `<!-- import Hint from "@/components/Hint.html" -->
        <main><x-hint label="Name"></x-hint></main>`,
    });
    await settle();

    expect(text(".hint")).toBe("Name");
    expect(app.console).toEqual([]);
  });

  it("renders the bindings after an inert template, and keeps the template as written", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <template id="row-sample"><li class="sample">sample</li></template>
        <button id="add" onclick="setCount(count + 1)">add</button>
        <output id="count">{count}</output>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();

    expect(text("#count")).toBe("0");
    await click("#add");
    expect(text("#count")).toBe("1");
    const sample = document.querySelector<HTMLTemplateElement>("#row-sample")!;
    expect(sample.content.querySelector(".sample")!.textContent).toBe("sample");
    expect(app.console).toEqual([]);
  });

  it("still refuses an inert template with a binding in it", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <template id="row-sample"><li>{label}</li></template>
        <output id="label">{label}</output>
        <script>const label = "x";</script>
      </main>`,
    });
    await settle();

    expect(app.console).toEqual([expect.stringContaining("[PP-ERROR] Component <")]);
    expect(app.console[0]).toContain("was not rendered");
  });

  it("says where a row's key goes when it is written after the first element", async () => {
    app.mount({
      "src/app/index.html": `<main><dl><template pp-for="item in items"><dt>{item.name}</dt><dd key="{item.id}">{item.note}</dd></template></dl>
        <script>const items = [{ id: 1, name: "a", note: "x" }];</script></main>`,
    });
    await settle();

    expect(app.console).toEqual([
      expect.stringContaining(
        "[PP-ERROR] Component <pulse-route-0> (src/app/index.html) was not rendered: its markup holds a loop row whose key is written on an element after its first: a row has one key, written on its first element.",
      ),
    ]);
  });

  it("renders the same row with its key on its first element", async () => {
    app.mount({
      "src/app/index.html": `<main><dl><template pp-for="item in items"><dt key="{item.id}">{item.name}</dt><dd>{item.note}</dd></template></dl>
        <script>const items = [{ id: 1, name: "a", note: "x" }];</script></main>`,
    });
    await settle();

    expect(text("dt") + text("dd")).toBe("ax");
    expect(app.console).toEqual([]);
  });
});
