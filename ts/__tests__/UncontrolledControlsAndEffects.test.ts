import { afterEach, describe, expect, it, vi } from "vitest";

import { boundaryIdOf, closestBoundary } from "../ComponentBoundary.js";
import { $, createAppHarness } from "./fixtures/app-harness.js";
import { instanceNamed } from "./fixtures/components.js";

// Converted from Component.test.ts (destroy, effect ordering, batching, rerender guards, keyed reorder). Each page is
// one authored file; the instance a test destroys or inspects is read from
// the element the page mounted as.

const app = createAppHarness();

afterEach(() => app.teardown());

const flushMicrotasks = async () => {
  await Promise.resolve();
};

const byId = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;

/** The id the runtime minted for the component that renders `selector`. */
const componentIdAt = (selector: string): string =>
  boundaryIdOf(closestBoundary($(selector))!)!;

/** Mounts one page and returns the component it became. */
function mountPage(html: string, files: Record<string, string> = {}) {
  app.mount({ ...files, "src/app/index.html": html });
  const id = componentIdAt("pulse-route-0");
  return { id, component: instanceNamed(id) };
}

/** What `console.error` was called with, arguments as they were passed. */
const errorCalls = () => vi.mocked(console.error).mock.calls;

describe("destroying a component", () => {
  it("runs effect cleanups and unregisters the instance when a component is destroyed", async () => {
    const effectCleanup = vi.fn();
    const layoutCleanup = vi.fn();

    (globalThis as any).__effectCleanupSpy = effectCleanup;
    (globalThis as any).__layoutCleanupSpy = layoutCleanup;

    try {
      const { id, component } = mountPage(`
        <div class="page">
          <script>
            pp.effect(() => {
              return () => {
                globalThis.__effectCleanupSpy();
              };
            }, []);

            pp.layoutEffect(() => {
              return () => {
                globalThis.__layoutCleanupSpy();
              };
            }, []);
          </script>
          <span>Cleanup target</span>
        </div>
      `);

      expect(component).toBeDefined();
      expect(instanceNamed(id)).toBe(component);

      await flushMicrotasks();

      component.destroy();

      expect(effectCleanup).toHaveBeenCalledTimes(1);
      expect(layoutCleanup).toHaveBeenCalledTimes(1);
      expect(instanceNamed(id)).toBeUndefined();
    } finally {
      delete (globalThis as any).__effectCleanupSpy;
      delete (globalThis as any).__layoutCleanupSpy;
    }
  });

  it("does not run passive effects that were scheduled before destroy", async () => {
    const effectSpy = vi.fn();
    const cleanupSpy = vi.fn();

    (globalThis as any).__destroyBeforePassiveEffectSpy = effectSpy;
    (globalThis as any).__destroyBeforePassiveCleanupSpy = cleanupSpy;

    try {
      const { id, component } = mountPage(`
        <div class="page">
          <script>
            pp.effect(() => {
              globalThis.__destroyBeforePassiveEffectSpy();
              return () => {
                globalThis.__destroyBeforePassiveCleanupSpy();
              };
            }, []);
          </script>
          <span>Pending passive effect</span>
        </div>
      `);

      component.destroy();
      await flushMicrotasks();

      expect(effectSpy).not.toHaveBeenCalled();
      expect(cleanupSpy).not.toHaveBeenCalled();
      expect(instanceNamed(id)).toBeUndefined();
    } finally {
      delete (globalThis as any).__destroyBeforePassiveEffectSpy;
      delete (globalThis as any).__destroyBeforePassiveCleanupSpy;
    }
  });

  it("does not crash or resurrect when destroyed during an event handler", async () => {
    let pageId = "";
    (globalThis as any).__destroyDuringEvent = () => {
      instanceNamed(pageId)?.destroy?.();
    };

    try {
      const { id, component } = mountPage(`
        <div class="page">
          <script>
            const [count, setCount] = pp.state(0);

            function destroySelf() {
              globalThis.__destroyDuringEvent();
              setCount((value) => value + 1);
            }
          </script>

          <button id="destroy-during-event-button" onclick="destroySelf()">
            Destroy
          </button>
          <span id="destroy-during-event-count">{count}</span>
        </div>
      `);
      pageId = id;
      const button = byId<HTMLButtonElement>("destroy-during-event-button");

      expect(() => button.click()).not.toThrow();
      await flushMicrotasks();

      expect(app.console.filter((line) => line.startsWith("error: "))).toEqual([]);
      expect(instanceNamed(id)).toBeUndefined();
      expect(component["renderCount"]).toBe(1);
    } finally {
      delete (globalThis as any).__destroyDuringEvent;
    }
  });

  it("clears mounted refs when a component is destroyed", () => {
    const callbackRefSpy = vi.fn();

    (globalThis as any).__destroyRefCallbackSpy = callbackRefSpy;

    try {
      const { component } = mountPage(`
        <div class="page">
          <script>
            const refs = {
              field: pp.ref(null),
            };

            globalThis.__destroyPlainRefObject = refs.field;

            function callbackRef(node) {
              globalThis.__destroyRefCallbackSpy(node ? node.id : null);
            }
          </script>

          <input id="destroy-ref-object" pp-ref="{refs.field}" value="plain">
          <input id="destroy-ref-callback" pp-ref="{callbackRef}" value="captured">
        </div>
      `);
      const plainRef = (globalThis as any).__destroyPlainRefObject as {
        current: HTMLInputElement | null;
      };

      expect(plainRef.current?.id).toBe("destroy-ref-object");
      expect(callbackRefSpy).toHaveBeenLastCalledWith("destroy-ref-callback");

      component.destroy();

      expect(plainRef.current).toBeNull();
      expect(callbackRefSpy).toHaveBeenLastCalledWith(null);
    } finally {
      delete (globalThis as any).__destroyPlainRefObject;
      delete (globalThis as any).__destroyRefCallbackSpy;
    }
  });
});

describe("effect ordering and batching", () => {
  it("runs layout effects after refs are committed and defers passive effects", async () => {
    const lifecycleLog: Array<{ phase: string; refId: string | null }> = [];

    (globalThis as any).__layoutLifecycleLog = lifecycleLog;

    try {
      const { component } = mountPage(`
        <div class="page">
          <script>
            const inputRef = pp.ref(null);

            pp.layoutEffect(() => {
              globalThis.__layoutLifecycleLog.push({
                phase: "layout",
                refId: inputRef.current?.id ?? null,
              });
            }, []);

            pp.effect(() => {
              globalThis.__layoutLifecycleLog.push({
                phase: "effect",
                refId: inputRef.current?.id ?? null,
              });
            }, []);
          </script>
          <input id="layout-order-input" pp-ref="inputRef" value="ready">
        </div>
      `);

      expect(lifecycleLog).toEqual([
        { phase: "layout", refId: "layout-order-input" },
      ]);

      await flushMicrotasks();

      expect(lifecycleLog).toEqual([
        { phase: "layout", refId: "layout-order-input" },
        { phase: "effect", refId: "layout-order-input" },
      ]);

      component.destroy();
    } finally {
      delete (globalThis as any).__layoutLifecycleLog;
    }
  });

  it("keeps later component updates async after layout effect errors", async () => {
    const { id, component } = mountPage(`
      <div class="page">
        <script>
          const [count, setCount] = pp.state(0);

          pp.layoutEffect(() => {
            throw new Error("layout failed");
          }, []);
        </script>

        <button id="layout-error-button" onclick="setCount(count + 1)">Update</button>
        <span id="layout-error-output">{count}</span>
      </div>
    `);
    const button = byId<HTMLButtonElement>("layout-error-button");
    const output = byId<HTMLSpanElement>("layout-error-output");

    expect(errorCalls()).toContainEqual([
      expect.stringContaining("layout effect failed"),
      expect.any(Error),
      { component: id },
    ]);
    expect(output.textContent).toBe("0");

    button.click();
    expect(output.textContent).toBe("0");

    await flushMicrotasks();
    expect(output.textContent).toBe("1");

    component.destroy();
  });

  it("batches multiple state setters from one synchronous event into one render", async () => {
    const renderLog: string[] = [];

    (globalThis as any).__eventBatchRenderLog = renderLog;

    try {
      const { component } = mountPage(`
        <div class="page">
          <script>
            const [first, setFirst] = pp.state(0);
            const [second, setSecond] = pp.state(0);

            globalThis.__eventBatchRenderLog.push(first + ":" + second);

            function updateBoth() {
              setFirst((value) => value + 1);
              setSecond((value) => value + 2);
            }
          </script>

          <button id="event-batch-button" onclick="updateBoth()">Update</button>
          <span id="event-batch-output">{first}:{second}</span>
        </div>
      `);
      const button = byId<HTMLButtonElement>("event-batch-button");
      const output = byId<HTMLSpanElement>("event-batch-output");

      expect(renderLog).toEqual(["0:0"]);

      button.click();
      await flushMicrotasks();

      expect(output.textContent).toBe("1:2");
      expect(renderLog).toEqual(["0:0", "1:2"]);

      component.destroy();
    } finally {
      delete (globalThis as any).__eventBatchRenderLog;
    }
  });

  it("batches multiple state updates from one microtask into one render", async () => {
    const renderLog: number[] = [];

    (globalThis as any).__reducerMicrotaskBatchRenderLog = renderLog;

    try {
      const { component } = mountPage(`
        <div class="page">
          <script>
            const [count, setCount] = pp.state(0);
            const dispatch = (n) => setCount((value) => value + n);

            globalThis.__reducerMicrotaskBatchRenderLog.push(count);

            function queueDoubleDispatch() {
              queueMicrotask(() => {
                dispatch(1);
                dispatch(2);
              });
            }
          </script>

          <button id="reducer-microtask-button" onclick="queueDoubleDispatch()">
            Dispatch
          </button>
          <span id="reducer-microtask-output">{count}</span>
        </div>
      `);
      const button = byId<HTMLButtonElement>("reducer-microtask-button");
      const output = byId<HTMLSpanElement>("reducer-microtask-output");

      expect(renderLog).toEqual([0]);

      button.click();
      await flushMicrotasks();
      await flushMicrotasks();

      expect(output.textContent).toBe("3");
      expect(renderLog).toEqual([0, 3]);

      component.destroy();
    } finally {
      delete (globalThis as any).__reducerMicrotaskBatchRenderLog;
    }
  });

  it("flushes layout-effect state updates before exposing mounted DOM", () => {
    const { component } = mountPage(`
      <div class="page">
        <script>
          const [label, setLabel] = pp.state("before");

          pp.layoutEffect(() => {
            if (label === "before") {
              setLabel("after");
            }
          }, [label]);
        </script>
        <span id="layout-sync-label">{label}</span>
      </div>
    `);
    const label = byId<HTMLSpanElement>("layout-sync-label");

    expect(label.textContent).toBe("after");

    component.destroy();
  });

  it("flushes render-phase state updates before exposing mounted DOM", () => {
    const layoutLog: Array<{ label: string; refId: string | null }> = [];

    (globalThis as any).__renderPhaseLayoutLog = layoutLog;

    try {
      const { component } = mountPage(`
        <div class="page">
          <script>
            const [label, setLabel] = pp.state("before");
            const inputRef = pp.ref(null);

            if (label === "before") {
              setLabel("after");
            }

            pp.layoutEffect(() => {
              globalThis.__renderPhaseLayoutLog.push({
                label,
                refId: inputRef.current?.id ?? null,
              });
            }, [label]);
          </script>
          <input id="render-sync-input" pp-ref="inputRef" value="{label}">
          <span id="render-sync-label">{label}</span>
        </div>
      `);
      const label = byId<HTMLSpanElement>("render-sync-label");
      const input = byId<HTMLInputElement>("render-sync-input");

      expect(label.textContent).toBe("after");
      expect(input.value).toBe("after");
      expect(layoutLog).toEqual([
        { label: "after", refId: "render-sync-input" },
      ]);

      component.destroy();
    } finally {
      delete (globalThis as any).__renderPhaseLayoutLog;
    }
  });

  it("skips stale passive effects when render-phase updates synchronously change state on mount", async () => {
    const effectLog: string[] = [];

    (globalThis as any).__renderSyncEffectLog = effectLog;

    try {
      const { component } = mountPage(`
        <div class="page">
          <script>
            const [label, setLabel] = pp.state("before");

            if (label === "before") {
              setLabel("after");
            }

            pp.effect(() => {
              globalThis.__renderSyncEffectLog.push(label);
            }, [label]);
          </script>
          <span>{label}</span>
        </div>
      `);

      expect(effectLog).toEqual([]);

      await flushMicrotasks();

      expect(effectLog).toEqual(["after"]);

      component.destroy();
    } finally {
      delete (globalThis as any).__renderSyncEffectLog;
    }
  });

  it("skips stale passive effects when layout effects synchronously update state on mount", async () => {
    const effectLog: string[] = [];

    (globalThis as any).__layoutSyncEffectLog = effectLog;

    try {
      const { component } = mountPage(`
        <div class="page">
          <script>
            const [label, setLabel] = pp.state("before");

            pp.layoutEffect(() => {
              if (label === "before") {
                setLabel("after");
              }
            }, [label]);

            pp.effect(() => {
              globalThis.__layoutSyncEffectLog.push(label);
            }, [label]);
          </script>
          <span>{label}</span>
        </div>
      `);

      expect(effectLog).toEqual([]);

      await flushMicrotasks();

      expect(effectLog).toEqual(["after"]);

      component.destroy();
    } finally {
      delete (globalThis as any).__layoutSyncEffectLog;
    }
  });
});

describe("runaway synchronous rerenders", () => {
  it("warns and stops runaway render-phase state updates", () => {
    let id = "";

    expect(() => {
      ({ id } = mountPage(`
        <div class="page">
          <script>
            const [count, setCount] = pp.state(0);
            setCount(count + 1);
          </script>
          <span id="render-loop-count">{count}</span>
        </div>
      `));
    }).not.toThrow();

    // The message names the component, and so does the detail logged with it.
    expect(errorCalls()).toContainEqual([
      expect.stringContaining("[PP-ERROR] Synchronous rerender limit exceeded"),
      { component: id },
    ]);
    expect(errorCalls()).toContainEqual([expect.stringContaining("for <pulse-route-0> (src/app/index.html)"), expect.anything()]);
  });

  it("warns and stops runaway layout-effect state updates", () => {
    let id = "";
    let component: any = null;

    expect(() => {
      ({ id, component } = mountPage(`
        <div class="page">
          <script>
            const [count, setCount] = pp.state(0);

            pp.layoutEffect(() => {
              setCount(count + 1);
            }, [count]);
          </script>
          <span id="layout-loop-count">{count}</span>
        </div>
      `));
    }).not.toThrow();

    expect(errorCalls()).toContainEqual([
      expect.stringContaining("[PP-ERROR] Synchronous rerender limit exceeded"),
      { component: id },
    ]);
    expect(errorCalls()).toContainEqual([expect.stringContaining("for <pulse-route-0> (src/app/index.html)"), expect.anything()]);
    expect(document.getElementById("layout-loop-count")?.textContent).toBe("25");

    component?.destroy();
  });
});

describe("keyed loop rows", () => {
  it("reorders keyed loop output by node identity instead of mutating rows in place", async () => {
    const { component } = mountPage(`
      <div class="page">
        <script>
          const [items, setItems] = pp.state([
            { id: "alpha", label: "Alpha" },
            { id: "beta", label: "Beta" },
          ]);

          function swapItems() {
            setItems(([first, second]) => [second, first]);
          }
        </script>

        <button id="swap-items" onclick="swapItems()">Swap</button>
        <div id="keyed-list-output">
          <template pp-for="item in items">
            <section key="{item.id}" data-id="{item.id}">
              <span class="label">{item.label}</span>
            </section>
          </template>
        </div>
      </div>
    `);
    const output = byId<HTMLDivElement>("keyed-list-output");
    const swapButton = byId<HTMLButtonElement>("swap-items");
    const initialRows = Array.from(output.children) as HTMLElement[];

    expect(initialRows.map((row) => row.getAttribute("data-id"))).toEqual([
      "alpha",
      "beta",
    ]);

    swapButton.click();
    await flushMicrotasks();

    const reorderedRows = Array.from(output.children) as HTMLElement[];

    expect(reorderedRows.map((row) => row.getAttribute("data-id"))).toEqual([
      "beta",
      "alpha",
    ]);
    expect(reorderedRows[0]).toBe(initialRows[1]);
    expect(reorderedRows[1]).toBe(initialRows[0]);
    expect(reorderedRows[0].querySelector(".label")?.textContent).toBe("Beta");
    expect(reorderedRows[1].querySelector(".label")?.textContent).toBe("Alpha");

    component.destroy();
  });
});
