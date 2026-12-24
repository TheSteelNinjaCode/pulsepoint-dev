export interface StateUpdateScheduler {
    shouldDefer(): boolean;
    enqueue(callback: () => void): void;
}
export declare class NativeInputUpdateScheduler implements StateUpdateScheduler {
    private deferredEventDepth;
    private callbacks;
    private frameHandle;
    private timerHandle;
    shouldDefer(): boolean;
    enqueue(callback: () => void): void;
    flush(): void;
    runWithDeferral<T>(shouldDefer: boolean, callback: () => T): T;
    /**
     * Coalesce updates to at most one flush per animation frame. This keeps
     * derived UI live while batching native input bursts that land in one frame.
     *
     * A page that is not being painted gets no frames: a background tab, a
     * hidden or occluded pane, a headless test. Its state has still changed, so
     * a timer runs the flush the frame never will, and a hidden document does
     * not wait at all. Whichever comes first cancels the other.
     */
    private scheduleFlushOnNextFrame;
    private cancelScheduledFlush;
}
export declare const nativeInputUpdateScheduler: NativeInputUpdateScheduler;
