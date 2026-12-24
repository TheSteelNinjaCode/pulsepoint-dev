import { forgetNames } from "../ComponentTree.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { boundaryIdOf } from "../ComponentBoundary.js";
import { $, createAppHarness, type AppFiles } from "./fixtures/app-harness.js";

// Shapes the fifth field test found broken, written as an app writes them:
// a page under a root layout, importing the components it uses.
//
// Children that need state of their own are a component of their own, written
// as a tag in the children: it reads the row it is written in through its props.

/** A report's opening words, up to where it names the place and the fix. */
const headOf = (message: string): string => message.replace(/ in (<|the page|")[\s\S]*$/, "");
const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 40));
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

const texts = (selector: string) =>
  Array.from(document.querySelectorAll(selector)).map((el) =>
    el.textContent?.trim(),
  );

const SHELL = { "src/components/Shell.html": `<section><slot /></section>` };

// The page as its author writes it; `components` are the files it imports.
const appPage = (body: string, script: string, components: AppFiles = {}): AppFiles => ({
  ...components,
  "src/app/layout.html": `<div><slot /></div>`,
  "src/app/index.html": `${Object.keys(components)
    .map((file) => `<!-- import ${file.slice(file.lastIndexOf("/") + 1, -".html".length)} from "@/${file.slice("src/".length)}" -->`)
    .join("")}<main><button id="tick" onclick="setTick(tick + 1)">tick</button>${body}<script>const [tick, setTick] = pp.state(0); const teams = [{ id: 1, name: "Engines" }, { id: 2, name: "Compilers" }]; ${script}</script></main>`,
});

const app = createAppHarness();

/** The id of the page's component, which the runtime mints. */
const pageId = () => boundaryIdOf($("pulse-route-1"))!;

const bump = async () => {
  (document.getElementById("tick") as HTMLButtonElement).click();
  await flush();
};

describe("field test, round 5", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    forgetNames();
    document.body.innerHTML = "";
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    // Destroys and resets everything, for a page mounted either way.
    app.teardown();
    (globalThis as any).ScopeContext = undefined;
  });

  // Children with state of their own: a component, written in the row.
  const SCORED = {
    ...SHELL,
    "src/components/Scored.html": `<div class="scripted"><span class="text">{pp.props.name} local {local}</span><button class="up" onclick="setLocal(local + pp.props.step)">+</button><script>const [local, setLocal] = pp.state(0);</script></div>`,
  };

  it("gives a component with state of its own, in the children of a loop row, the row it is written in", async () => {
    // ARENA-08: the children read the row (`{team.name}`) and keep a state
    // of their own.
    app.mount(
      appPage(
        `<template pp-for="team in teams"><div key="{team.id}" class="row"><x-shell><x-scored name="{team.name}" step="{team.id}"></x-scored></x-shell></div></template>`,
        "",
        SCORED,
      ),
    );
    await flush();

    expect(texts(".text")).toEqual([
      "Engines local 0",
      "Compilers local 0",
    ]);
    (document.querySelectorAll(".up")[1] as HTMLButtonElement).click();
    await flush();
    expect(texts(".text")).toEqual([
      "Engines local 0",
      "Compilers local 2",
    ]);
    await bump();
    expect(texts(".text")).toEqual([
      "Engines local 0",
      "Compilers local 2",
    ]);
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
  });

  it("follows a changed row in a component with state of its own", async () => {
    app.mount(
      appPage(
        `<template pp-for="row in rows"><div key="{row.id}" class="row"><x-shell><x-scored name="{row.label}" step="{1}"></x-scored></x-shell></div></template>`,
        `const rows = [1, 2].map((id) => ({ id, label: "r" + id + "t" + tick }));`,
        SCORED,
      ),
    );
    await flush();
    expect(texts(".text")).toEqual(["r1t0 local 0", "r2t0 local 0"]);
    (document.querySelectorAll(".up")[0] as HTMLButtonElement).click();
    await flush();
    await bump();
    expect(texts(".text")).toEqual(["r1t1 local 1", "r2t1 local 0"]);
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
  });

  it("keeps a row value's braces as text in owned children", async () => {
    // BEACON-03, CAMPUS-04: the text a row's `{sample.text}` rendered into
    // a component's children was read again as a template.
    (globalThis as any).server = "LEAK";
    app.mount(
      appPage(
        `<ul><template pp-for="sample in samples"><li key="{sample.id}"><x-shell><code class="sample">{sample.text}</code></x-shell></li></template></ul>`,
        `const samples = [{ id: 1, text: "{ a: 1 } and {braces} and }{" }, { id: 2, text: "@{server} {{double}} \${template} {tick}" }];`,
        SHELL,
      ),
    );
    await flush();
    const expected = [
      "{ a: 1 } and {braces} and }{",
      "@{server} {{double}} ${template} {tick}",
    ];
    expect(texts(".sample")).toEqual(expected);
    await bump();
    await bump();
    expect(texts(".sample")).toEqual(expected);
    delete (globalThis as any).server;
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
  });

  it("gives children of a fragment component in a loop row the row", async () => {
    // LEDGER-12.
    app.mount(
      appPage(
        `<table><tbody><template pp-for="team in teams"><x-pair><span class="pair">{team.name + " " + tick}</span></x-pair></template></tbody></table>`,
        "",
        {
          "src/components/Pair.html": `<tr><td class="head">pair</td></tr><tr><td class="cell"><slot /></td></tr>`,
        },
      ),
    );
    await flush();
    expect(texts(".pair")).toEqual(["Engines 0", "Compilers 0"]);
    await bump();
    expect(texts(".pair")).toEqual(["Engines 1", "Compilers 1"]);
    expect(texts(".head")).toEqual(["pair", "pair"]);
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
  });

  // The ref and the handlers on Tip's root are Tip's own.
  const TIP = {
    ...SHELL,
    "src/components/Tip.html": `<span class="tip" tabindex="0" pp-ref="{anchor}" onfocusin="show()" onfocusout="setVisible(false)"><slot /><b class="bubble" hidden="{!visible}">tip on {where}</b><script>const anchor = pp.ref(null); const [visible, setVisible] = pp.state(false); const [where, setWhere] = pp.state(""); function show() { setWhere(anchor.current?.tagName ?? "nothing"); setVisible(true); }</script></span>`,
  };

  const focusIn = async (el: Element) => {
    el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await flush();
  };

  it("runs a root's own handlers and ref in its component when written in children", async () => {
    // BEACON-02.
    app.mount(
      appPage(`<x-shell><em class="t">{tick}</em><x-tip><i>hover</i></x-tip></x-shell>`, "", TIP),
    );
    await flush();
    const root = document.querySelector(".tip")!;
    await focusIn(root);
    expect(texts(".bubble")).toEqual(["tip on SPAN"]);
    expect(document.querySelector(".bubble")!.hasAttribute("hidden")).toBe(false);
    await bump();
    expect(texts(".t")).toEqual(["1"]);
    root.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await flush();
    expect(document.querySelector(".bubble")!.hasAttribute("hidden")).toBe(true);
    await focusIn(document.querySelector(".tip")!);
    expect(document.querySelector(".bubble")!.hasAttribute("hidden")).toBe(false);
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
  });

  it("runs a root's own handlers and ref in its component in a loop row's children", async () => {
    // BEACON-02, the fatal form.
    app.mount(
      appPage(
        `<template pp-for="team in teams"><div key="{team.id}" class="row"><x-shell><em class="t">{team.id + tick}</em><x-tip><i class="name">{team.name}</i></x-tip></x-shell></div></template>`,
        "",
        TIP,
      ),
    );
    await flush();
    expect(texts(".name")).toEqual(["Engines", "Compilers"]);
    await focusIn(document.querySelectorAll(".tip")[1]);
    expect(
      Array.from(document.querySelectorAll(".bubble")).map((b) => b.hasAttribute("hidden")),
    ).toEqual([true, false]);
    expect(texts(".bubble")[1]).toBe("tip on SPAN");
    await bump();
    expect(texts(".t")).toEqual(["2", "3"]);
    expect(
      Array.from(document.querySelectorAll(".bubble")).map((b) => b.hasAttribute("hidden")),
    ).toEqual([true, false]);
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
  });

  it("provides a context from a provider written in children", async () => {
    // ATLAS-14, REEL-04.
    app.mount(
      appPage(
        `<x-shell><ScopeContext.Provider value="{&quot;from page &quot; + tick}"><x-reader></x-reader></ScopeContext.Provider></x-shell>`,
        `const ScopeContext = (globalThis.ScopeContext ??= pp.createContext("default"));`,
        {
          ...SHELL,
          "src/components/Reader.html": `<span class="context">{value}<script>const value = pp.context(globalThis.ScopeContext);</script></span>`,
        },
      ),
    );
    await flush();
    expect(texts(".context")).toEqual(["from page 0"]);
    await bump();
    expect(texts(".context")).toEqual(["from page 1"]);
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
  });

  it("binds a handler the element has no property for", async () => {
    // FIELDKIT: `ontouchstart` exists only where the device has touch input,
    // and `onfocusin` nowhere, so neither handler was ever bound.
    app.mount(
      appPage(
        `<p class="touch" ontouchstart="setTouched(touched + 1)" onfocusin="setTouched(touched + 10)">{touched}</p><p class="written" onfocusout="setTouched(touched + 100)">x</p>`,
        `const [touched, setTouched] = pp.state(0);`,
      ),
    );
    await flush();
    const el = document.querySelector(".touch")!;
    expect("onfocusin" in el).toBe(false);
    el.dispatchEvent(new Event("touchstart", { bubbles: true }));
    await flush();
    expect(texts(".touch")).toEqual(["1"]);
    el.dispatchEvent(new Event("focusin", { bubbles: true }));
    await flush();
    expect(texts(".touch")).toEqual(["11"]);
    document.querySelector(".written")!.dispatchEvent(new Event("focusout"));
    await flush();
    expect(texts(".touch")).toEqual(["111"]);
    expect(document.querySelector(".touch")!.getAttributeNames()).toEqual(["class"]);
    expect(errorSpy.mock.calls).toEqual([]);
  });

  it("says which component and which code failed", async () => {
    // 2.1: a failure report ends with the component and the exact source.
    app.mount(
      appPage(
        `<template pp-for="team in teams"><p key="{team.id}" class="row">{team.missing.name}</p></template><p class="plain">{nothing.here}</p><button id="bad" onclick="nothing.there()">bad</button>`,
        "",
      ),
    );
    await flush();
    (document.getElementById("bad") as HTMLButtonElement).click();
    await flush();

    const reports = errorSpy.mock.calls
      .filter((call: unknown[]) => String(call[0]).startsWith("[PP-ERROR]"))
      .map((call: unknown[]) => [headOf(String(call[0])), call[call.length - 1]]);
    expect(reports).toContainEqual([
      '[PP-ERROR] Template Expression Failed: "team.missing.name"',
      { component: pageId(), expression: "team.missing.name" },
    ]);
    expect(reports).toContainEqual([
      '[PP-ERROR] Template Expression Failed: "nothing.here"',
      { component: pageId(), expression: "nothing.here" },
    ]);
    expect(reports).toContainEqual([
      "[PP-ERROR] Handler failed: nothing.there()",
      { component: pageId(), expression: "nothing.there()" },
    ]);
    // One report for one failure.
    expect(errorSpy.mock.calls.filter((call: unknown[]) => call[0] === "Code:")).toEqual([]);
    expect(reports).toHaveLength(3);
  });

  it("names a missing context instead of failing inside the lookup", async () => {
    // CLINIC-04.
    app.mount(
      appPage(`<x-reader></x-reader>`, "", {
        "src/components/Reader.html": `<span class="context">{value}<script>const value = pp.context(globalThis.NoSuchContext);</script></span>`,
      }),
    );
    await flush();
    const thrown = errorSpy.mock.calls.map((call: unknown[]) => call[1]);
    expect(thrown).toContainEqual(
      expect.objectContaining({
        message: expect.stringContaining(
          "pp.context(...) was given undefined, not a context",
        ),
      }),
    );
  });

  it("renders and updates a loop inside svg without giving up on anything", async () => {
    // CLINIC-07, ARENA-12: rows inside `<svg>` are not patched in place,
    // and every update warned that patching had been abandoned.
    app.mount(
      appPage(
        `<svg viewBox="0 0 10 10"><template pp-for="team in teams"><circle key="{team.id}" cx="{team.id + tick}" r="1"></circle></template></svg><p><template pp-for="team in teams"><i key="{team.id}" class="beside">{team.id + tick}</i></template></p>`,
        "",
      ),
    );
    await flush();
    const first = document.querySelector("circle");
    for (let round = 1; round <= 3; round++) {
      await bump();
      expect(
        Array.from(document.querySelectorAll("circle")).map((c) =>
          c.getAttribute("cx"),
        ),
      ).toEqual([String(1 + round), String(2 + round)]);
      // A loop beside it is rendered in the same pass.
      expect(texts(".beside")).toEqual([String(1 + round), String(2 + round)]);
    }
    expect(document.querySelector("circle")).toBe(first);
    expect(warnSpy.mock.calls).toEqual([]);
    expect(errorSpy.mock.calls).toEqual([]);
  });

  it("gives each component row in a component row its own children at mount", async () => {
    // FIELDKIT-04: the first chip of the first group showed the last
    // group's last item until the next render.
    app.mount(
      appPage(
        `<template pp-for="group in groups"><x-group key="{group.id}"><template pp-for="item in group.items"><x-chip key="{item.id}">{item.name}@{tick}</x-chip></template></x-group></template>`,
        `const groups = [{ id: 1, items: [{ id: 1, name: "item1" }, { id: 2, name: "item2" }] }, { id: 2, items: [{ id: 4, name: "item4" }, { id: 5, name: "item5" }] }];`,
        {
          "src/components/Group.html": `<section><div><slot /></div><script>const [opened, setOpened] = pp.state(0);</script></section>`,
          "src/components/Chip.html": `<span class="chip"><slot /><script>const x = 1;</script></span>`,
        },
      ),
    );
    await flush();
    expect(texts(".chip")).toEqual(["item1@0", "item2@0", "item4@0", "item5@0"]);
    await bump();
    expect(texts(".chip")).toEqual(["item1@1", "item2@1", "item4@1", "item5@1"]);
    expect(errorSpy.mock.calls).toEqual([]);
  });
});
