import { afterEach, describe, expect, it, vi } from "vitest";

import { boundaryIdOf } from "../ComponentBoundary.js";
import { HooksSystem } from "../HooksSystem.js";

import { $, createAppHarness } from "./fixtures/app-harness.js";

const app = createAppHarness();

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const commit = (hooks: HooksSystem, render: () => void): void => {
  hooks.prepareRender();
  hooks.startRenderPhase();
  render();
  hooks.finishRenderPhase();
  hooks.runLayoutEffects();
  hooks.runEffects();
};

describe("pp.errorBoundary (hook behavior)", () => {

  it("reports no error until one is captured", () => {
    const hooks = new HooksSystem(() => {}, "boundary");

    let error: unknown = "unset";
    commit(hooks, () => {
      [error] = hooks.useErrorBoundary();
    });

    expect(error).toBeNull();
  });

  it("latches a captured error and rerenders", async () => {
    const onStateChange = vi.fn();
    const hooks = new HooksSystem(onStateChange, "latching-boundary");

    commit(hooks, () => hooks.useErrorBoundary());

    const failure = new Error("child exploded");
    expect(hooks.captureError(failure)).toBe(true);

    await flushMicrotasks();
    expect(onStateChange).toHaveBeenCalledTimes(1);

    let error: unknown = null;
    commit(hooks, () => {
      [error] = hooks.useErrorBoundary();
    });
    expect(error).toBe(failure);

    // Latched: a rerender that captures nothing new keeps the error.
    commit(hooks, () => {
      [error] = hooks.useErrorBoundary();
    });
    expect(error).toBe(failure);
  });

  it("clears the error and rerenders on reset", async () => {
    const onStateChange = vi.fn();
    const hooks = new HooksSystem(onStateChange, "resettable-boundary");

    let error: unknown = null;
    let reset: () => void = () => {};
    commit(hooks, () => {
      [error, reset] = hooks.useErrorBoundary();
    });

    hooks.captureError(new Error("boom"));
    await flushMicrotasks();
    commit(hooks, () => {
      [error, reset] = hooks.useErrorBoundary();
    });
    expect(error).toBeInstanceOf(Error);

    reset();
    await flushMicrotasks();
    commit(hooks, () => {
      [error, reset] = hooks.useErrorBoundary();
    });
    expect(error).toBeNull();
  });

  it("refuses to capture when the component declares no boundary", () => {
    const hooks = new HooksSystem(() => {}, "plain-component");

    commit(hooks, () => {
      hooks.useState(0);
    });

    expect(hooks.captureError(new Error("boom"))).toBe(false);
  });

  it("gives up after repeated captures so a failing fallback cannot loop", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const hooks = new HooksSystem(() => {}, "looping-boundary");

    commit(hooks, () => hooks.useErrorBoundary());

    // Each failure follows a render of the fallback, as in a loop.
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(hooks.captureError(new Error(`failure ${attempt}`))).toBe(true);
      await flushMicrotasks();
      commit(hooks, () => hooks.useErrorBoundary());
    }

    expect(hooks.captureError(new Error("one too many"))).toBe(false);
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("stopped catching"),
      expect.any(Error),
      { component: "looping-boundary" },
    );

    consoleError.mockRestore();
  });

  it("counts the failures of one render as one, however many children threw", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const hooks = new HooksSystem(() => {}, "list-boundary");
    let held: unknown = null;
    commit(hooks, () => {
      [held] = hooks.useErrorBoundary();
    });

    const first = new Error("row 0");
    expect(hooks.captureError(first)).toBe(true);
    for (let row = 1; row < 20; row++) expect(hooks.captureError(new Error(`row ${row}`))).toBe(true);
    commit(hooks, () => {
      [held] = hooks.useErrorBoundary();
    });

    expect(held).toBe(first);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it.each([null, undefined, 0, ""])("holds a thrown %j as an error that says so", (thrown) => {
    const hooks = new HooksSystem(() => {}, "falsy-boundary");
    let held: unknown = null;
    commit(hooks, () => hooks.useErrorBoundary());
    expect(hooks.captureError(thrown)).toBe(true);
    commit(hooks, () => {
      [held] = hooks.useErrorBoundary();
    });
    expect(held).toBeInstanceOf(Error);
    expect((held as Error).cause).toBe(thrown);
    expect((held as Error).message).toBe(`A component threw ${thrown === "" ? "an empty string" : String(thrown)}`);
  });

  it("re-arms a given-up boundary once reset is called", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const hooks = new HooksSystem(() => {}, "rearmed-boundary");

    let reset: () => void = () => {};
    commit(hooks, () => {
      [, reset] = hooks.useErrorBoundary();
    });

    for (let attempt = 0; attempt < 5; attempt++) {
      hooks.captureError(new Error(`failure ${attempt}`));
      await flushMicrotasks();
      commit(hooks, () => hooks.useErrorBoundary());
    }
    expect(hooks.captureError(new Error("blocked"))).toBe(false);

    reset();
    await flushMicrotasks();
    expect(hooks.captureError(new Error("allowed again"))).toBe(true);
  });

  it("routes a throwing effect to the boundary instead of only logging", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const hooks = new HooksSystem(() => {}, "effect-boundary");
    const failure = new Error("effect exploded");

    hooks.setUncaughtErrorHandler((error) => hooks.captureError(error));

    commit(hooks, () => {
      hooks.useErrorBoundary();
      hooks.useEffect(() => {
        throw failure;
      }, []);
    });

    await flushMicrotasks();

    let error: unknown = null;
    commit(hooks, () => {
      [error] = hooks.useErrorBoundary();
      hooks.useEffect(() => undefined, []);
    });

    expect(error).toBe(failure);
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("stops capturing after dispose", () => {
    const hooks = new HooksSystem(() => {}, "disposed-boundary");
    commit(hooks, () => hooks.useErrorBoundary());

    hooks.dispose();
    expect(hooks.captureError(new Error("too late"))).toBe(false);
  });
});

describe("pp.errorBoundary (component tree)", () => {
  afterEach(() => {
    app.teardown();
    vi.restoreAllMocks();
  });

  it("renders a parent fallback when a child render throws", async () => {
    app.mount({
      "src/components/ExplodingChild.html": `<section>
          <script>
            const [shouldThrow, setShouldThrow] = pp.state(false);

            if (shouldThrow) {
              throw new Error("child render failed");
            }

            function detonate() {
              setShouldThrow(true);
            }
          </script>

          <button id="detonate" onclick="detonate()">Detonate</button>
        </section>`,
      "src/app/index.html": `<!-- import ExplodingChild from "@/components/ExplodingChild.html" -->
      <div>
        <script>
          const [error, reset] = pp.errorBoundary();
          const message = error ? "fallback: " + error.message : "healthy";
        </script>

        <p id="boundary-status">{message}</p>

        <x-exploding-child></x-exploding-child>
      </div>`,
    });
    await flushMicrotasks();

    const status = () => document.getElementById("boundary-status");
    expect(status()?.textContent).toBe("healthy");

    document.getElementById("detonate")?.click();
    await flushMicrotasks();

    expect(status()?.textContent).toBe("fallback: child render failed");
  });

  it("renders a fallback when a binding throws", async () => {
    app.mount({
      "src/components/BindingChild.html": `<section>
          <script>
            const [broken, setBroken] = pp.state(false);
            function label() {
              if (broken) throw new Error("binding failed");
              return "fine";
            }
            function breakIt() { setBroken(true); }
          </script>
          <p id="binding-label">{label()}</p>
          <button id="break-binding" onclick="breakIt()">Break</button>
        </section>`,
      "src/app/index.html": `<!-- import BindingChild from "@/components/BindingChild.html" -->
      <div>
        <script>
          const [error] = pp.errorBoundary();
          const message = error ? "fallback: " + error.message : "healthy";
        </script>

        <p id="binding-status">{message}</p>

        <x-binding-child></x-binding-child>
      </div>`,
    });
    await flushMicrotasks();
    expect(document.getElementById("binding-status")?.textContent).toBe("healthy");

    document.getElementById("break-binding")?.click();
    await flushMicrotasks();

    expect(document.getElementById("binding-status")?.textContent).toBe(
      "fallback: binding failed",
    );
    expect(app.console.join(" ")).not.toContain(
      "Template Expression Failed",
    );
  });

  it("does not warn about hook order after a script throws", async () => {
    app.mount({
      "src/components/OrderChild.html": `<section>
          <script>
            const [shouldThrow, setShouldThrow] = pp.state(false);
            if (shouldThrow) throw new Error("midway");
            const [other] = pp.state(1);
            function detonate() { setShouldThrow(true); }
          </script>
          <button id="order-detonate" onclick="detonate()">{other}</button>
        </section>`,
      "src/app/index.html": `<!-- import OrderChild from "@/components/OrderChild.html" -->
      <div>
        <script>
          const [error, reset] = pp.errorBoundary();
          const message = error ? "fallback" : "healthy";
        </script>
        <p id="order-status">{message}</p>
        <x-order-child></x-order-child>
      </div>`,
    });
    await flushMicrotasks();
    document.getElementById("order-detonate")?.click();
    await flushMicrotasks();

    expect(document.getElementById("order-status")?.textContent).toBe("fallback");
    expect(app.console.join(" ")).not.toContain("Hook order changed");
  });

  it("leaves an unguarded tree logging to the console", async () => {
    // The harness records what is logged as text; this one reads the call
    // itself, so the spy is taken first (the harness then shares it).
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    app.mount({
      "src/components/UnguardedChild.html": `<section>
          <script>
            throw new Error("nobody catches this");
          </script>

          <span>child</span>
        </section>`,
      "src/app/index.html": `<!-- import UnguardedChild from "@/components/UnguardedChild.html" -->
      <div>
        <script>
          const title = "host";
        </script>

        <p>{title}</p>

        <x-unguarded-child></x-unguarded-child>
      </div>`,
    });
    await flushMicrotasks();

    const child = boundaryIdOf($("x-unguarded-child"));
    expect(child).toBeTruthy();
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringMatching(/^\[PP-ERROR\] Render of <x-unguarded-child> \(src\/components\/[^)]+\) failed: .*pp\.errorBoundary/),
      expect.any(Error),
      { component: child },
    );
  });
});
