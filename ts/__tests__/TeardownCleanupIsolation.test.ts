import { afterEach, describe, expect, it, vi } from "vitest";

import { HooksSystem } from "../HooksSystem.js";

/**
 * A cleanup that throws during teardown is logged and the component's
 * remaining cleanups still run: a skipped cleanup is a listener or a timer
 * that outlives the DOM it was for.
 */
describe("a cleanup that throws during teardown", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(["layout", "effect"] as const)("does not skip the %s cleanups after it", (effectType) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const ran: string[] = [];
    const system = new HooksSystem(() => {});
    const hooks = (system as unknown as { hooks: unknown[] }).hooks;
    hooks.push(
      {
        effectType,
        cleanup: () => {
          ran.push("first");
          throw new Error("boom");
        },
      },
      { effectType, cleanup: () => ran.push("second") },
    );

    expect(() => system.dispose()).not.toThrow();

    expect(ran).toEqual(["first", "second"]);
    expect(errors).toHaveBeenCalledWith(
      expect.stringMatching(/^\[PP-ERROR\] An effect cleanup of .* threw while it was removed: .*Fix the cleanup function/),
      expect.any(Error),
      { component: "" },
    );
  });
});
