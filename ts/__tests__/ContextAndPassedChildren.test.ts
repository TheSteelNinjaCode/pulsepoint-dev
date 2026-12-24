import { afterEach, describe, expect, it, vi } from "vitest";

import { Component } from "../Component.js";
import { boundaryIdOf, closestBoundary } from "../ComponentBoundary.js";
import { PPUtilities } from "../pp-utilities.js";

import { $, $$, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";
import { instanceNamed, scopeNamed } from "./fixtures/components.js";

// Context providers and consumers, the opt-in render phase counters, and the
// Maddex-style toast and sidebar components: each page is written as an app
// writes it, `.html` pages and components.

const app = createAppHarness();

/** The id the runtime minted for the component `el` is, or is written by. */
const idOf = (el: Element) => boundaryIdOf(closestBoundary(el)!)!;

/** The instance of the component that wrote `el`. */
const instanceOf = (el: Element) =>
  instanceNamed(idOf(el)) as Component;

afterEach(() => {
  try {
    app.teardown();
  } finally {
    Component.resetPerfStats();
    Component.setPerfEnabled(false);
    vi.restoreAllMocks();
  }
});

describe("context", () => {
  it("returns context defaults when no provider exists", async () => {
    (globalThis as any).__defaultThemeContext = PPUtilities.getInstance().createContext(
      "light",
    );

    app.mount({
      "src/app/index.html": `<div class="context-consumer-only">
        <script>
          const theme = pp.context(globalThis.__defaultThemeContext);
        </script>
        <span id="context-default-value">{theme}</span>
      </div>`,
    });
    await settle();

    expect(document.getElementById("context-default-value")?.textContent).toBe(
      "light",
    );

    delete (globalThis as any).__defaultThemeContext;
  });

  it("warns when pp.context is called outside render", async () => {
    (globalThis as any).__lateThemeContext = PPUtilities.getInstance().createContext(
      "light",
    );
    (globalThis as any).__lateContextRead = "";

    try {
      app.mount({
        "src/app/index.html": `<div class="late-context-consumer">
          <script>
            function readThemeLater() {
              globalThis.__lateContextRead = pp.context(globalThis.__lateThemeContext);
            }
          </script>
          <button id="read-theme-later" onclick="readThemeLater()">Read</button>
        </div>`,
      });
      await settle();

      const id = idOf($(".late-context-consumer"));

      expect(app.console).toEqual([]);

      await click("#read-theme-later");

      // `app.mount` put a spy on console.warn; it holds the arguments as given.
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringMatching(/pp\.context\(\.\.\.\) should be called while <pulse-route-0> \(src\/app\/index\.html\) is rendering/),
        { component: id },
      );
      expect((globalThis as any).__lateContextRead).toBe("light");
    } finally {
      delete (globalThis as any).__lateThemeContext;
      delete (globalThis as any).__lateContextRead;
    }
  });

  it("creates context objects with a Provider surface and mutable display names", () => {
    const themeContext = PPUtilities.getInstance().createContext("light");

    expect(themeContext.defaultValue).toBe("light");
    expect(typeof themeContext.Provider).toBe("function");

    themeContext.displayName = "ThemeContext";

    expect(themeContext.displayName).toBe("ThemeContext");
  });

  it("provides context through Context.Provider while keeping pp.context reads", async () => {
    (globalThis as any).__providerThemeContext = PPUtilities.getInstance().createContext(
      "light",
    );

    app.mount({
      "src/components/ProviderSurfaceConsumer.html": `<div class="provider-surface-consumer">
        <script>
          const theme = pp.context(globalThis.__providerThemeContext);
        </script>

        <span id="provider-surface-context-value">{theme}</span>
      </div>`,
      "src/app/index.html": `<!-- import ProviderSurfaceConsumer from "@/components/ProviderSurfaceConsumer.html" -->
        <div class="provider-surface-host">
          <script>
            const [theme, setTheme] = pp.state("light");

            function switchTheme() {
              setTheme("dark");
            }

            globalThis.__providerThemeContext.Provider({ value: theme });
          </script>

          <button id="switch-provider-surface-theme" onclick="switchTheme()">Switch</button>

          <x-provider-surface-consumer></x-provider-surface-consumer>
        </div>`,
    });
    await settle();

    expect(
      document.getElementById("provider-surface-context-value")?.textContent,
    ).toBe("light");

    await click("#switch-provider-surface-theme");

    expect(
      document.getElementById("provider-surface-context-value")?.textContent,
    ).toBe("dark");

    delete (globalThis as any).__providerThemeContext;
  });

  it("throws when Context.Provider is called outside render", () => {
    const themeContext = PPUtilities.getInstance().createContext("light");

    expect(() => themeContext.Provider({ value: "dark" })).toThrow(
      "Context.Provider() can only be used while a component is rendering.",
    );
  });

  it("scopes Context.Provider to only the wrapped subtree", async () => {
    (globalThis as any).__scopedThemeContext = PPUtilities.getInstance().createContext(
      "light",
    );

    app.mount({
      "src/components/ScopedConsumer.html": `<div class="scoped-consumer">
        <script>
          const theme = pp.context(globalThis.__scopedThemeContext);
        </script>

        <span class="scoped-value">{theme}</span>
      </div>`,
      "src/app/index.html": `<!-- import ScopedConsumer from "@/components/ScopedConsumer.html" -->
        <div class="scoped-provider-host">
          <script>
            const [theme, setTheme] = pp.state("dark");

            function switchTheme() {
              setTheme("midnight");
            }
          </script>

          <button id="switch-scoped-theme" onclick="switchTheme()">Switch</button>

          <globalThis.__scopedThemeContext.Provider value="{theme}">
            <div id="inside-scoped"><x-scoped-consumer></x-scoped-consumer></div>
          </globalThis.__scopedThemeContext.Provider>

          <div id="outside-scoped"><x-scoped-consumer></x-scoped-consumer></div>
        </div>`,
    });
    await settle();

    expect(text("#inside-scoped .scoped-value")).toBe("dark");
    expect(text("#outside-scoped .scoped-value")).toBe("light");

    await click("#switch-scoped-theme");

    expect(text("#inside-scoped .scoped-value")).toBe("midnight");
    expect(text("#outside-scoped .scoped-value")).toBe("light");

    delete (globalThis as any).__scopedThemeContext;
  });

  it("supports HTML-first lowercase context provider tags with local tokens", async () => {
    app.mount({
      "src/components/InsideLowercaseLocalConsumer.html": `<div class="inside-lowercase-local-consumer">
        <script>
          const theme = pp.context(pp.props.themeToken);
        </script>

        <span id="inside-lowercase-local-value">{theme}</span>
      </div>`,
      "src/app/index.html": `<!-- import InsideLowercaseLocalConsumer from "@/components/InsideLowercaseLocalConsumer.html" -->
        <div class="lowercase-local-provider-host">
          <script>
            const ThemeContext = pp.createContext("light");
            const [theme, setTheme] = pp.state("dark");

            function switchTheme() {
              setTheme("midnight");
            }
          </script>

          <button id="switch-lowercase-local-theme" onclick="switchTheme()">Switch</button>

          <themecontext.provider value="{theme}">
            <x-inside-lowercase-local-consumer theme-token="{ThemeContext}"></x-inside-lowercase-local-consumer>
          </themecontext.provider>
        </div>`,
    });
    await settle();

    expect(
      document.getElementById("inside-lowercase-local-value")?.textContent,
    ).toBe("dark");

    await click("#switch-lowercase-local-theme");

    expect(
      document.getElementById("inside-lowercase-local-value")?.textContent,
    ).toBe("midnight");
  });

  it("supports Context.Provider values with comparison expressions", async () => {
    (globalThis as any).__comparisonThemeContext =
      PPUtilities.getInstance().createContext("light");

    app.mount({
      "src/components/ComparisonProviderConsumer.html": `<div class="comparison-provider-consumer">
        <script>
          const theme = pp.context(globalThis.__comparisonThemeContext);
        </script>

        <span id="comparison-provider-value">{theme}</span>
      </div>`,
      "src/app/index.html": `<!-- import ComparisonProviderConsumer from "@/components/ComparisonProviderConsumer.html" -->
        <div class="comparison-provider-host">
          <script>
            const score = 2;
            const darkTheme = "dark";
            const lightTheme = "light";
          </script>

          <globalThis.__comparisonThemeContext.Provider value="{score > 0 ? darkTheme : lightTheme}">
            <x-comparison-provider-consumer></x-comparison-provider-consumer>
          </globalThis.__comparisonThemeContext.Provider>
        </div>`,
    });
    await settle();

    expect(document.getElementById("comparison-provider-value")?.textContent).toBe(
      "dark",
    );

    delete (globalThis as any).__comparisonThemeContext;
  });

  it("supports nested subtree providers overriding outer values", async () => {
    (globalThis as any).__nestedThemeContext = PPUtilities.getInstance().createContext(
      "light",
    );

    app.mount({
      "src/components/ProviderConsumer.html": `<div class="provider-consumer">
        <script>
          const theme = pp.context(globalThis.__nestedThemeContext);
        </script>

        <span class="provider-value">{theme}</span>
      </div>`,
      "src/app/index.html": `<!-- import ProviderConsumer from "@/components/ProviderConsumer.html" -->
        <div class="nested-provider-host">
          <script>
            const outerTheme = "dark";
            const innerTheme = "midnight";
          </script>

          <globalThis.__nestedThemeContext.Provider value="{outerTheme}">
            <div id="outer-provider"><x-provider-consumer></x-provider-consumer></div>

            <globalThis.__nestedThemeContext.Provider value="{innerTheme}">
              <div id="inner-provider"><x-provider-consumer></x-provider-consumer></div>
            </globalThis.__nestedThemeContext.Provider>
          </globalThis.__nestedThemeContext.Provider>
        </div>`,
    });
    await settle();

    expect(text("#outer-provider .provider-value")).toBe("dark");
    expect(text("#inner-provider .provider-value")).toBe("midnight");

    delete (globalThis as any).__nestedThemeContext;
  });

  it("keeps keyed provider subtrees stable while loop context values reorder", async () => {
    (globalThis as any).__keyedLoopThemeContext =
      PPUtilities.getInstance().createContext("light");
    (globalThis as any).__keyedLoopProviderSnapshots = {};

    app.mount({
      "src/components/KeyedLoopProviderConsumer.html": `<div class="keyed-loop-provider-consumer">
        <script>
          const itemId = pp.props.itemId;
          const theme = pp.context(globalThis.__keyedLoopThemeContext);
          const snapshots = globalThis.__keyedLoopProviderSnapshots;
          snapshots[itemId] = {
            theme,
            renders: (snapshots[itemId]?.renders || 0) + 1,
          };
        </script>

        <span id="keyed-loop-consumer-{itemId}"></span>
      </div>`,
      "src/app/index.html": `<!-- import KeyedLoopProviderConsumer from "@/components/KeyedLoopProviderConsumer.html" -->
        <div class="keyed-loop-provider-host">
          <script>
            const [items, setItems] = pp.state([
              { id: "alpha", theme: "red" },
              { id: "beta", theme: "blue" },
            ]);

            function reverseItems() {
              setItems((prev) => [...prev].reverse());
            }

            function recolorItems() {
              setItems((prev) =>
                prev.map((item) => ({
                  ...item,
                  theme: item.id === "alpha" ? "violet" : "cyan",
                }))
              );
            }
          </script>

          <button id="reverse-keyed-provider-items" onclick="reverseItems()">
            Reverse
          </button>
          <button id="recolor-keyed-provider-items" onclick="recolorItems()">
            Recolor
          </button>

          <template pp-for="item in items">
            <section key="{item.id}" data-provider-row="{item.id}">
              <globalThis.__keyedLoopThemeContext.Provider value="{item.theme}">
                <x-keyed-loop-provider-consumer item-id="{item.id}"></x-keyed-loop-provider-consumer>
              </globalThis.__keyedLoopThemeContext.Provider>
            </section>
          </template>
        </div>`,
    });
    await settle();

    const rows = () => $$("[data-provider-row]");
    const snapshots = () => (globalThis as any).__keyedLoopProviderSnapshots;

    expect(rows().map((row) => row.dataset.providerRow)).toEqual([
      "alpha",
      "beta",
    ]);
    expect(snapshots().alpha.theme).toBe("red");
    expect(snapshots().beta.theme).toBe("blue");
    expect(document.getElementById("keyed-loop-consumer-alpha")).not.toBeNull();

    const alphaRow = rows()[0];
    const betaRow = rows()[1];

    await click("#reverse-keyed-provider-items");

    expect(rows().map((row) => row.dataset.providerRow)).toEqual([
      "beta",
      "alpha",
    ]);
    expect(rows()[0]).toBe(betaRow);
    expect(rows()[1]).toBe(alphaRow);
    expect(snapshots().alpha.theme).toBe("red");
    expect(snapshots().beta.theme).toBe("blue");

    await click("#recolor-keyed-provider-items");

    expect(snapshots().alpha.theme).toBe("violet");
    expect(snapshots().beta.theme).toBe("cyan");
    expect(snapshots().alpha.renders).toBeGreaterThanOrEqual(2);
    expect(snapshots().beta.renders).toBeGreaterThanOrEqual(2);

    delete (globalThis as any).__keyedLoopThemeContext;
    delete (globalThis as any).__keyedLoopProviderSnapshots;
  });

  it("does not expose legacy pp.provideContext on the runtime", async () => {
    app.mount({
      "src/app/index.html": `<div class="runtime-without-legacy-provider">
        <script>
          globalThis.__hasLegacyProvideContext = "provideContext" in pp;
        </script>
      </div>`,
    });
    await settle();

    expect((globalThis as any).__hasLegacyProvideContext).toBe(false);

    delete (globalThis as any).__hasLegacyProvideContext;
  });

  it("rerenders descendant consumers when a provider changes without prop changes", async () => {
    (globalThis as any).__themeContext = PPUtilities.getInstance().createContext(
      "light",
    );
    (globalThis as any).__themeConsumerRenderCount = 0;

    app.mount({
      "src/components/ThemeConsumer.html": `<div class="theme-consumer">
        <script>
          globalThis.__themeConsumerRenderCount += 1;
          const theme = pp.context(globalThis.__themeContext);
        </script>

        <span id="theme-context-value">{theme}</span>
      </div>`,
      "src/app/index.html": `<!-- import ThemeConsumer from "@/components/ThemeConsumer.html" -->
        <div class="theme-provider">
          <script>
            const [theme, setTheme] = pp.state("light");

            function switchTheme() {
              setTheme("dark");
            }

            globalThis.__themeContext.Provider({ value: theme });
          </script>

          <button id="switch-theme" onclick="switchTheme()">Switch</button>

          <x-theme-consumer></x-theme-consumer>
        </div>`,
    });
    await settle();

    expect(document.getElementById("theme-context-value")?.textContent).toBe(
      "light",
    );
    expect((globalThis as any).__themeConsumerRenderCount).toBe(1);

    await click("#switch-theme");

    expect(document.getElementById("theme-context-value")?.textContent).toBe(
      "dark",
    );
    expect((globalThis as any).__themeConsumerRenderCount).toBe(2);

    delete (globalThis as any).__themeContext;
    delete (globalThis as any).__themeConsumerRenderCount;
  });

  it("does not rerender descendant consumers when the provided value is unchanged", async () => {
    (globalThis as any).__stableThemeContext = PPUtilities.getInstance().createContext(
      "light",
    );
    (globalThis as any).__stableThemeConsumerRenderCount = 0;

    app.mount({
      "src/components/StableThemeConsumer.html": `<div class="stable-theme-consumer">
        <script>
          globalThis.__stableThemeConsumerRenderCount += 1;
          const theme = pp.context(globalThis.__stableThemeContext);
        </script>

        <span id="stable-theme-context-value">{theme}</span>
      </div>`,
      "src/app/index.html": `<!-- import StableThemeConsumer from "@/components/StableThemeConsumer.html" -->
        <div class="stable-theme-provider">
          <script>
            const [theme] = pp.state("light");
            const [count, setCount] = pp.state(0);

            function increment() {
              setCount((prev) => prev + 1);
            }

            globalThis.__stableThemeContext.Provider({ value: theme });
          </script>

          <button id="increment-theme-host" onclick="increment()">{count}</button>

          <x-stable-theme-consumer></x-stable-theme-consumer>
        </div>`,
    });
    await settle();

    expect((globalThis as any).__stableThemeConsumerRenderCount).toBe(1);

    await click("#increment-theme-host");

    expect(text("#increment-theme-host")).toBe("1");
    expect(document.getElementById("stable-theme-context-value")?.textContent).toBe(
      "light",
    );
    expect((globalThis as any).__stableThemeConsumerRenderCount).toBe(1);

    delete (globalThis as any).__stableThemeContext;
    delete (globalThis as any).__stableThemeConsumerRenderCount;
  });

  it("falls back to the default when a provider stops providing a context", async () => {
    (globalThis as any).__toggleThemeContext = PPUtilities.getInstance().createContext(
      "light",
    );

    app.mount({
      "src/components/ToggleThemeConsumer.html": `<div class="toggle-theme-consumer">
        <script>
          const theme = pp.context(globalThis.__toggleThemeContext);
        </script>

        <span id="toggle-theme-context-value">{theme}</span>
      </div>`,
      "src/app/index.html": `<!-- import ToggleThemeConsumer from "@/components/ToggleThemeConsumer.html" -->
        <div class="toggle-theme-provider">
          <script>
            const [enabled, setEnabled] = pp.state(true);

            if (enabled) {
              globalThis.__toggleThemeContext.Provider({ value: "dark" });
            }

            function disableProvider() {
              setEnabled(false);
            }
          </script>

          <button id="disable-theme-provider" onclick="disableProvider()">Disable</button>

          <x-toggle-theme-consumer></x-toggle-theme-consumer>
        </div>`,
    });
    await settle();

    expect(document.getElementById("toggle-theme-context-value")?.textContent).toBe(
      "dark",
    );

    await click("#disable-theme-provider");

    expect(document.getElementById("toggle-theme-context-value")?.textContent).toBe(
      "light",
    );

    delete (globalThis as any).__toggleThemeContext;
  });

  it("falls back to the outer provider when an inner provider stops providing", async () => {
    (globalThis as any).__nestedToggleThemeContext =
      PPUtilities.getInstance().createContext("light");

    // Each consumer is handed the flag as a prop, as the page this came from
    // did: the flag changing renders both, and each still reads the provider
    // it is under.
    app.mount({
      "src/components/InnerToggleThemeConsumer.html": `<div class="inner-toggle-theme-consumer">
        <script>
          const theme = pp.context(globalThis.__nestedToggleThemeContext);
        </script>

        <span id="inner-toggle-theme-value">{theme}</span>
      </div>`,
      "src/components/OuterFallbackThemeConsumer.html": `<div class="outer-fallback-theme-consumer">
        <script>
          const theme = pp.context(globalThis.__nestedToggleThemeContext);
        </script>

        <span id="outer-fallback-theme-value">{theme}</span>
      </div>`,
      "src/app/index.html": `<!-- import InnerToggleThemeConsumer from "@/components/InnerToggleThemeConsumer.html" -->
        <!-- import OuterFallbackThemeConsumer from "@/components/OuterFallbackThemeConsumer.html" -->
        <div class="nested-toggle-theme-provider">
          <script>
            const [innerEnabled, setInnerEnabled] = pp.state(true);
            const outerTheme = "outer";
            const innerTheme = "inner";

            function disableInnerProvider() {
              setInnerEnabled(false);
            }
          </script>

          <button id="disable-inner-theme-provider" onclick="disableInnerProvider()">
            Disable Inner
          </button>

          <globalThis.__nestedToggleThemeContext.Provider value="{outerTheme}">
            <div id="outer-provider-surface">
              <globalThis.__nestedToggleThemeContext.Provider value="{innerTheme}">
                <x-inner-toggle-theme-consumer shown="{innerEnabled}"></x-inner-toggle-theme-consumer>
              </globalThis.__nestedToggleThemeContext.Provider>

              <x-outer-fallback-theme-consumer shown="{!innerEnabled}"></x-outer-fallback-theme-consumer>
            </div>
          </globalThis.__nestedToggleThemeContext.Provider>
        </div>`,
    });
    await settle();

    expect(document.getElementById("inner-toggle-theme-value")?.textContent).toBe(
      "inner",
    );

    await click("#disable-inner-theme-provider");

    expect(document.getElementById("outer-fallback-theme-value")?.textContent).toBe(
      "outer",
    );

    delete (globalThis as any).__nestedToggleThemeContext;
  });

});

describe("props read by destructuring", () => {
  it("exports props destructuring bindings with defaults to templates", async () => {
    app.mount({
      "src/components/PropsDefaultDestructure.html": `<div class="props-default-destructure">
        <script>
          const {
            title = "Untitled",
            subtitle = "Fallback subtitle",
            label: displayLabel = "Fallback label",
          } = pp.props;
        </script>

        <h2 id="props-default-title">{title}</h2>
        <p id="props-default-subtitle">{subtitle}</p>
        <span id="props-default-label">{displayLabel}</span>
      </div>`,
      "src/app/index.html": `<!-- import PropsDefaultDestructure from "@/components/PropsDefaultDestructure.html" -->
        <main>
          <x-props-default-destructure title="Hello"></x-props-default-destructure>
        </main>`,
    });
    await settle();

    expect(document.getElementById("props-default-title")?.textContent).toBe(
      "Hello",
    );
    expect(document.getElementById("props-default-subtitle")?.textContent).toBe(
      "Fallback subtitle",
    );
    expect(document.getElementById("props-default-label")?.textContent).toBe(
      "Fallback label",
    );
  });
});

describe("render phase performance stats", () => {
  it("collects opt-in render phase performance stats through pp utilities", async () => {
    (globalThis as any).__perfPassiveEffectRuns = 0;

    app.mount({
      "src/app/index.html": `<div class="perf-parent">
        <script>
          const [count, setCount] = pp.state(0);

          pp.effect(() => {
            globalThis.__perfPassiveEffectRuns += 1;
          }, [count]);

          function increment() {
            setCount((prev) => prev + 1);
          }
        </script>
        <button id="perf-button" onclick="increment()">{count}</button>
      </div>`,
    });
    await settle();

    const pp = PPUtilities.getInstance();
    const component = instanceOf($(".perf-parent"));
    const id = idOf($(".perf-parent"));
    const button = $<HTMLButtonElement>("#perf-button");

    expect(pp.getPerfStats()).toEqual({});

    pp.enablePerf();
    component.forceUpdate();
    button.click();
    await settle();

    const perfStats = pp.getPerfStats() as Record<
      string,
      {
        renderCount: number;
        phases: Record<string, { count: number; totalMs: number; maxMs: number }>;
      }
    >;

    expect(perfStats[id]).toBeDefined();
    expect(perfStats[id].renderCount).toBeGreaterThanOrEqual(2);
    expect(perfStats[id].phases.total.count).toBeGreaterThanOrEqual(2);
    expect(perfStats[id].phases.script.totalMs).toBeGreaterThanOrEqual(0);
    expect(Object.keys(perfStats[id].phases).sort()).toEqual([
      "bindEvents",
      "bindRefs",
      "bootstrapNested",
      "compile",
      "ctor",
      "ctorPipeline",
      "ctorProps",
      "ctorSerialize",
      "destroy",
      "domDiff",
      "effects",
      "layoutEffects",
      "restoreFocus",
      "script",
      "template",
      "total",
    ]);
    expect(perfStats[id].phases.effects.count).toBeGreaterThanOrEqual(1);
    expect(perfStats[id].phases.effects.maxMs).toBeGreaterThanOrEqual(0);
    expect((globalThis as any).__perfPassiveEffectRuns).toBeGreaterThanOrEqual(1);

    pp.resetPerfStats();
    expect(pp.getPerfStats()).toEqual({});

    pp.disablePerf();
    component.forceUpdate();
    expect(pp.getPerfStats()).toEqual({});

    delete (globalThis as any).__perfPassiveEffectRuns;
  });

  it("skips DOM reconciliation when state changes produce identical HTML", async () => {
    (globalThis as any).__stableProviderEffectRuns = 0;

    app.mount({
      "src/components/StableProviderChild.html": `<section class="stable-provider-child">
        <span id="stable-provider-content">Stable content</span>
      </section>`,
      "src/app/index.html": `<!-- import StableProviderChild from "@/components/StableProviderChild.html" -->
        <div
          class="stable-provider"
          data-state="expanded"
          pp-ref="rootRef"
        >
          <script>
            const rootRef = pp.ref(null);
            const [open, setOpen] = pp.state(true);

            pp.layoutEffect(() => {
              rootRef.current.dataset.state = open ? "expanded" : "collapsed";
            }, [open]);

            pp.effect(() => {
              globalThis.__stableProviderEffectRuns += 1;
            }, [open]);
          </script>

          <x-stable-provider-child></x-stable-provider-child>
          <button id="stable-provider-toggle" onclick="setOpen(!open)">
            Toggle
          </button>
        </div>`,
    });
    await settle();

    const root = $(".stable-provider");
    const id = idOf(root);
    const component = instanceOf(root);

    const initialEffectRuns = (globalThis as any).__stableProviderEffectRuns;
    const stableContent = document.getElementById("stable-provider-content");
    const toggle = $<HTMLButtonElement>("#stable-provider-toggle");

    // The render after mount writes the component below as the element that
    // is already there instead of its whole markup: one pass over the DOM,
    // and the same HTML from then on.
    component.forceUpdate();
    await settle();

    Component.setPerfEnabled(true);
    Component.resetPerfStats();

    scopeNamed(id)!.setOpen(false);
    await settle();
    expect(root.dataset.state).toBe("collapsed");

    // Event handlers resolve the component's latest scope lazily, so skipping
    // event rebinding must still let this closure observe open=false.
    toggle.click();
    await settle();

    expect(root.dataset.state).toBe("expanded");
    expect(document.getElementById("stable-provider-content")).toBe(stableContent);
    expect((globalThis as any).__stableProviderEffectRuns).toBe(
      initialEffectRuns + 2,
    );

    const stats = Component.getPerfStats()[id];
    expect(stats.renderCount).toBe(2);
    expect(stats.phases.script.count).toBe(2);
    expect(stats.phases.layoutEffects.count).toBe(2);
    expect(stats.phases.effects.count).toBe(2);
    expect(stats.phases.domDiff.count).toBe(0);
    expect(stats.phases.bindEvents.count).toBe(0);
    expect(stats.phases.bindRefs.count).toBe(2);
    expect(stats.phases.bootstrapNested.count).toBe(0);
    expect(stats.phases.restoreFocus.count).toBe(0);

    delete (globalThis as any).__stableProviderEffectRuns;
  });
});

describe("Maddex-style components", () => {
  it("responds to maddex sonner window events without pp runtime changes", async () => {
    app.mount({
      "src/components/ToastTrigger.html": `<div class="toast-trigger">
        <script>
          function showDefault() {
            window.dispatchEvent(new CustomEvent("maddex:toast", {
              detail: {
                id: "toast-default",
                title: "Event has been created.",
                description: "Friday, April 18 at 4:30 PM.",
                variant: "default",
              },
            }));
          }

          function showSuccess() {
            window.dispatchEvent(new CustomEvent("maddex:toast", {
              detail: {
                id: "toast-success",
                title: "Project synced",
                variant: "success",
                closeButton: true,
              },
            }));
          }
        </script>

        <button id="show-default-toast" onclick="showDefault()">Default</button>
        <button id="show-success-toast" onclick="showSuccess()">Success</button>
      </div>`,
      "src/components/ToastListener.html": `<div class="toast-listener">
        <script>
          const [toasts, setToasts] = pp.state([]);

          pp.effect(() => {
            const onToast = (event) => {
              const detail = event.detail || {};

              setToasts((prev) => [
                ...prev,
                {
                  id: detail.id,
                  title: detail.title,
                  variant: detail.variant || "default",
                  closeButton: Boolean(detail.closeButton),
                },
              ]);
            };

            const onDismiss = (event) => {
              const toastId = event.detail?.id;

              if (typeof toastId === "string" && toastId.trim()) {
                setToasts((prev) => prev.filter((toast) => toast.id !== toastId));
                return;
              }

              setToasts([]);
            };

            window.addEventListener("maddex:toast", onToast);
            window.addEventListener("maddex:toast-dismiss", onDismiss);

            return () => {
              window.removeEventListener("maddex:toast", onToast);
              window.removeEventListener("maddex:toast-dismiss", onDismiss);
            };
          }, []);
        </script>

        <div id="toast-output">
          <template pp-for="toast in toasts">
            <article
              key="{toast.id}"
              data-toast-id="{toast.id}"
              data-variant="{toast.variant}"
              data-close-button="{toast.closeButton ? 'true' : 'false'}"
            >
              <span class="toast-title">{toast.title}</span>
            </article>
          </template>
        </div>
      </div>`,
      "src/app/index.html": `<!-- import ToastTrigger from "@/components/ToastTrigger.html" -->
        <!-- import ToastListener from "@/components/ToastListener.html" -->
        <main>
          <x-toast-trigger></x-toast-trigger>
          <x-toast-listener></x-toast-listener>
        </main>`,
    });
    await settle();

    const output = $<HTMLDivElement>("#toast-output");

    await click("#show-default-toast");

    let toasts = Array.from(output.querySelectorAll("[data-toast-id]")) as HTMLElement[];
    expect(toasts).toHaveLength(1);
    expect(toasts[0].getAttribute("data-variant")).toBe("default");
    expect(toasts[0].querySelector(".toast-title")?.textContent).toBe(
      "Event has been created.",
    );

    await click("#show-success-toast");

    toasts = Array.from(output.querySelectorAll("[data-toast-id]")) as HTMLElement[];
    expect(toasts).toHaveLength(2);
    expect(toasts[1].getAttribute("data-variant")).toBe("success");
    expect(toasts[1].getAttribute("data-close-button")).toBe("true");

    window.dispatchEvent(
      new CustomEvent("maddex:toast-dismiss", {
        detail: {
          id: "toast-default",
        },
      }),
    );
    await settle();

    toasts = Array.from(output.querySelectorAll("[data-toast-id]")) as HTMLElement[];
    expect(toasts).toHaveLength(1);
    expect(toasts[0].querySelector(".toast-title")?.textContent).toBe(
      "Project synced",
    );

    window.dispatchEvent(
      new CustomEvent("maddex:toast-dismiss", {
        detail: {
          id: null,
        },
      }),
    );
    await settle();

    expect(output.querySelectorAll("[data-toast-id]")).toHaveLength(0);
  });

  it("keeps Maddex-style toast actions and keyed replacement stable", async () => {
    const actionSpy = vi.fn();
    const cancelSpy = vi.fn();

    (globalThis as any).__toastActionSpy = actionSpy;
    (globalThis as any).__toastCancelSpy = cancelSpy;

    app.mount({
      "src/components/ToastActionTrigger.html": `<div class="toast-action-trigger">
        <script>
          function showInitialToast() {
            window.dispatchEvent(new CustomEvent("maddex:toast", {
              detail: {
                id: "toast-action",
                title: "Invite pending",
                action: {
                  label: "Accept",
                  onClick: () => globalThis.__toastActionSpy("initial"),
                },
                cancel: {
                  label: "Dismiss",
                  onClick: () => globalThis.__toastCancelSpy("initial"),
                },
              },
            }));
          }

          function replaceToast() {
            window.dispatchEvent(new CustomEvent("maddex:toast", {
              detail: {
                id: "toast-action",
                title: "Invite updated",
                action: {
                  label: "Accept update",
                  onClick: () => globalThis.__toastActionSpy("updated"),
                },
                cancel: {
                  label: "Dismiss update",
                  onClick: () => globalThis.__toastCancelSpy("updated"),
                },
              },
            }));
          }
        </script>

        <button id="show-action-toast" onclick="showInitialToast()">Show</button>
        <button id="replace-action-toast" onclick="replaceToast()">Replace</button>
      </div>`,
      "src/components/ToastActionListener.html": `<div class="toast-action-listener">
        <script>
          const [toasts, setToasts] = pp.state([]);

          function normalizeAction(action) {
            if (!action || typeof action !== "object" || !action.label) {
              return undefined;
            }

            return {
              label: String(action.label),
              onClick: typeof action.onClick === "function" ? action.onClick : undefined,
            };
          }

          function normalizeToast(detail) {
            return {
              id: detail.id,
              title: detail.title,
              action: normalizeAction(detail.action),
              cancel: normalizeAction(detail.cancel),
            };
          }

          function handleAction(id) {
            const toast = toasts.find((entry) => entry.id === id);
            toast?.action?.onClick?.();
          }

          function handleCancel(id) {
            const toast = toasts.find((entry) => entry.id === id);
            toast?.cancel?.onClick?.();
            setToasts((prev) => prev.filter((entry) => entry.id !== id));
          }

          pp.effect(() => {
            const onToast = (event) => {
              const nextToast = normalizeToast(event.detail || {});

              setToasts((prev) => [
                nextToast,
                ...prev.filter((toast) => toast.id !== nextToast.id),
              ]);
            };

            window.addEventListener("maddex:toast", onToast);

            return () => {
              window.removeEventListener("maddex:toast", onToast);
            };
          }, []);
        </script>

        <div id="toast-action-output">
          <template pp-for="toast in toasts">
            <article key="{toast.id}" data-toast-id="{toast.id}">
              <span class="toast-title">{toast.title}</span>
              <button
                type="button"
                data-slot="toast-action"
                onclick="handleAction(toast.id)"
              >
                {toast.action?.label || ""}
              </button>
              <button
                type="button"
                data-slot="toast-cancel"
                onclick="handleCancel(toast.id)"
              >
                {toast.cancel?.label || ""}
              </button>
            </article>
          </template>
        </div>
      </div>`,
      "src/app/index.html": `<!-- import ToastActionTrigger from "@/components/ToastActionTrigger.html" -->
        <!-- import ToastActionListener from "@/components/ToastActionListener.html" -->
        <main>
          <x-toast-action-trigger></x-toast-action-trigger>
          <x-toast-action-listener></x-toast-action-listener>
        </main>`,
    });
    await settle();

    const output = $<HTMLDivElement>("#toast-action-output");

    await click("#show-action-toast");

    const toastNode = output.querySelector("[data-toast-id='toast-action']") as HTMLElement;
    expect(toastNode.querySelector(".toast-title")?.textContent).toBe("Invite pending");

    (toastNode.querySelector("[data-slot='toast-action']") as HTMLButtonElement).click();
    expect(actionSpy).toHaveBeenCalledWith("initial");

    await click("#replace-action-toast");

    const replacedToastNode = output.querySelector(
      "[data-toast-id='toast-action']",
    ) as HTMLElement;
    expect(replacedToastNode).toBe(toastNode);
    expect(replacedToastNode.querySelector(".toast-title")?.textContent).toBe(
      "Invite updated",
    );

    (replacedToastNode.querySelector("[data-slot='toast-action']") as HTMLButtonElement).click();
    (replacedToastNode.querySelector("[data-slot='toast-cancel']") as HTMLButtonElement).click();
    await settle();

    expect(actionSpy).toHaveBeenCalledWith("updated");
    expect(cancelSpy).toHaveBeenCalledWith("updated");
    expect(output.querySelector("[data-toast-id='toast-action']")).toBeNull();

    delete (globalThis as any).__toastActionSpy;
    delete (globalThis as any).__toastCancelSpy;
  });

  it("keeps Maddex-style SidebarProvider toggles synchronous without rerendering its boundary", async () => {
    document.cookie = "sidebar_state=; path=/; max-age=0";

    app.mount({
      "src/components/SidebarProvider.html": `<div id="sidebar-provider-root" data-slot="sidebar-provider" pp-ref="rootRef">
        <script>
          const SIDEBAR_KEYBOARD_SHORTCUT = "b";

          const parseBool = (value, fallback = false) => {
            if (value === true) return true;
            if (value === false) return false;
            if (value == null) return fallback;
            if (typeof value !== "string") return Boolean(value);

            const normalized = value.trim().toLowerCase();
            if (["true", "1", "yes", "on", ""].includes(normalized)) return true;
            if (["false", "0", "no", "off", "none", "null", "undefined"].includes(normalized)) return false;
            return fallback;
          };

          const rootRef = pp.ref(null);
          const initialOpen = parseBool(pp.props.defaultOpen, true);
          const openRef = pp.ref(initialOpen);
          const stateRef = pp.ref(initialOpen ? "expanded" : "collapsed");

          function syncDom() {
            const root = rootRef.current;
            if (!(root instanceof HTMLElement)) return;

            root.dataset.state = stateRef.current;
            root.dataset.open = openRef.current ? "true" : "false";

            root.querySelectorAll("[data-slot='sidebar']").forEach((node) => {
              if (!(node instanceof HTMLElement)) return;

              const collapsibleMode = (node.getAttribute("data-collapsible-mode") || "offcanvas").trim();
              node.dataset.state = stateRef.current;
              node.dataset.open = openRef.current ? "true" : "false";
              node.dataset.collapsible =
                stateRef.current === "collapsed" && collapsibleMode !== "none"
                  ? collapsibleMode
                  : "";
            });

            root.querySelectorAll("[data-slot='sidebar-menu-button'][data-tooltip-content]").forEach((node) => {
              if (!(node instanceof HTMLElement)) return;

              const tooltip = node.getAttribute("data-tooltip-content") || "";
              if (stateRef.current === "collapsed" && tooltip) {
                node.setAttribute("title", tooltip);
              } else {
                node.removeAttribute("title");
              }
            });
          }

          function updateOpen(nextOpen) {
            openRef.current = nextOpen;
            stateRef.current = nextOpen ? "expanded" : "collapsed";
            syncDom();
            document.cookie = "sidebar_state=" + nextOpen + "; path=/; max-age=604800";
          }

          function toggleSidebar() {
            updateOpen(!openRef.current);
          }

          pp.layoutEffect(() => {
            syncDom();
          }, []);

          pp.effect(() => {
            const root = rootRef.current;
            if (!(root instanceof HTMLElement)) return;

            const onClick = (event) => {
              const target = event.target instanceof Node ? event.target : null;
              const element = target instanceof Element
                ? target.closest("[data-sidebar='trigger'], [data-sidebar='rail']")
                : null;

              if (!(element instanceof HTMLElement) || !root.contains(element)) return;

              event.preventDefault();
              toggleSidebar();
            };

            const onOpenChange = (event) => {
              if (!(event instanceof CustomEvent)) return;
              event.stopPropagation();
              updateOpen(parseBool(event.detail?.open, true));
            };

            const onKeyDown = (event) => {
              const key = typeof event.key === "string" ? event.key.toLowerCase() : "";
              if (key === SIDEBAR_KEYBOARD_SHORTCUT && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                toggleSidebar();
              }
            };

            root.addEventListener("click", onClick);
            root.addEventListener("sidebar-open-change", onOpenChange);
            window.addEventListener("keydown", onKeyDown);

            return () => {
              root.removeEventListener("click", onClick);
              root.removeEventListener("sidebar-open-change", onOpenChange);
              window.removeEventListener("keydown", onKeyDown);
            };
          }, []);
        </script>

        <button id="sidebar-trigger" type="button" data-sidebar="trigger">Toggle</button>
        <aside id="sidebar-panel" data-slot="sidebar" data-collapsible-mode="offcanvas">
          <button
            id="sidebar-menu-button"
            type="button"
            data-slot="sidebar-menu-button"
            data-tooltip-content="Projects"
          >
            Projects
          </button>
        </aside>
      </div>`,
      "src/app/index.html": `<!-- import SidebarProvider from "@/components/SidebarProvider.html" -->
        <main>
          <x-sidebar-provider default-open="true"></x-sidebar-provider>
        </main>`,
    });
    await settle();

    const component = instanceOf($("#sidebar-provider-root"));
    const root = $<HTMLDivElement>("#sidebar-provider-root");
    const trigger = $<HTMLButtonElement>("#sidebar-trigger");
    const sidebar = $("#sidebar-panel");
    const menuButton = $<HTMLButtonElement>("#sidebar-menu-button");

    expect(component).toBe(instanceNamed(boundaryIdOf($("x-sidebar-provider"))!));
    expect(root.dataset.state).toBe("expanded");
    expect(sidebar.dataset.collapsible).toBe("");
    expect(menuButton.hasAttribute("title")).toBe(false);

    Component.setPerfEnabled(true);
    Component.resetPerfStats();

    trigger.click();
    await settle();

    expect(root.dataset.state).toBe("collapsed");
    expect(sidebar.dataset.collapsible).toBe("offcanvas");
    expect(menuButton.getAttribute("title")).toBe("Projects");

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true }),
    );
    await settle();

    expect(root.dataset.state).toBe("expanded");
    expect(menuButton.hasAttribute("title")).toBe(false);

    root.dispatchEvent(
      new CustomEvent("sidebar-open-change", {
        detail: { open: false },
        bubbles: true,
      }),
    );
    await settle();

    expect(root.dataset.state).toBe("collapsed");
    expect(Component.getPerfStats()).toEqual({});

    component.destroy();

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true }),
    );
    await settle();

    expect(root.dataset.state).toBe("collapsed");
  });
});
