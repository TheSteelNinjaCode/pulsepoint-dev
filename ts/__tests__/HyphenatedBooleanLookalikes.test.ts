import { afterEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness } from "./fixtures/app-harness.js";

/**
 * `aria-disabled`, `data-open` and friends are **not** HTML boolean attributes.
 * They are string-valued, and must not be taken for one just because their
 * last hyphen-separated word happens to be one: a falsy value once produced
 * an attribute literally called `aria-`.
 */
const app = createAppHarness();
afterEach(() => app.teardown());

const toggle = (markup: string) =>
  app.mount({
    "src/app/index.html": `<main>${markup}<button id="flip" onclick="setFlag(!flag)">flip</button>
      <script>const [flag, setFlag] = pp.state(false);</script></main>`,
  });

describe("hyphenated attributes that end in a boolean attribute's name", () => {
  it("keeps aria-disabled whole and string-valued", async () => {
    toggle(`<a id="t" aria-disabled="{flag}">x</a>`);
    expect($("#t").getAttribute("aria-disabled")).toBe("false");
    expect($("#t").getAttributeNames()).toEqual(["id", "aria-disabled"]);
    await click("#flip");
    expect($("#t").getAttribute("aria-disabled")).toBe("true");
  });

  it.each(["data-open", "data-disabled", "aria-selected", "aria-checked"])("keeps %s whole", async (name) => {
    toggle(`<div id="t" ${name}="{flag}">x</div>`);
    expect($("#t").getAttribute(name), name).toBe("false");
    await click("#flip");
    expect($("#t").getAttribute(name), name).toBe("true");
  });

  it("still treats a real boolean attribute as one", async () => {
    toggle(`<input id="t" disabled="{flag}" />`);
    expect($("#t").hasAttribute("disabled")).toBe(false);
    await click("#flip");
    expect($("#t").getAttribute("disabled")).toBe("");
  });

  it("still treats a real boolean attribute as one after another attribute", async () => {
    toggle(`<input id="t" type="checkbox" checked="{flag}" />`);
    expect(($("#t") as HTMLInputElement).checked).toBe(false);
    await click("#flip");
    expect(($("#t") as HTMLInputElement).checked).toBe(true);
    expect(app.stringRendered).toEqual([]);
  });
});
