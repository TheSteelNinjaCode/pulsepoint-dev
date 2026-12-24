import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { boundaryIdOf } from "../ComponentBoundary.js";

import { $, createAppHarness } from "./fixtures/app-harness.js";
import { instanceNamed } from "./fixtures/components.js";

const flushMicrotasks = async (rounds = 5) => {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
};

const app = createAppHarness();

/** The id the runtime minted for the page's component. */
const pageId = () => boundaryIdOf($("pulse-route-0"))!;

/** What the runtime passed to `console.error`, argument by argument. */
const errorCalls = () => vi.mocked(console.error).mock.calls;

const text = (id: string) => document.getElementById(id)?.textContent;

describe("React-style effect and error edge cases", () => {
  beforeEach(() => {
    (window as any).__log = [];
  });

  afterEach(() => {
    try {
      app.teardown();
    } finally {
      delete (window as any).__log;
      delete (window as any).__renders;
      vi.restoreAllMocks();
    }
  });

  describe("passive effect update loops", () => {
    it("warns and stops an effect that sets state on every run", async () => {
      app.mount({
        "src/app/index.html": `
          <div>
            <script>
              const [count, setCount] = pp.state(0);

              pp.effect(() => {
                setCount(count + 1);
              });
            </script>

            <p id="runaway-count">{count}</p>
          </div>`,
      });
      await flushMicrotasks(500);

      // 50 effect-driven renders commit; the 51st is dropped with a warning.
      expect(text("runaway-count")).toBe("50");
      const depthWarnings = errorCalls().filter(([message]) =>
        String(message).includes("Maximum update depth exceeded"),
      );
      expect(depthWarnings).toHaveLength(1);
      expect(String(depthWarnings[0][0])).toContain("for <pulse-route-0> (src/app/index.html)");
      expect(depthWarnings[0][1]).toEqual({ component: pageId() });

      await flushMicrotasks(100);
      expect(text("runaway-count")).toBe("50");
    });

    it("stops a loop where a child effect sets its parent's state", async () => {
      app.mount({
        "src/components/LoopChild.html": `
          <section>
            <script>
              const { value, onBump } = pp.props;

              pp.effect(() => {
                onBump();
              }, [value]);
            </script>

            <span>{value}</span>
          </section>`,
        "src/app/index.html": `<!-- import LoopChild from "@/components/LoopChild.html" -->
          <div>
            <script>
              const [count, setCount] = pp.state(0);
              function bump() {
                setCount((previous) => previous + 1);
              }
            </script>

            <p id="loop-parent-count">{count}</p>

            <x-loop-child value="{count}" on-bump="{bump}"></x-loop-child>
          </div>`,
      });
      await flushMicrotasks(500);

      expect(
        errorCalls().some(
          ([message]) =>
            String(message).includes("Maximum update depth exceeded") &&
            String(message).includes("<pulse-route-0> (src/app/index.html)"),
        ),
      ).toBe(true);

      const settled = text("loop-parent-count");
      await flushMicrotasks(100);
      expect(text("loop-parent-count")).toBe(settled);
    });

    it("does not count effect updates that follow renders from events", async () => {
      app.mount({
        "src/app/index.html": `
          <div>
            <script>
              const [count, setCount] = pp.state(0);
              const [double, setDouble] = pp.state(0);

              pp.effect(() => {
                setDouble(count * 2);
              }, [count]);
            </script>

            <button id="derived-increment" onclick="setCount(count + 1)">+</button>
            <p id="derived-double">{double}</p>
          </div>`,
      });
      await flushMicrotasks();

      // Each click starts a fresh chain, so 60 clicks never add up to the limit.
      for (let i = 0; i < 60; i++) {
        document.getElementById("derived-increment")?.click();
        await flushMicrotasks();
      }

      expect(text("derived-double")).toBe("120");
      expect(
        errorCalls().some(([message]) =>
          String(message).includes("Maximum update depth exceeded"),
        ),
      ).toBe(false);
    });

    it("does not count updates another component's effect makes, one event at a time", async () => {
      app.mount({
        "src/components/CountReader.html": `
          <p>
            <script>
              const [seen, setSeen] = pp.state(0);

              pp.effect(() => {
                const hear = (event) => setSeen(event.detail);
                window.addEventListener("chain-count", hear);
                return () => window.removeEventListener("chain-count", hear);
              }, []);
            </script>

            <b id="chain-seen">{seen}</b>
          </p>`,
        "src/app/index.html": `<!-- import CountReader from "@/components/CountReader.html" -->
          <div>
            <script>
              const [count, setCount] = pp.state(0);

              pp.effect(() => {
                window.dispatchEvent(new CustomEvent("chain-count", { detail: count }));
              }, [count]);
            </script>

            <button id="chain-count" onclick="setCount(count + 1)">+</button>

            <x-count-reader></x-count-reader>
          </div>`,
      });
      await flushMicrotasks();

      for (let i = 0; i < 60; i++) {
        document.getElementById("chain-count")?.click();
        await flushMicrotasks();
      }

      expect(text("chain-seen")).toBe("60");
      expect(errorCalls()).toEqual([]);
    });

    it("stops two components whose effects set each other's state", async () => {
      const half = (hears: string, says: string, id: string) => `
        <p>
          <script>
            const [n, setN] = pp.state(0);

            pp.effect(() => {
              const hear = (event) => setN(event.detail + 1);
              window.addEventListener("${hears}", hear);
              return () => window.removeEventListener("${hears}", hear);
            }, []);

            pp.effect(() => {
              window.dispatchEvent(new CustomEvent("${says}", { detail: n }));
            }, [n]);
          </script>

          <b id="${id}">{n}</b>
        </p>`;
      app.mount({
        "src/components/PingHalf.html": half("pong", "ping", "ping-n"),
        "src/components/PongHalf.html": half("ping", "pong", "pong-n"),
        "src/app/index.html": `<!-- import PingHalf from "@/components/PingHalf.html" -->
          <!-- import PongHalf from "@/components/PongHalf.html" -->
          <div><x-ping-half></x-ping-half><x-pong-half></x-pong-half></div>`,
      });
      await flushMicrotasks(2000);

      expect(
        errorCalls().some(([message]) =>
          String(message).includes("Maximum update depth exceeded"),
        ),
      ).toBe(true);
      const settled = [text("ping-n"), text("pong-n")];
      await flushMicrotasks(200);
      expect([text("ping-n"), text("pong-n")]).toEqual(settled);
    });
  });

  describe("error boundaries", () => {
    it("catches an error thrown in a child's effect in the parent's boundary", async () => {
      app.mount({
        "src/components/EffectBoundaryChild.html": `
          <section>
            <script>
              const [armed, setArmed] = pp.state(false);

              pp.effect(() => {
                if (armed) throw new Error("child effect failed");
              }, [armed]);
            </script>

            <button id="effect-boundary-arm" onclick="setArmed(true)">Arm</button>
          </section>`,
        "src/app/index.html": `<!-- import EffectBoundaryChild from "@/components/EffectBoundaryChild.html" -->
          <div>
            <script>
              const [error] = pp.errorBoundary();
              const message = error ? "fallback: " + error.message : "healthy";
            </script>

            <p id="effect-boundary-status">{message}</p>

            <x-effect-boundary-child></x-effect-boundary-child>
          </div>`,
      });
      await flushMicrotasks();
      expect(text("effect-boundary-status")).toBe("healthy");

      document.getElementById("effect-boundary-arm")?.click();
      await flushMicrotasks(20);

      expect(text("effect-boundary-status")).toBe("fallback: child effect failed");
    });

    it("does not catch an error thrown in an event handler", async () => {
      app.mount({
        "src/components/HandlerBoundaryChild.html": `
          <section>
            <script>
              const [clicks, setClicks] = pp.state(0);

              function explode() {
                setClicks(clicks + 1);
                throw new Error("handler failed");
              }
            </script>

            <button id="handler-boundary-explode" onclick="explode()">{clicks}</button>
          </section>`,
        "src/app/index.html": `<!-- import HandlerBoundaryChild from "@/components/HandlerBoundaryChild.html" -->
          <div>
            <script>
              const [error] = pp.errorBoundary();
              const message = error ? "fallback" : "healthy";
            </script>

            <p id="handler-boundary-status">{message}</p>

            <x-handler-boundary-child></x-handler-boundary-child>
          </div>`,
      });
      await flushMicrotasks();

      document.getElementById("handler-boundary-explode")?.click();
      await flushMicrotasks(20);

      // React: handlers run outside rendering, so the boundary stays healthy,
      // the tree keeps working, and the error is reported instead.
      expect(text("handler-boundary-status")).toBe("healthy");
      expect(text("handler-boundary-explode")).toBe("1");
      expect(
        errorCalls().some((call) =>
          call.some((arg) => arg instanceof Error && arg.message === "handler failed"),
        ),
      ).toBe(true);
    });
    it("hands an error thrown by a broken fallback to the next boundary up", async () => {
      (window as any).__renders = 0;

      app.mount({
        "src/components/FailingChild.html": `
          <section>
            <script>
              const [shouldThrow, setShouldThrow] = pp.state(false);

              if (shouldThrow) {
                throw new Error("child failed");
              }
            </script>

            <button id="fail-child" onclick="setShouldThrow(true)">Fail</button>
          </section>`,
        "src/components/InnerBoundary.html": `<!-- import FailingChild from "@/components/FailingChild.html" -->
          <div>
            <script>
              const [innerError] = pp.errorBoundary();
              window.__renders++;

              if (innerError) {
                throw new Error("fallback broken");
              }
            </script>

            <p>{innerError ? "inner fallback" : "inner ok"}</p>

            <x-failing-child></x-failing-child>
          </div>`,
        "src/app/index.html": `<!-- import InnerBoundary from "@/components/InnerBoundary.html" -->
          <div>
            <script>
              const [error] = pp.errorBoundary();
              const message = error ? "outer fallback: " + error.message : "outer ok";
            </script>

            <p id="outer-status">{message}</p>

            <x-inner-boundary></x-inner-boundary>
          </div>`,
      });
      await flushMicrotasks();
      expect(text("outer-status")).toBe("outer ok");

      const rendersBefore = (window as any).__renders;
      document.getElementById("fail-child")?.click();
      await flushMicrotasks(50);

      expect(text("outer-status")).toBe("outer fallback: fallback broken");
      // One attempt at the fallback, not one per retry until the boundary gives up.
      expect((window as any).__renders - rendersBefore).toBe(1);
    });

    it("still catches a boundary's own first render error in that boundary", async () => {
      app.mount({
        "src/components/SelfGuard.html": `
          <div>
            <script>
              const [error, reset] = pp.errorBoundary();
              const [broken, setBroken] = pp.state(false);

              if (broken && !error) {
                throw new Error("own render failed");
              }
            </script>

            <p id="self-guard-status">{error ? "self fallback: " + error.message : "self ok"}</p>
            <button id="self-guard-break" onclick="setBroken(true)">Break</button>
          </div>`,
        "src/app/index.html": `<!-- import SelfGuard from "@/components/SelfGuard.html" -->
          <div>
            <script>
              const [error] = pp.errorBoundary();
            </script>

            <p id="outer-guard-status">{error ? "outer fallback" : "outer ok"}</p>

            <x-self-guard></x-self-guard>
          </div>`,
      });
      await flushMicrotasks();

      document.getElementById("self-guard-break")?.click();
      await flushMicrotasks(20);

      expect(text("self-guard-status")).toBe("self fallback: own render failed");
      expect(text("outer-guard-status")).toBe("outer ok");
    });
  });

  describe("mount effect order", () => {
    it("runs child effects before parent effects, layout before passive", async () => {
      app.mount({
        "src/components/OrderChild.html": `
          <section>
            <script>
              pp.layoutEffect(() => { window.__log.push("child layout"); }, []);
              pp.effect(() => { window.__log.push("child effect"); }, []);
            </script>

            <span>{"child"}</span>
          </section>`,
        "src/app/index.html": `<!-- import OrderChild from "@/components/OrderChild.html" -->
          <div>
            <script>
              pp.layoutEffect(() => { window.__log.push("parent layout"); }, []);
              pp.effect(() => { window.__log.push("parent effect"); }, []);
            </script>

            <span>{"parent"}</span>

            <x-order-child></x-order-child>
          </div>`,
      });
      await flushMicrotasks();

      expect((window as any).__log).toEqual([
        "child layout",
        "parent layout",
        "child effect",
        "parent effect",
      ]);
    });
  });

  describe("unmount cleanup order", () => {
    // A component that logs its cleanups, around whatever it is written with.
    const logsCleanups = (name: string, inner = "", imports = "") => `${imports}
      <section>
        <script>
          pp.layoutEffect(() => () => window.__log.push("${name} layout cleanup"), []);
          pp.effect(() => () => window.__log.push("${name} cleanup"), []);
        </script>

        <span>{"${name}"}</span>

        ${inner}
      </section>`;

    it("runs every layout cleanup in a destroyed subtree before any passive cleanup", async () => {
      app.mount({
        "src/components/TeardownChild.html": logsCleanups("teardown-child"),
        "src/components/TeardownParent.html": logsCleanups(
          "teardown-parent",
          `<x-teardown-child></x-teardown-child>`,
          `<!-- import TeardownChild from "@/components/TeardownChild.html" -->`,
        ),
        "src/app/index.html": `<!-- import TeardownParent from "@/components/TeardownParent.html" -->
          <main><x-teardown-parent></x-teardown-parent></main>`,
      });
      await flushMicrotasks();

      const parent = instanceNamed(boundaryIdOf($("x-teardown-parent"))!)!;
      parent.destroy();

      expect((window as any).__log).toEqual([
        "teardown-child layout cleanup",
        "teardown-parent layout cleanup",
        "teardown-child cleanup",
        "teardown-parent cleanup",
      ]);
    });

    it("keeps that order when a parent rerender removes the subtree", async () => {
      app.mount({
        "src/components/RowChild.html": logsCleanups("row-child"),
        "src/components/RowParent.html": logsCleanups(
          "row-parent",
          `<x-row-child></x-row-child>`,
          `<!-- import RowChild from "@/components/RowChild.html" -->`,
        ),
        "src/app/index.html": `<!-- import RowParent from "@/components/RowParent.html" -->
          <div>
            <script>
              const [shown, setShown] = pp.state(["row"]);
            </script>

            <button id="teardown-hide" onclick="setShown([])">Hide</button>

            <template pp-for="item in shown">
              <x-row-parent key="{item}"></x-row-parent>
            </template>
          </div>`,
      });
      await flushMicrotasks();
      expect($("x-row-parent")).not.toBeNull();
      expect((window as any).__log).toEqual([]);

      document.getElementById("teardown-hide")?.click();
      await flushMicrotasks();

      expect($("x-row-parent")).toBeNull();
      expect((window as any).__log).toEqual([
        "row-child layout cleanup",
        "row-parent layout cleanup",
        "row-child cleanup",
        "row-parent cleanup",
      ]);
    });
  });
});
