import { noteStateChange } from "./ClientCode.js";
import { failureDetail, whereIs, type FailureDetail } from "./FailureDetail.js";
import {
  nativeInputUpdateScheduler,
  type StateUpdateScheduler,
} from "./StateUpdateScheduler.js";

export interface RefObject<T = any> {
  current: T | null;
}

type StateUpdater<T> = T | ((prev: T) => T);
type StateSetter<T> = (val: StateUpdater<T>) => void;
type HookType =
  | "state"
  | "ref"
  | "memo"
  | "effect"
  | "layoutEffect"
  | "id"
  | "errorBoundary";

interface MemoHook<T = any> {
  value: T;
  deps?: any[];
}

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

interface EffectHookState {
  deps?: any[];
  cleanup?: () => void;
  effectType: "layout" | "effect";
  frame?: unknown;
}

interface StateHookState<T = any> {
  __state: T;
  __setter: StateSetter<T>;
}

// Hookless components are common composition leaves. Their bookkeeping stays
// on shared empty sentinels; every mutating path copies first.
const EMPTY_EFFECT_JOBS: EffectJob[] = [];
const EMPTY_HOOK_TYPES: HookType[] = [];

/**
 * What a boundary holds for `thrown`. `[error, reset]` says "no error" with a
 * falsy `error`, so a thrown `null`, `undefined`, `0` or `""` is held as an
 * Error that says what was thrown, the value itself its `cause`.
 */
function heldError(thrown: unknown): unknown {
  if (thrown) return thrown;
  const what = thrown === "" ? "an empty string" : String(thrown);
  return new Error(`A component threw ${what}`, { cause: thrown });
}

export class HooksSystem {
  private static anonymousIdCounter = 0;

  /**
   * How many errors one boundary absorbs before it stops catching. Without a
   * cap, a fallback that itself throws (or a child that is rerendered
   * unchanged after failing) spins the render loop forever.
   */
  private static readonly MAX_BOUNDARY_CAPTURES = 5;

  /**
   * How many renders in a row an instance may run for updates set inside
   * passive effects, like React's "Maximum update depth exceeded". State
   * flushes and passive effects both run as microtasks, so an effect that
   * sets state on every run would otherwise starve the event loop and freeze
   * the page without a single warning.
   */
  private static readonly MAX_NESTED_PASSIVE_UPDATES = 50;

  /**
   * A chain is a render nothing but itself caused (a mount, an event, a
   * timer), and every render that the effects of a render in it asked for,
   * whichever component they set. Only renders of one chain are "in a row":
   * a component another one's effect updates once per event is in a new
   * chain each time.
   */
  private static lastChain = 0;
  /** The chain of the render or the effects now running; 0 outside both. */
  private static runningChain = 0;

  /**
   * How many `runEffects` calls are on the stack, across all instances. A
   * child's passive effect that calls a parent's setter is part of the same
   * loop as the child's own, so the phase is tracked globally.
   */
  private static passiveEffectDepth = 0;

  /**
   * Subtree teardown: while open, `dispose` runs layout cleanups at once and
   * queues passive ones, so every layout cleanup in the removed subtree runs
   * before any passive cleanup, as when React removes a tree.
   */
  private static teardownDepth = 0;
  private static deferredPassiveCleanups: Array<() => void> = [];

  static beginTeardown(): void {
    HooksSystem.teardownDepth++;
  }

  static endTeardown(): void {
    if (--HooksSystem.teardownDepth > 0) return;

    while (HooksSystem.deferredPassiveCleanups.length > 0) {
      const jobs = HooksSystem.deferredPassiveCleanups;
      HooksSystem.deferredPassiveCleanups = [];
      jobs.forEach((job) => {
        try {
          job();
        } catch (error) {
          console.error("[PP-ERROR] An effect cleanup threw while its component was removed: the error below. Fix the cleanup function the effect returned.", error);
        }
      });
    }
  }

  private boundaryError: unknown = null;
  private hasErrorBoundaryHook = false;
  private boundaryErrorCaptureCount = 0;
  private renderingBoundaryFallback = false;
  /** Whether the boundary caught something since it last rendered. */
  private capturedSinceRender = false;
  private uncaughtErrorHandler: ((error: unknown) => boolean) | null = null;

  private hooks: any[] = [];
  private currentIndex: number = 0;
  private onStateChange: () => void;
  private componentLabel: string;
  /** The component, as its author knows it: its tag and its file. */
  private where(): string {
    return whereIs(this.componentLabel);
  }
  private pendingLayoutEffects: EffectJob[] = EMPTY_EFFECT_JOBS;
  private pendingEffects: EffectJob[] = EMPTY_EFFECT_JOBS;
  private currentEffectPhase: "render" | "layout" | "effect" | null = null;
  private pendingSynchronousRenderUpdate: boolean = false;
  private pendingSynchronousLayoutUpdate: boolean = false;
  private pendingUpdate: boolean = false;
  /** Bumped per queued update, so a flushed microtask that runs later is a no-op. */
  private updateGeneration = 0;
  /** Systems with a render queued on a microtask; see flushPendingRenders. */
  private static readonly microtaskPending = new Set<HooksSystem>();
  private hasScheduledRender: boolean = false;
  /** The chain the queued update is in; 0 when anything but a passive effect asked for it. */
  private pendingChain = 0;
  /** The chain of the last render, which the effects it queued go on with. */
  private renderChain = 0;
  /** The chain `nestedPassiveUpdateCount` counts in. */
  private countedChain = 0;
  private nestedPassiveUpdateCount = 0;
  private isRenderWindowOpen: boolean = false;
  private warnedHookOutsideRender = false;
  private warnedHookAfterDispose = false;
  private currentHookTypes: HookType[] = EMPTY_HOOK_TYPES;
  private committedHookTypes: HookType[] | null = null;
  private disposed: boolean = false;

  constructor(
    onStateChange: () => void,
    componentLabel = "unknown",
    private readonly stateUpdateScheduler: StateUpdateScheduler =
      nativeInputUpdateScheduler,
  ) {
    this.onStateChange = onStateChange;
    this.componentLabel = componentLabel;
  }

  loadState(savedHooks: any[]) {
    this.hooks = [...savedHooks];
  }

  getHooks() {
    return this.hooks;
  }

  prepareRender() {
    if (this.disposed) return;
    // A render that begins shows every state set so far, so it is also the
    // render a state change queued: a parent that renders its child leaves
    // the child nothing to render again.
    if (HooksSystem.microtaskPending.delete(this)) {
      this.flushPendingRun = null;
      this.pendingUpdate = false;
      this.hasScheduledRender = false;
      this.updateGeneration++;
    }
    // A render inside another's (a child of the component being rendered)
    // is of the same chain; any other starts one.
    this.renderChain = HooksSystem.runningChain || ++HooksSystem.lastChain;
    this.renderingBoundaryFallback = this.boundaryError !== null;
    this.capturedSinceRender = false;
    this.currentIndex = 0;
    this.isRenderWindowOpen = true;
    this.warnedHookOutsideRender = false;
    this.currentHookTypes = EMPTY_HOOK_TYPES;
    this.pendingLayoutEffects = EMPTY_EFFECT_JOBS;
    this.pendingEffects = EMPTY_EFFECT_JOBS;
    this.currentEffectPhase = null;
  }

  startRenderPhase(): void {
    if (this.disposed) return;
    this.currentEffectPhase = "render";
  }

  finishRenderPhase(threw = false): boolean {
    if (this.currentEffectPhase === "render") {
      this.currentEffectPhase = null;
    }
    this.isRenderWindowOpen = false;

    const shouldFlushSynchronously = this.pendingSynchronousRenderUpdate;
    this.pendingSynchronousRenderUpdate = false;
    if (shouldFlushSynchronously) {
      return true;
    }

    // A script that threw stopped partway through its hooks: nothing to
    // compare, and nothing to commit as the order the next render must keep.
    if (!threw) this.validateHookSignature();

    return false;
  }

  private recordHook(type: HookType): number {
    if (this.currentHookTypes === EMPTY_HOOK_TYPES) this.currentHookTypes = [];

    if (this.disposed) {
      if (!this.warnedHookAfterDispose) {
        this.warnedHookAfterDispose = true;
        this.emitDiagnostic(
          `[PP-WARN] ${type} hook for ${this.where()} ` +
            "was called after the component was disposed. Hooks cannot be used after destroy: clean up timers and subscriptions in the effect's cleanup function.",
        );
      }

      return this.currentIndex++;
    }

    if (!this.isRenderWindowOpen && !this.warnedHookOutsideRender) {
      this.warnedHookOutsideRender = true;
      this.emitDiagnostic(
        `[PP-WARN] ${type} hook for ${this.where()} ` +
          "was called outside an active render. Hooks must be called while the component script is rendering: call it at the top of the script, never in a handler, a timer or a callback.",
      );
    }

    const hookIndex = this.currentIndex++;
    this.currentHookTypes[hookIndex] = type;
    return hookIndex;
  }

  private validateHookSignature(): void {
    if (this.committedHookTypes === null) {
      this.committedHookTypes =
        this.currentHookTypes.length === 0
          ? EMPTY_HOOK_TYPES
          : this.currentHookTypes.slice();
      return;
    }

    const previous = this.committedHookTypes;
    const next = this.currentHookTypes;

    if (previous.length === next.length) {
      const hasSameTypes = previous.every((type, index) => type === next[index]);
      if (hasSameTypes) {
        return;
      }
    }

    // Each hook's state is found by its place in the order: after this the
    // component reads values that belong to other hooks.
    console.error(
      `[PP-ERROR] Hook order changed for ${this.where()}. ` +
        `Previous: [${previous.join(", ")}]. Current: [${next.join(", ")}]. ` +
        "Hooks must be called in the same order on every render: call each one at the top of the script, never inside an if, a loop or a callback.",
      this.detail(),
    );
  }

  runLayoutEffects(): boolean {
    if (this.disposed) {
      this.pendingLayoutEffects = EMPTY_EFFECT_JOBS;
      return false;
    }

    const jobs = this.pendingLayoutEffects;
    this.pendingLayoutEffects = EMPTY_EFFECT_JOBS;
    this.currentEffectPhase = "layout";

    try {
      jobs.forEach((job) => {
        this.runEffectCleanup(job.previousCleanup, "layout cleanup", job.previousFrame);
      });

      jobs.forEach((job) => {
        const cleanupFn = this.runEffectCallback(job.callback, "layout effect");
        this.hooks[job.hookIndex] = {
          deps: job.deps,
          cleanup: typeof cleanupFn === "function" ? cleanupFn : undefined,
          effectType: "layout",
          frame: typeof cleanupFn === "function" ? this.frame?.take() : undefined,
        };
      });
    } finally {
      this.currentEffectPhase = null;
    }

    const shouldFlushSynchronously = this.pendingSynchronousLayoutUpdate;
    this.pendingSynchronousLayoutUpdate = false;

    return shouldFlushSynchronously;
  }

  /** Whether the last render queued any passive effects to run. */
  hasPendingEffects(): boolean {
    return this.pendingEffects.length > 0;
  }

  runEffects() {
    const jobs = this.runEffectCleanups();
    if (jobs !== null) this.runEffectCallbacks(jobs);
  }

  /**
   * The first half of `runEffects`: the cleanups of the effects the last
   * render queued. The components one commit rendered run this half first,
   * all of them, and then `runEffectCallbacks` with what it answers, so
   * what one stops (a focus trap, a subscription) has stopped before another
   * starts it, as in React.
   */
  runEffectCleanups(): EffectJob[] | null {
    if (this.disposed) {
      this.pendingEffects = EMPTY_EFFECT_JOBS;
      return null;
    }

    const jobs = this.pendingEffects;
    this.pendingEffects = EMPTY_EFFECT_JOBS;
    if (jobs.length === 0) return null;
    this.currentEffectPhase = "effect";
    HooksSystem.passiveEffectDepth++;
    const chain = HooksSystem.runningChain;
    HooksSystem.runningChain = this.renderChain;

    try {
      jobs.forEach((job) => {
        // Run once: a render before the callbacks must not find it again.
        const hook = this.hooks[job.hookIndex] as EffectHookState | undefined;
        if (hook !== undefined && hook.cleanup === job.previousCleanup) hook.cleanup = undefined;
        this.runEffectCleanup(job.previousCleanup, "effect cleanup", job.previousFrame);
      });
    } finally {
      HooksSystem.runningChain = chain;
      HooksSystem.passiveEffectDepth--;
      this.currentEffectPhase = null;
    }
    return jobs;
  }

  runEffectCallbacks(jobs: EffectJob[]): void {
    if (this.disposed) return;
    this.currentEffectPhase = "effect";
    HooksSystem.passiveEffectDepth++;
    const chain = HooksSystem.runningChain;
    HooksSystem.runningChain = this.renderChain;

    try {
      jobs.forEach((job) => {
        const cleanupFn = this.runEffectCallback(job.callback, "effect");
        this.hooks[job.hookIndex] = {
          deps: job.deps,
          cleanup: typeof cleanupFn === "function" ? cleanupFn : undefined,
          effectType: "effect",
          frame: typeof cleanupFn === "function" ? this.frame?.take() : undefined,
        };
      });
    } finally {
      HooksSystem.runningChain = chain;
      HooksSystem.passiveEffectDepth--;
      this.currentEffectPhase = null;
    }
  }

  private runEffectCleanup(
    cleanup: (() => void) | undefined,
    label: string,
    frame?: unknown,
  ): void {
    if (!cleanup) return;

    try {
      if (this.frame !== null && frame !== undefined) this.frame.within(frame, cleanup);
      else cleanup();
    } catch (error) {
      if (this.reportUncaughtError(error)) return;

      console.error(
        `[PP-ERROR] ${label} failed for ${this.where()}: the error below was thrown by its callback. Fix the code it names.`,
        error,
        this.detail(error),
      );
    }
  }

  private runEffectCallback(
    callback: () => void | (() => void),
    label: string,
  ): void | (() => void) {
    try {
      const result = callback();
      if (
        result &&
        typeof result === "object" &&
        "then" in result &&
        typeof (result as { then?: unknown }).then === "function"
      ) {
        console.warn(
          `[PP-WARN] ${label} for ${this.where()} returned a Promise. Effects must return only a cleanup function: write pp.effect(() => { load(); }, []) with the async function inside, never an async effect.`,
          this.detail(),
        );
        return undefined;
      }
      return result;
    } catch (error) {
      if (this.reportUncaughtError(error)) return undefined;

      console.error(
        `[PP-ERROR] ${label} failed for ${this.where()}: the error below was thrown by its callback. Fix the code it names.`,
        error,
        this.detail(error),
      );
      return undefined;
    }
  }

  dispose(): void {
    if (this.disposed) return;

    this.disposed = true;
    HooksSystem.microtaskPending.delete(this);
    this.flushPendingRun = null;
    this.pendingLayoutEffects = EMPTY_EFFECT_JOBS;
    this.pendingEffects = EMPTY_EFFECT_JOBS;
    this.pendingUpdate = false;
    this.hasScheduledRender = false;
    this.boundaryError = null;
    this.renderingBoundaryFallback = false;
    this.uncaughtErrorHandler = null;

    if (this.hooks.length === 0) {
      this.currentIndex = 0;
      return;
    }

    // Cleanups put off until the teardown is through run when the component
    // has no name left: what a report calls it is read while it has one.
    const where = HooksSystem.teardownDepth > 0 ? this.where() : null;
    const runCleanup = (hook: { cleanup?: unknown }) => {
      const cleanup = hook.cleanup;
      if (typeof cleanup !== "function") return;

      // Caught per cleanup: one that throws must not take the component's
      // remaining cleanups with it, or a listener or timer outlives the DOM.
      try {
        cleanup();
      } catch (error) {
        console.error(
          `[PP-ERROR] An effect cleanup of ${where ?? this.where()} threw while it was removed: the error below. Fix the cleanup function the effect returned.`,
          error,
          this.detail(error),
        );
      } finally {
        hook.cleanup = undefined;
      }
    };

    this.hooks.forEach((hook) => {
      if (!hook || typeof hook !== "object") return;
      if ((hook as Partial<EffectHookState>).effectType !== "layout") return;
      runCleanup(hook as { cleanup?: unknown });
    });

    const hooks = this.hooks;
    const runPassiveCleanups = () => {
      hooks.forEach((hook) => {
        if (!hook || typeof hook !== "object") return;
        if ((hook as Partial<EffectHookState>).effectType !== "effect") return;
        runCleanup(hook as { cleanup?: unknown });
      });

      hooks.forEach((hook) => {
        if (!hook || typeof hook !== "object") return;
        if ((hook as Partial<EffectHookState>).effectType) return;
        runCleanup(hook as { cleanup?: unknown });
      });
    };

    if (HooksSystem.teardownDepth > 0) {
      HooksSystem.deferredPassiveCleanups.push(runPassiveCleanups);
    } else {
      runPassiveCleanups();
    }

    this.hooks = [];
    this.currentIndex = 0;
  }

  useState<T>(initialValue: T): [T, StateSetter<T>];
  useState<T>(initialValue: () => T): [T, StateSetter<T>];
  useState<T>(initialValue: T | (() => T)): [T, StateSetter<T>] {
    const hookIndex = this.recordHook("state");

    if (this.hooks[hookIndex] === undefined) {
      this.hooks[hookIndex] = {
        __state: this.resolveInitialState(initialValue),
        __setter: this.createStateSetter<T>(hookIndex),
      };
    }

    const hook = this.hooks[hookIndex];

    // A plain value (from loadState) becomes a state record
    if (typeof hook !== "object" || hook === null || !("__state" in hook)) {
      this.hooks[hookIndex] = {
        __state: hook,
        __setter: this.createStateSetter<T>(hookIndex),
      };
    }

    const currentHook = this.hooks[hookIndex] as StateHookState<T>;
    return [currentHook.__state, currentHook.__setter];
  }

  private resolveInitialState<T>(initialValue: T | (() => T)): T {
    if (typeof initialValue === "function") {
      return (initialValue as () => T)();
    }

    return initialValue;
  }

  private createStateSetter<T>(hookIndex: number): StateSetter<T> {
    return (newValue) => {
      const currentHook = this.hooks[hookIndex] as StateHookState<T> | undefined;
      if (this.disposed || currentHook === undefined) {
        return;
      }

      const resolvedValue =
        typeof newValue === "function"
          ? (newValue as (prev: T) => T)(currentHook.__state)
          : newValue;

      if (!Object.is(currentHook.__state, resolvedValue)) {
        currentHook.__state = resolvedValue;
        this.scheduleUpdate();
      }
    };
  }

  private scheduleUpdate(): void {
    if (this.disposed) return;

    if (this.currentEffectPhase === "render") {
      this.pendingSynchronousRenderUpdate = true;
      return;
    }

    if (this.currentEffectPhase === "layout") {
      this.pendingSynchronousLayoutUpdate = true;
      return;
    }

    this.hasScheduledRender = true;
    const chain = HooksSystem.passiveEffectDepth > 0 ? HooksSystem.runningChain : 0;

    if (this.pendingUpdate) {
      if (chain === 0) this.pendingChain = 0;
    } else {
      this.pendingUpdate = true;
      this.pendingChain = chain;
      const generation = ++this.updateGeneration;
      const run = () => {
        if (generation !== this.updateGeneration || !this.pendingUpdate) return;
        HooksSystem.microtaskPending.delete(this);
        this.pendingUpdate = false;
        if (this.disposed) {
          this.hasScheduledRender = false;
          return;
        }
        if (this.hasScheduledRender) {
          this.hasScheduledRender = false;
          this.flushScheduledRender();
        }
      };

      if (this.stateUpdateScheduler.shouldDefer()) {
        this.stateUpdateScheduler.enqueue(run);
      } else {
        HooksSystem.microtaskPending.add(this);
        this.flushPendingRun = run;
        queueMicrotask(() => {
          if (this.flushPendingRun === run) HooksSystem.flushPendingRenders();
        });
      }
    }
  }

  private flushPendingRun: (() => void) | null = null;

  /** How far below the page the component stands; see flushPendingRenders. */
  private depth: (() => number) | null = null;

  setDepth(depth: () => number): void {
    this.depth = depth;
  }

  private frame: EffectFrame | null = null;

  setFrame(frame: EffectFrame): void {
    this.frame = frame;
  }

  private runPending(): void {
    HooksSystem.microtaskPending.delete(this);
    const run = this.flushPendingRun;
    this.flushPendingRun = null;
    run?.();
  }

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
  static flushPendingRenders(): void {
    const pending = HooksSystem.microtaskPending;
    while (pending.size > 0) {
      if (pending.size === 1) {
        const [system] = pending;
        system.runPending();
        continue;
      }
      const batch = Array.from(pending, (system) => ({ system, depth: system.depth?.() ?? 0 }));
      batch.sort((a, b) => a.depth - b.depth);
      for (const { system } of batch) {
        if (pending.has(system)) system.runPending();
      }
    }
  }

  private flushScheduledRender(): void {
    const chain = this.pendingChain;
    this.pendingChain = 0;

    if (chain !== 0) {
      if (this.countedChain !== chain) {
        this.countedChain = chain;
        this.nestedPassiveUpdateCount = 0;
      }
      this.nestedPassiveUpdateCount++;
      if (
        this.nestedPassiveUpdateCount > HooksSystem.MAX_NESTED_PASSIVE_UPDATES
      ) {
        // The render is dropped, so no effect reruns and the chain stops here
        // until an update from outside a passive effect renders again.
        console.error(
          `[PP-ERROR] Maximum update depth exceeded for ${this.where()}: ` +
            `passive effects set state ${HooksSystem.MAX_NESTED_PASSIVE_UPDATES} renders in a row. ` +
            "An effect sets state on every run, either because it has no dependency array " +
            "or because a dependency changes on every render. Give it the values it reads as dependencies, and set the state only when it differs.",
          this.detail(),
        );
        return;
      }
    }

    const outer = HooksSystem.runningChain;
    HooksSystem.runningChain = chain || ++HooksSystem.lastChain;
    noteStateChange();
    try {
      this.onStateChange();
    } finally {
      HooksSystem.runningChain = outer;
    }
  }

  useRef<T = any>(initialValue: T | null = null): RefObject<T> {
    const hookIndex = this.recordHook("ref");

    if (this.hooks[hookIndex] === undefined) {
      this.hooks[hookIndex] = { current: initialValue };
    }

    return this.hooks[hookIndex];
  }

  /**
   * Memoizes a computed value, only recalculating when dependencies change
   */
  useMemo<T>(factory: () => T, deps?: any[]): T {
    const hookIndex = this.recordHook("memo");
    const oldHook = this.hooks[hookIndex] as MemoHook<T> | undefined;
    const normalizedDeps = this.normalizeDeps("memo", deps);

    const hasChanged =
      !oldHook ||
      !normalizedDeps ||
      !oldHook.deps ||
      this.areDepsDifferent(oldHook.deps, normalizedDeps);

    if (hasChanged) {
      const value = factory();
      this.hooks[hookIndex] = { value, deps: normalizedDeps };
      return value;
    }

    return oldHook.value;
  }

  useEffect(callback: () => void | (() => void), deps?: any[]) {
    const hookIndex = this.recordHook("effect");
    const oldHook = this.hooks[hookIndex];
    const normalizedDeps = this.normalizeDeps("effect", deps);

    const hasChanged =
      !oldHook ||
      !normalizedDeps ||
      !oldHook.deps ||
      this.areDepsDifferent(oldHook.deps, normalizedDeps);

    if (hasChanged) {
      if (this.pendingEffects === EMPTY_EFFECT_JOBS) {
        this.pendingEffects = [];
      }
      this.pendingEffects.push({
        hookIndex,
        deps: normalizedDeps,
        callback,
        previousCleanup:
          typeof oldHook?.cleanup === "function" ? oldHook.cleanup : undefined,
        previousFrame: oldHook?.frame,
      });
    }
  }

  /**
   * Like useEffect, but fires synchronously after all DOM mutations
   */
  useLayoutEffect(callback: () => void | (() => void), deps?: any[]) {
    const hookIndex = this.recordHook("layoutEffect");
    const oldHook = this.hooks[hookIndex];
    const normalizedDeps = this.normalizeDeps("layoutEffect", deps);

    const hasChanged =
      !oldHook ||
      !normalizedDeps ||
      !oldHook.deps ||
      this.areDepsDifferent(oldHook.deps, normalizedDeps);

    if (hasChanged) {
      if (this.pendingLayoutEffects === EMPTY_EFFECT_JOBS) {
        this.pendingLayoutEffects = [];
      }
      this.pendingLayoutEffects.push({
        hookIndex,
        deps: normalizedDeps,
        callback,
        previousCleanup:
          typeof oldHook?.cleanup === "function" ? oldHook.cleanup : undefined,
        previousFrame: oldHook?.frame,
      });
    }
  }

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
  useErrorBoundary(): [unknown, () => void] {
    const hookIndex = this.recordHook("errorBoundary");
    this.hasErrorBoundaryHook = true;

    if (this.hooks[hookIndex] === undefined) {
      this.hooks[hookIndex] = {
        reset: () => {
          if (this.disposed) return;

          this.boundaryErrorCaptureCount = 0;

          if (this.boundaryError === null) return;
          this.boundaryError = null;
          this.scheduleUpdate();
        },
      };
    }

    return [this.boundaryError, this.hooks[hookIndex].reset];
  }

  /**
   * Hands an error to this component's boundary. Returns false when there is
   * no boundary here (so the caller can keep walking up the tree) or when the
   * boundary has already given up.
   */
  captureError(error: unknown): boolean {
    if (this.disposed || !this.hasErrorBoundaryHook) return false;

    if (
      this.boundaryErrorCaptureCount >= HooksSystem.MAX_BOUNDARY_CAPTURES
    ) {
      console.error(
        `[PP-ERROR] Error boundary for ${this.where()} absorbed ` +
          `${HooksSystem.MAX_BOUNDARY_CAPTURES} errors without being reset and has stopped ` +
          "catching to avoid an infinite render loop. Call reset() to re-arm it, once what threw is fixed.",
        error,
        this.detail(error),
      );
      return false;
    }

    // One fallback answers every child that throws before it is shown: a
    // list whose rows all throw in one render is one failure, not one each.
    if (this.boundaryError !== null && this.capturedSinceRender) return true;

    this.capturedSinceRender = true;
    this.boundaryErrorCaptureCount++;
    this.boundaryError = heldError(error);
    this.scheduleUpdate();
    return true;
  }

  /**
   * Whether the latest render ran with a captured error, i.e. rendered the
   * fallback. An error the component throws itself while in this state means
   * the fallback is broken, and it belongs to the next boundary up, as in
   * React; catching it here would just rerender the same failing fallback.
   */
  isRenderingBoundaryFallback(): boolean {
    return this.renderingBoundaryFallback;
  }

  /**
   * Registers the fallback used when an effect or cleanup throws. Component
   * wires this to the boundary walk so effect failures surface the same way
   * render failures do.
   */
  setUncaughtErrorHandler(handler: (error: unknown) => boolean): void {
    this.uncaughtErrorHandler = handler;
  }

  private reportUncaughtError(error: unknown): boolean {
    if (!this.uncaughtErrorHandler) return false;

    try {
      return this.uncaughtErrorHandler(error);
    } catch (handlerError) {
      console.error(
        `[PP-ERROR] Error boundary handler for ${this.where()} threw: the error below. Fix the handler; the error it was given is not caught.`,
        handlerError,
        this.detail(handlerError),
      );
      return false;
    }
  }

  /**
   * Returns a stable, DOM-safe unique id for the life of this hook slot.
   *
   * Ids are derived from the component id plus the hook index, so the same
   * slot keeps the same id across rerenders and two instances of the same
   * component never collide. Use it to pair labels, inputs, and ARIA
   * attributes instead of hand-rolling counters in component scripts.
   */
  useId(): string {
    const hookIndex = this.recordHook("id");

    if (this.hooks[hookIndex] === undefined) {
      this.hooks[hookIndex] = this.createStableId(hookIndex);
    }

    return this.hooks[hookIndex] as string;
  }

  private createStableId(hookIndex: number): string {
    const sanitizedLabel = this.componentLabel.replace(/[^a-zA-Z0-9_-]/g, "-");
    const isUsableLabel =
      sanitizedLabel.length > 0 && this.componentLabel !== "unknown";

    if (isUsableLabel) {
      return `pp-${sanitizedLabel}-${hookIndex}`;
    }

    return `pp-${HooksSystem.anonymousIdCounter++}-${hookIndex}`;
  }

  /**
   * Exposes an imperative API on a ref owned by a parent component, instead of
   * the raw DOM node, so a parent can call
   * `dialogRef.current.open()` without reaching into the child's markup.
   */
  useImperativeHandle<T>(
    ref: RefObject<T> | ((instance: T | null) => void) | null | undefined,
    createHandle: () => T,
    deps?: any[],
  ): void {
    this.useLayoutEffect(() => {
      if (!ref) return undefined;

      const handle = createHandle();

      if (typeof ref === "function") {
        const cleanup = ref(handle) as unknown;
        return () => {
          if (typeof cleanup === "function") {
            (cleanup as () => void)();
            return;
          }
          ref(null);
        };
      }

      ref.current = handle;
      return () => {
        // The component that takes this one's place may hold the ref by now.
        if (ref.current === handle) ref.current = null;
      };
    }, deps === undefined ? undefined : [ref, ...deps]);
  }

  private normalizeDeps(hookName: HookType, deps: unknown): any[] | undefined {
    if (deps === undefined) {
      return undefined;
    }

    if (Array.isArray(deps)) {
      return deps;
    }

    this.emitDiagnostic(
      `[PP-WARN] ${hookName} dependencies for ${this.where()} ` +
        `must be an array or omitted. Received ${this.describeDeps(deps)}. Write [a, b] with the values it reads, [] to run once, or leave it out to run after every render.`,
    );

    return undefined;
  }

  private describeDeps(deps: unknown): string {
    if (deps === null) {
      return "null";
    }

    if (typeof deps === "object") {
      return deps.constructor?.name ?? "object";
    }

    return typeof deps;
  }

  /** Where a report of this component's is from; the default label names none. */
  private detail(error?: unknown): FailureDetail {
    return failureDetail(
      this.componentLabel === "unknown" ? null : this.componentLabel,
      error,
    );
  }

  private emitDiagnostic(message: string): void {
    console.warn(message, this.detail());
  }

  private areDepsDifferent(prevDeps: any[], nextDeps: any[]): boolean {
    if (prevDeps.length !== nextDeps.length) return true;
    return nextDeps.some((dep, i) => !Object.is(dep, prevDeps[i]));
  }
}
