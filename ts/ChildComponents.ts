import {
  propsOwnerOf,
  type Writer,
  boundaryIdOf,
  bindingNames,
  bindingValue,
  setBinding,
  isBoundaryElement,
  setBoundaryIdOf,
  providerOf,
  type ProviderRecord,
  stateOf
} from "./ComponentBoundary.js";
import { CONTEXT_TOKEN_CAPTURE_PREFIX, CONTEXT_VALUE_CAPTURE_PREFIX } from "./constants.js";
import { nodeOf, ownerScope, type TreeNode } from "./ComponentTree.js";
import { setTrustedAttribute } from "./TrustedTypes.js";
import { ContextNode, type ContextManager } from "./ContextManager.js";
import {
  containsEscapedBraceEntity,
  createScopeBundle,
  decodeBraceEntities,
  isNativeEventAttributeName,
  type ScopeBundle,
} from "./utils.js";

export type ChildComponentsOptions = {
  componentId: string;
  getRoot: () => HTMLElement | SVGElement;
  getLatestScope: () => Record<string, any>;
  /**
   * What a provider's capture id stands for. The id names the component
   * that made it, which is the one rendering the provider unless the
   * provider is written in children another component passed here.
   */
  readContextCapture: (prefix: string, captureId: string) => any;
  getContextManager: () => ContextManager;
  isEffectManagedSurfaceElement: (element: Element) => boolean;
  shouldSkipEffectManagedAttr: (name: string) => boolean;
  applyBoundaryBindings: (
    element: HTMLElement,
    rawBindings: Record<string, string>,
    bundle: ScopeBundle,
    shouldSkipAttr?: (name: string) => boolean,
  ) => void;
  /** Hands a new child's element its scope; it mounts from it. */
  handScope: (
    element: HTMLElement,
    parentBundle?: ScopeBundle,
  ) => void;
  refreshContextConsumers: (consumers: Set<TreeNode>) => void;
  /** This component's place in the context tree. */
  contextNode: ContextNode;
  /** A mounted child moved to another element. */
  boundaryElementChanged?: () => void;
  /** The component walking, by reference. */
  self: TreeNode;
  /** A mounted child the walk found is this component's. */
  adopt: (child: object) => void;
  /** Every component below this one, deepest first. */
  forEachDescendant: (visit: (el: Element, destroy: () => void) => void) => void;
};

/** True when the record has at least one own key, without allocating a key array. */
function hasOwnProperties(record: Record<string, unknown>): boolean {
  for (const _ in record) return true;
  return false;
}

/**
 * The components a render of one component placed, kept in step with it
 * after each render (`sync`): each child's element gets its id, its tag's
 * props are evaluated in its writer's scope and handed to it, a new one is
 * mounted, a context provider takes its place in the component tree, and a
 * child whose element left the page is destroyed.
 */
let mintedIds = 0;

/** What the walk asks of a child that has mounted. */
type MountedChild = {
  contextNode: ContextNode;
  refreshPropsFromParent(parentChanged: boolean, bundle?: ScopeBundle, knownUnused?: boolean): void;
};

export class ChildComponents {
  private parentScopesByBoundaryId = new Map<Writer, ScopeBundle>();

  constructor(private readonly options: ChildComponentsOptions) {}

  /**
   * Walks `root` (the component's element, or a body a mount holds apart
   * from the page), then calls `inserted`, which puts a held body in the
   * page, before it retires what left.
   */
  sync(root: Element = this.options.getRoot(), inserted?: () => void): void {
    // One merged-and-described parent scope per distinct boundary parent, shared
    // by every child in this pass. Merging the ancestor chain and deriving its
    // key list, signature and argument array is the dominant per-child cost, and
    // it produced an identical result for each of them.
    this.parentScopesByBoundaryId.clear();
    const activeComponentIds = new Set<Element>();
    const nextProviders = new Set<ContextNode>();
    const impactedContextConsumers = new Set<TreeNode>();

    // Each provider this pass entered, by what it said, and the place in
    // the context tree it has.
    const entered = new Map<ProviderRecord, ContextNode>();
    const enter = (record: ProviderRecord, inside: ProviderRecord | null, at: ContextNode): ContextNode => {
      const chain: ProviderRecord[] = [];
      for (let one: ProviderRecord | null = record; one !== null && one !== inside; one = one.parent) chain.unshift(one);
      for (const provider of chain) {
        const known = entered.get(provider);
        if (known !== undefined) {
          at = known;
          continue;
        }
        at = this.syncContextProvider(provider, at, nextProviders, impactedContextConsumers) ?? at;
        entered.set(provider, at);
      }
      return at;
    };

    const visit = (element: HTMLElement, at: ContextNode, inside: ProviderRecord | null) => {
      // A node at the top of a provider's region is in the provider.
      const record = providerOf(element);
      if (record !== null && record !== inside) {
        at = enter(record, inside, at);
        inside = record;
      }
      if (isBoundaryElement(element)) {
        if (this.bootstrapComponentBoundary(element, at)) activeComponentIds.add(element);
        return;
      }
      traverse(element, at, inside);
    };
    const traverse = (root: Element, at: ContextNode, inside: ProviderRecord | null) => {
      for (let child = root.firstElementChild; child; child = child.nextElementSibling) {
        visit(child as HTMLElement, at, inside);
      }
    };

    traverse(root, this.options.contextNode, null);
    inserted?.();

    this.options
      .getContextManager()
      .replaceActiveProviders(nextProviders)
      .forEach((consumer) => impactedContextConsumers.add(consumer));

    if (impactedContextConsumers.size > 0) {
      this.options.refreshContextConsumers(impactedContextConsumers);
    }

    this.destroyDisconnectedDescendants(activeComponentIds);
  }

  /**
   * Mounts the components in `rows`, the nodes of rows a loop has just
   * made, and retires those whose elements left the page: what `sync` does
   * for a body where nothing but rows came and went, without walking the
   * components that stayed. `false`, having done nothing, when one of the
   * rows stands at a provider's top, which only `sync` places.
   */
  mountRows(rows: readonly (readonly Node[])[]): boolean {
    const found: HTMLElement[] = [];
    const collect = (element: Element): boolean => {
      if (providerOf(element) !== null) return false;
      if (isBoundaryElement(element)) {
        found.push(element as HTMLElement);
        return true;
      }
      for (let child = element.firstElementChild; child; child = child.nextElementSibling) {
        if (!collect(child)) return false;
      }
      return true;
    };
    for (const nodes of rows) {
      for (const node of nodes) {
        if (node.nodeType === Node.ELEMENT_NODE && !collect(node as Element)) return false;
      }
    }

    this.parentScopesByBoundaryId.clear();
    const active = new Set<Element>();
    for (const element of found) {
      if (this.bootstrapComponentBoundary(element, this.options.contextNode)) active.add(element);
    }
    this.destroyDisconnectedDescendants(active);
    return true;
  }

  /**
   * The id of the component `element` is: minted once, from the site its
   * tag was written at and a counter, and said only in messages and by
   * `pp.id()`. The component itself is reached from its element.
   */
  private ensureBoundaryIdentity(element: Element): string {
    const state = stateOf(element);
    const attrId = boundaryIdOf(element) || "";
    if (state.runtimeId) {
      if (attrId !== state.runtimeId) setBoundaryIdOf(element, state.runtimeId);
      state.baseId ??= attrId || state.runtimeId;
      return state.runtimeId;
    }
    if (!attrId) return "";
    state.baseId = attrId;
    state.runtimeId = `${attrId}_${(++mintedIds).toString(36)}`;
    setBoundaryIdOf(element, state.runtimeId);
    return state.runtimeId;
  }

  private bootstrapComponentBoundary(
    element: HTMLElement,
    contextParent: ContextNode,
  ): string | null {
    const held = stateOf(element);
    const childId = this.ensureBoundaryIdentity(element);
    if (!childId) return null;

    if (!held.rawBindings) {
      const collected = this.collectRawBindings(element);
      held.rawBindings = collected.bindings;
      held.literalAttrs = collected.literalAttrs;
    }

    const rawBindings = held.rawBindings;
    const hasRawBindings = hasOwnProperties(rawBindings);
    // The component this element already is, if it has mounted.
    const existing = nodeOf(element) as MountedChild | undefined;
    // Preserve first-mount scope establishment exactly; only an existing
    // boundary with no captured expressions can prove the parent bundle is
    // irrelevant to this refresh.
    // Children another component wrote carry their writer; see
    // propsOwnerOf.
    const parentBundle =
      hasRawBindings || !existing
        ? this.getParentScopeBundle(
            propsOwnerOf(element) ?? this.options.self,
          )
        : undefined;

    // Only boundaries that actually carry a binding need this pass at all; a
    // child with literal props (`label="Card 3"`) has nothing to evaluate.
    if (hasRawBindings) {
      const skipEffectManagedBindings =
        this.options.isEffectManagedSurfaceElement(element);

      this.options.applyBoundaryBindings(
        element,
        rawBindings,
        parentBundle!,
        skipEffectManagedBindings
          ? (name) => this.options.shouldSkipEffectManagedAttr(name)
          : undefined,
      );
    }

    if (existing?.refreshPropsFromParent) {
      const parentChanged = existing.contextNode.parent !== contextParent;
      existing.contextNode.parent = contextParent;
      this.options.adopt(existing);

      existing.refreshPropsFromParent(
        parentChanged,
        // The child resolves its props against the same parent scope that was
        // just used for its root attributes.
        parentBundle,
        // The capture pass classified every dynamic root attribute. An empty
        // table therefore proves the already-mounted child has only baked or
        // literal props, so rebuilding an ancestor scope cannot affect them.
        !hasRawBindings,
      );
      return childId;
    }

    // The element mounts from what it is handed (`mountElement`).
    held.contextParent = contextParent;
    this.options.handScope(element, parentBundle);

    return childId;
  }

  /**
   * The merged ancestor scope for one boundary parent, built at most once per
   * bootstrap pass.
   *
   * Reusing the same object across children matters twice over: it skips the
   * repeated `Object.assign` merge of the ancestor chain, and it keeps the
   * scope-descriptor WeakMap warm, so the key filter, signature join and value
   * array are built once instead of once per child.
   */
  private getParentScopeBundle(parentBoundaryId: Writer): ScopeBundle {
    const cached = this.parentScopesByBoundaryId.get(parentBoundaryId);
    if (cached) return cached;

    const scope =
      ownerScope(this.options.self, parentBoundaryId) ?? this.options.getLatestScope();

    const bundle = createScopeBundle(scope);
    this.parentScopesByBoundaryId.set(parentBoundaryId, bundle);
    return bundle;
  }

  private collectRawBindings(element: Element): {
    bindings: Record<string, string>;
    literalAttrs?: Set<string>;
  } {
    const bindings: Record<string, string> = {};

    // `getAttributeNames()` returns a plain string array; indexing the live
    // `attributes` map materializes an `Attr` wrapper per entry, and this runs
    // for every nested boundary on every parent render.
    const names = bindingNames(element);
    let literalAttrs: Set<string> | undefined;

    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const value = bindingValue(element, name);
      if (value === null || isNativeEventAttributeName(name, element)) continue;
      if (value.includes("{")) {
        bindings[name] = value;
      } else if (containsEscapedBraceEntity(value)) {
        // A value the server wrote: its braces arrive as references, one
        // layer up. The component never compiles its own root, so the
        // references are resolved here, and the value is data, never a prop
        // expression.
        // Where the value is: on the element when its author wrote it
        // there, else with what the render keeps for the instance.
        if (element.hasAttribute(name)) {
          setTrustedAttribute(element, name, decodeBraceEntities(value));
        } else {
          setBinding(element, name, decodeBraceEntities(value));
        }
        (literalAttrs ??= new Set()).add(name);
      }
    }

    return { bindings, literalAttrs };
  }

  private destroyDisconnectedDescendants(active: Set<Element>): void {
    this.options.forEachDescendant((el, destroy) => {
      if (!active.has(el) && !el.isConnected) destroy();
    });
  }

  /**
   * Gives a provider its place in the context tree, under `parent`, and the
   * value it provides there. `null` when what it names is no context.
   */
  private syncContextProvider(
    provider: ProviderRecord,
    parent: ContextNode,
    nextProviders: Set<ContextNode>,
    impactedContextConsumers: Set<TreeNode>,
  ): ContextNode | null {
    const context = this.options.readContextCapture(CONTEXT_TOKEN_CAPTURE_PREFIX, provider.token);
    if (!context) return null;
    const value = this.options.readContextCapture(CONTEXT_VALUE_CAPTURE_PREFIX, provider.value);
    const node = (provider.node ??= new ContextNode(null));
    nextProviders.add(node);
    this.options
      .getContextManager()
      .syncProvider(node, parent, context, value)
      .forEach((consumer) => impactedContextConsumers.add(consumer));
    return node;
  }
}
