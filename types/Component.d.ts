import { ContextNode } from "./ContextManager.js";
import { type ScopeBundle } from "./utils.js";
type PerfPhaseName = "script" | "compile" | "template" | "domDiff" | "bindEvents" | "bindRefs" | "bootstrapNested" | "restoreFocus" | "layoutEffects" | "effects" | "ctor" | "ctorSerialize" | "ctorProps" | "ctorPipeline" | "destroy" | "total";
type PerfSample = {
    count: number;
    totalMs: number;
    maxMs: number;
};
type PerfComponentEntry = {
    renderCount: number;
    phases: Record<PerfPhaseName, PerfSample>;
};
/**
 * The name a component's compiled script carries in stack traces. Restricted
 * to URL-safe characters: the name comes from markup.
 */
export declare function componentSourceName(id: string): string;
export declare function observeStringRenders(observer: ((element: Element) => void) | null): void;
/** Forgets which hook names were said; for test isolation. */
export declare function resetHookAdvice(): void;
export declare class Component {
    private static readonly MAX_SYNC_RERENDERS;
    /**
     * The runaway-render diagnostic. `MAX_NESTED_PASSIVE_UPDATES` in
     * `HooksSystem` follows a chain only while it stays synchronously inside a
     * passive effect. It does cross a boundary — a child effect that calls a
     * parent's setter directly is counted — but one hop through a microtask, a
     * timer, a frame, an observer or a browser-dispatched event puts the next
     * state write outside every effect, and the chain reads as a fresh start.
     * The shape that escapes it is a script that announces itself: an effect
     * dispatches a `CustomEvent`, a page listens and writes state, the page
     * rerenders, so does this component, the effect runs again. A
     * controller has to measure before it can announce, so the announcement
     * comes from a frame or an observer, the hop is on the path, and that
     * counter stays silent while the page renders thousands of times a second.
     *
     * This one counts renders against the clock instead, so it sees a loop
     * whatever drives it. The ceiling is far above anything real: a component
     * repainting on every animation frame renders 60 times a second, and a
     * mount or a list update is a burst, not a sustained rate.
     */
    private static readonly MAX_RENDERS_PER_WINDOW;
    private static readonly RENDER_WINDOW_MS;
    private static readonly MAX_RENDER_FUNCTION_CACHE_SIZE;
    private static readonly renderFunctionCache;
    el: HTMLElement | SVGElement;
    /**
     * The boundary this component is anchored to. Today always an
     * `ElementBoundary` over `el`; identity and template reads go through it,
     * so a range-shaped boundary can slot in without touching those paths.
     */
    private boundary;
    id: string;
    private renderFunction;
    private renderPipelineInitialized;
    private pipelineBlueprint;
    /**
     * Built on first need, like the DOM-side managers: a compile-proven
     * props-only script (and a scriptless wrapper) can never reach a hook, an
     * effect or an error boundary of its own, so nothing here is observable
     * for it. Invariant: null implies the component has recorded no hook state
     * and owns no boundary error.
     */
    private hooksSystem;
    private _eventManager;
    latestScope: Record<string, any>;
    private webBindings?;
    private _refBindingManager;
    private __ppContextTokenStore;
    private __ppContextTokenSeq;
    private __ppContextValueStore;
    private __ppContextValueSeq;
    private __ppLoopValueIds;
    private __ppLoopOwnerKey;
    private __ppLoopValueSeq;
    /** Values captured by the keyed row being built; null outside a row. */
    private __ppRowCaptures;
    /** Prop name per row capture; undefined for a capture that is not a prop. */
    private __ppRowCaptureProps;
    /** What the row being built was called last render, if it had a name. */
    private __ppRowCaptureExpected;
    /** A row's loop variables changed under a block written in it. */
    private __ppRowScopeChanged;
    private passiveEffectsVersion;
    private isRendering;
    private props;
    private ownedChildren;
    /**
     * Every live component holding children another component wrote. Few on any
     * page; see refreshPropsFromParent, which asks whether one sits below it.
     */
    private static readonly childrenHolders;
    /**
     * Every node with a children holder somewhere below it, built on the first
     * question after the document or the holder set changed. A list of unchanged
     * rows asks once per row per render of the list; testing each row against
     * each holder made that quadratic in the row count.
     */
    private static holderAncestors;
    /** Whether this body has been written: false until its first commit, and again when it is mounted anew. */
    private bodyCommitted;
    private renderCount;
    /** Start of the current runaway-render window, and the renders counted in it. */
    private renderWindowStart;
    private rendersInWindow;
    /**
     * Raised when the window above overflows, so one runaway reports once
     * rather than once per render. Lowered again by the first window that
     * stays under the ceiling, so a second, separate runaway is still reported.
     */
    private warnedRunawayRenders;
    /**
     * True from construction until the first state save when the bootstrap's
     * identity mint proved this id had no instance and no saved state — the
     * state-restore and preserve-prior-entry probes are no-ops for it. Never
     * set for reclaimed, collided, or externally seeded ids.
     */
    /**
     * The loop variables of the row this block is written in, as its last
     * render read them; null for a component no row handed them to
     * (`rowVariablesOf`).
     */
    private rowScope;
    /** Whether no component wrote this one: a page, or an element a script made outside any. */
    private isTopLevel;
    /** This component's place in the context tree. */
    readonly contextNode: ContextNode;
    /** The component above this one, by reference; null for the outermost. */
    parent: Component | null;
    /** The components right below this one. */
    readonly children: Set<Component>;
    /** Set when it is torn down; nothing of it runs after. */
    destroyed: boolean;
    /** What the body is read from, while the pipeline is set up; see `capturedTree`. */
    private captureRoot;
    /**
     * A copy of what was read, taken before the URL attributes a server parked
     * were taken off the element, with their names restored; see `capturedTree`.
     */
    private parkedCopy;
    private pendingEventElements;
    private _traversalManager;
    private _contextManager;
    private _focusManager;
    private _tagEvaluation;
    private _childComponents;
    private _lastRawScopeKeySig;
    private _lastSortedKeys;
    private _lastSortedScopeKeySig;
    private _cachedHooksAPI;
    private _cachedRuntimeAPI;
    private _bindingErrorSink;
    /** This component's rpc calls; created with its runtime, aborted at destroy. */
    private _rpcScope;
    /** Per-instance context-provision dispatcher, allocated on first render. */
    private _provisionDispatcher;
    private _refEvalFnCache;
    private hadNestedRuntimeStructures;
    private usesLoops;
    /** Capture-helper families this template can reach; see computeCaptureNeeds. */
    private captureNeeds;
    /** Script was conservatively proven to observe no runtime member but props. */
    private propsOnlyRuntime;
    /** Direct-write body plan; see TemplateCompiler.compileComponentBodyPlan. */
    private bodyPlan;
    /** The records of the planned body's providers, kept across renders. */
    private plannedProviders;
    /**
     * The elements the body plan's refs are written on, taken at mount: each
     * is handed to the refs it names by reference, and carries no `pp-ref`.
     */
    private plannedRefs;
    /** Previous render's body-plan values; null forces a full-slot write. */
    private bodyPlanValues;
    private bodyPlanValuesFn;
    private bodyPlanDisabled;
    /** A body with loops rendered as nodes: each slot's element, and the loops. */
    /** Each slot's element, or for a run of text its Text node; see commitLoopBody. */
    private planTargets;
    private nodeLoops;
    private nodeLoopHost;
    /** The children this component was passed, each with the comment standing where a `<slot>` places it. */
    private placedChildren;
    /** How each renders as nodes; `null` when one of them cannot be written. */
    private childPlans;
    /** Those children as this component rendered them: nodes, in their writer's scope. */
    private nodeRuns;
    /** The copies of children a `<slot>` inside a loop row places, one per row that holds them. */
    private rowRuns;
    private nodeRowsChanged;
    /**
     * The nodes of each row this render's loops made, while those rows are
     * all that came; `null` when the body changed in a way only the full
     * nested pass follows (`ChildComponents.sync`).
     */
    private madeRows;
    /** The live own <script> element, removed by the body plan's mount commit. */
    private initialPlan?;
    /**
     * The body a mount made, kept apart from the page until each component
     * in it has been handed its scope (`insertHeldBody`), so that they mount
     * as they connect.
     */
    private heldBody;
    /** Where the body's top-level rows stand: the held body, then the element. */
    private readonly bodyParent;
    /** Elements handed their scope while the body was held. */
    private handedWhileHeld;
    private liveOwnScriptEl;
    private static perfEnabled;
    private static perfStats;
    constructor(element: HTMLElement | SVGElement, bootstrapParentBundle?: ScopeBundle, 
    /** The component whose render handed it its scope. */
    parent?: Component);
    /**
     * Build the HooksSystem on first need, wiring the same state-change,
     * error-delivery, and saved-state restore the constructor used to perform
     * eagerly. Called before any render whose script can reach the full runtime;
     * props-only and scriptless components never construct one.
     */
    private ensureHooksSystem;
    private get eventManager();
    private get refBindingManager();
    private get traversalManager();
    private get contextManager();
    /**
     * Built on first use: a schema-built direct row reads its props straight
     * from the sidecar at mount, so most churned children never evaluate a prop
     * expression at all and should not pay the manager plus its resolver
     * closure per instance.
     */
    private get tagEvaluation();
    private get childComponents();
    /**
     * Built on first use: a component that reuses its static server markup never
     * saves or restores focus, and mounting a large tree should not pay for the
     * manager's closure captures per component.
     */
    private get focusManager();
    /**
     * Diagnostic only: a render is never dropped for being one of many. The
     * ceiling is a reporting threshold, not a budget, and a page that is
     * genuinely busy must keep rendering.
     */
    private countRenderAgainstTheClock;
    private initializeRenderPipeline;
    /**
     * Loop and boundary machinery per template shape. Only loop-bearing
     * templates generate a `__pp_loop_rows(...)` call, and every scope key costs
     * a signature entry plus an argument on every render, so a component with no
     * `pp-for` must not pay for the row cache it can never use — and likewise
     * for the boundary content resolver.
     */
    private installLoopMachinery;
    private syncParentId;
    static setPerfEnabled(enabled: boolean): void;
    static getPerfEnabled(): boolean;
    static resetPerfStats(): void;
    static getPerfStats(): Record<string, PerfComponentEntry>;
    private static createEmptyPerfEntry;
    private recordPerfPhase;
    private startPerfTimer;
    private endPerfTimer;
    /**
     * A copy of the tree the component's body is, for its plan to be compiled
     * from without building markup again: the element's children as they were
     * read when the pipeline is set up (or the copy taken before parked URL
     * attributes were taken off them), imported into the inert document
     * templates use, so that no element in it is upgraded. Without the
     * component's own script; a `<textarea>` holding only white space holds
     * nothing, as its initial content.
     */
    private capturedTree;
    /**
     * This boundary's own scripts in document order, up to `limit` — the same
     * walk as `findOwnScript`, which stops at nested boundaries, carried on past
     * the first match. A boundary has one scope and so one script; mount asks
     * for two so a second can be reported instead of silently dropped. Scripts
     * close their block, so the walk past the first one is usually empty.
     */
    private findOwnScripts;
    /**
     * Two scripts inside one boundary mean markup that belongs to a block of its
     * own reached this one without a boundary of its own — typically a page's
     * script written beside its markup between a layout component's tags. The
     * first one found runs as this component's script and the rest never run,
     * so the component may be running someone else's state. Name it loudly; the
     * fix is in the markup, not here.
     */
    private reportSecondOwnScript;
    private findOwnScript;
    private applyBoundaryBindings;
    private computePropsFromAttributes;
    refreshPropsFromParent(forceRender?: boolean, parentBundle?: ScopeBundle, parentScopeKnownUnused?: boolean): void;
    /** The record `props` was last read from, when it was all they were read from, and those props. */
    private propsRecord;
    private recordProps;
    /** The props this component last rendered with, as its element shows them to a script. */
    get givenProps(): Record<string, unknown>;
    /** The variables of the row this component's tag is written in, as its last render read them. */
    get rowValues(): Record<string, any> | null;
    /** The row this block is written in, which the loop hands its element. */
    private readRowScope;
    /**
     * Renders the block again when the row it is written in changed. The
     * component that wrote the block calls this: the block may sit any number
     * of components below it, none of which read the row.
     */
    refreshRowScope(): void;
    /** This component, then each one above it, with the props each renders with. */
    private selfAndAncestors;
    /** This component's place in the tree is under `parent`. */
    adoptedBy(parent: Component | null): void;
    /**
     * Visits every component below this one, deepest first (the order
     * teardown relies on). `visit` may tear down the one it is given.
     */
    forEachDescendant(visit: (descendant: Component) => void): void;
    private refreshRowBlocks;
    /**
     * The components holding children each component wrote. A loop keeps a row
     * whose markup did not change, and the children of a tag in that row are
     * not part of its markup: they are held by the tag's element and read their
     * writer's scope. So the writer tells the holders when it has rendered.
     */
    private static readonly holdersOf;
    private heldFor;
    /**
     * Whether the children this component holds would render differently now:
     * a writer of theirs has a new scope, and what they read of it changed.
     */
    private heldChildrenChanged;
    /** Record whose scope this component's held children read on its last render. */
    private trackOwnersRead;
    /** This component rendered: whoever holds children it wrote renders them again if they would differ. */
    private refreshHolders;
    private trackChildrenHolder;
    /**
     * Whether a component holding children another component wrote sits below
     * this one. The answer is read from `holderAncestors`, which every write to
     * the document a nested pass can see drops: a render's commit, a mount, a
     * teardown and a change to the holder set.
     */
    private holdsForeignChildrenBelow;
    private getCachedFunction;
    private createRenderFunction;
    private resolvePlainRefValue;
    private __ppContextTokenCaptureFn;
    private __ppContextValueCaptureFn;
    private createContextTokenCaptureFunction;
    private createContextValueCaptureFunction;
    /**
     * The token or value behind a provider's capture id. A provider written
     * in children this component was passed is rendered here with its
     * writer's captures, so an id this component did not make is read from
     * the component it names.
     */
    readContextCapture(prefix: string, captureId: string): any;
    private __ppContextLookupFn;
    private createContextLookupFunction;
    private __ppLoopCaptureFn;
    private clearLoopValues;
    private createLoopCaptureFunction;
    private consumeContext;
    private registerProvidedContext;
    requestContextRefresh(): void;
    /**
     * A script moved the element, its component kept: it stands under the
     * component now around it and reads the providers now around it, and so
     * does every component below. One a tag wrote keeps the place its writer
     * handed it.
     */
    settleMoved(): void;
    /** Consumers of a context this component or a provider in it changed: all below it. */
    private refreshContextConsumers;
    /**
     * What a component passes to `pp.imperativeHandle` is callable on its
     * element too (`document.querySelector("x-modal").open()`): each function
     * of the handle becomes an own property of the element until the handle
     * changes or the component goes. A name the element already has (one of
     * `HTMLElement`'s, or `props`) is refused and said once.
     */
    private exposeHandle;
    private readonly refusedHandleNames;
    private makeHooksAPI;
    private makeRuntimeAPI;
    private render;
    /**
     * Offers `error` to this component's own boundary, then to each ancestor
     * boundary in turn. Returns false when nothing in the chain catches it, so
     * the caller still logs rather than swallowing the failure.
     */
    private deliverErrorToBoundary;
    captureComponentError(error: unknown): boolean;
    private schedulePassiveEffects;
    private static passiveBatch;
    private static runPassiveBatch;
    private unrenderedReported;
    /** Why this component's body has no plan, when it has none. */
    private planRefusal;
    private failedChild?;
    /** Says once that this component's body is one the renderer cannot write. */
    private reportUnrendered;
    /** Whether the body plan holds every dynamic surface of this component's body. */
    private planCoversBody;
    /** The body holds a loop of its own, read from its tree when the pipeline is set up. */
    private bodyLoops;
    private bodyHasLoop;
    /** Whether every run of children this component holds renders as nodes. */
    private childrenPlanned;
    private tryBodyPlanCommit;
    /**
     * Whether the body is no longer what the plan made it: a node it writes,
     * or the place a loop's rows stand, is gone from the component's element,
     * or, for a body the plan reads by position, its paths no longer lead to
     * what they did. A node another script only added beside held ones is
     * left where it is.
     */
    private bodyLeftPlan;
    /** The body's root, when `bodyLeftPlan` has just walked it and found every slot's element (`plannedElements`). */
    private walkedRoot;
    /**
     * Makes the body again from the component's definition, as its element
     * did when it mounted, for the render in progress to commit as a mount.
     * The component, its state and its element stay; the nodes of the body
     * and the components in it are new.
     */
    /** The elements the simple path wrote in its last render, by slot. */
    private plannedElements;
    private remountBody;
    /**
     * The body's providers, holding what they capture in this render. At
     * mount each one written in the definition's nodes is taken apart into its
     * children, which hold it as they do after a parsed render; the records
     * are kept, so a provider keeps its place in the component tree.
     */
    private holdPlannedProviders;
    /** The elements the plan's refs are written on in `root`, or null when one is missing. */
    private plannedRefTargets;
    /** Holds the refs' elements, and takes the attribute that named them off. */
    private holdPlannedRefs;
    private takePlannedRefs;
    /** After a planned render: other libraries' elements it wrote are upgraded. */
    private bodyPlanCommitted;
    /**
     * The children a `<slot>` inside a loop row places, made for one row: a
     * copy of them, rendered in their writer's scope as the body's own are.
     * `mark` is the comment standing where the `<slot>` stood.
     */
    private rowChildren;
    /**
     * Commits a body that has loops or places children, all of it as nodes. At
     * mount the body is the definition's own nodes: each slot's element is
     * found there once, each `<template pp-for>` gives its place to its rows,
     * and each comment standing where a `<slot>` places children gives its
     * place to them.
     */
    private commitLoopBody;
    /**
     * Writes the value of each select the plan controls again, now that its
     * options are there: the rows of a loop, the children placed in it and
     * the components among them render after the slots are written.
     */
    private rewritePlannedSelects;
    /**
     * How many components may stand inside one another. A browser lays out a
     * tree by recursion, and Chrome's tab dies without a word on some 250
     * custom elements that each hold a block element.
     */
    private static readonly MAX_NESTED_COMPONENTS;
    private saidTooDeep;
    /** Whether `element`, written in this body, is one level too many; says so once. */
    private nestsTooDeep;
    /**
     * Hands `element` its scope, from the render walking this body. It mounts
     * once the body is in the page; one already connected (a row a loop added
     * to the live body) mounts now.
     */
    private handScope;
    /**
     * Puts the body a mount made in the page, then mounts each component in
     * it, which was handed its scope, in the order the page holds them. They
     * mount from here and not from their own `connectedCallback`: the browser
     * runs only some forty callbacks inside one another, and each level of a
     * tree would take one.
     */
    private insertHeldBody;
    private collectEventElements;
    private hasEventAttributes;
    private invalidateTraversalCache;
    private getTraversalCache;
    private resolveForwardedComponentRefTarget;
    private bindRefs;
    private nodeRefsHeld;
    /** Whether a row of the body's loops, or children it places, hold a ref the plan reads. */
    private holdsNodeRefs;
    /**
     * The refs written in the body's rows and in the children it places, each
     * handed its element: what they name was read where they are written, in
     * a row's scope or their writer's.
     */
    private bindNodeRefs;
    /**
     * The plan's refs, each handed the element it is written on: a variable
     * (`box`), a path (`refs.field`) or code (`{(el) => …}`), read in this
     * component's scope as a `pp-ref` written in markup is.
     */
    private bindPlannedRefs;
    private syncChildComponents;
    forceUpdate(): void;
    private destroyNestedComponents;
    destroy(): void;
    private destroySubtree;
}
/**
 * A component row's patch markup cut down to its root element: the opening tag
 * as written, closed at once. Null whenever the markup is not plainly one
 * element that is the same component `live` is; the caller then parses the
 * row in full, as before.
 *
 * The opening tag is read the way the HTML tokenizer reads it, so a `>` or a
 * quote inside an attribute value never ends it early.
 */
export declare function boundaryRowShell(html: string, live: Element): string | null;
/** The component `el` is, if it has mounted. */
export declare function componentOf(el: Element): Component | undefined;
/** `el` is no longer the component it was: it left the page. */
export declare function forgetComponent(el: Element): void;
/**
 * Mounts the component `el` is. A nested element mounts from the scope its
 * parent's render handed it (`stateOf(el).handed`), once the body holding it
 * is in the page; one handed its scope while already connected (a row a loop
 * adds to a live body) mounts then. A standalone element mounts with no
 * parent scope, in its own `connectedCallback`.
 */
export declare function mountElement(el: HTMLElement): Component | undefined;
export {};
