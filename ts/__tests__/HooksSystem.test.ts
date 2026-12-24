import { beforeEach, describe, expect, it, vi } from "vitest";

import { HooksSystem } from "../HooksSystem.js";

const flushMicrotasks = async () => {
  await Promise.resolve();
};

const commitRender = (
  hooks: HooksSystem,
  render: () => void,
): boolean => {
  hooks.prepareRender();
  hooks.startRenderPhase();
  render();
  return hooks.finishRenderPhase();
};

describe("HooksSystem", () => {
  let onStateChange: ReturnType<typeof vi.fn<() => void>>;
  let hooks: HooksSystem;

  beforeEach(() => {
    onStateChange = vi.fn();
    hooks = new HooksSystem(onStateChange);
  });

  it("batches state updates and preserves rendered state across rerenders", async () => {
    hooks.prepareRender();
    const [count, setCount] = hooks.useState(0);

    expect(count).toBe(0);

    setCount(1);
    setCount((prev) => prev + 1);

    expect(onStateChange).not.toHaveBeenCalled();

    await flushMicrotasks();
    expect(onStateChange).toHaveBeenCalledTimes(1);

    hooks.prepareRender();
    const [updatedCount, secondSetter] = hooks.useState(999);

    expect(updatedCount).toBe(2);

    secondSetter((prev) => prev + 1);
    await flushMicrotasks();

    hooks.prepareRender();
    const [finalCount] = hooks.useState(999);
    expect(finalCount).toBe(3);
  });

  it("evaluates lazy state initializers only on the first render", async () => {
    const initializer = vi.fn(() => 2);

    hooks.prepareRender();
    const [count, setCount] = hooks.useState<number>(initializer);

    expect(count).toBe(2);
    expect(initializer).toHaveBeenCalledTimes(1);

    setCount((prev) => prev + 1);
    await flushMicrotasks();

    const rerenderInitializer = vi.fn(() => 999);

    hooks.prepareRender();
    const [updatedCount] = hooks.useState<number>(rerenderInitializer);

    expect(updatedCount).toBe(3);
    expect(initializer).toHaveBeenCalledTimes(1);
    expect(rerenderInitializer).not.toHaveBeenCalled();
  });

  it("uses Object.is semantics for state bailouts and updates", async () => {
    hooks.prepareRender();
    const [nanState, setNanState] = hooks.useState<number>(Number.NaN);
    const [signedZeroState, setSignedZeroState] = hooks.useState<number>(-0);

    expect(Number.isNaN(nanState)).toBe(true);
    expect(Object.is(signedZeroState, -0)).toBe(true);

    setNanState(Number.NaN);
    setSignedZeroState(0);

    await flushMicrotasks();

    expect(onStateChange).toHaveBeenCalledTimes(1);

    hooks.prepareRender();
    const [nextNanState] = hooks.useState(0);
    const [nextSignedZeroState] = hooks.useState(0);

    expect(Number.isNaN(nextNanState)).toBe(true);
    expect(Object.is(nextSignedZeroState, 0)).toBe(true);
  });

  it("upgrades legacy loaded state into the current state hook structure", async () => {
    hooks.loadState([5]);

    hooks.prepareRender();
    const [count, setCount] = hooks.useState(0);

    expect(count).toBe(5);

    setCount((prev) => prev + 1);
    await flushMicrotasks();

    hooks.prepareRender();
    const [updatedCount] = hooks.useState(0);
    expect(updatedCount).toBe(6);
  });

  it("memoizes values until dependencies change", () => {
    const factory = vi.fn(() => ({ value: 1 }));

    hooks.prepareRender();
    const memoA = hooks.useMemo(factory, [1]);

    hooks.prepareRender();
    const memoB = hooks.useMemo(factory, [1]);

    expect(factory).toHaveBeenCalledTimes(1);
    expect(memoB).toBe(memoA);

    hooks.prepareRender();
    const memoC = hooks.useMemo(factory, [2]);

    expect(factory).toHaveBeenCalledTimes(2);
    expect(memoC).not.toBe(memoA);
  });

  it("ignores state setters after dispose", async () => {
    const updaterSpy = vi.fn((prev: number) => prev + 1);

    hooks.prepareRender();
    const [count, setCount] = hooks.useState(1);

    expect(count).toBe(1);

    hooks.dispose();

    expect(() => {
      setCount(updaterSpy);
      setCount(3);
    }).not.toThrow();

    await flushMicrotasks();

    expect(updaterSpy).not.toHaveBeenCalled();
    expect(onStateChange).not.toHaveBeenCalled();
  });

  it("uses an injected scheduler for deferred state updates", () => {
    const enqueue = vi.fn<(callback: () => void) => void>();
    const scheduler = {
      shouldDefer: vi.fn(() => true),
      enqueue,
    };
    const scheduledStateChange = vi.fn();
    const scheduledHooks = new HooksSystem(
      scheduledStateChange,
      "scheduled-component",
      scheduler,
    );

    scheduledHooks.prepareRender();
    const [, setValue] = scheduledHooks.useState(0);
    setValue(1);

    expect(scheduler.shouldDefer).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(scheduledStateChange).not.toHaveBeenCalled();

    enqueue.mock.calls[0][0]();

    expect(scheduledStateChange).toHaveBeenCalledTimes(1);
  });

  it("warns when a committed render calls fewer hooks than the first render", () => {
    const warnSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "profile-card");

    commitRender(labelledHooks, () => {
      labelledHooks.useState(0);
      labelledHooks.useEffect(() => undefined, []);
    });

    expect(warnSpy).not.toHaveBeenCalled();

    commitRender(labelledHooks, () => {
      labelledHooks.useState(0);
    });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain(
      'Hook order changed for "profile-card"',
    );
    expect(warnSpy.mock.calls[0][0]).toContain("Previous: [state, effect]");
    expect(warnSpy.mock.calls[0][0]).toContain("Current: [state]");

    warnSpy.mockRestore();
  });

  it("warns when a committed render adds an extra hook after the first render", () => {
    const warnSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "expanded-card");

    commitRender(labelledHooks, () => {
      labelledHooks.useState(0);
    });

    expect(warnSpy).not.toHaveBeenCalled();

    commitRender(labelledHooks, () => {
      labelledHooks.useState(0);
      labelledHooks.useEffect(() => undefined, []);
    });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain(
      'Hook order changed for "expanded-card"',
    );
    expect(warnSpy.mock.calls[0][0]).toContain("Previous: [state]");
    expect(warnSpy.mock.calls[0][0]).toContain("Current: [state, effect]");

    warnSpy.mockRestore();
  });

  it("throws hook order diagnostics in strict mode", () => {
    const warnSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "strict-order-card");

    commitRender(labelledHooks, () => {
      labelledHooks.useState(0);
    });

    commitRender(labelledHooks, () => {
      labelledHooks.useState(0);
      labelledHooks.useEffect(() => undefined, []);
    });

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        '[PP-ERROR] Hook order changed for "strict-order-card"',
      ),
      { component: "strict-order-card" },
    );

    warnSpy.mockRestore();
  });

  it("warns when hook types change even if the hook count is stable", () => {
    const warnSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "settings-panel");

    commitRender(labelledHooks, () => {
      labelledHooks.useState(0);
    });

    commitRender(labelledHooks, () => {
      labelledHooks.useRef(null);
    });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain("Previous: [state]");
    expect(warnSpy.mock.calls[0][0]).toContain("Current: [ref]");

    warnSpy.mockRestore();
  });

  it("does not commit hook signatures for render-phase updates that rerender synchronously", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "rerendering-card");

    const shouldRerender = commitRender(labelledHooks, () => {
      const [, setCount] = labelledHooks.useState(0);
      labelledHooks.useEffect(() => undefined, []);
      setCount(1);
    });

    expect(shouldRerender).toBe(true);

    commitRender(labelledHooks, () => {
      labelledHooks.useState(0);
    });

    expect(warnSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it("allows omitted effect dependencies without warning and reruns each render", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const effect = vi.fn();

    hooks.prepareRender();
    hooks.useEffect(effect);
    hooks.runEffects();

    hooks.prepareRender();
    hooks.useEffect(effect);
    hooks.runEffects();

    expect(effect).toHaveBeenCalledTimes(2);
    expect(warnSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it("warns for invalid effect dependency values and treats them as omitted", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "effects-card");
    const effect = vi.fn();

    labelledHooks.prepareRender();
    labelledHooks.useEffect(effect, "bad-deps" as any);
    labelledHooks.runEffects();

    labelledHooks.prepareRender();
    labelledHooks.useEffect(effect, "bad-deps" as any);
    labelledHooks.runEffects();

    expect(effect).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy.mock.calls[0][0]).toContain(
      'effect dependencies for "effects-card" must be an array or omitted',
    );
    expect(warnSpy.mock.calls[0][0]).toContain("Received string");

    warnSpy.mockRestore();
  });

  it("throws dependency diagnostics in strict mode", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "strict-deps-card");

    labelledHooks.prepareRender();
    labelledHooks.useEffect(() => undefined, "bad-deps" as any);

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        'effect dependencies for "strict-deps-card" must be an array or omitted',
      ),
      { component: "strict-deps-card" },
    );

    warnSpy.mockRestore();
  });

  it("warns for invalid layout effect dependency values", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "layout-card");
    const layoutEffect = vi.fn();

    labelledHooks.prepareRender();
    labelledHooks.useLayoutEffect(layoutEffect, { bad: true } as any);
    labelledHooks.runLayoutEffects();

    expect(layoutEffect).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain(
      'layoutEffect dependencies for "layout-card" must be an array or omitted',
    );
    expect(warnSpy.mock.calls[0][0]).toContain("Received Object");

    warnSpy.mockRestore();
  });

  it("warns for invalid memo dependency values and recomputes each render", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "memo-card");
    const factory = vi.fn(() => ({ value: Math.random() }));

    labelledHooks.prepareRender();
    const firstMemo = labelledHooks.useMemo(factory, null as any);

    labelledHooks.prepareRender();
    const secondMemo = labelledHooks.useMemo(factory, null as any);

    expect(factory).toHaveBeenCalledTimes(2);
    expect(secondMemo).not.toBe(firstMemo);
    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy.mock.calls[0][0]).toContain(
      'memo dependencies for "memo-card" must be an array or omitted',
    );

    warnSpy.mockRestore();
  });

  it("warns when hooks are called before a render is prepared", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "orphan-hook-card");

    labelledHooks.useState(0);
    labelledHooks.useRef(null);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain(
      'state hook for "orphan-hook-card" was called outside an active render',
    );

    warnSpy.mockRestore();
  });

  it("throws outside-render hook diagnostics in strict mode", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "strict-orphan-card");

    labelledHooks.useState(0);

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        'state hook for "strict-orphan-card" was called outside an active render',
      ),
      { component: "strict-orphan-card" },
    );

    warnSpy.mockRestore();
  });

  it("warns when hooks are called after a render is finished", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "finished-hook-card");

    commitRender(labelledHooks, () => {
      labelledHooks.useState(0);
    });

    labelledHooks.useEffect(() => undefined, []);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain(
      'effect hook for "finished-hook-card" was called outside an active render',
    );

    warnSpy.mockRestore();
  });

  it("does not warn for hooks called during a prepared render window", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "valid-hook-card");

    commitRender(labelledHooks, () => {
      labelledHooks.useState(0);
      labelledHooks.useRef(null);
      labelledHooks.useMemo(() => 1, []);
      labelledHooks.useEffect(() => undefined, []);
      labelledHooks.useLayoutEffect(() => undefined, []);
    });

    expect(warnSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it("warns once when hooks are called after disposal", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const labelledHooks = new HooksSystem(onStateChange, "disposed-hook-card");

    commitRender(labelledHooks, () => {
      labelledHooks.useState(0);
    });

    labelledHooks.dispose();
    labelledHooks.useState(0);
    labelledHooks.useRef(null);
    labelledHooks.useEffect(() => undefined, []);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain(
      'state hook for "disposed-hook-card" was called after the component was disposed',
    );

    warnSpy.mockRestore();
  });

  it("runs deferred effects with cleanup when dependencies change", () => {
    const cleanupA = vi.fn();
    const effectA = vi.fn(() => cleanupA);

    hooks.prepareRender();
    hooks.useEffect(effectA, [1]);
    expect(effectA).not.toHaveBeenCalled();

    hooks.runEffects();
    expect(effectA).toHaveBeenCalledTimes(1);

    hooks.prepareRender();
    hooks.useEffect(vi.fn(), [1]);
    hooks.runEffects();
    expect(cleanupA).not.toHaveBeenCalled();

    const cleanupB = vi.fn();
    const effectB = vi.fn(() => cleanupB);

    hooks.prepareRender();
    hooks.useEffect(effectB, [2]);
    hooks.runEffects();

    expect(cleanupA).toHaveBeenCalledTimes(1);
    expect(effectB).toHaveBeenCalledTimes(1);
  });

  it("warns and ignores Promises returned from effects", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    hooks.prepareRender();
    hooks.useEffect((() => Promise.resolve()) as unknown as () => void, []);
    hooks.runEffects();

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("returned a Promise"),
      { component: "" },
    );
  });

  it("flushes layout effects after commit timing and preserves refs", () => {
    const cleanup = vi.fn();
    const layoutEffect = vi.fn(() => cleanup);
    const nextLayoutEffect = vi.fn(() => undefined);

    hooks.prepareRender();
    hooks.useLayoutEffect(layoutEffect, [1]);

    const ref = hooks.useRef<HTMLDivElement>(null);

    expect(layoutEffect).not.toHaveBeenCalled();
    expect(ref).toEqual({ current: null });

    hooks.runLayoutEffects();

    expect(layoutEffect).toHaveBeenCalledTimes(1);
    expect(cleanup).not.toHaveBeenCalled();

    hooks.prepareRender();
    hooks.useLayoutEffect(nextLayoutEffect, [2]);

    expect(cleanup).not.toHaveBeenCalled();

    hooks.runLayoutEffects();

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(nextLayoutEffect).toHaveBeenCalledTimes(1);
  });

  it("runs all passive cleanups before any next passive effects when multiple hooks change", () => {
    const order: string[] = [];

    hooks.prepareRender();
    hooks.useEffect(() => {
      order.push("effect-a:1");
      return () => {
        order.push("cleanup-a:1");
      };
    }, [1]);
    hooks.useEffect(() => {
      order.push("effect-b:1");
      return () => {
        order.push("cleanup-b:1");
      };
    }, [1]);
    hooks.runEffects();

    expect(order).toEqual(["effect-a:1", "effect-b:1"]);

    hooks.prepareRender();
    hooks.useEffect(() => {
      order.push("effect-a:2");
      return () => {
        order.push("cleanup-a:2");
      };
    }, [2]);
    hooks.useEffect(() => {
      order.push("effect-b:2");
      return () => {
        order.push("cleanup-b:2");
      };
    }, [2]);
    hooks.runEffects();

    expect(order).toEqual([
      "effect-a:1",
      "effect-b:1",
      "cleanup-a:1",
      "cleanup-b:1",
      "effect-a:2",
      "effect-b:2",
    ]);
  });

  it("runs all layout cleanups before any next layout effects when multiple hooks change", () => {
    const order: string[] = [];

    hooks.prepareRender();
    hooks.useLayoutEffect(() => {
      order.push("layout-a:1");
      return () => {
        order.push("layout-cleanup-a:1");
      };
    }, [1]);
    hooks.useLayoutEffect(() => {
      order.push("layout-b:1");
      return () => {
        order.push("layout-cleanup-b:1");
      };
    }, [1]);
    hooks.runLayoutEffects();

    expect(order).toEqual(["layout-a:1", "layout-b:1"]);

    hooks.prepareRender();
    hooks.useLayoutEffect(() => {
      order.push("layout-a:2");
      return () => {
        order.push("layout-cleanup-a:2");
      };
    }, [2]);
    hooks.useLayoutEffect(() => {
      order.push("layout-b:2");
      return () => {
        order.push("layout-cleanup-b:2");
      };
    }, [2]);
    hooks.runLayoutEffects();

    expect(order).toEqual([
      "layout-a:1",
      "layout-b:1",
      "layout-cleanup-a:1",
      "layout-cleanup-b:1",
      "layout-a:2",
      "layout-b:2",
    ]);
  });

  it("resets layout effect phase when a layout callback throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let setCount: ((value: number) => void) | undefined;

    hooks.prepareRender();
    [, setCount] = hooks.useState(0);
    hooks.useLayoutEffect(() => {
      throw new Error("layout failed");
    }, []);

    expect(() => hooks.runLayoutEffects()).not.toThrow();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining("layout effect failed"),
      expect.any(Error),
      { component: expect.any(String) },
    );

    setCount?.(1);
    expect(onStateChange).not.toHaveBeenCalled();

    await flushMicrotasks();
    expect(onStateChange).toHaveBeenCalledTimes(1);

    errorSpy.mockRestore();
  });

  it("resets passive effect phase when cleanup and callback throw", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let setCount: ((value: number) => void) | undefined;

    hooks.prepareRender();
    [, setCount] = hooks.useState(0);
    hooks.useEffect(() => {
      return () => {
        throw new Error("cleanup failed");
      };
    }, [1]);
    hooks.runEffects();

    hooks.prepareRender();
    hooks.useState(0);
    hooks.useEffect(() => {
      throw new Error("effect failed");
    }, [2]);

    expect(() => hooks.runEffects()).not.toThrow();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining("effect cleanup failed"),
      expect.any(Error),
      { component: expect.any(String) },
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining("effect failed"),
      expect.any(Error),
      { component: expect.any(String) },
    );

    setCount?.(1);
    expect(onStateChange).not.toHaveBeenCalled();

    await flushMicrotasks();
    expect(onStateChange).toHaveBeenCalledTimes(1);

    errorSpy.mockRestore();
  });

  it("runs layout cleanups before passive cleanups on dispose", () => {
    const order: string[] = [];

    hooks.prepareRender();
    hooks.useEffect(() => {
      order.push("effect-run");
      return () => {
        order.push("effect-cleanup");
      };
    }, []);
    hooks.useLayoutEffect(() => {
      order.push("layout-run");
      return () => {
        order.push("layout-cleanup");
      };
    }, []);

    hooks.runLayoutEffects();
    hooks.runEffects();
    hooks.dispose();

    expect(order).toEqual([
      "layout-run",
      "effect-run",
      "layout-cleanup",
      "effect-cleanup",
    ]);
  });

  it("batches passive-effect-triggered state updates and flushes them asynchronously", async () => {
    hooks.prepareRender();
    const [count, setCount] = hooks.useState(0);

    hooks.useEffect(() => {
      if (count === 0) {
        setCount(1);
        setCount((prev) => prev + 1);
      }
    }, [count]);

    hooks.runEffects();

    expect(onStateChange).not.toHaveBeenCalled();

    await flushMicrotasks();

    expect(onStateChange).toHaveBeenCalledTimes(1);

    hooks.prepareRender();
    const [updatedCount] = hooks.useState(999);
    hooks.useEffect(() => undefined, [updatedCount]);

    expect(updatedCount).toBe(2);
  });
});
