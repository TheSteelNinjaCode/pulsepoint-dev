import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TemplateCompiler } from "../TemplateCompiler.js";

import { $, createAppHarness } from "./fixtures/app-harness.js";

const app = createAppHarness();

afterEach(() => app.teardown());

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 20));
};

/**
 * A planned loop row embeds its prototype HTML in the compiled loop
 * expression. Attribute bindings that contain string literals serialize with
 * entity-encoded quotes (`class="{&quot;a &quot; + x}"`); the outer template
 * scanner decodes entities before validating an expression, so the embedded
 * prototype must not carry a raw `&`, or the loop expression stops parsing and
 * its row bindings run outside the loop (`ReferenceError: m is not defined`).
 */
describe("loop row plans with quoted attribute bindings", () => {
  beforeEach(() => {
    TemplateCompiler.clearCache();
  });

  /** The errors logged so far (the harness records warnings beside them). */
  const errors = () => app.console.filter((line) => line.startsWith("error: "));

  const mount = async (html: string) => {
    app.mount({ "src/app/index.html": html });
    await flush();
    return { el: $("main") };
  };

  it("renders, re-renders and updates rows whose attributes concatenate strings", async () => {
    const { el } = await mount(`
      <main>
        <ul class="list">
          <template pp-for="m in feed.items">
            <li key="{m.id}" class="{&quot;toast toast-&quot; + m.tone}" title="{&quot;#&quot; + m.id}">{m.text}</li>
          </template>
        </ul>
        <p>{screen}</p>
        <script>
          const [screen, setScreen] = pp.state("loading");
          const [feed, setFeed] = pp.state({ items: [] });
          window.__ppQuoted = { setScreen, setFeed };
        </script>
      </main>`);
    try {
      const api = (window as any).__ppQuoted;
      api.setScreen("menu");
      await flush();
      expect(el.querySelectorAll("li")).toHaveLength(0);
      api.setFeed({ items: [{ id: 1, tone: "good", text: "One" }, { id: 2, tone: "warn", text: "Two & more" }] });
      await flush();
      const rows = Array.from(el.querySelectorAll("li"));
      expect(rows.map((li) => [li.className, li.getAttribute("title"), li.textContent])).toEqual([
        ["toast toast-good", "#1", "One"],
        ["toast toast-warn", "#2", "Two & more"],
      ]);
      api.setFeed({ items: [{ id: 2, tone: "info", text: "Two & more" }] });
      await flush();
      expect(Array.from(el.querySelectorAll("li"), (li) => li.className)).toEqual(["toast toast-info"]);
      expect(el.querySelector("p")?.textContent).toBe("menu");
      expect(errors()).toEqual([]);
    } finally {
      delete (window as any).__ppQuoted;
    }
  });

  it("keeps a literal ampersand entity in a row prototype intact", async () => {
    const { el } = await mount(`
      <main>
        <ul>
          <template pp-for="m in items">
            <li key="{m}" data-label="{&quot;A &amp; &quot; + m}">{m}</li>
          </template>
        </ul>
        <script>
          const [items] = pp.state(["x", "y"]);
        </script>
      </main>`);
    expect(Array.from(el.querySelectorAll("li"), (li) => li.getAttribute("data-label"))).toEqual(["A & x", "A & y"]);
    expect(errors()).toEqual([]);
  });
});
