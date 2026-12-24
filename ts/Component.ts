import { deferProjection } from "./Hydration.js";
import { usePathname, useSearchParams, useParams } from "./RouteHooks.js";
import { setTrustedAttribute } from "./TrustedTypes.js";
import { copyTree, markOf, setPlace } from "./TagMarks.js";
import { writeFormControl } from "./FormControlPolicy.js";
import { flushUpgradedWebElements, WebComponentBindings, webProps } from "./WebComponentBindings.js";
import { failureDetail, whereIs } from "./FailureDetail.js";
import { RpcScope } from "./RpcClient.js";
import { HooksSystem, RefObject, type EffectJob } from "./HooksSystem.js";
import {
  siteOfMark,
  ElementBoundary,
  boundaryIdOf,
  isBoundaryElement,
  isNativeBoundary,
  freshNativePlan,
  takeNativePlan,
  prepareNativeTree,
  providerOf,
  type ProviderRecord,
  type ComponentBoundary,
  propsOwnerOf,
  rowVariablesOf,
  stateOf,
  handProps
} from "./ComponentBoundary.js";
import { forgetName, forgetNodeOf, nameForMessages, nodeOf, ownerFrom, ownerScope, setNodeOf, type TreeNode } from "./ComponentTree.js";
import { EventManager } from "./EventManager.js";
import { TemplateCompiler } from "./TemplateCompiler.js";
import {
  compileComponentScript,
  compileExpression,
  compileExpressionList,
  guardedValue,
  observesOnlyPropsByKey,
  swapBindingErrorSink,
} from "./ClientCode.js";
import { AstParser } from "./AstParser.js";
import { setBoundedMapEntry } from "./cache-utils.js";
import {
  childrenWrittenBy,
  definitionOf,
  fillBoundary,
  unfilledSlotProps,
  type Placed,
  releaseBoundary,
} from "./ComponentTemplates.js";
import { observesOnlyProps, parseRegisteredScript, readComponentScriptSource } from "./ComponentScript.js";
import {
  RefBindingManager,
  type RefBinding,
} from "./RefBindingManager.js";
import { ContextManager, ContextNode, forgetContext } from "./ContextManager.js";
import { FocusManager } from "./FocusManager.js";
import {
  applyRowValuePatch,
  valueModesOf,
  planWrites,
  slotBit,
  takeControlBindings,
  reportUnrendered,
  VALUE_CHILD,
  writeTextRun,
  type LoopRowCaptureName,
  type PreparedRowPlan,
} from "./ValueWriters.js";
import type {
  ComponentBodyPlan,
  PlannedRef,
  PlannedProvider,
  BodyLoopPlan,
} from "./TemplateCompiler.js";
import { childFailure, childrenHoldRefs, childrenPlan, NodeRun, type ChildFailure, type ChildrenPlan } from "./NodeChildren.js";
import { elementAt, flatRows, heldRun, isLoopTemplate, loopRows, NodeLoop, planOf, prepareLoop, rowPrototype, holdProviderAtTop, loopsHoldRefs, type NodeRef, takeWrittenProviders, writeProviders, type LoopHost, type PreparedLoop, type RowChildren } from "./NodeLoops.js";
import {
  clearParkedUrlAttributes,
  holdsParkedUrl,
  restoreParkedAttributes,
} from "./InertUrlAttributes.js";
import type { OwnedChild } from "./ComponentTemplates.js";
import { TagEvaluation, captures as tagRecordCaptures, recordAlone } from "./TagEvaluation.js";
import {
  hasNativeEventAttributes,
  TraversalManager,
  type TraversalCache,
} from "./TraversalManager.js";
import {
  ChildComponents,
} from "./ChildComponents.js";
import {
  isEffectManagedAttr,
  isEffectManagedSurfaceElement,
} from "./EffectManagedAttributes.js";
import {
  containsEscapedBraceEntity,
  decodeBraceEntities,
  getScopeDescriptor,
  getScopeValues,
  shallowEqual,
  type ScopeBundle,
} from "./utils.js";
import { TAG_RECORD, COMPONENT_TAG_PREFIX, HOOK_ADVICE, CONTEXT_TOKEN_CAPTURE_PREFIX, CONTEXT_VALUE_CAPTURE_PREFIX } from "./constants.js";
import {
  swapContextProvisionDispatcher,
  type ComponentHooksAPI,
  type ContextToken,
} from "./ComponentRuntime.js";

type PerfPhaseName =
  | "script"
  | "compile"
  | "template"
  | "domDiff"
  | "bindEvents"
  | "bindRefs"
  | "bootstrapNested"
  | "restoreFocus"
  | "layoutEffects"
  | "effects"
  | "ctor"
  | "ctorSerialize"
  | "ctorProps"
  | "ctorPipeline"
  | "destroy"
  | "total";

type PerfSample = {
  count: number;
  totalMs: number;
  maxMs: number;
};

type PerfComponentEntry = {
  renderCount: number;
  phases: Record<PerfPhaseName, PerfSample>;
};

const PERF_PHASES: PerfPhaseName[] = [
  "script",
  "compile",
  "template",
  "domDiff",
  "bindEvents",
  "bindRefs",
  "bootstrapNested",
  "restoreFocus",
  "layoutEffects",
  "effects",
  "ctor",
  "ctorSerialize",
  "ctorProps",
  "ctorPipeline",
  "destroy",
  "total",
];

function getPerfNow(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }

  return Date.now();
}

// Loop-captured values (the row object behind `fn(row)` event handlers inside a
// `pp-for`) are shared across ALL component instances via this module-level
// store. The capture id is baked into the rendered handler string by the OWNER
// component, but the handler may be evaluated by a DIFFERENT component when the
// owner passes that handler to a component in the row. A
// per-instance store would leave the evaluating component unable to resolve an
// id the owner captured, so the loop variable arrived as `undefined`. A single
// module-level counter mints globally-unique ids (never colliding across
// components) and one shared map makes resolution independent of which component
// runs the handler. Each component tracks and deletes its own ids on re-render
// and destroy, so lifetime matches the old per-instance store (only the latest
// render's values are retained).
//
// The id embeds the owner's component id and a PER-RENDER sequence that restarts
// at zero on every render, exactly like the ref/input/select/checked/context
// capture stores. Component ids are unique, so ids still never collide across
// components, but a row that captures the same value at the same position now
// renders the SAME id it rendered last time. That is what keeps a loop row
// byte-identical across renders: with a globally increasing counter, every row
// carrying a handler produced fresh markup on every render, so `didHtmlChange`
// was always true and every row was re-parsed, re-attribute-synced and
// re-bound even when nothing about the list had changed.
//
// The owner is identified by a compact per-instance ordinal rather than by its
// component id: these ids are looked up on every handler invocation, and an id
// built from a long authored component name makes every one of those map reads
// hash a longer string for no benefit.
const PP_LOOP_VALUE_STORE = new Map<string, any>();
let PP_LOOP_OWNER_SEQ = 0;
// Capture stores are read far more often than they are written. Featureless
// components share these immutable-by-convention sentinels; the first capture
// copies into component-local storage before any mutation.
const EMPTY_CAPTURE_STORE = new Map<string, any>();
const EMPTY_LOOP_VALUE_IDS = new Set<string>();
const EMPTY_OWNED_CHILDREN = new Map<string, OwnedChild>();
const readLoopValue = (id: string) => PP_LOOP_VALUE_STORE.get(id);
tagRecordCaptures.read = readLoopValue;

/** A ref object or a callback ref: what a `pp-ref` can be bound to. */
const isRefValue = (value: unknown): boolean =>
  typeof value === "function" ||
  (value !== null && typeof value === "object" && "current" in value);
/**
 * Stands where a row capture's name will go while the row's markup is being
 * built. A control character, so no authored markup or key contains it.
 */
const ROW_CAPTURE_MARK = "\u0001";
// Registry state for components that never construct a HooksSystem. The entry
// must exist and be truthy — the nested bootstrap uses `!getState(id)` as its
// "not mounted yet" test — but a props-only or scriptless component can never
// record a hook, so every such component shares one immutable empty array.
// `HooksSystem.loadState` copies on restore, so no instance ever adopts it as
// its own mutable hooks array.

const PLAIN_REF_PATH = /^\s*[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*\s*$/;

/**
 * Construction blueprints shared across structurally identical instances.
 *
 * A list or churned panel mounts many components whose initial markup is
 * byte-identical (loop-cloned children, repeated cards). Deriving the raw
 * template, splicing the script, and compiling the render/template functions
 * are pure functions of that markup, so instances after the first reuse the
 * result instead of re-deriving it. Restricted to components that hold no
 * children: the comment standing where they go is named for the instance.
 */
type PipelineBlueprint = {
  scriptContent: string;
  usesLoops: boolean;
  /** The body holds a loop of its own; see `bodyHasLoop`. */
  bodyLoops: boolean;
  captureNeeds: number;
  propsOnlyRuntime: boolean;
  bodyPlan: PreparedBodyPlan | null;
  renderFunction: Function;
  /** Compiled template functions by scope-key signature. */
  templateFns: Map<string, Function>;
  /** Compiled body-plan value functions by scope-key signature. */
  bodyValuesFns: Map<string, Function>;
  /**
   * Sorted scope-key shape shared by every instance, published by the first
   * render. Valid only while the committed scope is exactly the shared render
   * function's return object — no capture helpers, loop helpers, or boundary
   * resolver installed (`captureNeeds === 0`, no loops, no boundary calls);
   * the same compiled script always returns the same top-level binding shape.
   */
  scopeShape: { sortedKeys: string[]; sortedKeySig: string } | null;
};

/**
 * By the definition tree the element was filled from (`definitionOf`):
 * every element filled from one holds a copy of it, so what is derived from
 * that copy is the same for all of them.
 */
const PIPELINE_BLUEPRINTS = new WeakMap<object, PipelineBlueprint>();
/**
 * The plan of a body that places children, by its definition tree: each
 * instance names the places in its copy, and the plan is the same for all.
 */
const PLACING_BODY_PLANS = new WeakMap<object, PreparedBodyPlan | null>();

/** Whether an element under `root` carries attribute `name`, template contents included. */
function holdsAttribute(root: ParentNode, name: string): boolean {
  for (let element = root.firstElementChild; element !== null; element = element.nextElementSibling) {
    if (element.hasAttribute(name)) return true;
    if (holdsAttribute(element instanceof HTMLTemplateElement ? element.content : element, name)) return true;
  }
  return false;
}

/**
 * Whether a loop of its own stands in a body, template contents included.
 * Inside `<svg>` a loop's `<template>` is SVG's element, its rows its children.
 */
function holdsLoop(root: ParentNode): boolean {
  for (let element = root.firstElementChild; element !== null; element = element.nextElementSibling) {
    if (element.localName === "template" && element.hasAttribute("pp-for")) return true;
    if (holdsLoop(element instanceof HTMLTemplateElement ? element.content : element)) return true;
  }
  return false;
}

/** A copy of `root`'s children in the inert document templates use: no element in it is upgraded. */
function importChildren(root: Node): DocumentFragment {
  const content = document.createElement("template").content;
  const inert = content.ownerDocument;
  for (let node = root.firstChild; node !== null; node = node.nextSibling) content.append(copyTree(node, inert));
  return content;
}

/** The plan of a body: compiled from `tree`, which it takes. */
function bodyPlanOf(tree: DocumentFragment, placesChildren: boolean, definition?: object): PreparedBodyPlan | null {
  const hasKeys = holdsAttribute(tree, "key");
  const compiled = TemplateCompiler.compileComponentBodyPlan(tree);
  if (!compiled) {
    if (definition !== undefined && TemplateCompiler.refusal !== null) PLAN_REFUSALS.set(definition, TemplateCompiler.refusal);
    lastRefusal = TemplateCompiler.refusal;
    return null;
  }
  return prepareBodyPlan(compiled, hasKeys, placesChildren);
}

/** Why a definition's body has no plan, said as what to write instead. */
const PLAN_REFUSALS = new WeakMap<object, string>();
let lastRefusal: string | null = null;

/**
 * Which capture-helper families a template can actually reach, probed once per
 * pipeline derivation. Most components use none of them, yet every render used
 * to clear ten capture stores and publish twelve helper entries into the
 * scope — which also widened the scope key set every compiled function and
 * signature join had to carry. The probes are deliberate supersets of the
 * compile transforms that emit each helper: a false positive only installs an
 * unused store, while the helpers can never be emitted without their marker
 * appearing in the raw template text.
 *
 * Children compile against their writer's scope and resolve form helpers
 * from the scope of the component holding them. The writer is probed with
 * the children its tags pass.
 */
const CAPTURE_REF = 1;
const CAPTURE_FORM = 2;
const CAPTURE_CONTEXT = 4;
const CAPTURE_WEB = 8;
const CAPTURE_ALL = CAPTURE_WEB | CAPTURE_REF | CAPTURE_FORM | CAPTURE_CONTEXT;

function computeCaptureNeeds(exempt: boolean, trees: readonly ParentNode[]): number {
  if (exempt) return CAPTURE_ALL;
  let needs = 0;
  for (const tree of trees) needs |= treeCaptureNeeds(tree);
  return needs;
}

const FORM_CONTROLS = new Set(["input", "textarea", "select"]);

/** What a body's elements capture as they render, read from its tree, template contents included. */
function treeCaptureNeeds(root: ParentNode): number {
  let needs = 0;
  for (let element = root.firstElementChild; element !== null; element = element.nextElementSibling) {
    if (markOf(element)?.includes("__pp_props(")) needs |= CAPTURE_WEB;
    if (element.hasAttribute("pp-ref")) needs |= CAPTURE_REF;
    if (FORM_CONTROLS.has(element.localName)) needs |= CAPTURE_FORM;
    if (element.localName.endsWith(".provider")) needs |= CAPTURE_CONTEXT;
    needs |= treeCaptureNeeds(element instanceof HTMLTemplateElement ? element.content : element);
  }
  return needs;
}


/**
 * A component body plan with its slot bitmasks resolved once, plus a
 * `PreparedRowPlan`-shaped view for `applyRowValuePatch` (which reads only
 * `slots`; the plan has no key or boundary slots by construction).
 */
type PreparedBodyPlan = {
  rootTag: string;
  /** Top-level element tags of a body planned from the component's element. */
  bodyRoots: string[] | null;
  hasEvents: boolean;
  /** The body holds components' elements; see ComponentBodyPlan. */
  hasBoundary: boolean;
  /** The refs written in the body; see PlannedRef. */
  refs: PlannedRef[] | null;
  /** The context providers written in the body; see PlannedProvider. */
  providers: PlannedProvider[] | null;
  /** A provider is written in the body or in a row of one of its loops. */
  provides: boolean;
  /** A slot is a run of text among other children, held as its Text node. */
  hasRuns: boolean;
  /** The body's loops, rendered as nodes, and one plan per slot to write it at its own element. */
  loops: PreparedLoop[] | null;
  slotPlans: PreparedRowPlan[] | null;
  /** An element of the body carries a `key`, which is the renderer's to hold. */
  hasKeys: boolean;
  /** The function evaluating `exprs`, by the scope's keys, for the instances no blueprint serves. */
  valuesFns: Map<string, Function>;
  size: number;
  fullMask: number;
  /** The form-control slots, written on every render; see PreparedRowPlan. */
  controlMask: number;
  slotBitsByValue: number[];
  exprs: string[];
  applyPlan: PreparedRowPlan;
};

/** Whether a row of one of `loops`, or of a loop inside one, holds a provider. */
function loopsProvide(loops: readonly BodyLoopPlan[] | undefined): boolean {
  return loops?.some((loop) => loop.providers !== undefined || loopsProvide(loop.loops)) ?? false;
}

function prepareBodyPlan(
  compiled: { exprs: string[]; descriptor: ComponentBodyPlan },
  hasKeys: boolean,
  placesChildren = false,
): PreparedBodyPlan | null {
  const { rootTag, slots, size, bodyRoots, events, boundaries, refs, runs } = compiled.descriptor;
  let loops: PreparedLoop[] | null = null;
  let slotPlans: PreparedRowPlan[] | null = null;
  if (compiled.descriptor.loops !== undefined) {
    loops = [];
    for (const loop of compiled.descriptor.loops) {
      const prepared = prepareLoop(loop);
      if (prepared === null) return null;
      loops.push(prepared);
    }
  }
  // Rows and placed children change how many elements stand before a slot's
  // element, so each is found once and then written where it is.
  // So do refs, and runs of text, which are held as their nodes.
  if (loops !== null || placesChildren || compiled.descriptor.refs !== undefined || compiled.descriptor.runs === 1) {
    slotPlans = slots.map((slot) => planOf([{ ...slot, p: [] }], size).plan);
  }
  const slotBitsByValue: number[] = new Array(size).fill(0);
  let fullMask = 0;
  let controlMask = 0;

  slots.forEach((slot, slotIndex) => {
    const bit = slotBit(slotIndex);
    fullMask |= bit;
    if (slot.kind === "control") controlMask |= bit;
    if (slot.kind === "attr" || slot.kind === "control" || slot.kind === "spread" || slot.kind === "web") {
      slotBitsByValue[slot.v] |= bit;
      return;
    }
    for (const part of slot.parts) {
      if (typeof part === "number") slotBitsByValue[part] |= bit;
    }
  });

  return {
    rootTag,
    bodyRoots: bodyRoots ?? null,
    hasEvents: events === 1,
    hasBoundary: boundaries === 1,
    refs: refs ?? null,
    providers: compiled.descriptor.providers ?? null,
    provides: compiled.descriptor.providers !== undefined || loopsProvide(compiled.descriptor.loops),
    hasRuns: runs === 1,
    loops,
    slotPlans,
    hasKeys,
    valuesFns: new Map(),
    size,
    fullMask,
    controlMask,
    slotBitsByValue,
    exprs: compiled.exprs,
    applyPlan: {
      key: 0,
      slots,
      size,
      slotBitsByValue,
      boundarySlotMask: 0,
      boundaryValueIndices: [],
      modes: valueModesOf(slots, size),
    },
  };
}

/**
 * The name a component's compiled script carries in stack traces. Restricted
 * to URL-safe characters: the name comes from markup.
 */
export function componentSourceName(id: string): string {
  const safe = (id || "anonymous").replace(/[^A-Za-z0-9_.-]/g, "_");
  return `pp://component/${safe}.js`;
}

/**
 * Told of each component whose body the renderer cannot write, which is
 * reported once and left empty. `null` by default, and then free; the test
 * harness counts with it.
 */
let stringRenderObserver: ((element: Element) => void) | null = null;
export function observeStringRenders(observer: ((element: Element) => void) | null): void {
  stringRenderObserver = observer;
}

/**
 * What HTML or a hook already does for the work of a React hook. A script that
 * calls `pp` by that hook's name is told what to use, once per name, and stops
 * there, as any script that throws does.
 */

const hookAdviceSaid = new Set<string>();

/** Forgets which hook names were said; for test isolation. */
export function resetHookAdvice(): void {
  hookAdviceSaid.clear();
}

const HOOK_ADVICE_API: Record<string, () => never> = Object.fromEntries(
  Object.entries(HOOK_ADVICE).map(([name, instead]) => {
    const message = `pp.${name}: use ${instead}`;
    return [
      name,
      () => {
        if (!hookAdviceSaid.has(name)) {
          hookAdviceSaid.add(name);
          console.error(`[PP-ERROR] ${message}`);
        }
        throw new Error(message);
      },
    ];
  }),
);

export class Component {
  private static readonly MAX_SYNC_RERENDERS = 25;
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
  private static readonly MAX_RENDERS_PER_WINDOW = 300;
  private static readonly RENDER_WINDOW_MS = 1000;
  private static readonly MAX_RENDER_FUNCTION_CACHE_SIZE = 500;
  private static readonly renderFunctionCache = new Map<string, Function>();

  el: HTMLElement | SVGElement;
  /**
   * The boundary this component is anchored to. Today always an
   * `ElementBoundary` over `el`; identity and template reads go through it,
   * so a range-shaped boundary can slot in without touching those paths.
   */
  private boundary: ComponentBoundary;
  id: string;
  private renderFunction!: Function;
  private renderPipelineInitialized = false;
  private pipelineBlueprint: PipelineBlueprint | null = null;
  /**
   * Built on first need, like the DOM-side managers: a compile-proven
   * props-only script (and a scriptless wrapper) can never reach a hook, an
   * effect or an error boundary of its own, so nothing here is observable
   * for it. Invariant: null implies the component has recorded no hook state
   * and owns no boundary error.
   */
  private hooksSystem: HooksSystem | null = null;
  private _eventManager: EventManager | null = null;
  latestScope!: Record<string, any>;
  private webBindings?: WebComponentBindings;
  private _refBindingManager: RefBindingManager | null = null;
  private __ppContextTokenStore: Map<string, ContextToken<any>> =
    EMPTY_CAPTURE_STORE;
  private __ppContextTokenSeq: number = 0;
  private __ppContextValueStore: Map<string, any> = EMPTY_CAPTURE_STORE;
  private __ppContextValueSeq: number = 0;
  private __ppLoopValueIds: Set<string> = EMPTY_LOOP_VALUE_IDS;
  private __ppLoopOwnerKey = 0;
  private __ppLoopValueSeq: number = 0;
  /** Values captured by the keyed row being built; null outside a row. */
  private __ppRowCaptures: any[] | null = null;
  /** Prop name per row capture; undefined for a capture that is not a prop. */
  private __ppRowCaptureProps: Array<string | undefined> = [];
  /** What the row being built was called last render, if it had a name. */
  private __ppRowCaptureExpected: LoopRowCaptureName | null = null;
  /** A row's loop variables changed under a block written in it. */
  private __ppRowScopeChanged = false;
  private passiveEffectsVersion: number = 0;
  private isRendering = false;
  private props!: Record<string, any>;
  private ownedChildren: Map<string, OwnedChild> = EMPTY_OWNED_CHILDREN;
  /**
   * Every live component holding children another component wrote. Few on any
   * page; see refreshPropsFromParent, which asks whether one sits below it.
   */
  private static readonly childrenHolders = new Set<Component>();
  /**
   * Every node with a children holder somewhere below it, built on the first
   * question after the document or the holder set changed. A list of unchanged
   * rows asks once per row per render of the list; testing each row against
   * each holder made that quadratic in the row count.
   */
  private static holderAncestors: Set<Node> | null = null;
  /** Whether this body has been written: false until its first commit, and again when it is mounted anew. */
  private bodyCommitted = false;
  private renderCount: number = 0;
  /** Start of the current runaway-render window, and the renders counted in it. */
  private renderWindowStart: number = 0;
  private rendersInWindow: number = 0;
  /**
   * Raised when the window above overflows, so one runaway reports once
   * rather than once per render. Lowered again by the first window that
   * stays under the ceiling, so a second, separate runaway is still reported.
   */
  private warnedRunawayRenders = false;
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
  private rowScope: Record<string, any> | null = null;
  /** Whether no component wrote this one: a page, or an element a script made outside any. */
  private isTopLevel = false;
  /** This component's place in the context tree. */
  readonly contextNode = new ContextNode(this);
  /** The component above this one, by reference; null for the outermost. */
  parent: Component | null = null;
  /** The components right below this one. */
  readonly children = new Set<Component>();
  /** Set when it is torn down; nothing of it runs after. */
  destroyed = false;
  /** What the body is read from, while the pipeline is set up; see `capturedTree`. */
  private captureRoot: Element | null = null;
  /**
   * A copy of what was read, taken before the URL attributes a server parked
   * were taken off the element, with their names restored; see `capturedTree`.
   */
  private parkedCopy: DocumentFragment | null = null;
  private pendingEventElements: Set<HTMLElement> | null = null;
  private _traversalManager: TraversalManager | null = null;
  private _contextManager: ContextManager | null = null;
  private _focusManager: FocusManager | null = null;
  private _tagEvaluation: TagEvaluation | null = null;
  private _childComponents: ChildComponents | null = null;
  private _lastRawScopeKeySig: string = "";
  private _lastSortedKeys: string[] = [];
  private _lastSortedScopeKeySig: string = "";
  private _cachedHooksAPI: ComponentHooksAPI | null = null;
  private _cachedRuntimeAPI: any = null;
  private _bindingErrorSink: ((error: unknown) => boolean) | null = null;
  /** This component's rpc calls; created with its runtime, aborted at destroy. */
  private _rpcScope: RpcScope | null = null;
  /** Per-instance context-provision dispatcher, allocated on first render. */
  private _provisionDispatcher:
    | (<T>(context: ContextToken<T>, value: T) => void)
    | null = null;
  private _refEvalFnCache: Map<string, Function> | null = null;
  private hadNestedRuntimeStructures = false;
  private usesLoops = false;
  /** Capture-helper families this template can reach; see computeCaptureNeeds. */
  private captureNeeds: number = CAPTURE_ALL;
  /** Script was conservatively proven to observe no runtime member but props. */
  private propsOnlyRuntime = false;
  /** Direct-write body plan; see TemplateCompiler.compileComponentBodyPlan. */
  private bodyPlan: PreparedBodyPlan | null = null;
  /** The records of the planned body's providers, kept across renders. */
  private plannedProviders: ProviderRecord[] | null = null;
  /**
   * The elements the body plan's refs are written on, taken at mount: each
   * is handed to the refs it names by reference, and carries no `pp-ref`.
   */
  private plannedRefs: Array<{ el: Element; names: string[]; tag: boolean }> | null = null;
  /** Previous render's body-plan values; null forces a full-slot write. */
  private bodyPlanValues: any[] | null = null;
  private bodyPlanValuesFn: Function | null = null;
  private bodyPlanDisabled = false;
  /** A body with loops rendered as nodes: each slot's element, and the loops. */
  /** Each slot's element, or for a run of text its Text node; see commitLoopBody. */
  private planTargets: Node[] | null = null;
  private nodeLoops: NodeLoop[] | null = null;
  private nodeLoopHost: LoopHost | null = null;
  /** The children this component was passed, each with the comment standing where a `<slot>` places it. */
  private placedChildren: Placed[] | null = null;
  /** How each renders as nodes; `null` when one of them cannot be written. */
  private childPlans: ChildrenPlan[] | null | undefined = undefined;
  /** Those children as this component rendered them: nodes, in their writer's scope. */
  private nodeRuns: NodeRun[] | null = null;
  /** The copies of children a `<slot>` inside a loop row places, one per row that holds them. */
  private rowRuns: Set<NodeRun> | null = null;
  private nodeRowsChanged = false;
  /**
   * The nodes of each row this render's loops made, while those rows are
   * all that came; `null` when the body changed in a way only the full
   * nested pass follows (`ChildComponents.sync`).
   */
  private madeRows: Node[][] | null = null;
  /** The live own <script> element, removed by the body plan's mount commit. */
  private initialPlan?: Element;
  /**
   * The body a mount made, kept apart from the page until each component
   * in it has been handed its scope (`insertHeldBody`), so that they mount
   * as they connect.
   */
  private heldBody: Element | null = null;
  /** Where the body's top-level rows stand: the held body, then the element. */
  private readonly bodyParent = (): Node => this.heldBody ?? this.el;
  /** Elements handed their scope while the body was held. */
  private handedWhileHeld: HTMLElement[] | null = null;
  private liveOwnScriptEl: Element | null = null;

  private static perfEnabled = false;
  private static perfStats = new Map<string, PerfComponentEntry>();

  constructor(
    element: HTMLElement | SVGElement,
    bootstrapParentBundle?: ScopeBundle,
    /** The component whose render handed it its scope. */
    parent?: Component,
  ) {
    // What the component renders from is the body its element was written
    // with, kept off the element; the element itself starts empty.
    const sourceRoot = takeNativePlan(element);
    if (!sourceRoot) {
      throw new Error(
        "[PP-ERROR] A component mounts on a component element; this one is not. Write its tag in markup, or make it with document.createElement(\"x-…\").",
      );
    }
    const ctorStart = Component.perfEnabled ? getPerfNow() : 0;
    this.el = element;
    this.boundary = new ElementBoundary(element);
    this.id = this.boundary.getId() || "";

    if (!this.id) {
      this.id = "anon_" + Math.random().toString(36).substring(2, 9);
      this.boundary.setId(this.id);
    }

    nameForMessages(this);
    setNodeOf(element, this);
    Component.holderAncestors = null;
    this.syncParentId(parent);
    // A top-level boundary's root is nobody's to compile: a nested one's is
    // its parent's (`collectRawBindings`). A value the server wrote on it
    // arrives with its braces as references, one layer up; they are its text.
    if (this.isTopLevel) resolveRootBraceReferences(element);

    // A component's element takes its definition's markup as it mounts; see
    // ComponentTemplates. The site is the id its tag was written with.
    const placed = fillBoundary(
      sourceRoot,
      element,
      stateOf(element).baseId ?? this.id,
      this.parent,
    );

    const propsStart = this.startPerfTimer();
    this.props = this.computePropsFromAttributes(bootstrapParentBundle);
    this.endPerfTimer("ctorProps", propsStart);

    // The children the tag passes are this component's to render where its
    // `<slot>`s place them: each comment standing there is named for the run
    // it stands for, and the markup read below holds the name.
    if (placed.length > 0) {
      const held = new Map<string, OwnedChild>();
      for (let index = 0; index < placed.length; index++) {
        const mark = `__PP_OWNED_${this.id}_${index}__`;
        setPlace(placed[index].at, mark);
        held.set(mark, placed[index].child);
      }
      this.ownedChildren = held;
      this.placedChildren = placed;
      this.trackChildrenHolder();
    }


    // Materialized server markup parks raw `{...}` URL attributes under inert
    // names so the browser never parses or fetches them; the template source
    // uses the real names.
    if (holdsParkedUrl(sourceRoot)) {
      this.parkedCopy = importChildren(sourceRoot);
      restoreParkedAttributes(this.parkedCopy);
      clearParkedUrlAttributes(sourceRoot, isBoundaryElement);
    }

    // The HooksSystem is NOT built here. `render()` ensures it exactly when
    // the script can reach the full runtime (`!propsOnlyRuntime`, decided by
    // the pipeline), and `ensureHooksSystem` restores any saved registry state
    // at that moment — the same moment the old eager construction restored it,
    // because the first render runs inside this constructor.

    // Check the live boundary before parsing and serializing its complete
    // descendant tree. Eligible scriptless wrappers already contain committed
    // markup and only need to bootstrap their child boundaries. Their render
    // pipeline is initialized lazily if a later force/parent refresh needs it.
    //
    // The recursive walk is skipped outright when the subtree holds no
    // `<script` at all, the common case for composition wrappers.
    let ownScriptEl: Element | null = null;
    if (sourceRoot.getElementsByTagName("script").length > 0) {
      const ownScripts = this.findOwnScripts(sourceRoot, 2);
      ownScriptEl = ownScripts[0] ?? null;
      if (ownScripts.length > 1) {
        this.reportSecondOwnScript(ownScripts);
        // It never runs, so it is nothing the page should hold.
        for (const extra of ownScripts.slice(1)) extra.remove();
      }
    }
    this.liveOwnScriptEl = ownScriptEl;
    const pipelineStart = this.startPerfTimer();
    this.captureRoot = sourceRoot;
    this.initializeRenderPipeline(ownScriptEl);
    this.captureRoot = null;
    this.endPerfTimer("ctorPipeline", pipelineStart);
    this.initialPlan = sourceRoot;
    this.render();
    // A first render whose script threw made no body: the definition's nodes
    // stay for the render that does, once its props or state let it.
    if (this.bodyCommitted) this.initialPlan = undefined;

    if (Component.perfEnabled) {
      this.recordPerfPhase("ctor", getPerfNow() - ctorStart);
    }
  }

  /**
   * Build the HooksSystem on first need, wiring the same state-change,
   * error-delivery, and saved-state restore the constructor used to perform
   * eagerly. Called before any render whose script can reach the full runtime;
   * props-only and scriptless components never construct one.
   */
  private ensureHooksSystem(): HooksSystem {
    let hooksSystem = this.hooksSystem;
    if (hooksSystem !== null) return hooksSystem;

    hooksSystem = new HooksSystem(
      () => {
        if (!this.isRendering) this.render();
      },
      this.id,
    );

    // Effect and cleanup failures take the same boundary walk as render
    // failures instead of being logged and dropped.
    hooksSystem.setUncaughtErrorHandler((error) =>
      this.deliverErrorToBoundary(error),
    );
    hooksSystem.setFrame({
      take: () => this.props,
      within: (held, run) => {
        const hooks = this._cachedHooksAPI;
        const runtime = this._cachedRuntimeAPI;
        const now = hooks?.props;
        if (hooks) hooks.props = held as ComponentHooksAPI["props"];
        if (runtime) runtime.props = held;
        try {
          run();
        } finally {
          if (hooks) hooks.props = now as ComponentHooksAPI["props"];
          if (runtime) runtime.props = now;
        }
      },
    });
    hooksSystem.setDepth(() => {
      let depth = 0;
      for (let above = this.parent; above !== null; above = above.parent) depth++;
      return depth;
    });

    this.hooksSystem = hooksSystem;
    return hooksSystem;
  }

  // The managers below are built on first use, like `focusManager`: a
  // component that never renders a change binds no events, and a
  // 10,000-boundary mount should not pay ~10 allocations plus their closure
  // captures per component for machinery most boundaries never exercise.
  // Getters keep every call site unchanged; `destroy()` checks the backing
  // fields so teardown never allocates a manager just to clear it.

  private get eventManager(): EventManager {
    return (this._eventManager ??= new EventManager(
      this.el as HTMLElement,
      () => this.latestScope,
      (element) => this.traversalManager.isManagedEventElement(element),
      () => this.selfAndAncestors(),
    ));
  }

  private get refBindingManager(): RefBindingManager {
    return (this._refBindingManager ??= new RefBindingManager(this.id));
  }

  private get traversalManager(): TraversalManager {
    // While a mount holds the body apart from the page, its handlers are
    // found and bound there.
    return (this._traversalManager ??= new TraversalManager(
      () => (this.heldBody as HTMLElement | null) ?? this.el,
    ));
  }

  private get contextManager(): ContextManager {
    return (this._contextManager ??= new ContextManager(
      this.id,
      this.contextNode,
      () => !this.destroyed,
      () => this.isRendering,
      () => this.forceUpdate(),
    ));
  }

  /**
   * Built on first use: a schema-built direct row reads its props straight
   * from the sidecar at mount, so most churned children never evaluate a prop
   * expression at all and should not pay the manager plus its resolver
   * closure per instance.
   */
  private get tagEvaluation(): TagEvaluation {
    return (this._tagEvaluation ??= new TagEvaluation(
      this.id,
      (cache, expr, keys, keySig, maxSize) =>
        this.getCachedFunction(cache, expr, keys, keySig, maxSize),
      this,
    ));
  }

  private get childComponents(): ChildComponents {
    return (this._childComponents ??= new ChildComponents({
      componentId: this.id,
      getRoot: () => this.el,
      getLatestScope: () => this.latestScope,
      readContextCapture: (prefix, captureId) =>
        this.readContextCapture(prefix, captureId),
      getContextManager: () => this.contextManager,
      isEffectManagedSurfaceElement,
      shouldSkipEffectManagedAttr: isEffectManagedAttr,
      applyBoundaryBindings: (element, rawBindings, bundle, shouldSkipAttr) =>
        this.applyBoundaryBindings(element, rawBindings, bundle, shouldSkipAttr),
      handScope: (element, parentBundle) => this.handScope(element, parentBundle),
      refreshContextConsumers: (consumerIds) =>
        this.refreshContextConsumers(consumerIds),
      boundaryElementChanged: () => {
        Component.holderAncestors = null;
      },
      adopt: (child) => (child as Component).adoptedBy(this),
      self: this,
      contextNode: this.contextNode,
      forEachDescendant: (visit) =>
        this.forEachDescendant((descendant) => {
          if (!descendant.destroyed) visit(descendant.el, () => descendant.destroy());
        }),
    }));
  }

  /**
   * Built on first use: a component that reuses its static server markup never
   * saves or restores focus, and mounting a large tree should not pay for the
   * manager's closure captures per component.
   */
  private get focusManager(): FocusManager {
    return (this._focusManager ??= new FocusManager(() => this.el));
  }

  /**
   * Diagnostic only: a render is never dropped for being one of many. The
   * ceiling is a reporting threshold, not a budget, and a page that is
   * genuinely busy must keep rendering.
   */
  private countRenderAgainstTheClock(): void {
    const now = getPerfNow();

    if (now - this.renderWindowStart > Component.RENDER_WINDOW_MS) {
      // A window that closed under the ceiling clears the report, so the next
      // runaway is heard.
      if (this.rendersInWindow <= Component.MAX_RENDERS_PER_WINDOW) {
        this.warnedRunawayRenders = false;
      }
      this.renderWindowStart = now;
      this.rendersInWindow = 1;
      return;
    }

    this.rendersInWindow++;

    if (
      this.rendersInWindow <= Component.MAX_RENDERS_PER_WINDOW ||
      this.warnedRunawayRenders
    ) {
      return;
    }

    this.warnedRunawayRenders = true;
    console.warn(
      `[PP-WARN] Runaway renders for ${whereIs(this.id)}: over ` +
        `${Component.MAX_RENDERS_PER_WINDOW} renders in ` +
        `${Component.RENDER_WINDOW_MS}ms. Nothing was dropped and no state is ` +
        "lost, but something is setting its state faster than a screen can " +
        "show. Two usual causes: an rpc stream (`onStream`) or a socket " +
        "(`onMessage`) that sets state on every message — collect messages " +
        "in a `pp.ref` and set state from a timer or `requestAnimationFrame` " +
        "instead; or a `pp.effect` with no dependency list that writes to the " +
        "DOM or dispatches an event something else turns back into a render — " +
        "give the effect `[]`, and announce only when the value it publishes " +
        "has actually changed.",
      failureDetail(this.id),
    );
  }

  private initializeRenderPipeline(liveOwnScriptEl: Element | null = null): void {
    if (this.renderPipelineInitialized) return;

    // Structurally identical instances (loop-cloned children, churned panels)
    // share one derivation of the pipeline: those filled from one definition
    // tree. Children each instance holds are its own, so only components
    // that hold none are shared this way.
    const definition = this.captureRoot === null ? undefined : definitionOf(this.captureRoot);
    const blueprintKey =
      this.ownedChildren.size === 0 && this.parkedCopy === null ? definition : undefined;

    if (blueprintKey !== undefined) {
      const blueprint = PIPELINE_BLUEPRINTS.get(blueprintKey);
      if (blueprint) {
        this.renderFunction = blueprint.renderFunction;
        this.pipelineBlueprint = blueprint;
        this.captureNeeds = blueprint.captureNeeds;
        this.propsOnlyRuntime = blueprint.propsOnlyRuntime;
        this.bodyPlan = blueprint.bodyPlan;
        if (this.bodyPlan === null) this.planRefusal = PLAN_REFUSALS.get(blueprintKey) ?? null;
        this.bodyLoops = blueprint.bodyLoops;
        this.installLoopMachinery(blueprint.usesLoops);
        this.renderPipelineInitialized = true;
        return;
      }
    }

    // The body is what the element holds without its own script; the
    // script is the component's, read from the element.
    const tree = this.capturedTree(liveOwnScriptEl);
    const script = liveOwnScriptEl ?? (this.captureRoot === null ? null : this.findOwnScript(this.captureRoot));
    const scriptContent = script ? readComponentScriptSource(script) : "";

    // The children its tags pass are compiled in this scope too, by the
    // elements holding them: what they reach, this component provides.
    const passes = childrenWrittenBy(stateOf(this.el).baseId ?? this.id);
    this.bodyLoops = holdsLoop(tree);
    this.installLoopMachinery(this.bodyLoops || passes.some(holdsLoop));

    // Children its own tags pass are probed with its markup.
    this.captureNeeds = computeCaptureNeeds(this.ownedChildren.size > 0 && !this.childrenPlanned(), [tree, ...passes]);
    // A script the server compiled is known by its key: the server made the
    // same proof from its source, which the page does not hold.
    const registered = parseRegisteredScript(scriptContent);
    this.propsOnlyRuntime = registered
      ? observesOnlyPropsByKey(registered.key)
      : observesOnlyProps(scriptContent);

    if (this.ownedChildren.size > 0) {
      // Planned once per definition: the places of children in each copy are
      // named for its instance, and the plan reads none of their names.
      const cached = definition === undefined || this.parkedCopy !== null ? undefined : PLACING_BODY_PLANS.get(definition);
      if (cached !== undefined) {
        this.bodyPlan = cached;
      } else {
        this.bodyPlan = bodyPlanOf(tree, true, definition);
        if (definition !== undefined && this.parkedCopy === null) PLACING_BODY_PLANS.set(definition, this.bodyPlan);
      }
    } else {
      this.bodyPlan = bodyPlanOf(tree, false, definition);
    }
    this.parkedCopy = null;
    if (this.bodyPlan === null) {
      this.planRefusal = (definition === undefined ? undefined : PLAN_REFUSALS.get(definition)) ?? lastRefusal;
    }

    this.renderFunction = this.createRenderFunction(scriptContent);
    this.renderPipelineInitialized = true;

    if (blueprintKey !== undefined) {
      const blueprint: PipelineBlueprint = {
        scriptContent,
        usesLoops: this.usesLoops,
        bodyLoops: this.bodyLoops,
        captureNeeds: this.captureNeeds,
        propsOnlyRuntime: this.propsOnlyRuntime,
        bodyPlan: this.bodyPlan,
        renderFunction: this.renderFunction,
        templateFns: new Map(),
        bodyValuesFns: new Map(),
        scopeShape: null,
      };
      PIPELINE_BLUEPRINTS.set(blueprintKey, blueprint);
      this.pipelineBlueprint = blueprint;
    }
  }

  /**
   * Loop and boundary machinery per template shape. Only loop-bearing
   * templates generate a `__pp_loop_rows(...)` call, and every scope key costs
   * a signature entry plus an argument on every render, so a component with no
   * `pp-for` must not pay for the row cache it can never use — and likewise
   * for the boundary content resolver.
   */
  private installLoopMachinery(usesLoops: boolean): void {
    this.usesLoops = usesLoops;
  }

  private syncParentId(handedBy?: Component): void {
    const contextParent = stateOf(this.el).contextParent;

    if (contextParent !== undefined) {
      // Bootstrap-created children (every component except a page root) are
      // handed their place already; the ancestor query below would be discarded.
      this.contextNode.parent = contextParent;
      this.adoptedBy(handedBy ?? null);
    } else {
      const parentEl = this.boundary.parentBoundaryElement();
      const above = parentEl ? (componentOf(parentEl) ?? null) : null;
      this.isTopLevel = parentEl === null;
      this.contextNode.parent = providerAround(this.el, parentEl) ?? above?.contextNode ?? null;
      this.adoptedBy(above);
    }
  }

  static setPerfEnabled(enabled: boolean): void {
    this.perfEnabled = enabled;
  }

  static getPerfEnabled(): boolean {
    return this.perfEnabled;
  }

  static resetPerfStats(): void {
    this.perfStats.clear();
  }

  static getPerfStats(): Record<string, PerfComponentEntry> {
    return Object.fromEntries(this.perfStats.entries());
  }

  private static createEmptyPerfEntry(): PerfComponentEntry {
    const phases = {} as Record<PerfPhaseName, PerfSample>;

    PERF_PHASES.forEach((phase) => {
      phases[phase] = { count: 0, totalMs: 0, maxMs: 0 };
    });

    return { renderCount: 0, phases };
  }

  private recordPerfPhase(phase: PerfPhaseName, durationMs: number): void {
    if (!Component.perfEnabled) return;

    let entry = Component.perfStats.get(this.id);
    if (!entry) {
      entry = Component.createEmptyPerfEntry();
      Component.perfStats.set(this.id, entry);
    }

    const phaseEntry = entry.phases[phase];
    phaseEntry.count++;
    phaseEntry.totalMs += durationMs;
    phaseEntry.maxMs = Math.max(phaseEntry.maxMs, durationMs);
  }

  private startPerfTimer(): number {
    return Component.perfEnabled ? getPerfNow() : 0;
  }

  private endPerfTimer(phase: PerfPhaseName, startTime: number): void {
    if (!Component.perfEnabled) return;
    this.recordPerfPhase(phase, getPerfNow() - startTime);
  }

  /**
   * A copy of the tree the component's body is, for its plan to be compiled
   * from without building markup again: the element's children as they were
   * read when the pipeline is set up (or the copy taken before parked URL
   * attributes were taken off them), imported into the inert document
   * templates use, so that no element in it is upgraded. Without the
   * component's own script; a `<textarea>` holding only white space holds
   * nothing, as its initial content.
   */
  private capturedTree(ownScript: Element | null): DocumentFragment {
    const root = this.captureRoot ?? this.el;
    const copy = this.parkedCopy ?? importChildren(root);
    const script = ownScript ?? (root.getElementsByTagName("script").length > 0 ? this.findOwnScript(root) : null);
    if (script !== null) {
      const path: number[] = [];
      for (let node: Node = script; node !== root; node = node.parentNode!) {
        path.unshift(Array.prototype.indexOf.call(node.parentNode!.childNodes, node));
      }
      let at: Node = copy;
      for (const index of path) at = at.childNodes[index];
      at.parentNode!.removeChild(at);
    }
    for (const textarea of Array.from(copy.querySelectorAll("textarea"))) {
      if (textarea.value.length > 0 && textarea.value.trim().length === 0) textarea.textContent = "";
    }
    return copy;
  }

  /**
   * This boundary's own scripts in document order, up to `limit` — the same
   * walk as `findOwnScript`, which stops at nested boundaries, carried on past
   * the first match. A boundary has one scope and so one script; mount asks
   * for two so a second can be reported instead of silently dropped. Scripts
   * close their block, so the walk past the first one is usually empty.
   */
  private findOwnScripts(
    root: DocumentFragment | Element,
    limit: number,
    found: Element[] = [],
  ): Element[] {
    for (
      let child = root.firstElementChild;
      child && found.length < limit;
      child = child.nextElementSibling
    ) {
      if (
        child.tagName.toLowerCase() === "script" &&
        !child.hasAttribute("type")
      ) {
        found.push(child);
        continue;
      }

      if (isBoundaryElement(child)) {
        continue;
      }

      this.findOwnScripts(child, limit, found);
    }

    return found;
  }

  /**
   * Two scripts inside one boundary mean markup that belongs to a block of its
   * own reached this one without a boundary of its own — typically a page's
   * script written beside its markup between a layout component's tags. The
   * first one found runs as this component's script and the rest never run,
   * so the component may be running someone else's state. Name it loudly; the
   * fix is in the markup, not here.
   */
  private reportSecondOwnScript(scripts: readonly Element[]): void {
    const describe = (script: Element) => {
      const key = script.getAttribute("pp-script");
      const parent = script.parentElement;
      const where = parent
        ? `inside <${parent.tagName.toLowerCase()}>`
        : "at the top of the boundary";
      return key !== null ? `script "${key}" ${where}` : `an inline script ${where}`;
    };
    console.error(
      `[PP-ERROR] Component ${whereIs(this.id)} has more than one <script> of its own: ` +
        `${scripts.map(describe).join(" and ")}. A boundary has one scope and runs ` +
        "one script, so only the first runs here and the second never does. A " +
        "script that belongs to other markup has to sit inside that markup's own " +
        "boundary — for children passed between a component's tags, inside their " +
        "single root element, never beside it. Keep one <script>, inside the file's root.",
      failureDetail(this.id),
    );
  }

  private findOwnScript(root: DocumentFragment | Element): Element | null {
    // Sibling-chain walk: materializing `root.children` allocates a live
    // HTMLCollection copy at every level of a walk that runs once per mounted
    // component.
    for (
      let child = root.firstElementChild;
      child;
      child = child.nextElementSibling
    ) {
      if (
        child.tagName.toLowerCase() === "script" &&
        !child.hasAttribute("type")
      ) {
        return child;
      }

      if (isBoundaryElement(child)) {
        continue;
      }

      const found = this.findOwnScript(child);
      if (found) return found;
    }

    return null;
  }

  // ------------------

  private applyBoundaryBindings(
    el: HTMLElement,
    rawBindings: Record<string, string>,
    bundle: ScopeBundle,
    shouldSkipAttr?: (name: string) => boolean,
  ) {
    this.tagEvaluation.applyBoundaryBindings(
      el,
      rawBindings,
      bundle,
      shouldSkipAttr,
    );
  }

  private computePropsFromAttributes(
    parentBundle?: ScopeBundle,
    parentScopeKnownUnused = false,
  ): Record<string, any> {
    const props = this.tagEvaluation.computePropsFromAttributes(
      this.el,
      // Native attributes already contain rendered data. Never interpret a
      // string with braces a second time against the enclosing page.
      parentScopeKnownUnused || !stateOf(this.el).rawBindings
        ? null
        : (propsOwnerOf(this.el) ?? this.parent),
      parentBundle,
    );
    // A slot the tag only passes on is filled when its writer was given it.
    const unfilled = unfilledSlotProps(this.el);
    if (unfilled === undefined || !unfilled.some((name) => props[name] === true)) return props;
    const own = { ...props };
    for (const name of unfilled) {
      if (own[name] !== true) continue;
      if (name === "children") own[name] = false;
      else delete own[name];
    }
    return own;
  }

  public refreshPropsFromParent(
    forceRender = false,
    parentBundle?: ScopeBundle,
    parentScopeKnownUnused = false,
  ): void {
    // A tag whose props are the record it was handed, and that record the one
    // these props were read from: nothing to read again or to compare.
    // (A slot the tag only passes on changes what the record gives.)
    const record = unfilledSlotProps(this.el) === undefined ? recordAlone(this.el) : undefined;
    const sameRecord =
      record !== undefined && record === this.propsRecord && this.props === this.recordProps;
    const nextProps = sameRecord
      ? this.props
      : this.computePropsFromAttributes(parentBundle, parentScopeKnownUnused);
    this.propsRecord = record ?? null;

    if (
      !forceRender &&
      (sameRecord || shallowEqual(this.props, nextProps)) &&
      this.rowScope === this.readRowScope() &&
      // A host with slot content may still skip when every owner scope its
      // last render resolved is identity-unchanged: merged owner scopes are
      // memoized and replaced on any chain re-save, so same object means
      // re-rendering each slot would reproduce the previous bytes. The
      // children themselves are the tag's, the same for as long as it lives.
      !this.heldChildrenChanged()
    ) {
      // Nothing about this component changed, so its subtree is exactly as its
      // own last render left it. Re-walking it is only worth anything if it
      // actually contains nested runtime structure -- for a leaf component (the
      // common case in a component shell) the pass would traverse nothing,
      // rebuild an empty provider set, and collect a descendant list that is
      // always empty, once per parent render.
      //
      // Its own components resolve their props against its scope, which did
      // not change either. Only children another component wrote can have
      // moved — their owner's scope is not this one's — so the walk runs only
      // when a component holding such children sits below this one. Without
      // it, every unchanged row of a long list re-walked its whole subtree on
      // every render of the list.
      this.recordProps = record === undefined ? null : this.props;
      if (this.hadNestedRuntimeStructures && this.holdsForeignChildrenBelow()) {
        this.syncChildComponents();
      }
      return;
    }

    this.props = nextProps;
    this.recordProps = record === undefined ? null : nextProps;
    if (!this.isRendering) this.render();
  }

  /** The record `props` was last read from, when it was all they were read from, and those props. */
  private propsRecord: Record<string, any> | null = null;
  private recordProps: Record<string, any> | null = null;

  /** The props this component last rendered with, as its element shows them to a script. */
  public get givenProps(): Record<string, unknown> {
    const { children: _children, ...props } = this.props;
    return props;
  }

  /** The variables of the row this component's tag is written in, as its last render read them. */
  public get rowValues(): Record<string, any> | null {
    return this.rowScope ?? this.readRowScope();
  }

  /** The row this block is written in, which the loop hands its element. */
  private readRowScope(): Record<string, any> | null {
    return rowVariablesOf(this.el) ?? null;
  }

  /**
   * Renders the block again when the row it is written in changed. The
   * component that wrote the block calls this: the block may sit any number
   * of components below it, none of which read the row.
   */
  public refreshRowScope(): void {
    const row = this.readRowScope();
    // No row to read: the tag stands among children another component
    // holds, which has not rendered them since the row changed. That
    // render writes the tag again, and this block follows it then.
    if (row === null) return;
    if (this.rowScope !== row && !this.isRendering) {
      this.render();
    }
  }

  /** This component, then each one above it, with the props each renders with. */
  private *selfAndAncestors(): Generator<{ props: Record<string, unknown> | undefined; el: Element }> {
    for (let at: Component | null = this; at !== null; at = at.parent) yield { props: at.props, el: at.el };
  }

  /** This component's place in the tree is under `parent`. */
  adoptedBy(parent: Component | null): void {
    if (this.parent === parent) return;
    this.parent?.children.delete(this);
    this.parent = parent;
    parent?.children.add(this);
  }

  /**
   * Visits every component below this one, deepest first (the order
   * teardown relies on). `visit` may tear down the one it is given.
   */
  forEachDescendant(visit: (descendant: Component) => void): void {
    for (const child of [...this.children]) {
      child.forEachDescendant(visit);
      visit(child);
    }
  }

  private refreshRowBlocks(): void {
    this.forEachDescendant((child) => {
      if (rowVariablesOf(child.el) !== undefined) child.refreshRowScope();
    });
  }

  /**
   * The components holding children each component wrote. A loop keeps a row
   * whose markup did not change, and the children of a tag in that row are
   * not part of its markup: they are held by the tag's element and read their
   * writer's scope. So the writer tells the holders when it has rendered.
   */
  private static readonly holdersOf = new WeakMap<TreeNode, Set<Component>>();
  private heldFor: Set<TreeNode> | null = null;

  /**
   * Whether the children this component holds would render differently now:
   * a writer of theirs has a new scope, and what they read of it changed.
   */
  private heldChildrenChanged(): boolean {
    const runs = this.nodeRuns;
    if (runs !== null) {
      for (const run of this.rowRuns === null ? runs : [...runs, ...this.rowRuns]) {
        const scope = ownerScope(this, run.child.ownerId);
        if (scope === undefined || !run.rendersTheSame(scope)) return true;
      }
      return false;
    }
    return false;
  }

  /** Record whose scope this component's held children read on its last render. */
  private trackOwnersRead(
    owners: Set<TreeNode>,
  ): void {
    owners.delete(this);
    const before = this.heldFor;
    if (before !== null) {
      for (const owner of before) {
        if (owners.has(owner)) continue;
        const holders = Component.holdersOf.get(owner);
        holders?.delete(this);
        if (holders?.size === 0) Component.holdersOf.delete(owner);
      }
    }
    for (const owner of owners) {
      if (before?.has(owner)) continue;
      let holders = Component.holdersOf.get(owner);
      if (holders === undefined) Component.holdersOf.set(owner, (holders = new Set()));
      holders.add(this);
    }
    this.heldFor = owners.size > 0 ? owners : null;
  }

  /** This component rendered: whoever holds children it wrote renders them again if they would differ. */
  private refreshHolders(): void {
    const holders = Component.holdersOf.get(this);
    if (holders === undefined) return;
    for (const holder of [...holders]) {
      if (holder.isRendering || holder.destroyed) continue;
      if (holder.heldChildrenChanged()) holder.render();
    }
  }

  private trackChildrenHolder(): void {
    if (this.ownedChildren.size > 0) Component.childrenHolders.add(this);
    else Component.childrenHolders.delete(this);
    Component.holderAncestors = null;
  }

  /**
   * Whether a component holding children another component wrote sits below
   * this one. The answer is read from `holderAncestors`, which every write to
   * the document a nested pass can see drops: a render's commit, a mount, a
   * teardown and a change to the holder set.
   */
  private holdsForeignChildrenBelow(): boolean {
    const holders = Component.childrenHolders;
    if (holders.size === 0) return false;

    let ancestors = Component.holderAncestors;
    if (ancestors === null) {
      ancestors = new Set<Node>();
      for (const holder of holders) {
        // A node already recorded has all of its own ancestors recorded.
        for (
          let node = holder.el.parentNode;
          node !== null && !ancestors.has(node);
          node = node.parentNode
        ) {
          ancestors.add(node);
        }
      }
      Component.holderAncestors = ancestors;
    }
    return ancestors.has(this.el);
  }

  private getCachedFunction(
    cache: Map<string, Function>,
    expr: string,
    keys: string[],
    keySig: string,
    maxSize: number,
  ): Function {
    const cacheKey = expr + "|" + keySig;
    let fn = cache.get(cacheKey);

    if (!fn) {
      fn = compileExpression(expr, keys);
      setBoundedMapEntry(cache, cacheKey, fn, maxSize);
    }

    return fn;
  }

  private createRenderFunction(scriptCode: string): Function {
    // Named after the component, so a stack trace — in DevTools and in the
    // development log — says `pp://component/<name>:<line>` instead of an
    // anonymous eval. Part of the cache key, since the name is in the code.
    const sourceName = componentSourceName(this.id);
    const cacheKey = sourceName + "\n" + scriptCode;
    const cached = Component.renderFunctionCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    let renderFunction: Function;
    try {
      const registered = parseRegisteredScript(scriptCode);
      if (registered) {
        const script = compileComponentScript(registered.key, "", [], sourceName);
        renderFunction = (pp: any) => script(pp, registered.data);
      } else {
        // `pp` rides in the scope next to the script's bindings, so markup and
        // inline handlers read this component's runtime (`{pp.props.label}`,
        // `onclick="pp.props.onPick()"`) like the script does, instead of falling
        // through to the global singleton, which has no props. Slot content
        // resolves the scope of the boundary that authored it, so there `pp.props`
        // is the author's props, as `props` is inside a React parent's JSX.
        const bindings = AstParser.extractStateBindings(scriptCode).filter(
          (name) => name !== "pp",
        );
        renderFunction = compileComponentScript(
          scriptCode,
          scriptCode,
          bindings,
          sourceName,
        );
      }
    } catch (error) {
      // Unregistered code stays inert: the component renders with no state.
      console.error(
        `[PP-ERROR] The script of ${whereIs(this.id)} is not in the client registry, so it renders with no state: load the registry the server compiled before pp.mount().`,
        sourceName,
        error,
        failureDetail(this.id),
      );
      renderFunction = (pp: any) => ({ pp });
    }

    setBoundedMapEntry(
      Component.renderFunctionCache,
      cacheKey,
      renderFunction,
      Component.MAX_RENDER_FUNCTION_CACHE_SIZE,
    );
    return renderFunction;
  }

  private resolvePlainRefValue(
    refExpression: string,
    scopeKeys: string[],
    scopeValues: any[],
    scopeKeySig: string,
  ): any {
    const directValue = this.latestScope[refExpression];

    if (
      typeof directValue === "function" ||
      (directValue && typeof directValue === "object" && "current" in directValue)
    ) {
      return directValue;
    }

    // A bare path (`pp-ref="refs.field"`) names a ref held in the script's
    // own object: it is read, never compiled.
    if (PLAIN_REF_PATH.test(refExpression)) {
      let value: any = this.latestScope;
      for (const name of refExpression.split(".")) {
        if (value === null || value === undefined) return undefined;
        value = value[name.trim()];
      }
      return value;
    }

    try {
      const fn = this.getCachedFunction(
        (this._refEvalFnCache ??= new Map()),
        refExpression,
        scopeKeys,
        scopeKeySig,
        200,
      );
      return fn(...scopeValues);
    } catch {
      return undefined;
    }
  }

  private __ppContextTokenCaptureFn:
    | ((context: ContextToken<any>) => string)
    | null = null;
  private __ppContextValueCaptureFn: ((value: any) => string) | null = null;

  private createContextTokenCaptureFunction() {
    if (this.__ppContextTokenStore !== EMPTY_CAPTURE_STORE) {
      this.__ppContextTokenStore.clear();
    }
    this.__ppContextTokenSeq = 0;
    return (this.__ppContextTokenCaptureFn ??= (context: ContextToken<any>) => {
      const id = `${CONTEXT_TOKEN_CAPTURE_PREFIX}${this.id}_${++this.__ppContextTokenSeq}`;
      if (this.__ppContextTokenStore === EMPTY_CAPTURE_STORE) {
        this.__ppContextTokenStore = new Map();
      }
      this.__ppContextTokenStore.set(id, context);
      return id;
    });
  }

  private createContextValueCaptureFunction() {
    if (this.__ppContextValueStore !== EMPTY_CAPTURE_STORE) {
      this.__ppContextValueStore.clear();
    }
    this.__ppContextValueSeq = 0;
    return (this.__ppContextValueCaptureFn ??= (value: any) => {
      const id = `${CONTEXT_VALUE_CAPTURE_PREFIX}${this.id}_${++this.__ppContextValueSeq}`;
      if (this.__ppContextValueStore === EMPTY_CAPTURE_STORE) {
        this.__ppContextValueStore = new Map();
      }
      this.__ppContextValueStore.set(id, value);
      return id;
    });
  }

  /**
   * The token or value behind a provider's capture id. A provider written
   * in children this component was passed is rendered here with its
   * writer's captures, so an id this component did not make is read from
   * the component it names.
   */
  public readContextCapture(prefix: string, captureId: string): any {
    const store =
      prefix === CONTEXT_TOKEN_CAPTURE_PREFIX
        ? this.__ppContextTokenStore
        : this.__ppContextValueStore;
    if (store.has(captureId)) return store.get(captureId);

    const makerId = captureId.slice(prefix.length, captureId.lastIndexOf("_"));
    if (makerId === this.id) return undefined;
    // The component whose render made it: the one that wrote the provider,
    // this component or one above it.
    let maker = this.parent;
    while (maker !== null && maker.id !== makerId) maker = maker.parent;
    return maker?.readContextCapture(prefix, captureId);
  }

  private __ppContextLookupFn: ((path: string) => any) | null = null;

  private createContextLookupFunction() {
    if (this.__ppContextLookupFn) {
      return this.__ppContextLookupFn;
    }

    const getCaseInsensitiveProperty = (target: any, key: string): any => {
      if (target == null) return undefined;

      if (Object.prototype.hasOwnProperty.call(target, key)) {
        return target[key];
      }

      const matchedKey = Object.keys(Object(target)).find(
        (candidate) => candidate.toLowerCase() === key.toLowerCase(),
      );

      return matchedKey ? target[matchedKey] : undefined;
    };

    this.__ppContextLookupFn = (path: string) => {
      const segments = String(path)
        .split(".")
        .map((segment) => segment.trim())
        .filter(Boolean);

      if (segments.length === 0) return undefined;

      const [firstSegment, ...restSegments] = segments;
      let current: any;

      if (firstSegment.toLowerCase() === "globalthis") {
        current = globalThis;
      } else if (firstSegment.toLowerCase() === "window") {
        current = typeof window !== "undefined" ? window : globalThis;
      } else {
        current = getCaseInsensitiveProperty(this.latestScope, firstSegment);
        if (current === undefined) {
          current = getCaseInsensitiveProperty(globalThis as any, firstSegment);
        }
      }

      for (const segment of restSegments) {
        current = getCaseInsensitiveProperty(current, segment);
      }

      return current;
    };

    return this.__ppContextLookupFn;
  }

  private __ppLoopCaptureFn: ((value: any) => string) | null = null;

  private clearLoopValues(): void {
    if (
      this.__ppLoopValueIds === EMPTY_LOOP_VALUE_IDS ||
      this.__ppLoopValueIds.size === 0
    ) {
      return;
    }
    this.__ppLoopValueIds.forEach((id) => PP_LOOP_VALUE_STORE.delete(id));
    this.__ppLoopValueIds.clear();
  }

  private createLoopCaptureFunction() {
    this.clearLoopValues();
    this.__ppLoopValueSeq = 0;
    // A row whose build threw left its captures open.
    this.__ppRowCaptures = null;
    this.__ppRowCaptureExpected = null;
    return (this.__ppLoopCaptureFn ??= (value: any, propName?: string) => {
      if (this.__ppLoopValueIds === EMPTY_LOOP_VALUE_IDS) {
        this.__ppLoopValueIds = new Set();
      }
      if (this.__ppLoopOwnerKey === 0) {
        this.__ppLoopOwnerKey = ++PP_LOOP_OWNER_SEQ;
      }
      const rowCaptures = this.__ppRowCaptures;
      if (rowCaptures !== null) {
        // Named once the row's key is known; see createLoopRowCaptureScope.
        this.__ppRowCaptureProps[rowCaptures.length] = propName;
        rowCaptures.push(value);
        const ordinal = rowCaptures.length;
        const expected = this.__ppRowCaptureExpected;
        if (expected === null) {
          return `ppv_${this.__ppLoopOwnerKey}_${ROW_CAPTURE_MARK}${ordinal}`;
        }
        return (expected.ids[ordinal - 1] ??=
          `ppv_${this.__ppLoopOwnerKey}_${expected.name}${ordinal}`);
      }
      const id = `ppv_${this.__ppLoopOwnerKey}_${++this.__ppLoopValueSeq}`;
      PP_LOOP_VALUE_STORE.set(id, value);
      this.__ppLoopValueIds.add(id);
      return id;
    });
  }

  private consumeContext<T>(context: ContextToken<T>): T {
    return this.contextManager.consume(context);
  }

  private registerProvidedContext<T>(context: ContextToken<T>, value: T): void {
    this.contextManager.provide(context, value);
  }

  public requestContextRefresh(): void {
    this.contextManager.requestRefresh();
  }

  /**
   * A script moved the element, its component kept: it stands under the
   * component now around it and reads the providers now around it, and so
   * does every component below. One a tag wrote keeps the place its writer
   * handed it.
   */
  public settleMoved(): void {
    if (this.destroyed || stateOf(this.el).contextParent !== undefined) return;
    const parentEl = this.boundary.parentBoundaryElement();
    const above = parentEl ? (componentOf(parentEl) ?? null) : null;
    const place = providerAround(this.el, parentEl) ?? above?.contextNode ?? null;
    this.adoptedBy(above);
    if (this.contextNode.parent === place) return;
    this.contextNode.parent = place;
    if (this.contextNode.consumed !== null) this.requestContextRefresh();
    this.forEachDescendant((below) => {
      if (below.contextNode.consumed !== null) below.requestContextRefresh();
    });
  }

  /** Consumers of a context this component or a provider in it changed: all below it. */
  private refreshContextConsumers(consumers: Set<TreeNode>): void {
    if (consumers.size === 0) return;
    this.forEachDescendant((consumer) => {
      if (consumers.has(consumer)) consumer.requestContextRefresh();
    });
  }

  /**
   * What a component passes to `pp.imperativeHandle` is callable on its
   * element too (`document.querySelector("x-modal").open()`): each function
   * of the handle becomes an own property of the element until the handle
   * changes or the component goes. A name the element already has (one of
   * `HTMLElement`'s, or `props`) is refused and said once.
   */
  private exposeHandle(handle: unknown): (() => void) | undefined {
    if (handle === null || typeof handle !== "object") return undefined;
    const element = this.el as unknown as Record<string, unknown>;
    const exposed: string[] = [];
    for (const name of Object.keys(handle)) {
      const value = (handle as Record<string, unknown>)[name];
      if (typeof value !== "function") continue;
      if (name in element) {
        if (!this.refusedHandleNames.has(name)) {
          this.refusedHandleNames.add(name);
          console.error(
            `[PP-ERROR] Component ${whereIs(this.id)} cannot put "${name}" on its element: the element already has it. It stays on the ref: give the method another name to call it on the element.`,
            failureDetail(this.id),
          );
        }
        continue;
      }
      Object.defineProperty(element, name, {
        configurable: true,
        writable: false,
        enumerable: false,
        value: (...args: unknown[]) => (value as (...a: unknown[]) => unknown).apply(handle, args),
      });
      exposed.push(name);
    }
    if (exposed.length === 0) return undefined;
    return () => {
      for (const name of exposed) delete element[name];
    };
  }

  private readonly refusedHandleNames = new Set<string>();

  private makeHooksAPI(): ComponentHooksAPI {
    if (!this._cachedHooksAPI) {
      if (this.propsOnlyRuntime) {
        this._cachedHooksAPI = { props: this.props } as ComponentHooksAPI;
      } else {
        const hooksSystem = this.ensureHooksSystem();
        this._cachedHooksAPI = {
        state: <T>(init?: T | (() => T)) =>
          hooksSystem.useState(init as T),
        effect: (cb: any, deps?: any[]) => hooksSystem.useEffect(cb, deps),
        layoutEffect: (cb: any, deps?: any[]) =>
          hooksSystem.useLayoutEffect(cb, deps),
        ref: <T = any>(initialValue: T | null = null): RefObject<T> =>
          hooksSystem.useRef<T>(initialValue),
        memo: <T>(factory: () => T, deps?: any[]) =>
          hooksSystem.useMemo(factory, deps),
        context: <T>(context: ContextToken<T>) => this.consumeContext(context),
        pathname: () => usePathname(hooksSystem),
        searchParams: () => useSearchParams(hooksSystem),
        params: () => useParams(hooksSystem),
        id: () => hooksSystem.useId(),
        errorBoundary: () => hooksSystem.useErrorBoundary(),
        imperativeHandle: <T>(
          ref: RefObject<T> | ((instance: T | null) => void) | null | undefined,
          createHandle: () => T,
          deps?: any[],
        ) => {
          // One handle per run, for the ref and the element alike.
          let made: { handle: T } | undefined;
          const once = () => (made ??= { handle: createHandle() }).handle;
          hooksSystem.useImperativeHandle(ref, once, deps);
          hooksSystem.useLayoutEffect(
            () => this.exposeHandle(once()),
            deps === undefined ? undefined : [ref, ...deps],
          );
        },
          ...HOOK_ADVICE_API,
          props: this.props,
        };
      }
    } else {
      // Only update the mutable part
      this._cachedHooksAPI.props = this.props;
    }
    return this._cachedHooksAPI!;
  }

  private makeRuntimeAPI(hooks: ComponentHooksAPI): any {
    // A props-only script never reaches past `pp.props`, but the runtime is
    // also the scope's `pp`, which inline handlers use for `pp.rpc(...)` and
    // the rest of the public API; so it always carries that API.
    if (!this._cachedRuntimeAPI) {
      const globalPP: any = (globalThis as any).pp;
      this._rpcScope = new RpcScope();
      this._cachedRuntimeAPI =
        globalPP?.createComponentRuntime?.(hooks, this._rpcScope) ?? hooks;
      return this._cachedRuntimeAPI;
    }

    this._cachedRuntimeAPI.props = hooks.props;
    return this._cachedRuntimeAPI;
  }

  private render(syncRerenderCount = 0) {
    if (syncRerenderCount > Component.MAX_SYNC_RERENDERS) {
      console.error(
        `[PP-ERROR] Synchronous rerender limit exceeded for ${whereIs(this.id)}: its state is set while it renders, or by a layout effect on every run. Set state from a handler or an effect with dependencies, never in the script's body.`,
        failureDetail(this.id),
      );
      return;
    }

    this.initializeRenderPipeline();

    if (this.isRendering) return;
    this.isRendering = true;
    this.renderCount++;
    this.countRenderAgainstTheClock();
    const renderStart = this.startPerfTimer();

    if (Component.perfEnabled) {
      let entry = Component.perfStats.get(this.id);
      if (!entry) {
        entry = Component.createEmptyPerfEntry();
        Component.perfStats.set(this.id, entry);
      }
      entry.renderCount++;
    }

    // Children this render removes are torn down as one subtree, so their
    // passive cleanups run after every layout cleanup (see destroy()).
    HooksSystem.beginTeardown();
    // A binding that throws while this component renders goes to its error
    // boundary chain, like a throw in its script.
    const previousBindingSink = swapBindingErrorSink(
      (this._bindingErrorSink ??= Object.assign(
        (error: unknown) => this.deliverErrorToBoundary(error),
        { component: this.id },
      )),
    );
    try {
      // The manager is created on first context use; a component that never
      // provides or consumes context skips the per-render context bookkeeping
      // entirely.
      this._contextManager?.prepareRender();

      // A props-only script cannot reach any hook, so the whole hooks-system
      // render protocol (prepare/start/finish, state save, layout effects,
      // passive effects) degenerates to constants for it; the system itself is
      // built only for scripts that can observe the full runtime.
      const hooksSystem = this.propsOnlyRuntime
        ? this.hooksSystem
        : this.ensureHooksSystem();

      hooksSystem?.prepareRender();

      const hooks = this.makeHooksAPI();
      const runtime = this.makeRuntimeAPI(hooks);
      const scriptStart = this.startPerfTimer();
      hooksSystem?.startRenderPhase();

      let scriptResult: Record<string, any>;
      let shouldRerenderAfterRenderPhase = false;

      // The dispatcher closure is cached per instance and installed with a
      // swap pair instead of the closure-allocating wrapper; semantics are
      // identical, including nested renders, and the script call itself is
      // direct.
      const previousDispatcher = swapContextProvisionDispatcher(
        (this._provisionDispatcher ??= (context, value) =>
          this.registerProvidedContext(context, value)),
      );
      // A script that throws called only some of its hooks; that render is
      // not compared with the last one, so the boundary's report is the
      // only one.
      let scriptThrew = true;
      try {
        scriptResult = this.renderFunction(runtime) as Record<string, any>;
        scriptThrew = false;
      } finally {
        swapContextProvisionDispatcher(previousDispatcher);
        shouldRerenderAfterRenderPhase =
          hooksSystem?.finishRenderPhase(scriptThrew) ?? false;
      }

      this.endPerfTimer("script", scriptStart);

      if (shouldRerenderAfterRenderPhase) {
        this.isRendering = false;
        this.render(syncRerenderCount + 1);
        return;
      }


      // The render function returns a fresh object literal on every call, so
      // it can own the scope directly; copying it only doubled the per-render
      // allocation.
      this.latestScope = scriptResult;

      // A component's element holds the row for the children its tag passes;
      // the component's own markup does not read its user's loop.
      const rowScope = this.readRowScope();
      this.rowScope = rowScope;

      // Only the capture families this template can reach are installed; the
      // probes in computeCaptureNeeds are supersets of the compile transforms
      // that emit each helper, so a missing entry can never be referenced.
      const captureNeeds = this.captureNeeds;
      if ((captureNeeds & CAPTURE_WEB) !== 0) {
        this.latestScope.__pp_web = (this.webBindings ??= new WebComponentBindings(this.id)).begin();
        this.latestScope.__pp_props = webProps;
      }
      if ((captureNeeds & CAPTURE_CONTEXT) !== 0) {
        this.latestScope.__pp_context_token =
          this.createContextTokenCaptureFunction();
        this.latestScope.__pp_context_value =
          this.createContextValueCaptureFunction();
        this.latestScope.__pp_context_lookup =
          this.createContextLookupFunction();
      }
      if (this.usesLoops) {
        this.latestScope.__pp_loop_capture = this.createLoopCaptureFunction();
        this.latestScope.__pp_loop_read = readLoopValue;
      }

      // When the committed scope is exactly the shared render function's
      // return object (no capture/loop/boundary helpers were installed), its
      // key shape is a compile-time constant of the script, so structurally
      // identical instances read it off the blueprint instead of re-deriving
      // the descriptor per instance. The first eligible render publishes it.
      const blueprint = this.pipelineBlueprint;
      const scopeShapeShareable =
        rowScope === null &&
        captureNeeds === 0 &&
        !this.usesLoops &&
        blueprint !== null;

      let scopeKeys: string[];
      let scopeKeySig: string;
      const sharedShape = scopeShapeShareable ? blueprint.scopeShape : null;
      if (sharedShape !== null) {
        scopeKeys = sharedShape.sortedKeys;
        scopeKeySig = sharedShape.sortedKeySig;
      } else {
        const scopeDescriptor = getScopeDescriptor(this.latestScope);
        const rawKeys = scopeDescriptor.keys;
        const keySig = scopeDescriptor.keySig;

        if (keySig === this._lastRawScopeKeySig) {
          scopeKeys = this._lastSortedKeys;
          scopeKeySig = this._lastSortedScopeKeySig;
        } else {
          scopeKeys = rawKeys.length > 1 ? [...rawKeys].sort() : rawKeys.slice();
          scopeKeySig = scopeKeys.join("\0");
          this._lastRawScopeKeySig = keySig;
          this._lastSortedKeys = scopeKeys;
          this._lastSortedScopeKeySig = scopeKeySig;
        }

        if (scopeShapeShareable) {
          blueprint.scopeShape = {
            sortedKeys: scopeKeys,
            sortedKeySig: scopeKeySig,
          };
        }
      }

      const scopeValues = getScopeValues(this.latestScope, scopeKeys);


      // The body is written from the plan's values. One the renderer cannot
      // write is reported once and left empty.
      const templateStart = this.startPerfTimer();
      let committed = false;
      if (this.planCoversBody()) {
        // A later render writes into the live body here, before the passes
        // below look at focus: a caret in an editable region of this body
        // is kept across the write.
        const active = this.bodyCommitted ? document.activeElement : null;
        const caret =
          active !== null &&
          active.hasAttribute("contenteditable") &&
          active !== document.body &&
          this.el.contains(active)
            ? this.focusManager.save([])
            : null;
        committed = this.tryBodyPlanCommit(scopeKeys, scopeValues, scopeKeySig);
        if (caret !== null && committed) this.focusManager.restore(caret, []);
      }
      if (!committed) this.reportUnrendered();
      this.endPerfTimer("template", templateStart);

      // The first commit of this body, or of one mounted again.
      const firstCommit = !this.bodyCommitted;
      this.bodyCommitted = true;

      // A loop made, removed or moved rows: the nested pass mounts the
      // components in new rows and retires those of removed ones.
      const loopStructuralChange = this.nodeRowsChanged;
      this.nodeRowsChanged = false;
      const madeRows = this.madeRows;
      this.madeRows = null;

      const hasContextProviderBoundaries =
        this.bodyPlan?.provides === true ||
        (this.childPlans?.some((plan) => plan?.holdsProviders === true) ?? false);
      const holdsComponents =
        hasContextProviderBoundaries ||
        this.bodyPlan?.hasBoundary === true ||
        (this.childPlans?.some((plan) => plan.holdsComponents) ?? false);
      const hasRefBindings =
        this.plannedRefs !== null ||
        this.holdsNodeRefs() ||
        (this._refBindingManager?.hasActiveBindings() ?? false);
      const hasNestedRuntimeStructures = holdsComponents;
      const hasOwnedRuntimeContent = this.ownedChildren.size > 0;
      // Evaluated last and only when every cheaper condition already allows the
      // skip: the walk over the components below is wasted otherwise.
      const hasDynamicNestedBindings = () =>
        hasNestedRuntimeStructures &&
        this.getTraversalCache().childBoundaries.some((element) => {
          const rawBindings = stateOf(element).rawBindings;
          return !!rawBindings && Object.keys(rawBindings).length > 0;
        });
      const canSkipStableDomReconciliation =
        !firstCommit &&
        !loopStructuralChange &&
        // A row's variables changed under a tag whose children read them.
        !this.__ppRowScopeChanged &&
        !hasOwnedRuntimeContent &&
        !hasContextProviderBoundaries &&
        !hasDynamicNestedBindings();

      // State can drive effects or context without
      // changing what the body holds. When no row moved and no component
      // below reads this one's scope, the nested pass has nothing to do.
      //
      // Large layout providers make this distinction important. A sidebar-style
      // state update may own thousands of descendants while only a layout effect
      // updates one data attribute. Keep hook/effect/context semantics, but do
      // not traverse that stable subtree again.
      if (canSkipStableDomReconciliation) {
        this.webBindings?.commit(this.el);
        if (hasRefBindings) {
          const bindRefsStart = this.startPerfTimer();
          this.bindRefs(scopeKeys, scopeValues, scopeKeySig);
          this.endPerfTimer("bindRefs", bindRefsStart);
        }

        const impactedContextConsumers =
          this._contextManager?.commitRenderContexts() ?? null;

        const layoutEffectsStart = this.startPerfTimer();
        const shouldRerenderAfterLayoutEffects =
          hooksSystem?.runLayoutEffects() ?? false;
        this.endPerfTimer("layoutEffects", layoutEffectsStart);

        if (shouldRerenderAfterLayoutEffects) {
          this.isRendering = false;
          this.render(syncRerenderCount + 1);
          return;
        }

        // The markup is the same; what children written here read may not be.
        this.refreshHolders();

        this.schedulePassiveEffects();

        if (impactedContextConsumers?.size) {
          this.refreshContextConsumers(impactedContextConsumers);
        }
        return;
      }

      // The caret in a `contenteditable` here is kept across the nested pass
      // (and is, from then on, for this component).
      const active = document.activeElement;
      const focusSnapshot =
        this._focusManager !== null ||
        (active !== null &&
          active.hasAttribute("contenteditable") &&
          active !== document.body &&
          this.el.contains(active))
          ? this.focusManager.save([])
          : null;

      // This render's writes to the document are in; the nested passes below
      // ask which components have a children holder under them.
      Component.holderAncestors = null;

      if (this.hasEventAttributes(this.el)) {
        (this.pendingEventElements ??= new Set()).add(this.el as HTMLElement);
      }

      if ((this.pendingEventElements?.size ?? 0) > 0) {
        const pendingEventElements = this.pendingEventElements;
        this.pendingEventElements = null;
        const bindEventsStart = this.startPerfTimer();
        this.eventManager.bindEvents(pendingEventElements!);
        this.endPerfTimer("bindEvents", bindEventsStart);
      }
      const impactedContextConsumers =
        this._contextManager?.commitRenderContexts() ?? null;

      if (
        hasNestedRuntimeStructures ||
        this.hadNestedRuntimeStructures ||
        loopStructuralChange
      ) {
        const bootstrapStart = this.startPerfTimer();
        // Only rows came and went, in a body whose other components the pass
        // would leave as they are (as it does for a render that made none):
        // the components in the new rows mount, those of removed ones go,
        // and the rows that stayed are not walked again.
        const rowsOnly =
          madeRows !== null &&
          loopStructuralChange &&
          !firstCommit &&
          this.heldBody === null &&
          !this.__ppRowScopeChanged &&
          !hasOwnedRuntimeContent &&
          !hasContextProviderBoundaries &&
          !hasDynamicNestedBindings();
        if (!rowsOnly || !this.childComponents.mountRows(madeRows)) this.syncChildComponents();
        this.endPerfTimer("bootstrapNested", bootstrapStart);
        // Options the components below render exist only now.
        this.rewritePlannedSelects();
      } else {
        this.insertHeldBody();
      }
      this.webBindings?.commit(this.el);
      this.hadNestedRuntimeStructures = hasNestedRuntimeStructures;
      // After the components below have mounted: a ref on a tag is the root
      // its component renders.
      if (hasRefBindings) {
        const bindRefsStart = this.startPerfTimer();
        this.bindRefs(scopeKeys, scopeValues, scopeKeySig);
        this.endPerfTimer("bindRefs", bindRefsStart);
      }
      if (this.__ppRowScopeChanged) {
        this.__ppRowScopeChanged = false;
        this.refreshRowBlocks();
      }
      this.refreshHolders();

      if (focusSnapshot !== null) {
        const restoreFocusStart = this.startPerfTimer();
        this.focusManager.restore(focusSnapshot, []);
        this.endPerfTimer("restoreFocus", restoreFocusStart);
      }

      const layoutEffectsStart = this.startPerfTimer();
      const shouldRerenderAfterLayoutEffects =
        hooksSystem?.runLayoutEffects() ?? false;
      this.endPerfTimer("layoutEffects", layoutEffectsStart);

      if (shouldRerenderAfterLayoutEffects) {
        this.isRendering = false;
        this.render(syncRerenderCount + 1);
        return;
      }

      this.schedulePassiveEffects();

      if (impactedContextConsumers?.size) {
        this.refreshContextConsumers(impactedContextConsumers);
      }
    } catch (err) {
      if (!this.deliverErrorToBoundary(err)) {
        console.error(
          `[PP-ERROR] Render of ${whereIs(this.id)} failed: the error below was thrown by its script. Fix the code it names, or catch it with pp.errorBoundary in a component around it.`,
          err,
          failureDetail(this.id, err),
        );
      }
    } finally {
      // A render that failed after its body was made still shows it.
      if (this.heldBody !== null) this.insertHeldBody();
      swapBindingErrorSink(previousBindingSink);
      this.endPerfTimer("total", renderStart);
      this.isRendering = false;
      HooksSystem.endTeardown();
    }
  }

  /**
   * Offers `error` to this component's own boundary, then to each ancestor
   * boundary in turn. Returns false when nothing in the chain catches it, so
   * the caller still logs rather than swallowing the failure.
   */
  private deliverErrorToBoundary(error: unknown): boolean {
    // A component without a HooksSystem cannot own an error boundary hook, so
    // delivery proceeds straight to the ancestor chain. So does an error from
    // a boundary that is rendering its fallback: the fallback itself failed.
    const hooksSystem = this.hooksSystem;
    if (
      hooksSystem &&
      !hooksSystem.isRenderingBoundaryFallback() &&
      hooksSystem.captureError(error)
    ) {
      return true;
    }

    return deliverErrorToAncestors(this, error);
  }

  public captureComponentError(error: unknown): boolean {
    return this.hooksSystem?.captureError(error) ?? false;
  }

  private schedulePassiveEffects(): void {
    // Nothing was queued this render, so there is no work to schedule and no
    // stale scheduled run to supersede (any previously scheduled run still
    // drains its own queue).
    if (!this.hooksSystem?.hasPendingEffects()) return;

    const version = ++this.passiveEffectsVersion;

    // The components one commit rendered run their effects together: every
    // cleanup, then every effect, each in the order they rendered.
    Component.passiveBatch.push({ component: this, version });
    if (Component.passiveBatch.length === 1) queueMicrotask(Component.runPassiveBatch);
  }

  private static passiveBatch: Array<{ component: Component; version: number }> = [];

  private static runPassiveBatch(this: void): void {
    const batch = Component.passiveBatch;
    Component.passiveBatch = [];
    const ran: Array<{ component: Component; jobs: EffectJob[] }> = [];
    for (const { component, version } of batch) {
      if (component.passiveEffectsVersion !== version || component.destroyed) continue;
      const jobs = component.hooksSystem?.runEffectCleanups() ?? null;
      if (jobs !== null) ran.push({ component, jobs });
    }
    for (const { component, jobs } of ran) {
      if (component.destroyed) continue;
      const effectsStart = component.startPerfTimer();
      component.hooksSystem?.runEffectCallbacks(jobs);
      component.endPerfTimer("effects", effectsStart);
    }
  }

  private unrenderedReported = false;
  /** Why this component's body has no plan, when it has none. */
  private planRefusal: string | null = null;
  private failedChild?: ChildFailure;
  /** Says once that this component's body is one the renderer cannot write. */
  private reportUnrendered(): void {
    if (this.unrenderedReported) return;
    this.unrenderedReported = true;
    const failure = this.failedChild;
    const why = this.planRefusal ?? failure?.reason ?? (this.bodyPlan === null
      ? "a body with no render plan: check the bindings and loop roots"
      : "a render plan that could not be applied: check that scripts leave bound nodes in place");
    const parent = this.parent ? ` Parent ${whereIs(this.parent.id)}.` : "";
    const caller = this.parent?.parent ? ` Called from ${whereIs(this.parent.parent.id)}.` : "";
    const writer = failure && (ownerFrom(this, failure.owner)?.id ?? failure.owner);
    const context = writer ? ` Writer ${whereIs(writer)}.` : "";
    console.error(
      `[PP-ERROR] Component ${whereIs(this.id)} was not rendered: its markup holds ${why}.${parent}${caller}${context}`,
      failureDetail(writer ?? this.id, undefined, failure?.expression),
    );
    stringRenderObserver?.(this.el);
  }

  /** Whether the body plan holds every dynamic surface of this component's body. */
  private planCoversBody(): boolean {
    return (
      this.bodyPlan !== null &&
      !this.bodyPlanDisabled &&
      // The plan writes form controls, hands refs their elements and
      // captures what its providers say itself: a provider the plan did not
      // read leaves no plan. The context helpers stay in the scope for the
      // children its tags pass.
      // Another library's custom elements are handed their values by it.
      (this.captureNeeds & ~(CAPTURE_FORM | CAPTURE_REF | CAPTURE_CONTEXT | CAPTURE_WEB)) === 0 &&
      // A loop among children its tags pass is rendered by whoever holds them.
      (this.bodyPlan.loops !== null || !this.bodyHasLoop()) &&
      (this.ownedChildren.size === 0 || this.childrenPlanned())
    );
  }

  /** The body holds a loop of its own, read from its tree when the pipeline is set up. */
  private bodyLoops = false;
  private bodyHasLoop(): boolean {
    return this.bodyLoops;
  }

  /** Whether every run of children this component holds renders as nodes. */
  private childrenPlanned(): boolean {
    let plans = this.childPlans;
    if (plans === undefined) {
      plans = [];
      for (const { at, child } of this.placedChildren ?? []) {
        const misplaced = htmlAmongShapes(at.parentNode, child.nodes);
        const plan = misplaced ? null : childrenPlan(child);
        if (plan === null) {
          this.failedChild = misplaced
            ? { owner: child.ownerId, reason: "HTML children placed among the shapes of an <svg>: place them in a <foreignObject>, or in HTML outside the SVG" }
            : childFailure(child);
          plans = null;
          break;
        }
        plans.push(plan);
      }
      this.childPlans = plans;
    }
    return plans !== null;
  }

  private tryBodyPlanCommit(
    scopeKeys: string[],
    scopeValues: any[],
    scopeKeySig: string,
  ): boolean {
    const plan = this.bodyPlan;
    if (plan === null || this.bodyPlanDisabled) return false;

    let valuesFn = this.bodyPlanValuesFn;
    if (valuesFn === null) {
      const blueprint = this.pipelineBlueprint;
      const known = blueprint?.bodyValuesFns ?? plan.valuesFns;
      valuesFn = known.get(scopeKeySig) ?? null;
      if (valuesFn === null) {
        try {
          // Each binding alone: one that throws is reported, to the nearest
          // error boundary or the console, and renders nothing; the
          // others render.
          valuesFn = compileExpressionList(plan.exprs.map(guardedValue), scopeKeys);
        } catch {
          this.bodyPlanDisabled = true;
          return false;
        }
        known.set(scopeKeySig, valuesFn);
      }
      this.bodyPlanValuesFn = valuesFn;
    }

    let values: any[];
    try {
      values = valuesFn(...scopeValues) as any[];
    } catch {
      this.bodyPlanValues = null;
      return false;
    }

    // Each value is written as its slots' mode says (`valueModesOf`); a
    // value no mode takes keeps the string path for this render.
    for (let v = 0; v < plan.size; v++) {
      const value = values[v];
      const mode = plan.applyPlan.modes![v];
      if (mode === VALUE_CHILD) reportUnrendered(value, this.id, plan.exprs[v]);
      if (!planWrites(value, mode)) {
        this.failedChild = { owner: this.id, expression: plan.exprs[v],
          reason: `a binding {${plan.exprs[v]}} that returned a ${typeof value}: bind a string, number or boolean` };
        this.bodyPlanValues = null;
        return false;
      }
    }

    let isMount = !this.bodyCommitted;
    // Another script changed the body under the plan (a node it writes was
    // taken away, or one was put among those it reads by position): the body
    // is mounted again from its definition, as at first, and its state kept.
    if (!isMount && this.bodyLeftPlan(plan)) {
      if (!this.remountBody()) {
        this.bodyPlanValues = null;
        return false;
      }
      isMount = true;
    }
    if (plan.providers !== null && !this.holdPlannedProviders(plan, values)) {
      this.bodyPlanValues = null;
      return false;
    }
    if (isMount && this.liveOwnScriptEl !== null) {
      // A body never shows its own script, whatever the plan does below. Its
      // source was captured before neutralization.
      this.liveOwnScriptEl.remove();
      this.liveOwnScriptEl = null;
    }

    if (plan.loops !== null || this.ownedChildren.size > 0 || plan.refs !== null || plan.hasRuns) {
      if (this.commitLoopBody(plan, values, isMount)) return this.bodyPlanCommitted();
      // A body whose loops or children could not be written is not tried
      // again: from now on it is reported as unrendered.
      if (this.planTargets !== null) this.bodyPlanDisabled = true;
      this.nodeLoops?.forEach((loop) => loop.release());
      this.nodeRuns?.forEach((run) => run.release());
      this.rowRuns?.forEach((run) => run.release());
      this.planTargets = null;
      this.nodeLoops = null;
      this.nodeRuns = null;
      this.rowRuns = null;
      this.bodyPlanValues = null;
      return false;
    }

    // The walk that found the body as the plan left it found its root and
    // the element of each slot: they are not looked for again.
    const walked = isMount ? null : this.walkedRoot;
    this.walkedRoot = null;
    const root = walked ?? verifyPlanRoot(this.initialPlan ?? this.el, plan);
    if (root === null) {
      this.bodyPlanValues = null;
      return false;
    }

    const previous = this.bodyPlanValues;
    let changedSlots: number;
    if (previous === null || isMount) {
      changedSlots = plan.fullMask;
      if (plan.controlMask !== 0) {
        const { slots } = plan.applyPlan;
        takeControlBindings(slots, (index) => elementAt(root, slots[index].p));
      }
    } else {
      changedSlots = 0;
      const slotBits = plan.slotBitsByValue;
      for (let v = 0; v < plan.size; v++) {
        if (!Object.is(values[v], previous[v])) changedSlots |= slotBits[v];
      }
      // Nothing changed: the body is current, but for form controls, whose
      // values the user may have moved; those are written again.
      if (changedSlots === 0 && plan.controlMask === 0) return true;
      changedSlots |= plan.controlMask;
    }

    if (
      changedSlots !== 0 &&
      !applyRowValuePatch(root, plan.applyPlan, values, changedSlots, 0, walked === null ? undefined : this.plannedElements!)
    ) {
      this.bodyPlanValues = null;
      return false;
    }
    // The elements it wrote, which the next render expects to find where
    // its paths lead (`bodyLeftPlan`). Read before a mount moves them out of
    // the holder they were made in; they are the same elements after.
    if (isMount || previous === null || this.plannedElements === null) {
      const slots = plan.applyPlan.slots;
      const written: Array<Element | null> = new Array(slots.length);
      for (let index = 0; index < slots.length; index++) written[index] = elementAt(root, slots[index].p);
      this.plannedElements = written;
    }

    if (isMount && this.initialPlan) {
      this.takePlannedRefs(root, plan);
      // The body is the definition's own nodes: what its tags carry for the
      // runtime becomes private state here, as it does for a parsed render.
      if (plan.hasBoundary || plan.hasKeys) prepareNativeTree(this.initialPlan, this);
      this.heldBody = this.initialPlan;
      this.initialPlan = undefined;
    }

    // A mount hands the body's handlers to the event pass.
    if (isMount && plan.hasEvents) {
      this.collectEventElements(this.heldBody ?? this.el);
    }

    this.bodyPlanValues = values;
    return this.bodyPlanCommitted();
  }

  /**
   * Whether the body is no longer what the plan made it: a node it writes,
   * or the place a loop's rows stand, is gone from the component's element,
   * or, for a body the plan reads by position, its paths no longer lead to
   * what they did. A node another script only added beside held ones is
   * left where it is.
   */
  private bodyLeftPlan(plan: PreparedBodyPlan): boolean {
    this.walkedRoot = null;
    if (this.initialPlan !== undefined) return false;
    const targets = this.planTargets;
    if (targets !== null) {
      const inBody = (node: Node) => this.el.contains(node);
      if (targets.some((target) => !inBody(target))) return true;
      return this.nodeLoops?.some((loop) => !loop.standsIn(inBody)) ?? false;
    }
    if (plan.loops !== null || this.ownedChildren.size > 0 || plan.refs !== null || plan.hasRuns) return false;
    const root = verifyPlanRoot(this.el, plan);
    if (root === null) return true;
    // Every path the plan writes still leads to the element it wrote last.
    const written = this.bodyPlanValues === null ? null : this.plannedElements;
    const slots = plan.applyPlan.slots;
    const found: Array<Element | null> = written ?? new Array(slots.length);
    for (let index = 0; index < slots.length; index++) {
      const element = elementAt(root, slots[index].p);
      if (element === null || (written !== null && written[index] !== element)) return true;
      found[index] = element;
    }
    this.plannedElements = found;
    this.walkedRoot = root;
    return false;
  }

  /** The body's root, when `bodyLeftPlan` has just walked it and found every slot's element (`plannedElements`). */
  private walkedRoot: Element | null = null;

  /**
   * Makes the body again from the component's definition, as its element
   * did when it mounted, for the render in progress to commit as a mount.
   * The component, its state and its element stay; the nodes of the body
   * and the components in it are new.
   */
  /** The elements the simple path wrote in its last render, by slot. */
  private plannedElements: Array<Element | null> | null = null;

  private remountBody(): boolean {
    this.nodeLoops?.forEach((loop) => loop.release());
    this.nodeRuns?.forEach((run) => run.release());
    this.rowRuns?.forEach((run) => run.release());
    this.planTargets = null;
    this.nodeLoops = null;
    this.nodeRuns = null;
    this.rowRuns = null;
    this.bodyPlanValues = null;
    this.plannedProviders = null;

    const root = freshNativePlan(this.id);
    const placed = fillBoundary(
      root,
      this.el,
      stateOf(this.el).baseId ?? this.id,
      this.parent,
    );
    if (placed.length !== (this.placedChildren?.length ?? 0)) return false;
    if (placed.length > 0) {
      const held = new Map<string, OwnedChild>();
      for (let index = 0; index < placed.length; index++) {
        const mark = `__PP_OWNED_${this.id}_${index}__`;
        setPlace(placed[index].at, mark);
        held.set(mark, placed[index].child);
      }
      this.ownedChildren = held;
      this.placedChildren = placed;
      this.childPlans = undefined;
    }
    // The file's script ran once, when the component mounted.
    for (const script of this.findOwnScripts(root, Number.POSITIVE_INFINITY)) script.remove();
    if (holdsParkedUrl(root)) clearParkedUrlAttributes(root, isBoundaryElement);
    this.initialPlan = root;
    // The passes after the render look at the whole body again: its
    // components are new, and so are the nodes its handlers are on.
    this.nodeRowsChanged = true;
    this.madeRows = null;
    this.invalidateTraversalCache();
    return true;
  }

  /**
   * The body's providers, holding what they capture in this render. At
   * mount each one written in the definition's nodes is taken apart into its
   * children, which hold it as they do after a parsed render; the records
   * are kept, so a provider keeps its place in the component tree.
   */
  private holdPlannedProviders(plan: PreparedBodyPlan, values: any[]): boolean {
    const planned = plan.providers!;
    if (this.plannedProviders === null) {
      const body = this.initialPlan;
      if (body === undefined) return false;
      this.plannedProviders = takeWrittenProviders([body], planned, values);
      return this.plannedProviders !== null;
    }
    writeProviders(this.plannedProviders, planned, values);
    return true;
  }

  /** The elements the plan's refs are written on in `root`, or null when one is missing. */
  private plannedRefTargets(root: Element, plan: PreparedBodyPlan): Array<{ el: Element; names: string[]; tag: boolean }> | null {
    const found: Array<{ el: Element; names: string[]; tag: boolean }> = [];
    for (const ref of plan.refs ?? []) {
      // Any element is a ref's: an SVG or MathML one as much as an HTML one.
      const el = elementAt(root, ref.p);
      if (!(el instanceof Element)) return null;
      found.push({ el, names: ref.names, tag: ref.tag === 1 });
    }
    return found;
  }

  /** Holds the refs' elements, and takes the attribute that named them off. */
  private holdPlannedRefs(found: Array<{ el: Element; names: string[]; tag: boolean }> | null): void {
    if (found === null || found.length === 0) return;
    for (const ref of found) ref.el.removeAttribute("pp-ref");
    this.plannedRefs = found;
  }

  private takePlannedRefs(root: Element, plan: PreparedBodyPlan): void {
    if (plan.refs !== null) this.holdPlannedRefs(this.plannedRefTargets(root, plan));
  }

  /** After a planned render: other libraries' elements it wrote are upgraded. */
  private bodyPlanCommitted(): true {
    flushUpgradedWebElements();
    return true;
  }

  /**
   * The children a `<slot>` inside a loop row places, made for one row: a
   * copy of them, rendered in their writer's scope as the body's own are.
   * `mark` is the comment standing where the `<slot>` stood.
   */
  private rowChildren(mark: string, parent: Node): RowChildren | null {
    const prefix = `__PP_OWNED_${this.id}_`;
    if (!mark.startsWith(prefix)) return null;
    const index = Number.parseInt(mark.slice(prefix.length), 10);
    const child = this.placedChildren?.[index]?.child;
    const plan = this.childPlans?.[index];
    if (child === undefined || plan == null) return null;
    const writer = ownerFrom(this, child.ownerId);
    const scope = ownerScope(this, child.ownerId);
    if (writer === null || scope === undefined) return null;
    const run = new NodeRun(child, plan, writer);
    const nodes = run.build(scope, this, parent);
    if (nodes === null) return null;
    const runs = (this.rowRuns ??= new Set());
    runs.add(run);
    const writers = run.writers();
    if (writers.some((one) => !(this.heldFor?.has(one) ?? false))) {
      this.trackOwnersRead(new Set([...(this.heldFor ?? []), ...writers]));
    }
    const component = this;
    return {
      nodes,
      hasEvents: run.hasEvents(),
      collectRefs(out: NodeRef[]): void {
        run.collectRefs(out);
      },
      render(host: LoopHost, first: boolean): boolean {
        if (first) return run.renderLoops(host);
        const now = ownerScope(component, child.ownerId);
        return now !== undefined && run.update(now, host);
      },
      get structural() {
        return run.structural;
      },
      get rowsChanged() {
        return run.rowsChanged;
      },
      release() {
        run.release();
        runs.delete(run);
      },
    };
  }

  /**
   * Commits a body that has loops or places children, all of it as nodes. At
   * mount the body is the definition's own nodes: each slot's element is
   * found there once, each `<template pp-for>` gives its place to its rows,
   * and each comment standing where a `<slot>` places children gives its
   * place to them.
   */
  private commitLoopBody(plan: PreparedBodyPlan, values: any[], isMount: boolean): boolean {
    if (!this.planCoversBody()) return false;
    const slots = plan.applyPlan.slots;
    let targets = this.planTargets;
    let loops = this.nodeLoops;
    let runs = this.nodeRuns;
    let placing: DocumentFragment[] | null = null;
    const placingAt: Comment[] = [];
    let refTargets: Array<{ el: Element; names: string[]; tag: boolean }> | null = null;
    let mounting = false;

    if (targets === null || loops === null) {
      const body = this.initialPlan;
      if (!isMount || body === undefined) return false;
      const root = verifyPlanRoot(body, plan);
      if (root === null) return false;

      targets = [];
      for (const slot of slots) {
        const element = elementAt(root, slot.p);
        if (element === null) return false;
        if (slot.kind !== "run") {
          targets.push(element);
          continue;
        }
        const run = heldRun(element, slot);
        if (run === null) return false;
        targets.push(run);
      }
      refTargets = this.plannedRefTargets(root, plan);
      if (refTargets === null) return false;
      const templates: Element[] = [];
      for (const loop of plan.loops ?? []) {
        const template = elementAt(root, loop.path);
        if (!isLoopTemplate(template) || loopRows(template).firstElementChild === null) return false;
        templates.push(template);
      }

      // The children, made apart from the page: one that cannot be written
      // as nodes leaves the body unwritten. A
      // `<slot>` inside a loop row places them in each row, which makes its
      // own copy (`placedChildren` on the loops' host).
      const placed = this.placedChildren ?? [];
      const made: NodeRun[] = [];
      placing = [];
      for (let index = 0; index < placed.length; index++) {
        const { at, child } = placed[index];
        if (!body.contains(at)) continue;
        const writer = ownerFrom(this, child.ownerId);
        const scope = ownerScope(this, child.ownerId);
        if (writer === null || scope === undefined || at.parentNode === null) return false;
        const run = new NodeRun(child, this.childPlans![index], writer);
        // Children placed at the top of a provider stand in it.
        run.provider = providerOf(at);
        const nodes = run.build(scope, this, at.parentNode === body ? this.bodyParent : at.parentNode);
        if (nodes === null) {
          this.failedChild = run.failure ?? childFailure(child);
          return false;
        }
        if (run.provider !== null) holdProviderAtTop(Array.from(nodes.childNodes), run.provider);
        made.push(run);
        placing.push(nodes);
        placingAt.push(at);
      }
      runs = made;

      loops = templates.map((template, index) => {
        const loop = plan.loops![index];
        // Rows stand before what is written after the loop. Only another
        // loop there, or the place of children, gives no node that stays, so
        // an empty text node does.
        let anchor: Node | null = template.nextSibling;
        if (isLoopTemplate(anchor) || anchor instanceof Comment) {
          anchor = template.ownerDocument.createTextNode("");
          template.after(anchor);
        }
        // The body's own nodes move into the component's element below.
        const parent = template.parentNode === body ? this.bodyParent : template.parentNode!;
        const rows = new NodeLoop(loop, parent, anchor, rowPrototype(flatRows(template), loop)!, providerOf(template));
        template.remove();
        return rows;
      });
      mounting = true;
    }

    const previous = mounting || isMount ? null : this.bodyPlanValues;
    if (mounting && plan.controlMask !== 0) takeControlBindings(slots, (index) => targets[index]);
    const bits = plan.slotBitsByValue;
    let changed = previous === null ? plan.fullMask : plan.controlMask;
    if (previous !== null) {
      for (let v = 0; v < plan.size; v++) {
        if (!Object.is(values[v], previous[v])) changed |= bits[v];
      }
    }
    for (let index = 0; changed !== 0 && index < slots.length; index++) {
      if ((changed & slotBit(index)) === 0) continue;
      const target = targets[index];
      if (!mounting && !this.el.contains(target)) return false;
      const slot = slots[index];
      if (slot.kind === "run") writeTextRun(target as Text, slot.parts, values);
      else if (!applyRowValuePatch(target as Element, plan.slotPlans![index], values, 1)) return false;
    }

    if (mounting) {
      const body = this.initialPlan!;
      this.holdPlannedRefs(refTargets);
      if (plan.hasBoundary || plan.hasKeys) prepareNativeTree(body, this);
      for (let index = 0; index < placingAt.length; index++) placingAt[index].replaceWith(placing![index]);
      this.heldBody = body;
      this.initialPlan = undefined;
      if (plan.hasEvents || runs!.some((run) => run.hasEvents())) this.collectEventElements(body);
      this.planTargets = targets;
      this.nodeLoops = loops;
      this.nodeRuns = runs;
      if (runs!.length > 0) this.trackOwnersRead(new Set(runs!.flatMap((run) => run.writers())));
    }

    const host = (this.nodeLoopHost ??= {
      id: this.id,
      node: this,
      scope: this.latestScope,
      duplicateKey: (key: string) => {
        console.warn(
          `[PP-WARN] Duplicate key values detected: ${key} in ${whereIs(this.id)}. A row's key must be unique among its rows: key it by an id the item has.`,
          failureDetail(this.id),
        );
      },
      handlerElements: (row: Element) => {
        const found = new Set<HTMLElement>();
        this.traversalManager.collectEventElements(row, found);
        const pending = (this.pendingEventElements ??= new Set());
        found.forEach((element) => pending.add(element));
        return found;
      },
      refreshTag: (tag: Element) => {
        const child = componentOf(tag);
        if (child === undefined || child.el !== tag) return false;
        child.refreshPropsFromParent();
        return true;
      },
      placedChildren: (mark: string, parent: Node) => this.rowChildren(mark, parent),
      madeRow: (nodes: readonly Node[]) => this.madeRows?.push(nodes as Node[]),
    });
    (host as { scope: Record<string, any> }).scope = this.latestScope;

    // Rows are told of only while the body is live: a mount's pass walks all of it.
    this.madeRows = mounting ? null : [];
    let structural = false;
    for (const loop of loops) {
      if (!loop.render(host)) return false;
      structural ||= loop.structural;
      if (loop.rowsChanged) this.__ppRowScopeChanged = true;
    }
    for (const run of runs ?? []) {
      if (mounting) {
        if (!run.renderLoops(host)) return false;
      } else {
        const scope = ownerScope(this, run.child.ownerId);
        if (scope === undefined || !run.update(scope, host)) {
          this.failedChild = run.failure;
          return false;
        }
      }
      structural ||= run.structural;
      // Rows among children another component wrote: the full pass follows them.
      if (run.structural) this.madeRows = null;
      if (run.rowsChanged) this.__ppRowScopeChanged = true;
    }
    if (structural) {
      // Rows came or went: the passes after the render look at the body
      // again, to mount the components in new rows and bind their handlers.
      this.nodeRowsChanged = true;
      this.invalidateTraversalCache();
    }
    this.bodyPlanValues = values;
    // A select's options a loop or the children write exist only now.
    this.rewritePlannedSelects();
    return true;
  }

  /**
   * Writes the value of each select the plan controls again, now that its
   * options are there: the rows of a loop, the children placed in it and
   * the components among them render after the slots are written.
   */
  private rewritePlannedSelects(): void {
    const plan = this.bodyPlan;
    const values = this.bodyPlanValues;
    if (plan === null || this.bodyPlanDisabled || values === null || plan.controlMask === 0) return;
    const root = this.planTargets === null ? verifyPlanRoot(this.el, plan) : null;
    const slots = plan.applyPlan.slots;
    for (let index = 0; index < slots.length; index++) {
      const slot = slots[index];
      if (slot.kind !== "control") continue;
      const target = this.planTargets?.[index] ?? (root === null ? null : elementAt(root, slot.p));
      if (target instanceof HTMLSelectElement) writeFormControl(target, slot.name, values[slot.v]);
    }
  }

  /**
   * How many components may stand inside one another. A browser lays out a
   * tree by recursion, and Chrome's tab dies without a word on some 250
   * custom elements that each hold a block element.
   */
  private static readonly MAX_NESTED_COMPONENTS = 200;
  private saidTooDeep = false;

  /** Whether `element`, written in this body, is one level too many; says so once. */
  private nestsTooDeep(element: HTMLElement): boolean {
    let level = 1;
    for (let above: Component | null = this; above !== null; above = above.parent) {
      // A `<slot>` that hands its children values is no component of the author's.
      if (above.el.localName !== "slot") level++;
    }
    if (level <= Component.MAX_NESTED_COMPONENTS) return false;
    if (!this.saidTooDeep) {
      this.saidTooDeep = true;
      console.error(
        `[PP-ERROR] Component <${element.localName}> was not mounted in ${whereIs(this.id)}: at most ${Component.MAX_NESTED_COMPONENTS} components stand inside one another, and it would be one more. ` +
          "A component that writes its own tag needs a condition that ends it. Draw a deeper tree as one list of indented rows.",
        failureDetail(this.id),
      );
    }
    return true;
  }

  /**
   * Hands `element` its scope, from the render walking this body. It mounts
   * once the body is in the page; one already connected (a row a loop added
   * to the live body) mounts now.
   */
  private handScope(element: HTMLElement, bundle?: ScopeBundle): void {
    if (this.nestsTooDeep(element)) return;
    stateOf(element).handed = { bundle, parent: this };
    if (element.isConnected) mountElement(element);
    else (this.handedWhileHeld ??= []).push(element);
  }

  /**
   * Puts the body a mount made in the page, then mounts each component in
   * it, which was handed its scope, in the order the page holds them. They
   * mount from here and not from their own `connectedCallback`: the browser
   * runs only some forty callbacks inside one another, and each level of a
   * tree would take one.
   */
  private insertHeldBody(): void {
    const body = this.heldBody;
    if (body === null) return;
    this.heldBody = null;
    this.invalidateTraversalCache();
    const handed = this.handedWhileHeld ?? [];
    this.handedWhileHeld = null;
    for (const element of handed) stateOf(element).handed!.awaited = true;
    this.el.replaceChildren(...Array.from(body.childNodes));
    // Another library's elements in it are upgraded now: they take the
    // values this render wrote for them.
    flushUpgradedWebElements();
    for (const element of handed) {
      const scope = stateOf(element).handed;
      if (scope === undefined) continue;
      // One not in the page mounts when the browser connects it.
      scope.awaited = false;
      if (element.isConnected) mountHanded(element);
    }
  }

  private collectEventElements(el: Element): void {
    this.traversalManager.collectEventElements(
      el,
      (this.pendingEventElements ??= new Set()),
    );
  }

  private hasEventAttributes(el: Element): boolean {
    return hasNativeEventAttributes(el);
  }

  private invalidateTraversalCache(): void {
    // Invalidating caches that were never built is a no-op; use the backing
    // fields so a first render does not allocate managers just to clear them.
    this._traversalManager?.invalidate();
    this._eventManager?.invalidateElementCountCache();
  }

  private getTraversalCache(): TraversalCache {
    return this.traversalManager.getCache();
  }

  private resolveForwardedComponentRefTarget(
    boundary: Element,
  ): Element {
    // A component's element stands for the root it renders.
    const standsForRoot = (el: Element) => el.localName.startsWith(COMPONENT_TAG_PREFIX);
    if (boundary instanceof HTMLElement && isNativeBoundary(boundary) && standsForRoot(boundary)) {
      let target: Element = boundary;
      while (standsForRoot(target) && target.firstElementChild !== null) {
        target = target.firstElementChild;
      }
      return target;
    }
    return boundary;
  }

  private bindRefs(
    scopeKeys: string[],
    scopeValues: any[],
    scopeKeySig: string,
  ): void {
    const nextBindings = new Map<string, RefBinding>();
    // A planned ref's element stays the plan's while it is in the page.
    let planned = this.plannedRefs;
    if (planned !== null) {
      planned = planned.filter((ref) => ref.el.isConnected || this.el.contains(ref.el));
      this.plannedRefs = planned.length > 0 ? planned : null;
    }

    if (planned !== null) this.bindPlannedRefs(planned, nextBindings, scopeKeys, scopeValues, scopeKeySig);
    if (this.holdsNodeRefs()) this.bindNodeRefs(nextBindings);
    this.refBindingManager.commit(nextBindings);
  }

  private nodeRefsHeld: boolean | null = null;
  /** Whether a row of the body's loops, or children it places, hold a ref the plan reads. */
  private holdsNodeRefs(): boolean {
    if (this.nodeLoops === null && this.nodeRuns === null) return false;
    return (this.nodeRefsHeld ??=
      loopsHoldRefs(this.bodyPlan?.loops ?? []) || (this.childPlans?.some((plan) => plan != null && childrenHoldRefs(plan)) ?? false));
  }

  /**
   * The refs written in the body's rows and in the children it places, each
   * handed its element: what they name was read where they are written, in
   * a row's scope or their writer's.
   */
  private bindNodeRefs(nextBindings: Map<string, RefBinding>): void {
    const refs: NodeRef[] = [];
    this.nodeLoops?.forEach((loop) => loop.collectRefs(refs));
    this.nodeRuns?.forEach((run) => run.collectRefs(refs));
    for (const ref of refs) {
      const bindingId = this.refBindingManager.ensureBindingId(ref.el, "plain");
      const element = ref.tag ? this.resolveForwardedComponentRefTarget(ref.el) : ref.el;
      for (let n = 0; n < ref.names.length; n++) {
        const name = ref.names[n];
        const value = ref.values[n];
        if (isRefValue(value)) {
          nextBindings.set(n === 0 ? bindingId : `${bindingId}_${n}`, { element, value });
        } else if (!(name.split(".")[0].trim() in ref.scope)) {
          console.error(
            `[PP-ERROR] Could not resolve pp-ref="${ref.names.length === 1 && !ref.tag ? name : `{${name}}`}" in ${whereIs(ref.owner)}: declare it in the file's <script>, const ${name.split(".")[0].trim()} = pp.ref(null).`,
            failureDetail(ref.owner, undefined, name),
          );
        }
      }
    }
  }

  /**
   * The plan's refs, each handed the element it is written on: a variable
   * (`box`), a path (`refs.field`) or code (`{(el) => …}`), read in this
   * component's scope as a `pp-ref` written in markup is.
   */
  private bindPlannedRefs(
    planned: Array<{ el: Element; names: string[]; tag: boolean }>,
    nextBindings: Map<string, RefBinding>,
    scopeKeys: string[],
    scopeValues: any[],
    scopeKeySig: string,
  ): void {
    for (const ref of planned) {
      const bindingId = this.refBindingManager.ensureBindingId(ref.el, "plain");
      const element = ref.tag ? this.resolveForwardedComponentRefTarget(ref.el) : ref.el;
      for (let n = 0; n < ref.names.length; n++) {
        const name = ref.names[n];
        const value = this.resolvePlainRefValue(name, scopeKeys, scopeValues, scopeKeySig);
        if (isRefValue(value)) {
          nextBindings.set(n === 0 ? bindingId : `${bindingId}_${n}`, { element, value });
        } else if (!Object.prototype.hasOwnProperty.call(this.latestScope, name)) {
          console.error(
            `[PP-ERROR] Could not resolve pp-ref="${ref.names.length === 1 && !ref.tag ? name : `{${name}}`}" in ${whereIs(this.id)}: declare it in the file's <script>, const ${name.split(".")[0].trim()} = pp.ref(null).`,
            failureDetail(this.id, undefined, name),
          );
        }
      }
    }
  }

  private syncChildComponents() {
    // A body made by this render is walked where it is held, each component
    // in it handed its scope, and then put in the page.
    if (this.heldBody !== null) {
      this.childComponents.sync(this.heldBody, () => this.insertHeldBody());
      return;
    }
    this.childComponents.sync();
  }

  forceUpdate(): void {
    this.bodyCommitted = false;
    this.render();
  }

  private destroyNestedComponents(): void {
    this.forEachDescendant((descendant) => {
      if (!descendant.destroyed) descendant.destroy();
    });
  }

  destroy(): void {
    // One teardown for the whole subtree: every layout cleanup in it runs
    // before any passive cleanup (see HooksSystem.beginTeardown).
    HooksSystem.beginTeardown();
    try {
      this.destroySubtree();
    } finally {
      HooksSystem.endTeardown();
    }
  }

  private destroySubtree(): void {
    this.destroyed = true;
    releaseBoundary(this.el);
    releasePropsAccessor(this.el);
    forgetNodeOf(this.el, this);
    const destroyStart = this.startPerfTimer();
    this.destroyNestedComponents();
    // Backing fields, not getters: tearing down a component that never built a
    // manager must not allocate one just to clear it.

    this.hooksSystem?.dispose();
    Component.childrenHolders.delete(this);
    Component.holderAncestors = null;
    if (this.heldFor !== null) {
      for (const owner of this.heldFor) Component.holdersOf.get(owner)?.delete(this);
      this.heldFor = null;
    }
    Component.holdersOf.delete(this);
    // A response or stream chunk arriving after this point has no component
    // to land in.
    this._rpcScope?.dispose();
    this._refBindingManager?.clearAll();
    this.clearLoopValues();

    const impactedConsumers = this._contextManager
      ? this._contextManager.destroy()
      : forgetContext(this.contextNode);
    this._eventManager?.clearCache();
    forgetName(this);
    // A consumer of what it provided that is still mounted is somewhere
    // under the outermost component above it.
    let top: Component | null = this.parent;
    while (top?.parent) top = top.parent;
    this.adoptedBy(null);

    // While profiling, keep the entry so teardown cost and the phases of
    // short-lived components (churned children) remain attributable.
    if (Component.perfEnabled) {
      this.endPerfTimer("destroy", destroyStart);
    } else {
      Component.perfStats.delete(this.id);
    }

    if (impactedConsumers?.size) top?.refreshContextConsumers(impactedConsumers);
  }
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
export function boundaryRowShell(html: string, live: Element): string | null {
  const length = html.length;
  let i = 0;
  while (i < length && html.charCodeAt(i) <= 32) i++;
  if (html.charCodeAt(i) !== 60 /* < */) return null;
  const start = i++;

  const nameStart = i;
  while (i < length) {
    const c = html.charCodeAt(i);
    if (c <= 32 || c === 47 /* / */ || c === 62 /* > */) break;
    i++;
  }
  const tag = html.slice(nameStart, i);
  if (!/^[a-zA-Z][a-zA-Z0-9-]*$/.test(tag)) return null;
  if (tag.toUpperCase() !== live.tagName) return null;

  let boundaryId: string | null = null;
  for (;;) {
    while (i < length && html.charCodeAt(i) <= 32) i++;
    if (i >= length) return null;
    let c = html.charCodeAt(i);
    if (c === 62 /* > */) break;
    // A self-closing root has no body to cut and is not a mounted component.
    if (c === 47 /* / */) return null;

    const attrStart = i;
    while (i < length) {
      c = html.charCodeAt(i);
      if (c <= 32 || c === 61 /* = */ || c === 62 || c === 47) break;
      i++;
    }
    if (i === attrStart) return null;
    const name = html.slice(attrStart, i);
    while (i < length && html.charCodeAt(i) <= 32) i++;
    if (html.charCodeAt(i) !== 61 /* = */) continue;
    i++;
    while (i < length && html.charCodeAt(i) <= 32) i++;

    c = html.charCodeAt(i);
    let value: string;
    if (c === 34 /* " */ || c === 39 /* ' */) {
      const close = html.indexOf(c === 34 ? '"' : "'", i + 1);
      if (close === -1) return null;
      value = html.slice(i + 1, close);
      i = close + 1;
    } else {
      const valueStart = i;
      while (i < length) {
        c = html.charCodeAt(i);
        if (c <= 32 || c === 62) break;
        i++;
      }
      value = html.slice(valueStart, i);
    }
    if (name === TAG_RECORD) boundaryId = siteOfMark(value);
  }

  // A different component at this key is replaced, body and all.
  const state = stateOf(live);
  if (
    boundaryId === null ||
    boundaryId !== (state.baseId ?? boundaryIdOf(live))
  ) {
    return null;
  }

  return html.slice(start, i + 1) + "</" + tag + ">";
}

/**
 * Walk the ancestor chain offering `error` to each boundary owner.
 */
function deliverErrorToAncestors(from: Component, error: unknown): boolean {
  for (let ancestor = from.parent; ancestor !== null; ancestor = ancestor.parent) {
    if (ancestor.captureComponentError(error)) return true;
  }
  return false;
}


/**
 * The element the plan's slot paths start at, or null when the live body is
 * not the one the plan was made from: the single body root, or `el` itself
 * for a body of several top-level elements.
 */
function verifyPlanRoot(
  el: Element,
  plan: PreparedBodyPlan,
): Element | null {
  const tags = plan.bodyRoots;
  if (tags === null) {
    const root = el.firstElementChild;
    return root !== null && isTagged(root, plan.rootTag) && root.nextElementSibling === null ? root : null;
  }

  let child = el.firstElementChild;
  for (let i = 0; i < tags.length; i++) {
    if (child === null || !isTagged(child, tags[i])) return null;
    child = child.nextElementSibling;
  }
  return child === null ? el : null;
}

/** Whether `element` is a `<tag>`, in any case; an HTML element's `localName` is the tag as a plan holds it. */
function isTagged(element: Element, tag: string): boolean {
  return element.localName === tag || element.tagName === tag || element.tagName.toLowerCase() === tag.toLowerCase();
}

/** The component `el` is, if it has mounted. */
export function componentOf(el: Element): Component | undefined {
  return nodeOf(el) as Component | undefined;
}

/** `el` is no longer the component it was: it left the page. */
export function forgetComponent(el: Element): void {
  forgetNodeOf(el);
}

/**
 * Mounts `el` as the browser's own callback would: what the mount throws is
 * reported, and the components after it still mount.
 */
function mountHanded(el: HTMLElement): void {
  try {
    mountElement(el);
  } catch (error) {
    reportError(error);
  }
}

/**
 * Mounts the component `el` is. A nested element mounts from the scope its
 * parent's render handed it (`stateOf(el).handed`), once the body holding it
 * is in the page; one handed its scope while already connected (a row a loop
 * adds to a live body) mounts then. A standalone element mounts with no
 * parent scope, in its own `connectedCallback`.
 */
export function mountElement(el: HTMLElement): Component | undefined {
  if (deferProjection(el, () => mountNow(el))) return;
  return mountNow(el);
}

function mountNow(el: HTMLElement): Component {
  const state = stateOf(el);
  const handed = state.handed;
  delete state.handed;
  let component: Component;
  try {
    component = new Component(el, handed?.bundle, handed?.parent as Component | undefined);
  } finally {
    delete state.contextParent;
  }
  // A root the HTML parser placed (`<tr>`, `<option>`, an SVG `<g>`) is no
  // component class: it gets the class's `props` accessor as its own, for
  // as long as the component lives (`releasePropsAccessor`).
  if (!("props" in el)) {
    Object.defineProperty(el, "props", {
      configurable: true,
      enumerable: false,
      get: () => component.givenProps,
      set: (record: unknown) => {
        handProps(el, record);
        if (el.isConnected) component.refreshPropsFromParent();
      },
    });
    propsAccessors.add(el);
  }
  return component;
}

/**
 * The place in the context tree a provider of the component around `el`
 * gives it, for an element that mounts itself and so is handed no place by
 * a render's walk: a route's page or nested layout, which the layout around
 * it places at its `<slot>`, or an element a script made. The nearest
 * provider whose region holds `el`, below `boundary`; `null` for none.
 */
function providerAround(el: Element, boundary: Element | null): ContextNode | null {
  for (let at: Element | null = el; at !== null && at !== boundary; at = at.parentElement) {
    for (let record = providerOf(at); record !== null; record = record.parent) {
      if (record.node !== undefined) return record.node;
    }
  }
  return null;
}

/**
 * Whether `nodes` hold an HTML element that `parent` would hold as a shape:
 * `parent` is SVG's and no `<foreignObject>`, which is where HTML stands in
 * an `<svg>`. Text and SVG's own elements stand there as they are.
 */
function htmlAmongShapes(parent: Node | null, nodes: ParentNode): boolean {
  if (!(parent instanceof SVGElement) || parent.localName === "foreignObject") return false;
  for (let child = nodes.firstElementChild; child !== null; child = child.nextElementSibling) {
    if (child.namespaceURI !== parent.namespaceURI) return true;
  }
  return false;
}

/** The elements given a `props` accessor by `mountElement`. */
const propsAccessors = new WeakSet<Element>();
function releasePropsAccessor(el: Element): void {
  if (!propsAccessors.delete(el)) return;
  delete (el as { props?: unknown }).props;
}

/** Resolves the brace references in `element`'s own attributes; see the constructor. */
function resolveRootBraceReferences(element: Element): void {
  for (const name of element.getAttributeNames()) {
    const value = element.getAttribute(name)!;
    if (!value.includes("{") && containsEscapedBraceEntity(value)) {
      setTrustedAttribute(element, name, decodeBraceEntities(value));
    }
  }
}
