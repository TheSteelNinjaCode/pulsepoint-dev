import { type StateUpdateScheduler } from "./StateUpdateScheduler.js";
export interface RefObject<T = any> {
    current: T | null;
}
type StateUpdater<T> = T | ((prev: T) => T);
type StateSetter<T> = (val: StateUpdater<T>) => void;
export interface EffectJob {
    hookIndex: number;
    deps?: any[];
    callback: () => void | (() => void);
    previousCleanup?: () => void;
    previousFrame?: unknown;
}
/**
 * What a cleanup reads while it runs because a dependency changed: the props
 * its effect ran with, as the closure of a React cleanup holds them.
 */
export interface EffectFrame {
    take(): unknown;
    within(held: unknown, run: () => void): void;
}
export declare class HooksSystem {
    private readonly stateUpdateScheduler;
    private static anonymousIdCounter;
    /**
     * How many errors one boundary absorbs before it stops catching. Without a
     * cap, a fallback that itself throws (or a child that is rerendered
     * unchanged after failing) spins the render loop forever.
     */
    private static readonly MAX_BOUNDARY_CAPTURES;
    /**
     * How many renders in a row an instance may run for updates set inside
     * passive effects, like React's "Maximum update depth exceeded". State
     * flushes and passive effects both run as microtasks, so an effect that
     * sets state on every run would otherwise starve the event loop and freeze
     * the page without a single warning.
     */
    private static readonly MAX_NESTED_PASSIVE_UPDATES;
    /**
     * A chain is a render nothing but itself caused (a mount, an event, a
     * timer), and every render that the effects of a render in it asked for,
     * whichever component they set. Only renders of one chain are "in a row":
     * a component another one's effect updates once per event is in a new
     * chain each time.
     */
    private static lastChain;
    /** The chain of the render or the effects now running; 0 outside both. */
    private static runningChain;
    /**
     * How many `runEffects` calls are on the stack, across all instances. A
     * child's passive effect that calls a parent's setter is part of the same
     * loop as the child's own, so the phase is tracked globally.
     */
    private static passiveEffectDepth;
    /**
     * Subtree teardown: while open, `dispose` runs layout cleanups at once and
     * queues passive ones, so every layout cleanup in the removed subtree runs
     * before any passive cleanup, as when React removes a tree.
     */
    private static teardownDepth;
    private static deferredPassiveCleanups;
    static beginTeardown(): void;
    static endTeardown(): void;
    private boundaryError;
    private hasErrorBoundaryHook;
    private boundaryErrorCaptureCount;
    private renderingBoundaryFallback;
    /** Whether the boundary caught something since it last rendered. */
    private capturedSinceRender;
    private uncaughtErrorHandler;
    private hooks;
    private currentIndex;
    private onStateChange;
    private componentLabel;
    /** The component, as its author knows it: its tag and its file. */
    private where;
    private pendingLayoutEffects;
    private pendingEffects;
    private currentEffectPhase;
    private pendingSynchronousRenderUpdate;
    private pendingSynchronousLayoutUpdate;
    private pendingUpdate;
    /** Bumped per queued update, so a flushed microtask that runs later is a no-op. */
    private updateGeneration;
    /** Systems with a render queued on a microtask; see flushPendingRenders. */
    private static readonly microtaskPending;
    private hasScheduledRender;
    /** The chain the queued update is in; 0 when anything but a passive effect asked for it. */
    private pendingChain;
    /** The chain of the last render, which the effects it queued go on with. */
    private renderChain;
    /** The chain `nestedPassiveUpdateCount` counts in. */
    private countedChain;
    private nestedPassiveUpdateCount;
    private isRenderWindowOpen;
    private warnedHookOutsideRender;
    private warnedHookAfterDispose;
    private currentHookTypes;
    private committedHookTypes;
    private disposed;
    constructor(onStateChange: () => void, componentLabel?: string, stateUpdateScheduler?: StateUpdateScheduler);
    loadState(savedHooks: any[]): void;
    getHooks(): any[];
    prepareRender(): void;
    startRenderPhase(): void;
    finishRenderPhase(threw?: boolean): boolean;
    private recordHook;
    private validateHookSignature;
    runLayoutEffects(): boolean;
    /** Whether the last render queued any passive effects to run. */
    hasPendingEffects(): boolean;
    runEffects(): void;
    /**
     * The first half of `runEffects`: the cleanups of the effects the last
     * render queued. The components one commit rendered run this half first,
     * all of them, and then `runEffectCallbacks` with what it answers, so
     * what one stops (a focus trap, a subscription) has stopped before another
     * starts it, as in React.
     */
    runEffectCleanups(): EffectJob[] | null;
    runEffectCallbacks(jobs: EffectJob[]): void;
    private runEffectCleanup;
    private runEffectCallback;
    dispose(): void;
    useState<T>(initialValue: T): [T, StateSetter<T>];
    useState<T>(initialValue: () => T): [T, StateSetter<T>];
    private resolveInitialState;
    private createStateSetter;
    private scheduleUpdate;
    private flushPendingRun;
    /** How far below the page the component stands; see flushPendingRenders. */
    private depth;
    setDepth(depth: () => number): void;
    private frame;
    setFrame(frame: EffectFrame): void;
    private runPending;
    /**
     * Commit every render a state change queued and has not yet run. A
     * discrete event — a click, a submit, a key — calls this before its
     * handler, so it reads the state every earlier event in the same task
     * produced, as in React: `input` then `requestSubmit()` in one task sees
     * the typed value. The first render queued in a task commits them all,
     * nearest the page first: a handler that set a parent's state and a
     * child's renders the parent, which renders the child once with its new
     * props and its new state, as one React batch does.
     */
    static flushPendingRenders(): void;
    private flushScheduledRender;
    useRef<T = any>(initialValue?: T | null): RefObject<T>;
    /**
     * Memoizes a computed value, only recalculating when dependencies change
     */
    useMemo<T>(factory: () => T, deps?: any[]): T;
    useEffect(callback: () => void | (() => void), deps?: any[]): void;
    /**
     * Like useEffect, but fires synchronously after all DOM mutations
     */
    useLayoutEffect(callback: () => void | (() => void), deps?: any[]): void;
    /**
     * Declares this component as an error boundary and reports the error it is
     * currently holding.
     *
     * Unlike React — where a boundary only catches errors thrown *below* it —
     * this also catches throws from the declaring component's own render and
     * effects, because in PulsePoint the boundary and the fallback markup live
     * in the same single-root component. Errors bubble to the nearest ancestor
     * boundary when the throwing component has none.
     *
     * The boundary latches: it keeps holding the error until `reset()` is
     * called, which is also what re-arms it after
     * `MAX_BOUNDARY_CAPTURES` failures.
     */
    useErrorBoundary(): [unknown, () => void];
    /**
     * Hands an error to this component's boundary. Returns false when there is
     * no boundary here (so the caller can keep walking up the tree) or when the
     * boundary has already given up.
     */
    captureError(error: unknown): boolean;
    /**
     * Whether the latest render ran with a captured error, i.e. rendered the
     * fallback. An error the component throws itself while in this state means
     * the fallback is broken, and it belongs to the next boundary up, as in
     * React; catching it here would just rerender the same failing fallback.
     */
    isRenderingBoundaryFallback(): boolean;
    /**
     * Registers the fallback used when an effect or cleanup throws. Component
     * wires this to the boundary walk so effect failures surface the same way
     * render failures do.
     */
    setUncaughtErrorHandler(handler: (error: unknown) => boolean): void;
    private reportUncaughtError;
    /**
     * Returns a stable, DOM-safe unique id for the life of this hook slot.
     *
     * Ids are derived from the component id plus the hook index, so the same
     * slot keeps the same id across rerenders and two instances of the same
     * component never collide. Use it to pair labels, inputs, and ARIA
     * attributes instead of hand-rolling counters in component scripts.
     */
    useId(): string;
    private createStableId;
    /**
     * Exposes an imperative API on a ref owned by a parent component, instead of
     * the raw DOM node, so a parent can call
     * `dialogRef.current.open()` without reaching into the child's markup.
     */
    useImperativeHandle<T>(ref: RefObject<T> | ((instance: T | null) => void) | null | undefined, createHandle: () => T, deps?: any[]): void;
    private normalizeDeps;
    private describeDeps;
    /** Where a report of this component's is from; the default label names none. */
    private detail;
    private emitDiagnostic;
    private areDepsDifferent;
}
export {};
