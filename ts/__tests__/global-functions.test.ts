import { describe, expect, it, vi } from "vitest";

import { createGlobalSingleton } from "../global-functions.js";

describe("createGlobalSingleton", () => {
  it("resolves getInstance on each access by default", () => {
    const target: Record<string, unknown> = {};
    const getInstance = vi
      .fn<() => { generation: number }>()
      .mockReturnValueOnce({ generation: 1 })
      .mockReturnValueOnce({ generation: 2 });

    createGlobalSingleton("service", { getInstance }, target, false);

    expect(target.service).toEqual({ generation: 1 });
    expect(target.service).toEqual({ generation: 2 });
    expect(getInstance).toHaveBeenCalledTimes(2);
  });

  it("can cache and reset a singleton through a null assignment", () => {
    const target: Record<string, unknown> = {};
    const getInstance = vi
      .fn<() => { generation: number }>()
      .mockReturnValueOnce({ generation: 1 })
      .mockReturnValueOnce({ generation: 2 });

    createGlobalSingleton("service", { getInstance }, target, false, {
      cache: true,
      configurable: true,
      resetOnNull: true,
    });

    expect(target.service).toEqual({ generation: 1 });
    expect(target.service).toEqual({ generation: 1 });

    target.service = null;

    expect(target.service).toEqual({ generation: 2 });
    expect(getInstance).toHaveBeenCalledTimes(2);
  });

  it("exposes an ordinary function without invoking it", () => {
    const target: Record<string, unknown> = {};
    const callable = vi.fn();

    createGlobalSingleton("callable", callable, target, false);

    expect(target.callable).toBe(callable);
    expect(callable).not.toHaveBeenCalled();
  });

  it("rejects non-null replacement values", () => {
    const target: Record<string, unknown> = {};
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    createGlobalSingleton("value", { active: true }, target, false);
    target.value = { active: false };

    expect(target.value).toEqual({ active: true });
    expect(warnSpy).toHaveBeenCalledTimes(1);

    warnSpy.mockRestore();
  });
});
