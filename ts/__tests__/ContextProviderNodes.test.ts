import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PPUtilities } from "../pp-utilities.js";

import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// `<Theme.Provider value={…}>` in React renders no element: its children stand
// where it stands, and a consumer below reads the nearest provider. So here:
// a provider is no node of the page. The nodes it wraps hold what it said
// as private state, and the components among them are placed under it in
// the component tree. (Every app-harness test also fails on a `pp-…`
// element left in the page.)

const app = createAppHarness();

afterEach(() => {
  app.teardown();
  delete (globalThis as any).ProviderTheme;
  delete (globalThis as any).__consumerRenders;
});

const quiet = () => expect(app.console).toEqual([]);

// One script per file: the context is made before the page mounts.
beforeEach(() => {
  (globalThis as any).ProviderTheme = PPUtilities.getInstance().createContext("none");
});

const files = (page: string, extra: Record<string, string> = {}) => ({
  "src/components/Show.html": `<span class="show">{value}<script>
      const value = pp.context(globalThis.ProviderTheme);
      globalThis.__consumerRenders = (globalThis.__consumerRenders ?? 0) + 1;
    </script></span>`,
  "src/app/index.html": page,
  ...extra,
});

describe("a context provider renders no element", () => {
  it("leaves its children where it is written, and they read its value", async () => {
    app.mount(
      files(`<!-- import Show from "@/components/Show.html" -->
      <main><div id="box">
        <globalThis.ProviderTheme.Provider value="{mode}"><x-show></x-show><p class="note">{mode}</p></globalThis.ProviderTheme.Provider>
        <x-show class="outside"></x-show>
        <button id="b" onclick="setMode(mode === 'dark' ? 'light' : 'dark')">b</button>
        <script>const [mode, setMode] = pp.state("dark");</script>
      </div></main>`),
    );
    await settle();
    // The provider's children are the page's own element's children.
    expect([...$("#box").children].map((el) => el.localName)).toEqual(["x-show", "p", "x-show", "button"]);
    expect(texts(".show")).toEqual(["dark", "none"]);
    await click("#b");
    expect(texts(".show")).toEqual(["light", "none"]);
    expect(text(".note")).toBe("light");
    expect($$("pp-context-provider")).toHaveLength(0);
    quiet();
  });

  it("updates a consumer when only the value changes and the markup it wraps does not", async () => {
    // The wrapped markup renders byte for byte the same; the value is held
    // by its nodes, and still reaches the consumer below.
    app.mount(
      files(`<!-- import Show from "@/components/Show.html" -->
      <main><section>
        <div class="wrap"><globalThis.ProviderTheme.Provider value="{n}"><div class="inner"><x-show></x-show></div></globalThis.ProviderTheme.Provider></div>
        <button id="b" onclick="setN(n + 1)">b</button>
        <script>const [n, setN] = pp.state(1);</script>
      </section></main>`),
    );
    await settle();
    expect(text(".show")).toBe("1");
    await click("#b");
    await click("#b");
    expect(text(".show")).toBe("3");
    quiet();
  });

  it("provides to the children a component places, written by another file", async () => {
    // function ThemeProvider({ mode, children }) { return <Theme.Provider value={mode}>{children}</Theme.Provider> }
    app.mount(
      files(
        `<!-- import Show from "@/components/Show.html" --><!-- import ThemeProvider from "@/components/ThemeProvider.html" -->
      <main>
        <x-theme-provider mode="{mode}"><b class="kid">kid</b><x-show></x-show></x-theme-provider>
        <x-show></x-show>
        <button id="b" onclick="setMode('blue')">b</button>
        <script>const [mode, setMode] = pp.state("red");</script>
      </main>`,
        {
          "src/components/ThemeProvider.html": `<div class="tp"><globalThis.ProviderTheme.Provider value="{pp.props.mode}"><slot /></globalThis.ProviderTheme.Provider></div>`,
        },
      ),
    );
    await settle();
    expect(texts(".show")).toEqual(["red", "none"]);
    expect([...$(".tp").children].map((el) => el.localName)).toEqual(["b", "x-show"]);
    await click("#b");
    expect(texts(".show")).toEqual(["blue", "none"]);
    quiet();
  });

  it("lets an inner provider override an outer one, beside and inside elements", async () => {
    app.mount(
      files(`<!-- import Show from "@/components/Show.html" -->
      <main>
        <globalThis.ProviderTheme.Provider value="outer">
          <x-show></x-show>
          <globalThis.ProviderTheme.Provider value="inner"><x-show></x-show></globalThis.ProviderTheme.Provider>
          <div><globalThis.ProviderTheme.Provider value="{deep}"><x-show></x-show></globalThis.ProviderTheme.Provider><x-show></x-show></div>
        </globalThis.ProviderTheme.Provider>
        <button id="b" onclick="setDeep('deeper')">b</button>
        <script>const [deep, setDeep] = pp.state("deep");</script>
      </main>`),
    );
    await settle();
    expect(texts(".show")).toEqual(["outer", "inner", "deep", "outer"]);
    await click("#b");
    expect(texts(".show")).toEqual(["outer", "inner", "deeper", "outer"]);
    quiet();
  });

  it("keeps each row's provider with its row when a keyed list reorders", async () => {
    app.mount(
      files(`<!-- import Show from "@/components/Show.html" -->
      <main><ul><template pp-for="row in rows">
        <li key="{row}" class="row"><globalThis.ProviderTheme.Provider value="{row}"><x-show></x-show></globalThis.ProviderTheme.Provider></li>
      </template></ul>
      <button id="r" onclick="setRows([...rows].reverse())">r</button>
      <script>const [rows, setRows] = pp.state(["a", "b", "c"]);</script></main>`),
    );
    await settle();
    const rows = $$(".row");
    expect(texts(".show")).toEqual(["a", "b", "c"]);
    await click("#r");
    expect(texts(".show")).toEqual(["c", "b", "a"]);
    expect($$(".row")).toEqual([...rows].reverse());
    quiet();
  });
});
