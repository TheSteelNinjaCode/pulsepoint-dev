import { afterEach, describe, expect, it, vi } from "vitest";

import { NativeInputUpdateScheduler } from "../StateUpdateScheduler.js";

describe("NativeInputUpdateScheduler", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exposes deferral only while a deferred event is executing", () => {
    const scheduler = new NativeInputUpdateScheduler();

    expect(scheduler.shouldDefer()).toBe(false);

    const result = scheduler.runWithDeferral(true, () => {
      expect(scheduler.shouldDefer()).toBe(true);
      return "result";
    });

    expect(result).toBe("result");
    expect(scheduler.shouldDefer()).toBe(false);
  });

  it("restores deferral depth when an event handler throws", () => {
    const scheduler = new NativeInputUpdateScheduler();

    expect(() =>
      scheduler.runWithDeferral(true, () => {
        throw new Error("handler failed");
      }),
    ).toThrow("handler failed");

    expect(scheduler.shouldDefer()).toBe(false);
  });

  it("coalesces callbacks into one animation-frame flush", () => {
    let scheduledFrame: FrameRequestCallback | null = null;
    const requestFrame = vi.fn((callback: FrameRequestCallback) => {
      scheduledFrame = callback;
      return 17;
    });
    vi.stubGlobal("requestAnimationFrame", requestFrame);
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const scheduler = new NativeInputUpdateScheduler();
    const first = vi.fn();
    const second = vi.fn();

    scheduler.enqueue(first);
    scheduler.enqueue(second);

    expect(requestFrame).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();

    (scheduledFrame as FrameRequestCallback | null)?.(0);

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("can synchronously flush and cancel a pending frame", () => {
    const cancelFrame = vi.fn();
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 23));
    vi.stubGlobal("cancelAnimationFrame", cancelFrame);

    const scheduler = new NativeInputUpdateScheduler();
    const callback = vi.fn();

    scheduler.enqueue(callback);
    scheduler.flush();

    expect(cancelFrame).toHaveBeenCalledWith(23);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  // A page nobody paints gets no animation frames: a background tab, a hidden
  // pane. Typing there used to change state that never rendered.
  it("flushes on a timer when no animation frame arrives", () => {
    vi.useFakeTimers();
    try {
      const requestFrame = vi.fn(() => 31);
      const cancelFrame = vi.fn();
      vi.stubGlobal("requestAnimationFrame", requestFrame);
      vi.stubGlobal("cancelAnimationFrame", cancelFrame);

      const scheduler = new NativeInputUpdateScheduler();
      const callback = vi.fn();
      scheduler.enqueue(callback);

      vi.advanceTimersByTime(10);
      expect(callback).not.toHaveBeenCalled();

      vi.advanceTimersByTime(100);
      expect(callback).toHaveBeenCalledTimes(1);
      expect(cancelFrame).toHaveBeenCalledWith(31);

      scheduler.enqueue(callback);
      expect(requestFrame).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("runs once when the frame arrives before the timer", () => {
    vi.useFakeTimers();
    try {
      let scheduledFrame: FrameRequestCallback | null = null;
      vi.stubGlobal(
        "requestAnimationFrame",
        vi.fn((callback: FrameRequestCallback) => {
          scheduledFrame = callback;
          return 37;
        }),
      );
      vi.stubGlobal("cancelAnimationFrame", vi.fn());

      const scheduler = new NativeInputUpdateScheduler();
      const callback = vi.fn();
      scheduler.enqueue(callback);

      (scheduledFrame as FrameRequestCallback | null)?.(0);
      vi.advanceTimersByTime(1000);

      expect(callback).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not wait for a frame in a hidden document", () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    try {
      const requestFrame = vi.fn(() => 41);
      vi.stubGlobal("requestAnimationFrame", requestFrame);
      vi.stubGlobal("cancelAnimationFrame", vi.fn());

      const scheduler = new NativeInputUpdateScheduler();
      const callback = vi.fn();
      scheduler.enqueue(callback);

      expect(requestFrame).not.toHaveBeenCalled();
      vi.advanceTimersByTime(0);
      expect(callback).toHaveBeenCalledTimes(1);
    } finally {
      hidden.mockRestore();
      vi.useRealTimers();
    }
  });
});
