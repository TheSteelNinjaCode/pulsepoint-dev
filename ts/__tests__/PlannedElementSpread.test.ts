import { afterEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness, settle } from "./fixtures/app-harness.js";

// A spread on an element, as React writes
//   function Chip({ tone, ...rest }) { return <span className="chip" {...rest} data-tone={tone} /> }
// (role="note" written after it) renders as nodes: one attribute per entry, the entries a render no longer
// has removed, and what is written beside the spread keeps its own value.

const app = createAppHarness();
afterEach(() => app.teardown());

const quiet = () => expect(app.console).toEqual([]);

const mount = (attrs: string) => {
  app.mount({
    "src/components/Chip.html": `<span class="chip" {...rest} data-tone="{tone}" role="note">chip<script>const { tone, ...rest } = pp.props;</script></span>`,
    "src/app/index.html": `<!-- import Chip from "@/components/Chip.html" -->
      <main><x-chip tone="red" ${attrs}></x-chip>
      <button id="next" onclick="setStep(step + 1)">next</button>
      <script>const [step, setStep] = pp.state(0);</script></main>`,
  });
};

const attributes = () => {
  const chip = $(".chip");
  return Object.fromEntries(chip.getAttributeNames().map((name) => [name, chip.getAttribute(name)]));
};

describe("a spread on an element", () => {
  it("writes one attribute per entry, as nodes", async () => {
    mount(`title="{'t' + step}" lang="en"`);
    await settle();
    expect(attributes()).toEqual({ class: "chip", title: "t0", lang: "en", "data-tone": "red", role: "note" });
    const chip = $(".chip");
    await click("#next");
    expect(attributes()).toEqual({ class: "chip", title: "t1", lang: "en", "data-tone": "red", role: "note" });
    expect($(".chip")).toBe(chip);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("removes an entry a render no longer has", async () => {
    mount(`title="{step === 0 ? 'here' : null}" lang="{step === 0 ? null : 'en'}"`);
    await settle();
    expect(attributes()).toEqual({ class: "chip", title: "here", "data-tone": "red", role: "note" });
    await click("#next");
    expect(attributes()).toEqual({ class: "chip", lang: "en", "data-tone": "red", role: "note" });
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("leaves what is written beside it, before it or after it", async () => {
    mount(`class="theirs" role="button" title="{step}"`);
    await settle();
    expect(attributes()).toEqual({ class: "chip", title: "0", "data-tone": "red", role: "note" });
    quiet();
  });

  it("toggles a boolean attribute and writes no handler", async () => {
    mount(`hidden="{step === 0}" onclick="{() => setStep(99)}"`);
    await settle();
    expect(attributes()).toEqual({ class: "chip", hidden: "", "data-tone": "red", role: "note" });
    await click("#next");
    expect(attributes()).toEqual({ class: "chip", "data-tone": "red", role: "note" });
    expect(app.stringRendered).toEqual([]);
    quiet();
  });
});
