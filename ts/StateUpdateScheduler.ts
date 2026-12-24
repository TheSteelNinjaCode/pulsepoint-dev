export interface StateUpdateScheduler {
  shouldDefer(): boolean;
  enqueue(callback: () => void): void;
}

/**
 * How long a flush waits for an animation frame before a timer runs it.
 * Three frames: a visible page always paints first, so the timer only ever
 * fires where frames have stopped.
 */
const FRAME_WAIT_MS = 50;

export class NativeInputUpdateScheduler implements StateUpdateScheduler {
  private deferredEventDepth = 0;
  private callbacks = new Set<() => void>();
  private frameHandle: number | null = null;
  private timerHandle: ReturnType<typeof setTimeout> | null = null;

  shouldDefer(): boolean {
    return this.deferredEventDepth > 0;
  }

  enqueue(callback: () => void): void {
    this.callbacks.add(callback);
    this.scheduleFlushOnNextFrame();
  }

  flush(): void {
    this.cancelScheduledFlush();

    const callbacks = Array.from(this.callbacks);
    this.callbacks.clear();
    callbacks.forEach((callback) => callback());
  }

  runWithDeferral<T>(shouldDefer: boolean, callback: () => T): T {
    if (shouldDefer) {
      this.deferredEventDepth++;
    }

    try {
      return callback();
    } finally {
      if (shouldDefer) {
        this.deferredEventDepth--;
      }
    }
  }

  /**
   * Coalesce updates to at most one flush per animation frame. This keeps
   * derived UI live while batching native input bursts that land in one frame.
   *
   * A page that is not being painted gets no frames: a background tab, a
   * hidden or occluded pane, a headless test. Its state has still changed, so
   * a timer runs the flush the frame never will, and a hidden document does
   * not wait at all. Whichever comes first cancels the other.
   */
  private scheduleFlushOnNextFrame(): void {
    if (this.frameHandle !== null || this.timerHandle !== null) {
      return;
    }

    // `flush` cancels whichever of the two has not fired.
    const flush = () => this.flush();

    const painted =
      typeof requestAnimationFrame === "function" &&
      !(typeof document !== "undefined" && document.hidden);
    if (painted) {
      this.frameHandle = requestAnimationFrame(flush);
    }

    this.timerHandle = setTimeout(flush, painted ? FRAME_WAIT_MS : 0);
  }

  private cancelScheduledFlush(): void {
    if (
      this.frameHandle !== null &&
      typeof cancelAnimationFrame === "function"
    ) {
      cancelAnimationFrame(this.frameHandle);
    }
    this.frameHandle = null;

    if (this.timerHandle !== null) {
      clearTimeout(this.timerHandle);
      this.timerHandle = null;
    }
  }
}

export const nativeInputUpdateScheduler = new NativeInputUpdateScheduler();
