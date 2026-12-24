import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PPUtilities } from "../pp-utilities.js";

import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// `<Theme.Provider value={theme}>` in a component's own markup is written as
// nodes, as the rest of the body is: its children stand where it is written
// and hold what it says, and the components among them are placed under it.
// No string is built for the body, before or after its value changes.

const app = createAppHarness();

beforeEach(() => {
  (globalThis as any).PlannedTheme = PPUtilities.getInstance().createContext("none");
  (globalThis as any).__labelMounts = 0;
});

afterEach(() => {
  app.teardown();
  delete (globalThis as any).PlannedTheme;
  delete (globalThis as any).__labelMounts;
});

const quiet = () => expect(app.console).toEqual([]);

const label = `<span class="label">{theme}<script>
    const theme = pp.context(globalThis.PlannedTheme);
    pp.effect(() => { globalThis.__labelMounts++; }, []);
  </script></span>`;

describe("a context provider in a planned body", () => {
  it("renders as nodes, and its value reaches the consumers below it", async () => {
    app.mount({
      "src/components/Label.html": label,
      "src/app/index.html": `<!-- import Label from "@/components/Label.html" -->
        <main id="page"><button id="b" onclick="setTheme(theme === 'dark' ? 'light' : 'dark')">b</button>
          <globalThis.PlannedTheme.Provider value="{theme}"><p class="note">{theme}</p><div class="in"><x-label></x-label></div></globalThis.PlannedTheme.Provider>
          <div class="out"><x-label></x-label></div>
          <script>const [theme, setTheme] = pp.state("dark");</script></main>`,
    });
    await settle();
    expect([...$("#page").children].map((el) => el.localName)).toEqual(["button", "p", "div", "div"]);
    expect([text(".in .label"), text(".out .label"), text(".note")]).toEqual(["dark", "none", "dark"]);

    const inner = $(".in .label");
    await click("#b");
    expect([text(".in .label"), text(".out .label"), text(".note")]).toEqual(["light", "none", "light"]);
    await click("#b");
    expect(text(".in .label")).toBe("dark");
    // The consumer was told, not mounted again.
    expect($(".in .label")).toBe(inner);
    expect((globalThis as any).__labelMounts).toBe(2);
    expect($$("pp-context-provider")).toHaveLength(0);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("lets the nearest of nested providers win, each keeping its place", async () => {
    app.mount({
      "src/components/Label.html": label,
      "src/app/index.html": `<!-- import Label from "@/components/Label.html" -->
        <main><button id="b" onclick="setN(n + 1)">b</button>
          <globalThis.PlannedTheme.Provider value="{'outer-' + n}">
            <div class="a"><x-label></x-label></div>
            <globalThis.PlannedTheme.Provider value="{'inner-' + n}"><div class="b"><x-label></x-label></div></globalThis.PlannedTheme.Provider>
            <div class="c"><x-label></x-label></div>
          </globalThis.PlannedTheme.Provider>
          <script>const [n, setN] = pp.state(0);</script></main>`,
    });
    await settle();
    expect(texts(".label")).toEqual(["outer-0", "inner-0", "outer-0"]);
    await click("#b");
    await click("#b");
    expect(texts(".label")).toEqual(["outer-2", "inner-2", "outer-2"]);
    expect((globalThis as any).__labelMounts).toBe(3);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("provides to the children a component places at its top", async () => {
    // function ThemeProvider({ mode, children }) {
    //   return <Theme.Provider value={mode}>{children}</Theme.Provider>
    // }
    app.mount({
      "src/components/Label.html": label,
      "src/components/ThemeProvider.html": `<div class="tp"><globalThis.PlannedTheme.Provider value="{pp.props.mode}"><slot /></globalThis.PlannedTheme.Provider></div>`,
      "src/app/index.html": `<!-- import Label from "@/components/Label.html" -->
        <!-- import ThemeProvider from "@/components/ThemeProvider.html" -->
        <main><button id="b" onclick="setMode(mode + '!')">b</button>
          <x-theme-provider mode="{mode}"><x-label></x-label><em>{mode}</em></x-theme-provider>
          <script>const [mode, setMode] = pp.state("dark");</script></main>`,
    });
    await settle();
    expect([text(".tp .label"), text(".tp em")]).toEqual(["dark", "dark"]);
    await click("#b");
    expect([text(".tp .label"), text(".tp em")]).toEqual(["dark!", "dark!"]);
    expect((globalThis as any).__labelMounts).toBe(1);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("gives each row of a keyed list its own provider, which moves with the row", async () => {
    app.mount({
      "src/components/Label.html": label,
      "src/app/index.html": `<!-- import Label from "@/components/Label.html" -->
        <main><button id="r" onclick="setRows([...rows].reverse())">r</button>
          <ul><template pp-for="row in rows"><li key="{row}" class="row"><globalThis.PlannedTheme.Provider value="{row + '-' + n}"><x-label></x-label></globalThis.PlannedTheme.Provider></li></template></ul>
          <button id="b" onclick="setN(n + 1)">b</button>
          <script>const [rows, setRows] = pp.state(["a", "b", "c"]); const [n, setN] = pp.state(0);</script></main>`,
    });
    await settle();
    expect(texts(".label")).toEqual(["a-0", "b-0", "c-0"]);
    const first = $(".row .label");
    await click("#r");
    expect(texts(".label")).toEqual(["c-0", "b-0", "a-0"]);
    await click("#b");
    expect(texts(".label")).toEqual(["c-1", "b-1", "a-1"]);
    // The row of "a" kept its consumer, now last.
    expect($$(".row .label")[2]).toBe(first);
    expect((globalThis as any).__labelMounts).toBe(3);
    expect($$("li > *").map((el) => el.localName)).toEqual(["x-label", "x-label", "x-label"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("holds the rows of a loop written inside it", async () => {
    app.mount({
      "src/components/Label.html": label,
      "src/app/index.html": `<!-- import Label from "@/components/Label.html" -->
        <main><button id="add" onclick="setRows([...rows, rows.length])">add</button>
          <div class="list"><globalThis.PlannedTheme.Provider value="{theme}"><template pp-for="row in rows"><p key="{row}"><x-label></x-label></p></template></globalThis.PlannedTheme.Provider></div>
          <div class="out"><x-label></x-label></div>
          <button id="b" onclick="setTheme(theme + '!')">b</button>
          <script>const [rows, setRows] = pp.state([0, 1]); const [theme, setTheme] = pp.state("dark");</script></main>`,
    });
    await settle();
    expect(texts(".list .label")).toEqual(["dark", "dark"]);
    await click("#add");
    expect(texts(".list .label")).toEqual(["dark", "dark", "dark"]);
    await click("#b");
    expect([...texts(".list .label"), text(".out .label")]).toEqual(["dark!", "dark!", "dark!", "none"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("holds the rows of a loop at the top of the children a component places in it", async () => {
    app.mount({
      "src/components/Label.html": label,
      "src/components/ThemeProvider.html": `<div class="tp"><globalThis.PlannedTheme.Provider value="{pp.props.mode}"><slot /></globalThis.PlannedTheme.Provider></div>`,
      "src/app/index.html": `<!-- import Label from "@/components/Label.html" -->
        <!-- import ThemeProvider from "@/components/ThemeProvider.html" -->
        <main><button id="add" onclick="setRows([...rows, rows.length])">add</button>
          <x-theme-provider mode="dark"><template pp-for="row in rows"><p key="{row}"><x-label></x-label></p></template></x-theme-provider>
          <script>const [rows, setRows] = pp.state([0]);</script></main>`,
    });
    await settle();
    expect(texts(".tp .label")).toEqual(["dark"]);
    await click("#add");
    expect(texts(".tp .label")).toEqual(["dark", "dark"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("renders a provider in the children a tag passes, inside the one their holder places them in", async () => {
    app.mount({
      "src/components/Label.html": label,
      "src/components/ThemeProvider.html": `<div class="tp"><globalThis.PlannedTheme.Provider value="{pp.props.mode}"><slot /></globalThis.PlannedTheme.Provider></div>`,
      "src/app/index.html": `<!-- import Label from "@/components/Label.html" -->
        <!-- import ThemeProvider from "@/components/ThemeProvider.html" -->
        <main><button id="b" onclick="setN(n + 1)">b</button>
          <x-theme-provider mode="outer"><p class="a"><x-label></x-label></p><globalThis.PlannedTheme.Provider value="{'inner-' + n}"><p class="b"><x-label></x-label></p></globalThis.PlannedTheme.Provider></x-theme-provider>
          <script>const [n, setN] = pp.state(0);</script></main>`,
    });
    await settle();
    expect([text(".a .label"), text(".b .label")]).toEqual(["outer", "inner-0"]);
    await click("#b");
    await click("#b");
    expect([text(".a .label"), text(".b .label")]).toEqual(["outer", "inner-2"]);
    expect((globalThis as any).__labelMounts).toBe(2);
    expect($$(".tp > *").map((el) => el.localName)).toEqual(["p", "p"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("provides an object by identity", async () => {
    app.mount({
      "src/components/Count.html": `<b class="count">{store.count}<script>const store = pp.context(globalThis.PlannedTheme);</script></b>`,
      "src/components/Inc.html": `<button class="inc" onclick="store.increment()">+<script>const store = pp.context(globalThis.PlannedTheme);</script></button>`,
      "src/app/index.html": `<!-- import { Count, Inc } from "@/components" -->
        <main><globalThis.PlannedTheme.Provider value="{store}"><div><x-count></x-count></div><div><x-inc></x-inc></div></globalThis.PlannedTheme.Provider>
          <script>
            const [count, setCount] = pp.state(0);
            const store = pp.memo(() => ({ count, increment: () => setCount((c) => c + 1) }), [count]);
          </script></main>`,
    });
    await settle();
    expect(text(".count")).toBe("0");
    await click(".inc");
    await click(".inc");
    expect(text(".count")).toBe("2");
    expect(app.stringRendered).toEqual([]);
    quiet();
  });
});
