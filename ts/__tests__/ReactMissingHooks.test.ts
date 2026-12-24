import { describe, expect, it, vi } from "vitest";

import { HooksSystem } from "../HooksSystem.js";

/**
 * Drives one full commit the way Component.render() does: render phase, then
 * layout effects, then passive effects. Returns whether the render phase
 * requested a synchronous rerender.
 */
const commit = (hooks: HooksSystem, render: () => void): boolean => {
  hooks.prepareRender();
  hooks.startRenderPhase();
  render();
  const needsSyncRerender = hooks.finishRenderPhase();

  if (needsSyncRerender) {
    return true;
  }

  hooks.runLayoutEffects();
  hooks.runEffects();
  return false;
};

describe("pp.id", () => {

  it("keeps the same id across rerenders and gives each slot a distinct id", () => {
    const hooks = new HooksSystem(() => {}, "field-card");
    let ids: string[] = [];

    commit(hooks, () => {
      ids = [hooks.useId(), hooks.useId()];
    });

    expect(ids[0]).not.toBe(ids[1]);
    expect(ids[0]).toMatch(/^[A-Za-z][\w-]*$/);

    let rerenderIds: string[] = [];
    commit(hooks, () => {
      rerenderIds = [hooks.useId(), hooks.useId()];
    });

    expect(rerenderIds).toEqual(ids);
  });

  it("does not collide between two instances of the same component", () => {
    const first = new HooksSystem(() => {}, "toggle-a");
    const second = new HooksSystem(() => {}, "toggle-b");

    let firstId = "";
    let secondId = "";
    commit(first, () => {
      firstId = first.useId();
    });
    commit(second, () => {
      secondId = second.useId();
    });

    expect(firstId).not.toBe(secondId);
  });
});

describe("pp.imperativeHandle", () => {

  it("publishes the handle to an object ref and clears it on dispose", () => {
    const hooks = new HooksSystem(() => {}, "dialog");
    const parentRef: { current: { open(): string } | null } = { current: null };
    const open = () => "opened";

    commit(hooks, () => {
      hooks.useImperativeHandle(parentRef, () => ({ open }), []);
    });

    expect(parentRef.current?.open()).toBe("opened");

    hooks.dispose();
    expect(parentRef.current).toBeNull();
  });

  it("rebuilds the handle only when deps change", () => {
    const hooks = new HooksSystem(() => {}, "dialog-deps");
    const parentRef: { current: unknown } = { current: null };
    const createHandle = vi.fn(() => ({ tag: "handle" }));

    let dep = 1;
    commit(hooks, () => {
      hooks.useImperativeHandle(parentRef, createHandle, [dep]);
    });
    expect(createHandle).toHaveBeenCalledTimes(1);

    commit(hooks, () => {
      hooks.useImperativeHandle(parentRef, createHandle, [dep]);
    });
    expect(createHandle).toHaveBeenCalledTimes(1);

    dep = 2;
    commit(hooks, () => {
      hooks.useImperativeHandle(parentRef, createHandle, [dep]);
    });
    expect(createHandle).toHaveBeenCalledTimes(2);
  });

  it("supports callback refs and passes null on teardown", () => {
    const hooks = new HooksSystem(() => {}, "callback-ref");
    const received: unknown[] = [];

    commit(hooks, () => {
      hooks.useImperativeHandle(
        (instance) => {
          received.push(instance);
        },
        () => ({ tag: "handle" }),
        [],
      );
    });

    expect(received).toEqual([{ tag: "handle" }]);

    hooks.dispose();
    expect(received[1]).toBeNull();
  });
});
