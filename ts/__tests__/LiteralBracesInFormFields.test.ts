import { afterEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// A server writes the braces of a value it interpolates as references, so a
// form field that shows stored text holds `&#123;x&#125;`. The field shows
// the text as it was stored, submits it unchanged, and is never a binding.

const STORED = "a &#123;n&#125; &amp; &lt;b&gt; &amp;#123;";
const SHOWN = "a {n} & <b> &#123;";

const value = (selector: string) => $<HTMLInputElement | HTMLTextAreaElement>(selector).value;

for (const compiled of [false, true]) {
  describe(`stored text with braces in a form field${compiled ? ", compiled" : ""}`, () => {
    const app = createAppHarness({ compiled });
    afterEach(() => app.teardown());

    it("is shown and submitted as it was stored, across renders", async () => {
      app.mount({
        "src/app/index.html": `<main><form id="f">
          <input id="i" name="i" value="${STORED}" /><input name="h" type="hidden" value="&#123;&quot;id&quot;: 1&#125;" />
          <textarea id="t" name="t">${STORED}</textarea><textarea id="only" name="only">&#123;n&#125;</textarea>
          <select name="s"><option value="${STORED}">${STORED}</option></select></form>
          <b id="n">{n}</b><button id="up" onclick="setN(n + 1)">u</button>
          <script>const [n, setN] = pp.state(1);</script></main>`,
      });
      await settle();
      const sent = () => Object.fromEntries(new FormData($<HTMLFormElement>("#f")));
      const stored = { i: SHOWN, h: '{"id": 1}', t: SHOWN, only: "{n}", s: SHOWN };
      expect(sent()).toEqual(stored);

      await click("#up");
      expect(text("#n")).toBe("2");
      expect(sent()).toEqual(stored);
      expect(app.console).toEqual([]);
    });

    it("leaves what the user typed, and is what a reset returns to", async () => {
      app.mount({
        "src/app/index.html": `<main><form id="f"><input id="i" value="${STORED}" /><textarea id="t">${STORED}</textarea></form>
          <b id="n">{n}</b><button id="up" onclick="setN(n + 1)">u</button>
          <script>const [n, setN] = pp.state(1);</script></main>`,
      });
      await settle();
      $<HTMLInputElement>("#i").value = "typed";
      $<HTMLTextAreaElement>("#t").value = "typed";
      await click("#up");
      expect([value("#i"), value("#t")]).toEqual(["typed", "typed"]);
      $<HTMLFormElement>("#f").reset();
      expect([value("#i"), value("#t")]).toEqual([SHOWN, SHOWN]);
      expect(app.console).toEqual([]);
    });

    it("is the same in a loop row, a component and its children", async () => {
      app.mount({
        "src/components/Card.html": `<section><input class="i" value="${STORED}" /><textarea class="t">${STORED}</textarea><slot /><script>const [own] = pp.state(1);</script></section>`,
        "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
          <main><x-card><input class="i" value="${STORED}" /><textarea class="t">${STORED}</textarea></x-card>
          <template pp-for="r in [1, 2]"><p key="{r}"><input class="i" value="${STORED}" /><textarea class="t">${STORED}</textarea></p></template></main>`,
      });
      await settle();
      const values = (selector: string) => $$<HTMLInputElement>(selector).map((field) => field.value);
      expect(values(".i")).toEqual([SHOWN, SHOWN, SHOWN, SHOWN]);
      expect(values(".t")).toEqual([SHOWN, SHOWN, SHOWN, SHOWN]);
      expect(app.console).toEqual([]);
    });

    it("keeps a binding a binding, and a title's text text", async () => {
      app.mount({
        "src/app/index.html": `<main><textarea id="t">{draft}</textarea><textarea id="v" value="{draft}"></textarea>
          <svg><title id="s">&#123;draft&#125;</title></svg><button id="up" onclick="edit()">u</button>
          <script>const [draft, setDraft] = pp.state("a"); function edit() { setDraft("b {"); }</script></main>`,
      });
      await settle();
      expect([value("#t"), value("#v"), text("#s")]).toEqual(["a", "a", "{draft}"]);
      await click("#up");
      expect([value("#t"), value("#v"), text("#s")]).toEqual(["b {", "b {", "{draft}"]);
      expect(app.console).toEqual([]);
    });
  });
}
