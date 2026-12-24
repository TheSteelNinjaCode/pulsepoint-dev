import { afterEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// Static markup that refused a whole body: a stylesheet, preformatted text,
// code, a comment and a literal brace. Each renders as nodes, the body's
// bindings with it, and each shows what its author wrote.

const app = createAppHarness();
afterEach(() => app.teardown());

const mount = (body: string) => {
  app.mount({
    "src/components/Show.html": `<div class="show">${body}<button id="inc" onclick="setN(n + 1)">inc</button><script>const [n, setN] = pp.state(1);</script></div>`,
    "src/app/index.html": `<!-- import Show from "@/components/Show.html" --><main><x-show></x-show></main>`,
  });
};

describe("static markup in a planned body", () => {
  it("keeps a stylesheet's text as written, braces and all, as its component's scoped rules", async () => {
    mount(`<style>.show { color: red; }</style><p id="t">{n}</p>`);
    await settle();
    const scoped = () =>
      document.adoptedStyleSheets.flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText)).filter((rule) => rule.startsWith("@scope (x-show)"));
    expect($(".show style")).toBeNull();
    expect(scoped()).toHaveLength(1);
    expect(scoped()[0]).toContain(".show");
    expect(scoped()[0]).toContain("color: red");
    await click("#inc");
    expect(text("#t")).toBe("2");
    expect(scoped()).toHaveLength(1);
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });

  it("writes bindings in <pre> and <code>, keeping their white space", async () => {
    mount(`<pre id="p">\n  {n}   spaced\n</pre><code id="c">n = {n}</code>`);
    await settle();
    const pre = $("#p");
    expect([pre.textContent, text("#c")]).toEqual(["  1   spaced\n", "n = 1"]);
    await click("#inc");
    expect([pre.textContent, text("#c")]).toEqual(["  2   spaced\n", "n = 2"]);
    expect($("#p")).toBe(pre);
    expect(app.stringRendered).toEqual([]);
  });

  it("leaves out a comment, rendering the rest as nodes", async () => {
    mount(`<!-- a note --><p id="t">{n}</p>`);
    await settle();
    expect($(".show").innerHTML).not.toContain("a note");
    await click("#inc");
    expect(text("#t")).toBe("2");
    expect(app.stringRendered).toEqual([]);
  });

  it("shows a literal brace in text and in an attribute, beside bindings or alone", async () => {
    mount(
      `<p id="a">&#123;n&#125; is {n}</p><p id="b">&#123;alone&#125;</p>` +
        `<p id="c" title="&#123;x&#125;" data-n="&#123;{n}&#125;">t</p><p id="d"><b>b</b> &#123;n&#125; is {n}</p>`,
    );
    await settle();
    const read = () => [text("#a"), text("#b"), $("#c").title, $("#c").dataset.n, text("#d")];
    expect(read()).toEqual(["{n} is 1", "{alone}", "{x}", "{1}", "b {n} is 1"]);
    await click("#inc");
    expect(read()).toEqual(["{n} is 2", "{alone}", "{x}", "{2}", "b {n} is 2"]);
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });
});
