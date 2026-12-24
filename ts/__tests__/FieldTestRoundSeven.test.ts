import { afterEach, describe, expect, it, vi } from "vitest";

import { boundaryIdOf, closestBoundary } from "../ComponentBoundary.js";
import { $, createAppHarness } from "./fixtures/app-harness.js";

// What the seventh field test found, written as an app writes it: a page
// under a root layout.

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 40));
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

const page = (imports: string, body: string) => ({
  "src/app/layout.html": `<div><slot /></div>`,
  "src/app/index.html": `${imports}<main><button id="tick" onclick="setTick(tick + 1)">tick</button>${body}<script>const [tick, setTick] = pp.state(0); const nothing = null;</script></main>`,
});

const broken = `<i>{tick > 0 ? nothing.value : "fine"}</i>`;

const app = createAppHarness();

describe("field test, round 7", () => {
  afterEach(() => {
    app.teardown();
    (globalThis as any).ScopeContext = undefined;
  });

  // A binding in children is rendered once to ask whether the children
  // changed and again when they did. Each state change is one report: by
  // the real render when the children changed, by the comparison when
  // nothing else renders them.
  const shapes: Record<string, { files: Record<string, string>; imports: string; body: string }> = {
    "its own markup": { files: {}, imports: "", body: broken },
    "children of a component": {
      files: { "src/components/Card.html": `<section><slot /></section>` },
      imports: `<!-- import Card from "@/components/Card.html" -->`,
      body: `<x-card>${broken}</x-card>`,
    },
    "children of a component with a script": {
      files: {
        "src/components/Panel.html": `<section><slot /><script>const [open, setOpen] = pp.state(false);</script></section>`,
      },
      imports: `<!-- import Panel from "@/components/Panel.html" -->`,
      body: `<x-panel>${broken}</x-panel>`,
    },
  };

  for (const [where, { files, imports, body }] of Object.entries(shapes)) {
    it(`reports a failing binding in ${where} once per state change`, async () => {
      app.mount({ ...files, ...page(imports, body) });
      await flush();
      const errors = vi.mocked(console.error).mock.calls;
      expect(errors).toEqual([]);

      for (const reports of [1, 2, 3]) {
        (document.querySelector("#tick") as HTMLElement).click();
        await flush();
        expect(errors.length).toBe(reports);
      }
      const [message, , detail] = errors[0];
      expect(String(message)).toContain("Template Expression Failed");
      // The page wrote the binding, wherever it is rendered.
      expect(detail).toMatchObject({
        component: boundaryIdOf(closestBoundary($("main"))!),
        expression: `tick > 0 ? nothing.value : "fine"`,
      });
    });
  }
});
