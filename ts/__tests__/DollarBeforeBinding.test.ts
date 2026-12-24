import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { planMarkup } from "./fixtures/stage.js";

import { TemplateCompiler } from "../TemplateCompiler.js";

import { $, createAppHarness, settle } from "./fixtures/app-harness.js";

/**
 * `${…}` in markup is text an author wrote, and stays text in a loop row. A
 * server that means a dollar sign and then a binding must not send those
 * characters: it sends the sign as a binding of its own, `{"$"}{price}`. These tests hold both halves
 * of that contract on every render path a row can take.
 */

const app = createAppHarness();

describe("a dollar sign before a binding", () => {
  beforeEach(() => {
    TemplateCompiler.clearCache();
  });

  afterEach(() => {
    delete (window as any).__ppPrices;
    app.teardown();
  });

  const errors = () => app.console.filter((line) => line.startsWith("error: "));

  const mount = async (html: string) => {
    app.mount({ "src/app/index.html": html });
    await settle();
    return { el: $("main") };
  };

  const page = (row: string) => `
    <main>
      <ul><template pp-for="item in items">${row}</template></ul>
      <script>
        const [items, setItems] = pp.state([{ id: 1, price: "10.00" }, { id: 2, price: "20.00" }]);
        window.__ppPrices = { setItems };
      </script>
    </main>`;

  const rowTexts = (el: HTMLElement) =>
    Array.from(el.querySelectorAll("li"), (li) => li.textContent);

  it.each([
    ["a row plan", `<li key="{item.id}">{"$"}{item.price}</li>`],
    ["the string pipeline", `<li key="{item.id}" onclick="pick(item)">{"$"}{item.price}</li>`],
    ["an unkeyed row", `<li>{"$"}{item.price}</li>`],
  ])("keeps the binding live through %s", async (_path, row) => {
    const { el } = await mount(page(row));
    expect(rowTexts(el)).toEqual(["$10.00", "$20.00"]);

    (window as any).__ppPrices.setItems([
      { id: 2, price: "21.00" },
      { id: 1, price: "11.00" },
    ]);
    await settle();

    expect(rowTexts(el)).toEqual(["$21.00", "$11.00"]);
    expect(errors()).toEqual([]);
  });

  it("gets a body plan, because each is a plain binding", () => {
    expect(
      planMarkup(`<p>{"$"}{price}</p>`)?.exprs,
    ).toEqual([`"$"`, "price"]);
  });

  it.each([
    ["a row plan", `<li key="{item.id}">\${item.price}</li>`],
    ["the string pipeline", `<li key="{item.id}" onclick="pick(item)">\${item.price}</li>`],
    ["an unkeyed row", `<li>\${item.price}</li>`],
  ])("leaves a literal placeholder as text through %s", async (_path, row) => {
    const { el } = await mount(page(row));
    expect(rowTexts(el)).toEqual(["${item.price}", "${item.price}"]);

    (window as any).__ppPrices.setItems([{ id: 1, price: "11.00" }]);
    await settle();

    expect(rowTexts(el)).toEqual(["${item.price}"]);
    expect(errors()).toEqual([]);
  });

  it("shows a brace reference after a dollar sign as text", async () => {
    const { el } = await mount(page(`<li key="{item.id}">$&#123;item&#125;</li>`));
    expect(rowTexts(el)).toEqual(["${item}", "${item}"]);
    expect(errors()).toEqual([]);
  });
});
