import { afterEach, describe, expect, it, vi } from "vitest";

import { $, createAppHarness, settle } from "./fixtures/app-harness.js";

// A component's `<style>` is its own: one adopted stylesheet holds it,
// wrapped in `@scope (<its tags>)`, so it reaches what the component renders
// and nothing beside it, and no instance carries a `<style>`. Light DOM, so
// the page's CSS still styles the component. (Whether the browser applies
// it is checked live: jsdom computes no `@scope`.)

const app = createAppHarness();

afterEach(() => app.teardown());

const scopedRules = (): string[] =>
  document.adoptedStyleSheets
    .flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText))
    .filter((rule) => rule.startsWith("@scope"));

const CARD = `<article class="card"><style>p { color: red; }</style><p>{pp.props.title}</p></article>`;

describe("a component's own <style>", () => {
  it("is one rule scoped to its tag, however many elements show it, and none of them carries it", async () => {
    app.mount({
      "src/components/Card.html": CARD,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><x-card title="a"></x-card><x-card title="b"></x-card><p id="beside">page</p></main>`,
    });
    await settle();

    expect(document.querySelectorAll("x-card style")).toHaveLength(0);
    expect(scopedRules()).toHaveLength(1);
    expect(scopedRules()[0]).toMatch(/^@scope \(x-card\) \{\s*p \{ ?color: red;? ?\}\s*\}$/);
    expect(app.console).toEqual([]);
  });

  it("is scoped to every tag a file imports it under", async () => {
    app.mount({
      "src/components/Card.html": CARD,
      "src/components/Panel.html": `<!-- import Tile from "./Card.html" --><section><x-tile title="in"></x-tile></section>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
<!-- import Panel from "@/components/Panel.html" -->
        <main><x-card title="a"></x-card><x-panel></x-panel></main>`,
    });
    await settle();

    expect(scopedRules()).toHaveLength(1);
    expect(scopedRules()[0].startsWith("@scope (x-card, x-tile)")).toBe(true);
  });

  it("stays where it is written in a page, which no tag stands around", async () => {
    app.mount({
      "src/app/index.html": `<main><style>.page { color: blue; }</style><p class="page">page</p></main>`,
    });
    await settle();

    expect($("main style")!.textContent).toBe(".page { color: blue; }");
    expect(scopedRules()).toEqual([]);
  });

  it("says so when the component is shown through <x-dynamic>, which its scope does not name", async () => {
    app.mount({
      "src/components/Card.html": CARD,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><x-dynamic is="{'Card'}" title="dyn"></x-dynamic></main>`,
    });
    await settle();

    const warnings = app.console.filter((line) => line.includes("[PP-WARN]"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("<x-dynamic>");
    expect(warnings[0]).toContain("x-card");
  });

  it("stays in each element where the browser has no @scope, and that is said once", async () => {
    // A browser before @scope refuses the rule, as jsdom is made to here.
    const insertRule = CSSStyleSheet.prototype.insertRule;
    const refuse = vi.spyOn(CSSStyleSheet.prototype, "insertRule").mockImplementation(function (this: CSSStyleSheet, rule: string, index?: number) {
      if (rule.trimStart().startsWith("@scope")) throw new DOMException("Cannot parse invalid rule", "SyntaxError");
      return insertRule.call(this, rule, index);
    });
    try {
      app.mount({
        "src/components/Card.html": CARD,
        "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
          <main><x-card title="a"></x-card><x-card title="b"></x-card></main>`,
      });
      await settle();

      expect(scopedRules()).toEqual([]);
      expect(document.querySelectorAll("x-card style")).toHaveLength(2);
      expect(document.querySelectorAll("x-card p")).toHaveLength(2);
      const warnings = app.console.filter((line) => line.includes("@scope"));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("[PP-WARN]");
    } finally {
      refuse.mockRestore();
    }
  });
});
