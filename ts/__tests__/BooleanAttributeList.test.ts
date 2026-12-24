import { afterEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness } from "./fixtures/app-harness.js";

/**
 * Which attributes a `{expr}` toggles by presence. The list is HTML's own
 * boolean attributes: an attribute missing from it renders `name="false"`,
 * which for `inert` or `novalidate` still switches the behaviour on, and an
 * enumerated attribute wrongly on it loses the word the browser reads.
 */
const app = createAppHarness();
afterEach(() => app.teardown());

/** Mounts `<tag attr="{value}">` with `value` starting false, and a button that flips it. */
const toggle = (markup: string, start: unknown = false) =>
  app.mount({
    "src/app/index.html": `<main>${markup}<button id="flip" onclick="setFlag(!flag)">flip</button>
      <script>const [flag, setFlag] = pp.state(${JSON.stringify(start)});</script></main>`,
  });

describe("the boolean attribute list", () => {
  it.each(["inert", "novalidate", "formnovalidate", "allowfullscreen", "playsinline", "itemscope"])(
    "toggles %s by presence",
    async (name) => {
      toggle(`<div id="t" ${name}="{flag}">x</div>`);
      expect($("#t").hasAttribute(name), name).toBe(false);
      await click("#flip");
      expect($("#t").getAttribute(name), name).toBe("");
      await click("#flip");
      expect($("#t").hasAttribute(name), name).toBe(false);
      expect(app.stringRendered).toEqual([]);
    },
  );

  it.each(["draggable", "spellcheck", "contenteditable", "translate"])(
    "writes the word an enumerated %s reads",
    async (name) => {
      toggle(`<div id="t" ${name}="{flag}">x</div>`);
      expect($("#t").getAttribute(name), name).toBe("false");
      await click("#flip");
      expect($("#t").getAttribute(name), name).toBe("true");
    },
  );

  it("keeps a string on an attribute that also takes one", async () => {
    app.mount({
      "src/app/index.html": `<main><a id="t" download="{file}">x</a><button id="flip" onclick="setFile(false)">none</button>
        <script>const [file, setFile] = pp.state("report.csv");</script></main>`,
    });
    expect($("#t").getAttribute("download")).toBe("report.csv");
    await click("#flip");
    expect($("#t").hasAttribute("download")).toBe(false);
  });
});
