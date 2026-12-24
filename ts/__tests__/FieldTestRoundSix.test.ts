import { forgetNames } from "../ComponentTree.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { boundaryIdOf } from "../ComponentBoundary.js";
import { $, $$, createAppHarness, type AppFiles } from "./fixtures/app-harness.js";

// Shapes the sixth field test found broken, written as an app writes them:
// a page under a root layout, importing the components it uses.
//
// Children that need state of their own (5.1) are a component of their own,
// written as a tag in the children: it reads the row it is written in through
// its props.

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 40));
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

const texts = (selector: string) =>
  Array.from(document.querySelectorAll(selector)).map((el) =>
    el.textContent?.trim(),
  );

// The page as its author writes it; `components` are the files it imports.
const appPage = (body: string, script: string, components: AppFiles = {}): AppFiles => ({
  ...components,
  "src/app/layout.html": `<div><slot /></div>`,
  "src/app/index.html": `${Object.keys(components)
    .map((file) => `<!-- import ${file.slice(file.lastIndexOf("/") + 1, -".html".length)} from "@/${file.slice("src/".length)}" -->`)
    .join("")}<main><button id="tick" onclick="setTick(tick + 1)">tick</button>${body}<script>const [tick, setTick] = pp.state(0); ${script}</script></main>`,
});

const app = createAppHarness();

/** The id of the page's component, which the runtime mints. */
const pageId = () => boundaryIdOf($("pulse-route-1"))!;

const click = async (selector: string, index = 0) => {
  (document.querySelectorAll(selector)[index] as HTMLElement).click();
  await flush();
};

const bump = () => click("#tick");

describe("field test, round 6", () => {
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

  const quiet = () => {
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
  };

  // 5.1 — a component with state of its own in a loop row, in the children
  // of two components.
  const SCORED = {
    "src/components/Scored.html": `<div class="scripted"><span class="text">{pp.props.name} local {local}</span><button type="button" class="up" onclick="setLocal(local + 1)">+</button><script>const [local, setLocal] = pp.state(0);</script></div>`,
  };

  const NESTED = {
    ...SCORED,
    "src/components/Outer.html": `<div class="outer"><slot /></div>`,
    "src/components/Inner.html": `<div class="inner"><slot /></div>`,
  };

  const scoredRows = (list: string) =>
    `<template pp-for="team in ${list}"><div key="{team.id}" class="row"><x-outer><x-inner><x-scored name="{team.name}"></x-scored></x-inner></x-outer></div></template>`;

  it("keeps the row of a component in children after its parent renders and it then updates", async () => {
    // ARENA-08: "Next round", then a row's `+`.
    app.mount(
      appPage(
        scoredRows("teams"),
        `const teams = [{ id: 1, name: "Engines" }, { id: 2, name: "Compilers" }];`,
        NESTED,
      ),
    );
    await flush();
    expect(texts(".text")).toEqual(["Engines local 0", "Compilers local 0"]);
    await bump();
    await click(".up", 1);
    expect(texts(".text")).toEqual(["Engines local 0", "Compilers local 1"]);
    await bump();
    await bump();
    await click(".up", 0);
    await click(".up", 1);
    expect(texts(".text")).toEqual(["Engines local 1", "Compilers local 2"]);
    quiet();
  });

  it("keeps the row of a component in children through child, parent, child updates", async () => {
    // CLINIC: child update, then parent re-render, then child update.
    app.mount(
      appPage(
        scoredRows("teams"),
        `const teams = [{ id: 1, name: "Engines" }, { id: 2, name: "Compilers" }];`,
        NESTED,
      ),
    );
    await flush();
    await click(".up", 0);
    await bump();
    await click(".up", 0);
    expect(texts(".text")).toEqual(["Engines local 2", "Compilers local 0"]);
    quiet();
  });

  it("keeps the row and the state of a component in children after the list changes, the parent renders and it updates", async () => {
    // PULSEBOARD P1: rename, an unrelated parent update, then the row's `+`.
    app.mount(
      appPage(
        `<button id="rename" onclick="setTeams(teams.map((t) => (t.id === 1 ? { ...t, name: t.name + '!' } : t)))">rename</button>` +
          scoredRows("teams"),
        `const [teams, setTeams] = pp.state([{ id: 1, name: "Engines" }, { id: 2, name: "Compilers" }]);`,
        NESTED,
      ),
    );
    await flush();
    await click(".up", 0);
    await click("#rename");
    expect(texts(".text")).toEqual(["Engines! local 1", "Compilers local 0"]);
    await bump();
    await click(".up", 0);
    await click(".up", 1);
    expect(texts(".text")).toEqual(["Engines! local 2", "Compilers local 1"]);
    quiet();
  });

  it("keeps the row of a component in the children of a component with a script of its own", async () => {
    // PULSEBOARD P1: row, a holder with its own script, the component.
    app.mount(
      appPage(
        `<button id="rename" onclick="setItems(items.map((t) => (t.id === 1 ? { ...t, name: t.name + '!' } : t)))">rename</button><template pp-for="item in items"><div key="{item.id}" class="row"><x-holder><x-scored name="{'name ' + item.name}"></x-scored></x-holder></div></template>`,
        `const [items, setItems] = pp.state([{ id: 1, name: "alpha" }, { id: 2, name: "beta" }]);`,
        {
          ...SCORED,
          "src/components/Holder.html": `<div class="holder"><slot /><script>const heading = "declared by Holder";</script></div>`,
        },
      ),
    );
    await flush();
    await click(".up", 0);
    await click("#rename");
    expect(texts(".text")).toEqual(["name alpha! local 1", "name beta local 0"]);
    await bump();
    await click(".up", 0);
    await click(".up", 1);
    expect(texts(".text")).toEqual(["name alpha! local 2", "name beta local 1"]);
    await click("#rename");
    await bump();
    await click(".up", 0);
    expect(texts(".text")).toEqual(["name alpha!! local 3", "name beta local 1"]);
    quiet();
  });

  it("keeps a primitive row in a component in children", async () => {
    // FIELDKIT: `key={row}` over strings, the row read in a button's text.
    app.mount(
      appPage(
        `<template pp-for="row in rows3"><div key="{row}"><x-pass><x-reader row="{row}"></x-reader></x-pass></div></template>`,
        `const rows3 = ["a", "b"];`,
        {
          "src/components/Pass.html": `<div><slot /></div>`,
          "src/components/Reader.html": `<div class="row-reader"><button type="button" class="reader" onclick="setM(m + 1)">{pp.props.row} m={m}</button><script>const [m, setM] = pp.state(0);</script></div>`,
        },
      ),
    );
    await flush();
    await bump();
    await bump();
    await click(".reader", 1);
    await bump();
    await click(".reader", 1);
    expect(texts(".reader")).toEqual(["a m=0", "b m=2"]);
    quiet();
  });

  // 5.3 — a caller's ref on a component tag written in another component's
  // children, or in a loop row there.
  // Pad binds a ref of its own on its root; the caller's is written on the tag.
  const SHEET_AND_PAD = {
    "src/components/Pad.html": `<div class="pad" pp-ref="{pad}"><span class="own">{where}</span><button class="ask" onclick="setWhere(pad.current ? pad.current.className : 'null')">ask</button><script>const pad = pp.ref(null); const [where, setWhere] = pp.state("unasked");</script></div>`,
    "src/components/Sheet.html": `<div><div pp-ref="{panel}" hidden="{!pp.props.shown}" class="panel"><h2>sheet</h2><slot /></div><script>const panel = pp.ref(null);</script></div>`,
  };

  const PAD = (caller: string) => `<x-pad pp-ref="${caller}"></x-pad>`;

  const SHEET = (children: string) => `<x-sheet shown="{open}">${children}</x-sheet>`;

  const LOOK = (expr: string) =>
    `<p class="caller">{seen}</p><button id="look" onclick="setSeen(${expr})">look</button><button id="open" onclick="setOpen(!open)">open</button>`;

  it("binds a caller's ref on a component tag written in another component's children", async () => {
    // FIELDKIT-17: <BottomSheet><SignaturePad pp-ref={signatureBox}/></BottomSheet>.
    app.mount(
      appPage(
        SHEET(PAD("{signatureBox}")) +
          LOOK("signatureBox.current ? signatureBox.current.className : 'null'"),
        `const signatureBox = pp.ref(null); const [seen, setSeen] = pp.state("unasked"); const [open, setOpen] = pp.state(false);`,
        SHEET_AND_PAD,
      ),
    );
    await flush();
    for (let round = 0; round < 3; round++) {
      await click(".ask");
      await click("#look");
      expect(texts(".own")).toEqual(["pad"]);
      expect(texts(".caller")).toEqual(["pad"]);
      await click("#open");
      await bump();
    }
    quiet();
  });

  it("binds a caller's ref on a component tag in a loop row of another component's children", async () => {
    app.mount(
      appPage(
        SHEET(
          `<ul><template pp-for="row in rows"><li key="{row.id}">${PAD("{boxes[row.id]}")}</li></template></ul>`,
        ) +
          LOOK(
            "rows.map((row) => boxes[row.id].current ? boxes[row.id].current.className : 'null').join(' ')",
          ),
        `const rows = [{ id: 1 }, { id: 2 }]; const boxes = { 1: pp.ref(null), 2: pp.ref(null) }; const [seen, setSeen] = pp.state("unasked"); const [open, setOpen] = pp.state(false);`,
        SHEET_AND_PAD,
      ),
    );
    await flush();
    for (let round = 0; round < 3; round++) {
      await click(".ask", 0);
      await click(".ask", 1);
      await click("#look");
      expect(texts(".own")).toEqual(["pad", "pad"]);
      expect(texts(".caller")).toEqual(["pad pad"]);
      await click("#open");
      await bump();
    }
    quiet();
  });
  const TIP = (children: string) => `<x-tip>${children}</x-tip>`;

  const hover = async (index: number) => {
    document
      .querySelectorAll(".tip")
      [index].dispatchEvent(new Event("mouseenter", { bubbles: false }));
    await flush();
  };

  it("binds a root's own ref named like a value of the component that wrote the children", async () => {
    // ATELIER N3: Tooltip's `anchor` inside Menu children and in a loop row
    // of TabPanel children, on a page that has an `anchor` of its own.
    app.mount(
      appPage(
        `<x-menu>${TIP(`<i>{tick}</i>`)}<ul><template pp-for="s in snippets"><li key="{s.id}">${TIP(`<span>{s.title}</span>`)}</li></template></ul></x-menu>`,
        `const anchor = { x: 200, y: 200 }; const snippets = [{ id: 1, title: "one" }, { id: 2, title: "two" }];`,
        {
          "src/components/Tip.html": `<span class="tip" pp-ref="{anchor}" onmouseenter="show()"><slot /><b class="bubble">tip on {where}</b><script>const anchor = pp.ref(null); const [where, setWhere] = pp.state("unasked"); function show() { setWhere(anchor.current?.className ?? "nothing"); }</script></span>`,
          "src/components/Menu.html": `<div><slot /><script>const [open, setOpen] = pp.state(false);</script></div>`,
        },
      ),
    );
    await flush();
    for (let round = 0; round < 2; round++) {
      for (let index = 0; index < 3; index++) await hover(index);
      expect(texts(".bubble")).toEqual(["tip on tip", "tip on tip", "tip on tip"]);
      await bump();
    }
    quiet();
  });
  // 5.8 — keys holding quotes, angle brackets and braces.
  const CODES = [
    'fn main() { println!("{}", x); }',
    "<Card>@{children}</Card>",
    '{"json": {"nested": [1, {"a": "}"}]}}',
    "}{ unbalanced {{ and @@{ escaped",
  ];

  it("reuses component rows whose keys hold quotes, angle brackets and braces", async () => {
    // REEL: <Frame key={code}> over code samples; a plain load warned.
    app.mount(
      appPage(
        `<div class="grid"><template pp-for="code in codes"><x-frame frame-label="owned" key="{code}"><code class="code">{code} #{tick}</code></x-frame></template></div>`,
        `const codes = ${JSON.stringify(CODES)};`,
        {
          "src/components/Frame.html": `<figure class="frame"><figcaption>{pp.props.frameLabel}</figcaption><slot /></figure>`,
        },
      ),
    );
    await flush();
    expect(texts(".code")).toEqual(CODES.map((code) => `${code} #0`));
    const rows = Array.from(document.querySelectorAll(".frame"));
    await bump();
    await bump();
    expect(texts(".code")).toEqual(CODES.map((code) => `${code} #2`));
    expect(
      Array.from(document.querySelectorAll(".frame")).map((row, i) => row === rows[i]),
    ).toEqual([true, true, true, true]);
    quiet();
  });

  it("reuses plain rows whose keys hold quotes, angle brackets and braces", async () => {
    app.mount(
      appPage(
        `<ul><template pp-for="code in codes"><li key="{code}" class="plain"><code class="code">{code} #{tick}</code></li></template></ul>`,
        `const codes = ${JSON.stringify(CODES)};`,
      ),
    );
    await flush();
    const rows = Array.from(document.querySelectorAll(".plain"));
    await bump();
    await bump();
    expect(texts(".code")).toEqual(CODES.map((code) => `${code} #2`));
    expect(
      Array.from(document.querySelectorAll(".plain")).map((row, i) => row === rows[i]),
    ).toEqual([true, true, true, true]);
    quiet();
  });
  // 6.1 — a report that means the page is not what its author wrote is an
  // error, made once, and ends with where: the component that wrote the
  // code and the code as it was compiled.
  const reports = (spy: ReturnType<typeof vi.spyOn>) =>
    spy.mock.calls.map((call: unknown[]) => [
      // Its opening words, up to where it names the place and the fix.
      String(call[0]).replace(/ in (<|the page|")[\s\S]*$/, "").replace(/: \{[^}]*\}$/, ""),
      call[call.length - 1],
    ]);

  const HOLDER_FILE = {
    "src/components/Holder.html": `<div class="holder"><slot /><script>const held = 1;</script></div>`,
  };

  const HOLDER = (children: string) => `<x-holder>${children}</x-holder>`;

  it("reports a value that cannot be rendered as an error, with its binding", async () => {
    // PULSEBOARD P2: an object rendered as a child was a warning with no place.
    app.mount(
      appPage(
        `<p class="direct">{thing}</p>` +
          HOLDER(`<p class="held">{thing}</p>`) +
          `<template pp-for="row in rows"><p key="{row.id}">{row.thing}</p></template>`,
        `const thing = { a: 1 }; const rows = [{ id: 1, thing }];`,
        HOLDER_FILE,
      ),
    );
    await flush();

    const message =
      '[PP-ERROR] Invalid template child of type "object" was omitted';
    expect(reports(errorSpy)).toEqual([
      [message, { component: pageId(), expression: "thing" }],
      [message, { component: pageId(), expression: "row.thing" }],
      [message, { component: pageId(), expression: "thing" }],
    ]);
    expect(texts(".direct, .held")).toEqual(["", ""]);
    expect(warnSpy.mock.calls).toEqual([]);
  });

  it("names the component that wrote a failing binding in children and in rows", async () => {
    app.mount(
      appPage(
        HOLDER(
          `<p class="held">{nothing.here}</p><ul><template pp-for="row in rows"><li key="{row.id}">{row.missing.name}</li></template></ul>`,
        ),
        `const rows = [{ id: 1 }];`,
        HOLDER_FILE,
      ),
    );
    await flush();

    expect(reports(errorSpy)).toEqual([
      [
        '[PP-ERROR] Template Expression Failed: "nothing.here"',
        { component: pageId(), expression: "nothing.here" },
      ],
      [
        '[PP-ERROR] Template Expression Failed: "row.missing.name"',
        { component: pageId(), expression: "row.missing.name" },
      ],
    ]);
  });

  it("reports a failed handler once, for the component that wrote it", async () => {
    // BEACON, FIELDKIT: one failure was two console.error calls.
    app.mount(
      appPage(
        `<button id="bad" onclick="nothing.there()">bad</button>` +
          HOLDER(`<button id="held" onclick="nothing.held(tick)">held</button>`) +
          // Two rows of one tag: the second is an instance of its own,
          // under an id of its own.
          `<template pp-for="n in [1, 2]"><x-card key="{n}"></x-card></template>`,
        "",
        {
          ...HOLDER_FILE,
          "src/components/Card.html": `<div class="card" onclick="explode()"><script>function explode() { throw new Error("card"); }</script></div>`,
        },
      ),
    );
    await flush();
    await click("#bad");
    await click("#held");
    await click(".card", 1);

    expect(reports(errorSpy)).toEqual([
      [
        "[PP-ERROR] Handler failed: nothing.there()",
        { component: pageId(), expression: "nothing.there()" },
      ],
      [
        "[PP-ERROR] Handler failed: nothing.held(tick)",
        { component: pageId(), expression: "nothing.held(tick)" },
      ],
      [
        "[PP-ERROR] Handler failed: explode()",
        {
          component: boundaryIdOf($$("x-card")[1]),
          expression: "explode()",
        },
      ],
    ]);
    expect(boundaryIdOf($$("x-card")[1])).not.toBe(boundaryIdOf($$("x-card")[0]));
  });

  it("reports a ref no scope has as an error, with its name", async () => {
    app.mount(
      appPage(
        `<input class="field" pp-ref="nowhere">` +
          HOLDER(`<input class="held" pp-ref="alsoNowhere">`),
        "",
        HOLDER_FILE,
      ),
    );
    await flush();

    // One report each, in whichever order the two were bound.
    expect(reports(errorSpy)).toHaveLength(2);
    expect(reports(errorSpy)).toEqual(
      expect.arrayContaining([
        [
          '[PP-ERROR] Could not resolve pp-ref="nowhere"',
          { component: pageId(), expression: "nowhere" },
        ],
        [
          '[PP-ERROR] Could not resolve pp-ref="alsoNowhere"',
          { component: pageId(), expression: "alsoNowhere" },
        ],
      ]),
    );
    expect(warnSpy.mock.calls).toEqual([]);
  });

  it("names the component that wrote a tag whose prop could not be evaluated", async () => {
    app.mount(
      appPage(HOLDER(`<x-chip label="{nothing.chip}"></x-chip>`), "", {
        ...HOLDER_FILE,
        "src/components/Chip.html": `<div><b>{pp.props.label}</b></div>`,
      }),
    );
    await flush();

    const seen = reports(errorSpy);
    expect(seen.length).toBeGreaterThan(0);
    for (const [message, detail] of seen) {
      expect(message).toMatch(/^\[PP-ERROR\] /);
      expect(detail).toEqual({ component: pageId(), expression: "nothing.chip" });
    }
    expect(warnSpy.mock.calls).toEqual([]);
  });

  it("runs a handler written in children in its writer's scope, whatever the holder declares", async () => {
    // Found with the report above: a handler in children with no ref or
    // component beside it was not given its writer, and read the holder's
    // `open` where the holder had one.
    app.mount(
      appPage(
        `<p class="mine">{open}</p><x-holder><button id="held" onclick="setOpen(open + 1)">held</button></x-holder>`,
        `const [open, setOpen] = pp.state(0);`,
        {
          "src/components/Holder.html": `<div><p class="theirs">{open}</p><slot /><script>const [open, setOpen] = pp.state(100);</script></div>`,
        },
      ),
    );
    await flush();
    await click("#held");
    await bump();
    await click("#held");
    expect(texts(".mine, .theirs")).toEqual(["2", "100"]);
    quiet();
  });

  it("says where a recoverable condition is, and leaves it a warning", async () => {
    app.mount(
      appPage(
        `<ul><template pp-for="row in rows"><li key="{row.key}">{row.key}</li></template></ul>`,
        `const rows = [{ key: "dup" }, { key: "dup" }];`,
      ),
    );
    await flush();
    await bump();

    expect(errorSpy.mock.calls).toEqual([]);
    expect(reports(warnSpy)).toContainEqual([
      "[PP-WARN] Duplicate key values detected: dup",
      { component: pageId() },
    ]);
  });
});
