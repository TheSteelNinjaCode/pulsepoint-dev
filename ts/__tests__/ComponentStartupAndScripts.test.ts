import { afterEach, describe, expect, it, vi } from "vitest";

import { Component } from "../Component.js";
import { boundaryIdOf } from "../ComponentBoundary.js";
import { EventManager } from "../EventManager.js";
import { ComponentInit, PPUtilities } from "../pp-utilities.js";
import { resetPulsePointInstance } from "../test-reset.js";

import { $, $$, createAppHarness, settle, text, type AppFiles } from "./fixtures/app-harness.js";
import { instanceNamed, scopeNamed } from "./fixtures/components.js";

const app = createAppHarness();

// Whether a script can observe only `pp.props` is proven from its source. A
// script compiled ahead of time has no source in the page and always gets the
// full runtime, so the tests that hold the props-only path (or run a script
// that only the source compiler can run: `eval`, `arguments`) mount with the
// source compiler, also under `npm run test:compiled`.
const sourceApp = createAppHarness({ compiled: false });

// The page that replaces the one `app` mounted, in the tests that hold what a
// replaced page leaves behind.
const nextApp = createAppHarness();

const flushMicrotasks = async () => {
  await Promise.resolve();
};

const flushAnimationFrame = async () => {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
};

/** Whether a sheet the document adopted holds transitions still, as a page being put in has. */
const transitionsHeld = () =>
  document.adoptedStyleSheets.some((sheet) =>
    Array.from(sheet.cssRules).some((rule) => rule.cssText.includes("transition: none")),
  );

const idOf = (el: Element) => boundaryIdOf(el)!;
const instanceOf = (el: Element) => instanceNamed(idOf(el)) as any;
const scopeOf = (el: Element) => scopeNamed(idOf(el));

/** The route's page: the element whose body is what `src/app/index.html` wrote. */
const page = () => $("pulse-route-0");

/**
 * Puts the page in the document as a server sends it, and stops there: the
 * test starts the runtime itself with `pp.mount()`, as a served page does.
 */
const serve = (files: AppFiles) => {
  const boot = vi.spyOn(ComponentInit, "bootstrap").mockImplementationOnce(() => undefined);
  try {
    app.mount(files);
  } finally {
    boot.mockRestore();
  }
};

afterEach(() => {
  try {
    app.teardown();
  } finally {
    try {
      nextApp.teardown();
    } finally {
      try {
        sourceApp.teardown();
      } finally {
        Component.resetPerfStats();
        Component.setPerfEnabled(false);
        vi.restoreAllMocks();
      }
    }
  }
});

describe("what a component allocates for itself", () => {
  it("keeps optional managers unallocated for a featureless rendered leaf", async () => {
    app.mount({
      "src/components/Leaf.html": `<article>
        <script>const label = pp.props.label;</script>
        <span>{label}</span>
      </article>`,
      "src/app/index.html": `<!-- import Leaf from "@/components/Leaf.html" -->
        <main><x-leaf label="Leaf"></x-leaf></main>`,
    });
    await settle();

    const root = $("x-leaf");
    const id = idOf(root);
    const component = instanceOf(root);

    expect(root.textContent?.trim()).toBe("Leaf");
    expect(component._traversalManager).toBeNull();
    expect(component._eventManager).toBeNull();
    expect(component.pendingEventElements).toBeNull();
    expect(component.__ppLoopValueIds.size).toBe(0);
    expect(component.__ppContextTokenCaptureFn).toBeNull();
    expect(component.__ppContextValueCaptureFn).toBeNull();
    expect(component.__ppLoopCaptureFn).toBeNull();
    expect(component._refEvalFnCache).toBeNull();
    expect(component.tagEvaluation.interpolationCache).toBeNull();
    expect(component.tagEvaluation.scopeEvalCache).toBeNull();
    expect(component.tagEvaluation.propEvalCache).toBeNull();
    expect(component.propsOnlyRuntime).toBe(true);
    expect(Object.keys(component._cachedHooksAPI)).toEqual(["props"]);
    // No hooks were built; the runtime is the props plus the public API, as
    // the scope's `pp` for inline handlers (`pp.rpc(...)`).
    expect(component.hooksSystem).toBeNull();
    expect(component._cachedRuntimeAPI.props).toBe(component._cachedHooksAPI.props);
    expect(typeof component._cachedRuntimeAPI.rpc).toBe("function");
    expect(component._cachedRuntimeAPI.state).toBeUndefined();

    const captureStores = [
      component.__ppContextTokenStore,
      component.__ppContextValueStore,
    ];
    captureStores.forEach((store) => {
      expect(store).toBe(captureStores[0]);
      expect(store.size).toBe(0);
    });

    component.destroy();

    expect(component._traversalManager).toBeNull();
    expect(component._eventManager).toBeNull();
    expect(instanceNamed(id)).toBeUndefined();
  });

  it("copies shared capture storage before the first component-local write", async () => {
    app.mount({
      "src/components/CowA.html": `<article><span>A</span></article>`,
      "src/components/CowB.html": `<article><span>B</span></article>`,
      "src/app/index.html": `<!-- import CowA from "@/components/CowA.html" -->
        <!-- import CowB from "@/components/CowB.html" -->
        <main><x-cow-a></x-cow-a><x-cow-b></x-cow-b></main>`,
    });
    await settle();

    const first = instanceOf($("x-cow-a"));
    const second = instanceOf($("x-cow-b"));
    const captureCases = [
      ["createContextTokenCaptureFunction", "__ppContextTokenStore", {}],
      ["createContextValueCaptureFunction", "__ppContextValueStore", "context"],
    ] as const;

    captureCases.forEach(([factoryName, storeName, value]) => {
      expect(first[storeName]).toBe(second[storeName]);
      first[factoryName]()(value);
      expect(first[storeName]).not.toBe(second[storeName]);
      expect(first[storeName].size).toBe(1);
      expect(second[storeName].size).toBe(0);
    });

    expect(first.__ppLoopValueIds).toBe(second.__ppLoopValueIds);
    first.createLoopCaptureFunction()("loop");
    expect(first.__ppLoopValueIds).not.toBe(second.__ppLoopValueIds);
    expect(first.__ppLoopValueIds.size).toBe(1);
    expect(second.__ppLoopValueIds.size).toBe(0);

    first.destroy();
    second.destroy();
  });

  it("keeps the full runtime whenever a script can observe pp dynamically", async () => {
    const cases = [
      ["alias", "const runtime = pp; const label = runtime.props.label;"],
      [
        "arguments",
        "const runtime = arguments[0]; const label = runtime.props.label;",
      ],
      ["eval", 'const label = eval("pp.props.label");'],
      ["escaped", "const label = p\\u0070.props.label;"],
      [
        "this",
        "const runtime = this._cachedRuntimeAPI; const label = runtime.props.label;",
      ],
    ];

    for (const [suffix, script] of cases) {
      sourceApp.mount({
        "src/components/Leaf.html": `<article data-case="${suffix}">
          <script>${script}</script>
          <span>{label}</span>
        </article>`,
        "src/app/index.html": `<!-- import Leaf from "@/components/Leaf.html" -->
          <main><x-leaf label="Leaf"></x-leaf></main>`,
      });
      await settle();

      const component = instanceOf($("x-leaf"));

      expect(document.querySelector("span")?.textContent).toBe("Leaf");
      expect(component.propsOnlyRuntime).toBe(false);
      expect(typeof component._cachedHooksAPI.state).toBe("function");
      expect(component._cachedRuntimeAPI).not.toBe(component._cachedHooksAPI);
      expect(sourceApp.console).toEqual([]);
      component.destroy();
      sourceApp.teardown();
    }
  });

  it("renders a scriptless wrapper whose binding fails, reporting it, without a string", async () => {
    const compileSpy = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
    app.mount({
      "src/components/Shell.html": `<div>
        <p class="{twMerge('base', 'active')}">Static label</p>
      </div>`,
      "src/app/index.html": `<!-- import Shell from "@/components/Shell.html" -->
        <main><x-shell></x-shell></main>`,
    });
    await settle();

    const component = instanceOf($("x-shell"));

    expect(text("x-shell p")).toBe("Static label");
    expect(compileSpy.mock.calls.some(([template]) => String(template).includes("twMerge"))).toBe(false);
    expect(app.console).toEqual([
      expect.stringContaining(`error: [PP-ERROR] Template Expression Failed: "twMerge('base', 'active')"`),
    ]);
    app.console.length = 0;

    component.destroy();
  });
});

describe("starting the runtime on a served page", () => {
  it("keeps the global pp getter side-effect free until mount is called", () => {
    serve({
      "src/app/index.html": `<div>
        <script>
          const label = "ready";
        </script>
        <span id="microtask-label">{label}</span>
      </div>`,
    });

    resetPulsePointInstance();
    (globalThis as any).pp = null;

    const mountSpy = vi.spyOn(PPUtilities.prototype, "mount");

    try {
      const pp = (globalThis as any).pp;

      expect(pp).toBeTruthy();
      expect(mountSpy).not.toHaveBeenCalled();
      expect(document.getElementById("microtask-label")).toBeNull();
      expect(document.querySelector("script[pp-app]")).toBeTruthy();

      pp.mount();

      expect(mountSpy).toHaveBeenCalledTimes(1);
      expect(document.getElementById("microtask-label")?.textContent).toBe("ready");
    } finally {
      mountSpy.mockRestore();
    }
  });

  it("keeps the document cloaked until initial script bindings are rendered", async () => {
    serve({
      "src/app/index.html": `<div>
        <script>
          const buttonClass = "ready-button";
          const label = "Ready";
        </script>
        <button id="hydration-button" class="{buttonClass}">{label}</button>
      </div>`,
    });

    PPUtilities.getInstance().mount();

    const button = document.getElementById(
      "hydration-button",
    ) as HTMLButtonElement;

    expect(button.className).toBe("ready-button");
    expect(button.textContent).toBe("Ready");
    expect(document.body.style.opacity).toBe("0");
    expect(document.body.style.pointerEvents).toBe("none");
    expect(document.body.getAttribute("aria-busy")).toBe("true");
    expect(document.body.hasAttribute("inert")).toBe(true);
    expect(transitionsHeld()).toBe(true);
    expect(document.getElementById("pp-disable-transitions")).toBeNull();

    await flushAnimationFrame();

    expect(document.body.getAttribute("style")).toBeNull();
    expect(document.body.style.transition).toBe("");
    expect(document.body.hasAttribute("aria-busy")).toBe(false);
    expect(document.body.hasAttribute("inert")).toBe(false);
    expect(transitionsHeld()).toBe(true);
    expect(document.getElementById("pp-disable-transitions")).toBeNull();

    await flushAnimationFrame();

    expect(transitionsHeld()).toBe(false);
  });

  it("materializes a deferred plain script without native browser execution", () => {
    (globalThis as any).__plainScriptExecutions = 0;
    serve({
      "src/app/index.html": `<div>
        <script>
          globalThis.__plainScriptExecutions += 1;
          const label = "ready";
        </script>
        <span id="deferred-plain-script-output">{label}</span>
      </div>`,
    });

    try {
      // Served, the script is data: the browser has run nothing.
      expect((globalThis as any).__plainScriptExecutions).toBe(0);

      PPUtilities.getInstance().mount();

      expect((globalThis as any).__plainScriptExecutions).toBe(1);
      expect(
        document.getElementById("deferred-plain-script-output")?.textContent,
      ).toBe("ready");
    } finally {
      delete (globalThis as any).__plainScriptExecutions;
    }
  });

  it("removes server-authored body cloak styles after the first hydration reveal", async () => {
    document.body.setAttribute(
      "style",
      [
        "padding: 1px",
        "opacity: 0",
        "pointer-events: none",
        "user-select: none",
        "transition: opacity 0.18s ease-out",
      ].join("; "),
    );

    try {
      serve({
        "src/app/index.html": `<div>
          <script>
            const label = "Visible";
          </script>
          <span id="server-hydration-label">{label}</span>
        </div>`,
      });

      PPUtilities.getInstance().mount();

      expect(document.body.style.opacity).toBe("0");
      expect(document.body.style.pointerEvents).toBe("none");
      expect(document.body.style.userSelect).toBe("none");

      await flushAnimationFrame();

      expect(document.getElementById("server-hydration-label")?.textContent).toBe(
        "Visible",
      );
      expect(document.body.style.padding).toBe("1px");
      expect(document.body.style.opacity).toBe("");
      expect(document.body.style.pointerEvents).toBe("");
      expect(document.body.style.userSelect).toBe("");
      expect(document.body.style.transition).toBe("");
      expect(document.body.hasAttribute("aria-busy")).toBe(false);
      expect(document.body.hasAttribute("inert")).toBe(false);
    } finally {
      document.body.removeAttribute("style");
    }
  });

  it("enables SPA navigation without a body opt-in attribute", () => {
    const addEventListenerSpy = vi.spyOn(document, "addEventListener");

    try {
      serve({
        "src/app/index.html": `<div>
          <script>
            const label = "SPA";
          </script>
          <span>{label}</span>
        </div>`,
      });

      PPUtilities.getInstance().mount();

      expect(text("span")).toBe("SPA");
      expect(
        addEventListenerSpy.mock.calls.some(([eventName]) => eventName === "click"),
      ).toBe(true);
    } finally {
      addEventListenerSpy.mockRestore();
    }
  });
});

describe("a component's script and handlers", () => {
  it("uses a plain owned script tag for component render scope", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <template pp-for="item in navItems">
          <button hidden="{!isOpen(item.href)}">{item.name}</button>
        </template>

        <script>
          const navItems = [{ href: "/dashboard", name: "Overview" }];
          function isOpen(href) {
            return href === "/dashboard";
          }
        </script>
      </div>`,
    });
    await settle();

    const button = $<HTMLButtonElement>("button");

    expect(button.textContent).toBe("Overview");
    expect(button.hidden).toBe(false);
    expect(app.console.filter((line) => line.startsWith("error: "))).toEqual([]);

    instanceOf(page()).destroy();
  });

  it("binds events from the pending element set on every bind call", async () => {
    // There is no fallback subtree scan any more: bindEvents REQUIRES the
    // caller's element set, so the pin is that every call passes one.
    const bindSpy = vi.spyOn(EventManager.prototype, "bindEvents");

    app.mount({
      "src/app/index.html": `<div>
        <script>
          const [count, setCount] = pp.state(0);
          function increment() {
            setCount((prev) => prev + 1);
          }
        </script>
        <button id="increment" onclick="increment()">{count}</button>
      </div>`,
    });

    const component = instanceOf(page());
    const button = $<HTMLButtonElement>("#increment");

    expect(button.textContent).toBe("0");
    expect(bindSpy).toHaveBeenCalled();
    expect(bindSpy.mock.calls[0][0]).toBeInstanceOf(Set);

    button.click();
    await flushMicrotasks();

    expect(button.textContent).toBe("1");
    expect(bindSpy.mock.calls.every((call) => call[0] instanceof Set)).toBe(true);

    component.destroy();
  });

  it("supports raw inline event expressions with state setters", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <script>
          const [count, setCount] = pp.state(0);
        </script>
        <button id="increment" onclick="setCount(count + 1)">{count}</button>
      </div>`,
    });

    const component = instanceOf(page());
    const button = $<HTMLButtonElement>("#increment");

    expect(button.textContent).toBe("0");

    button.click();
    await flushMicrotasks();

    expect(app.console.filter((line) => line.startsWith("error: "))).toEqual([]);
    expect(button.textContent).toBe("1");

    component.destroy();
  });

  it("keeps server-protected escaped braces literal in code examples", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <pre>{user}</pre>
        <pre>&#123;user&#125;</pre>
        <code>&#123;user&#125;</code>
        <pre><code>&#123;user&#125;</code></pre>
        <script>
          const [user] = pp.state("Jane Doe");
        </script>
      </div>`,
    });
    await settle();

    const preElements = $$("pre");

    expect(preElements[0]?.textContent).toBe("Jane Doe");
    expect(preElements[1]?.textContent).toBe("{user}");
    expect($("code")?.textContent).toBe("{user}");
    expect($("pre code")?.textContent).toBe("{user}");

    instanceOf(page()).destroy();
  });

  it("keeps server-protected escaped braces literal in a scriptless component", async () => {
    // The static-markup reuse path skips the compiler entirely, which is only
    // safe when the markup holds nothing that still needs compiling. A brace
    // reference does: the server writes a value's brace as `&#123;`, and only
    // the compiler resolves it. A docs page is exactly this shape -- code
    // samples, no script.
    app.mount({
      "src/components/Sample.html": `<div>
        <pre>&#123;user&#125;</pre>
        <code data-sample="&#123;user&#125;">&lbrace;user&rbrace;</code>
      </div>`,
      "src/app/index.html": `<!-- import Sample from "@/components/Sample.html" -->
        <main><x-sample></x-sample></main>`,
    });
    await settle();

    const root = $("x-sample");

    expect(root.querySelector("pre")?.textContent).toBe("{user}");
    expect(root.querySelector("code")?.textContent).toBe("{user}");
    expect(root.querySelector("code")?.getAttribute("data-sample")).toBe(
      "{user}",
    );

    instanceOf(root).destroy();
  });
});

describe("controlled native inputs", () => {
  it("supports React-style controlled date inputs with initially empty state", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <input
          id="date-input"
          type="date"
          value="{dateInput}"
          oninput="setDateInput(event.target.value)"
        >
        <p id="date-preview">{dateInput}</p>

        <script>
          const [dateInput, setDateInput] = pp.state();
        </script>
      </div>`,
    });

    const component = instanceOf(page());
    const input = $<HTMLInputElement>("#date-input");
    const preview = $<HTMLParagraphElement>("#date-preview");

    expect(input.value).toBe("");
    expect(preview.textContent).toBe("");
    expect(input.hasAttribute("oninput")).toBe(false);

    input.value = "2026-05-14";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await flushMicrotasks();

    expect(input.value).toBe("2026-05-14");
    expect(preview.textContent).toBe("2026-05-14");
    expect(input.hasAttribute("oninput")).toBe(false);

    component.destroy();
  });

  it("defers controlled writes while native date inputs are focused", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <input
          id="focused-date-input"
          type="date"
          value="{dateInput}"
          oninput="setDateInput(event.target.value)"
        >
        <p id="focused-date-preview">{dateInput}</p>

        <script>
          const [dateInput, setDateInput] = pp.state("");
        </script>
      </div>`,
    });

    const component = instanceOf(page());
    const input = $<HTMLInputElement>("#focused-date-input");
    const preview = $<HTMLParagraphElement>("#focused-date-preview");
    const valueSetterSpy = vi.spyOn(input, "value", "set");

    try {
      input.focus();
      input.value = "0002-08-09";
      valueSetterSpy.mockClear();
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await flushMicrotasks();

      expect(preview.textContent).toBe("");
      expect(valueSetterSpy).not.toHaveBeenCalled();

      input.blur();
      await flushMicrotasks();

      expect(preview.textContent).toBe("0002-08-09");
    } finally {
      valueSetterSpy.mockRestore();
      component.destroy();
    }
  });

  it("applies the latest deferred date-like controlled value on blur", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <input
          id="latest-focused-date-input"
          type="date"
          value="{dateInput}"
        >
        <p id="latest-focused-date-preview">{dateInput}</p>

        <script>
          const [dateInput, setDateInput] = pp.state("2026-01-01");
        </script>
      </div>`,
    });

    const component = instanceOf(page());
    const input = $<HTMLInputElement>("#latest-focused-date-input");
    const preview = $<HTMLParagraphElement>("#latest-focused-date-preview");
    const scope = scopeOf(page());

    expect(typeof scope?.setDateInput).toBe("function");

    input.focus();
    scope?.setDateInput("2026-02-02");
    scope?.setDateInput("2026-03-03");
    await flushMicrotasks();

    expect(preview.textContent).toBe("2026-03-03");
    expect(input.value).toBe("2026-01-01");

    input.blur();
    await flushMicrotasks();

    expect(input.value).toBe("2026-03-03");

    component.destroy();
  });

  it("does not refocus native date inputs during controlled rerenders", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <input
          id="date-focus-input"
          type="date"
          value="{dateInput}"
          oninput="setDateInput(event.target.value)"
        >
        <p>{dateInput}</p>

        <script>
          const [dateInput, setDateInput] = pp.state("");
        </script>
      </div>`,
    });

    const component = instanceOf(page());
    const input = $<HTMLInputElement>("#date-focus-input");
    const focusSpy = vi.spyOn(input, "focus");
    const scope = scopeOf(page());

    try {
      input.focus();
      focusSpy.mockClear();

      expect(typeof scope?.setDateInput).toBe("function");
      scope?.setDateInput("0002-08-09");
      await flushMicrotasks();

      expect(document.activeElement).toBe(input);
      expect(focusSpy).not.toHaveBeenCalled();
    } finally {
      focusSpy.mockRestore();
      component.destroy();
    }
  });

  it("does not refocus active controlled search inputs during input rerenders", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <script>
          const [value, setValue] = pp.state("");
        </script>
        <input
          id="search-focus-input"
          type="search"
          value="{value}"
          oninput="setValue(event.target.value)"
        >
        <p id="search-focus-preview">{value}</p>
      </div>`,
    });

    const component = instanceOf(page());
    const input = $<HTMLInputElement>("#search-focus-input");
    const preview = $<HTMLParagraphElement>("#search-focus-preview");
    const focusSpy = vi.spyOn(input, "focus");

    try {
      input.focus();
      focusSpy.mockClear();

      input.value = "abc";
      input.setSelectionRange(3, 3);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await flushMicrotasks();

      expect(document.activeElement).toBe(input);
      expect(focusSpy).not.toHaveBeenCalled();
      expect(input.value).toBe("abc");
      expect(input.selectionStart).toBe(3);
      expect(input.selectionEnd).toBe(3);
      expect(preview.textContent).toBe("abc");
    } finally {
      focusSpy.mockRestore();
      component.destroy();
    }
  });

  // The input is a child component's own root, controlled by the page: the
  // value it shows and the handler it calls are the page's, passed as props.
  const SEARCH_INPUT = (id: string) => `<input
    id="${id}"
    type="search"
    value="{pp.props.value}"
    oninput="pp.props.onInput(event.target.value)"
  >`;

  it("preserves caret for focused controlled search inputs that are a child component's root", async () => {
    app.mount({
      "src/components/SearchInput.html": SEARCH_INPUT("search-boundary-input"),
      "src/app/index.html": `<!-- import SearchInput from "@/components/SearchInput.html" -->
        <div>
          <script>
            const [value, setValue] = pp.state("");
          </script>
          <x-search-input value="{value}" on-input="{setValue}"></x-search-input>
          <p id="search-boundary-preview">{value}</p>
        </div>`,
    });

    const component = instanceOf(page());
    const input = $<HTMLInputElement>("#search-boundary-input");
    const preview = $<HTMLParagraphElement>("#search-boundary-preview");

    input.focus();
    input.value = "abcd";
    input.setSelectionRange(4, 4);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flushMicrotasks();

    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("abcd");
    expect(input.selectionStart).toBe(4);
    expect(input.selectionEnd).toBe(4);
    expect(preview.textContent).toBe("abcd");

    component.destroy();
  });

  it("does not clobber a child component's root input with stale empty controlled writes", async () => {
    app.mount({
      "src/components/SearchInput.html": SEARCH_INPUT("search-boundary-write-input"),
      "src/app/index.html": `<!-- import SearchInput from "@/components/SearchInput.html" -->
        <div>
          <script>
            const [value, setValue] = pp.state("");
          </script>
          <x-search-input value="{value}" on-input="{setValue}"></x-search-input>
        </div>`,
    });

    const component = instanceOf(page());
    const input = $<HTMLInputElement>("#search-boundary-write-input");
    const valueSetterSpy = vi.spyOn(input, "value", "set");

    try {
      input.focus();
      input.value = "b";
      valueSetterSpy.mockClear();

      input.dispatchEvent(new Event("input", { bubbles: true }));
      await flushMicrotasks();

      expect(input.value).toBe("b");
      expect(scopeOf(page())?.value).toBe("b");
      expect(
        valueSetterSpy.mock.calls.some(([nextValue]) => nextValue === ""),
      ).toBe(false);
    } finally {
      valueSetterSpy.mockRestore();
      component.destroy();
    }
  });
});

describe("a page replaced by another page", () => {
  // A component's id is minted per element and never handed out again, so the
  // page that replaces a destroyed one is a new instance under a new id: the
  // old id is gone from the registry and nothing of the old page reaches it.
  it("binds the new page's script and handlers when a page is replaced by one with the same markup", async () => {
    // The first page's script never declares `setCount`; the second's does,
    // under the very same handler text.
    app.mount({
      "src/app/index.html": `<div>
        <script>
          const [count] = pp.state(0);
        </script>
        <button id="increment" onclick="setCount(count + 1)">{count}</button>
      </div>`,
    });

    const firstId = idOf(page());
    const firstComponent = instanceOf(page());

    firstComponent.destroy();

    nextApp.mount({
      "src/app/index.html": `<div>
        <script>
          const [count, setCount] = pp.state(0);
        </script>
        <button id="increment" onclick="setCount(count + 1)">{count}</button>
      </div>`,
    });

    const secondId = idOf(page());
    const secondComponent = instanceOf(page());
    const button = $<HTMLButtonElement>("#increment");

    expect(secondId).not.toBe(firstId);
    expect(secondComponent).not.toBe(firstComponent);
    expect(instanceNamed(firstId)).toBeUndefined();

    button.click();
    await flushMicrotasks();

    expect(nextApp.console.filter((line) => line.startsWith("error: "))).toEqual([]);
    expect(button.textContent).toBe("1");

    secondComponent.destroy();
  });

  it("starts the replacing page from fresh hook state after the first page is destroyed", async () => {
    const COUNTER_PAGE = `<div>
      <script>
        const [count, setCount] = pp.state(0);
      </script>
      <button id="remount-counter" onclick="setCount(count + 1)">{count}</button>
    </div>`;

    app.mount({ "src/app/index.html": COUNTER_PAGE });

    const firstId = idOf(page());
    const firstComponent = instanceOf(page());
    const firstButton = $<HTMLButtonElement>("#remount-counter");

    firstButton.click();
    await flushMicrotasks();

    expect(firstButton.textContent).toBe("1");

    firstComponent.destroy();

    expect(firstComponent.destroyed).toBe(true);
    expect(instanceNamed(firstId)).toBeUndefined();

    nextApp.mount({ "src/app/index.html": COUNTER_PAGE });

    const secondId = idOf(page());
    const secondComponent = instanceOf(page());
    const secondButton = $<HTMLButtonElement>("#remount-counter");

    expect(secondId).not.toBe(firstId);
    expect(secondComponent).not.toBe(firstComponent);
    expect(instanceNamed(firstId)).toBeUndefined();
    expect(secondButton).not.toBe(firstButton);
    expect(secondButton.textContent).toBe("0");

    secondButton.click();
    await flushMicrotasks();

    expect(secondButton.textContent).toBe("1");

    secondComponent.destroy();
  });

  it("clears registry entries and pending updates across page replacement", async () => {
    const renderLog: string[] = [];

    (globalThis as any).__navigationReplacementRenderLog = renderLog;

    app.mount({
      "src/app/index.html": `<div>
        <script>
          const [label, setLabel] = pp.state("old");
          globalThis.__navigationReplacementRenderLog.push(label);

          function queueOldUpdate() {
            setLabel("stale-old-update");
          }
        </script>
        <span id="navigation-output">{label}</span>
      </div>`,
    });

    const firstId = idOf(page());
    const firstComponent = instanceOf(page());
    const oldScope = scopeOf(page());

    expect(typeof oldScope?.queueOldUpdate).toBe("function");
    oldScope?.queueOldUpdate();
    firstComponent.destroy();

    expect(firstComponent.destroyed).toBe(true);
    expect(scopeNamed(firstId)).toBeUndefined();
    expect(instanceNamed(firstId)).toBeUndefined();

    nextApp.mount({
      "src/app/index.html": `<div>
        <script>
          const [label] = pp.state("new");
          globalThis.__navigationReplacementRenderLog.push(label);
        </script>
        <strong id="navigation-output">{label}</strong>
      </div>`,
    });

    const secondId = idOf(page());
    const secondComponent = instanceOf(page());

    await flushMicrotasks();

    expect(secondId).not.toBe(firstId);
    expect(secondComponent).not.toBe(firstComponent);
    expect(instanceNamed(firstId)).toBeUndefined();
    expect(scopeNamed(firstId)).toBeUndefined();

    const output = $("#navigation-output");
    expect(output.tagName).toBe("STRONG");
    expect(output.textContent).toBe("new");
    expect(renderLog).toEqual(["old", "new"]);
    expect(scopeOf(page())?.label).toBe("new");

    secondComponent.destroy();
    delete (globalThis as any).__navigationReplacementRenderLog;
  });
});
