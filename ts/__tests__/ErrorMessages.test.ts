import { afterEach, describe, expect, it } from "vitest";

import { click, createAppHarness, settle } from "./fixtures/app-harness.js";

// Every message the runtime says names where it happened, as its author
// knows it (the component's tag and its file), and ends with what to write
// instead. One case per family of messages.

const app = createAppHarness();
afterEach(() => app.teardown());

type Case = {
  family: string;
  component: string;
  page?: string;
  /** Other files the app needs. */
  extra?: Record<string, string>;
  act?: () => Promise<void>;
  /** What the message must say, beside the tag and the file. */
  says: RegExp;
};

const CARD = "src/components/Card.html";

const cases: Case[] = [
  {
    family: "a binding that throws",
    component: `<p>{missing.name}</p>`,
    says: /missing\.name.*Declare missing in the file's <script>/s,
  },
  {
    family: "a handler that throws",
    component: `<button onclick="nope()">go</button>`,
    act: () => click("button"),
    says: /nope\(\).*Declare nope in the file's <script>/s,
  },
  {
    family: "hooks in another order",
    component: `<div><script>
      const [on, setOn] = pp.state(false);
      if (on) pp.memo(() => 1, []);
      pp.effect(() => { setOn(true); }, []);
    </script></div>`,
    says: /same order.*top of the script/s,
  },
  {
    family: "dependencies that are no array",
    component: `<div><script>pp.effect(() => {}, 5);</script></div>`,
    says: /\[a, b\]/,
  },
  {
    family: "an effect that returns a Promise",
    component: `<div><script>pp.effect(async () => {}, []);</script></div>`,
    says: /async/,
  },
  {
    family: "an effect that sets state on every run",
    component: `<div><script>
      const [n, setN] = pp.state(0);
      pp.effect(() => { setN(n + 1); });
    </script>{n}</div>`,
    says: /set the state only when it differs/,
  },
  {
    family: "a ref no name declares",
    component: `<div><input pp-ref="field"></div>`,
    says: /pp\.ref\(null\)/,
  },
  {
    family: "two rows with one key",
    component: `<ul><script>const items = [1, 1];</script><template pp-for="item in items"><li key="{item}">{item}</li></template></ul>`,
    says: /unique/,
  },
  {
    family: "a key that is not on the row's root",
    component: `<ul><script>const items = [1, 2];</script><template pp-for="item in items"><li><x-leaf key="{item}" name="{item}"></x-leaf></li></template></ul>`,
    extra: { "src/components/Leaf.html": `<b>{pp.props.name}</b>` },
    says: /not rendered.*a key goes on the row's root element/s,
  },
  {
    family: "a value that is no renderable child",
    component: `<p><script>const value = { a: 1 };</script>{value}</p>`,
    says: /JSON\.stringify|a string/,
  },
  {
    family: "a loop over no list",
    component: `<ul><script>const items = 5;</script><template pp-for="item in items"><li key="{item}">{item}</li></template></ul>`,
    says: /array/,
  },
  {
    family: "a control's default",
    component: `<div><script>const x = "a";</script><input defaultvalue="{x}"></div>`,
    says: /not rendered.*a defaultvalue attribute: write value="…" \(HTML's own default\) or value="\{x\}"/s,
  },
  {
    family: "a handle name the element has",
    component: `<div><script>pp.imperativeHandle(null, () => ({ focus: () => 1 }), []);</script></div>`,
    says: /another name/,
  },
  {
    family: "a component of several nodes where only one element can stand",
    component: `<option>a</option><option>b</option>`,
    page: `<main><select><option>first</option><x-card></x-card></select></main>`,
    says: /not mounted.*Write the component as a single root element/s,
  },
  {
    family: "context read outside a render",
    component: `<div><script>
      globalThis.Theme ??= pp.createContext("light");
      const later = () => pp.context(globalThis.Theme);
      pp.effect(() => { later(); }, []);
    </script></div>`,
    says: /Move context reads to the component script body/,
  },
  {
    family: "a hook called outside a render",
    component: `<div><script>
      const later = () => pp.state(0);
      pp.effect(() => { later(); }, []);
    </script></div>`,
    says: /call it at the top of the script/,
  },
];

describe("what the runtime says", () => {
  for (const { family, component, page, extra, act, says } of cases) {
    it(family, async () => {
      app.mount({ ...extra, [CARD]: component, "src/app/index.html": page ?? `<main><x-card></x-card></main>` });
      await settle();
      await act?.();
      await settle();
      const said = app.console.filter((line) => /\[PP-(ERROR|WARN)\]/.test(line));
      // One report for one mistake.
      expect(said).toHaveLength(1);
      expect(said.length).toBeGreaterThan(0);
      const message = said[0];
      expect(message).toContain("<x-card>");
      expect(message).toContain(CARD);
      expect(message).toMatch(says);
    });
  }
});
