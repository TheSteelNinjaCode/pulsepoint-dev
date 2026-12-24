import { afterEach, describe, expect, it } from "vitest";

import { $, $$, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// What the template compiler's own suite held for the string pipeline, kept
// for the renderer that remains: text an author writes beside bindings, and
// the loops a body may hold. Each case is a page, rendered as nodes.

const app = createAppHarness();
afterEach(() => app.teardown());

const page = async (body: string, script = "") => {
  app.mount({
    "src/app/index.html": `<main>${body}<script>const n = 0;${script}</script></main>`,
  });
  await settle();
  expect(app.stringRendered).toEqual([]);
};

const html = (selector = "main") => $(selector).innerHTML.replace(/\s+/g, " ").trim();

describe("text beside bindings", () => {
  it("keeps a server's template blocks as text, and renders the binding beside them", async () => {
    await page(`<p>{% if x %}a{% endif %} {{ y }} {# note #} {n}</p>`);
    expect(text("p")).toBe("{% if x %}a{% endif %} {{ y }} {# note #} 0");
    expect(app.console).toEqual([]);
  });

  it("keeps a Windows path, whose braces follow a backslash", async () => {
    await page(String.raw`<p>C:\Users\{n}</p>`);
    expect(text("p")).toBe(String.raw`C:\Users\{n}`);
  });

  it("keeps php in a code sample as text", async () => {
    await page(`<pre><code>&lt;?php echo $x; ?&gt;</code></pre>`);
    expect(text("code")).toBe("<?php echo $x; ?>");
  });

  it("evaluates object literals, function expressions and comparisons", async () => {
    await page(`<p>{({ a: 1 }).a} {(() => 2)()} {n < 1 ? "lt" : "ge"}</p>`);
    expect(text("p")).toBe("1 2 lt");
  });

  it("shows a brace reference as a brace, and an escaped one as the reference", async () => {
    await page(`<p>&#123;n&#125; and &amp;#123;n&amp;#125; {n}</p>`);
    expect(text("p")).toBe("{n} and &#123;n&#125; 0");
  });

  it("keeps an unclosed brace and replacement patterns as text", async () => {
    await page(`<p class="a">a { b</p><pre>$&amp; $1 $$</pre><p class="b">{n}</p>`);
    expect([text(".a"), text("pre"), text(".b")]).toEqual(["a { b", "$& $1 $$", "0"]);
  });

  it("keeps a stylesheet's text as written", async () => {
    await page(`<style>.a { color: red }</style><p>{n}</p>`);
    expect([$("style").textContent, text("p")]).toEqual([".a { color: red }", "0"]);
  });

  it("writes an array's renderable items and leaves out null and booleans", async () => {
    await page(`<p>{["a", 1, null, false, true]}</p>`);
    expect(text("p")).toBe("a1");
  });

  it("writes a value into an attribute as its text, never as markup", async () => {
    await page(`<a title="{label}">t</a>`, ` const label = '" onclick=alert(1)';`);
    expect($("a").getAttribute("title")).toBe(`" onclick=alert(1)`);
    expect($("a").hasAttribute("onclick")).toBe(false);
  });
});

describe("the loops a body holds", () => {
  it("iterates any iterable, a Set among them", async () => {
    await page(`<ul><template pp-for="v in new Set(['a', 'b'])"><li key="{v}">{v}</li></template></ul>`);
    expect($$("li").map((li) => li.textContent)).toEqual(["a", "b"]);
  });

  it("reads `in` inside the collection as the collection's", async () => {
    await page(`<ul><template pp-for="v in ['in a', 'b in']"><li key="{v}">{v}</li></template></ul>`);
    expect($$("li").map((li) => li.textContent)).toEqual(["in a", "b in"]);
  });

  it("evaluates a computed collection once per render", async () => {
    await page(
      `<ul><template pp-for="v in count()"><li key="{v}">{v}</li></template></ul>`,
      ` let calls = 0; const count = () => { calls++; globalThis.__ppCountCalls = calls; return [1, 2]; };`,
    );
    expect([html("ul"), (globalThis as any).__ppCountCalls]).toEqual(["<li>1</li><li>2</li>", 1]);
    delete (globalThis as any).__ppCountCalls;
  });

  it("renders nested loops that read the outer loop's variables", async () => {
    await page(`<ul><template pp-for="r in [[1, 2], [3]]"><li key="{r[0]}"><template pp-for="c in r"><b key="{c}">{c}{r.length}</b></template></li></template></ul>`);
    expect(html("ul")).toBe("<li><b>12</b><b>22</b></li><li><b>31</b></li>");
  });

  it("says a collection is no iterable, renders no rows, and renders the rest", async () => {
    await page(`<ul><template pp-for="v in 5"><li key="{v}">{v}</li></template></ul><p>{n}</p>`);
    expect([html("ul"), text("p")]).toEqual(["", "0"]);
    expect(app.console).toEqual([expect.stringContaining("pp-for collection is not an array or iterable: 5")]);
  });

  it.each([
    ["a pattern", "[k, v] in new Map([['a', 1]])"],
    ["a reserved word", "class in [1]"],
    ["the same name twice", "(v, v) in [1]"],
  ])("says a loop naming %s is not read, leaves it out, and renders the rest", async (_name, directive) => {
    await page(`<ul><template pp-for="${directive}"><li>{n}</li></template></ul><p>{n}</p>`);
    expect([html("ul"), text("p")]).toEqual(["", "0"]);
    expect(app.console).toEqual([expect.stringContaining("pp-for currently expects identifier loop variables")]);
  });
});
