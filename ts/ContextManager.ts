import { failureDetail, whereIs } from "./FailureDetail.js";
import type { ContextToken } from "./ComponentRuntime.js";
import type { TreeNode } from "./ComponentTree.js";

export type ContextRefreshRequester = {
  requestContextRefresh?: () => void;
};

/**
 * A place in the context tree: a component, or a provider its markup writes.
 * Each holds the place above it by reference, what it provides there, and
 * (for a component) the contexts it read on its last render. A provider that
 * goes clears what it provides and keeps its link, so the places below it
 * read through it.
 */
export class ContextNode {
  parent: ContextNode | null = null;
  values: Map<ContextToken<any>, any> | null = null;
  consumed: Set<ContextToken<any>> | null = null;

  /** `consumer`: the component this place is, `null` for a provider. */
  constructor(readonly consumer: TreeNode | null) {}

  /** Whether `ancestor` is above this place. */
  isUnder(ancestor: ContextNode): boolean {
    for (let at = this.parent; at !== null; at = at.parent) {
      if (at === ancestor) return true;
    }
    return false;
  }
}

/** The places that read each context on their last render. */
const consumersOf = new WeakMap<ContextToken<any>, Set<ContextNode>>();

/** The value of `context` for `from`: the nearest place at or above it that provides it. */
export function resolveContext<T>(from: ContextNode | null, context: ContextToken<T>): T {
  if (context === null || typeof context !== "object") {
    throw new TypeError(
      `pp.context(...) was given ${context === null ? "null" : typeof context}, not a context. Pass the value pp.createContext(...) returned; a context two components share is one both can read, such as window.name.`,
    );
  }
  for (let at = from; at !== null; at = at.parent) {
    if (at.values?.has(context)) return at.values.get(context) as T;
  }
  return context.defaultValue;
}

/** Sets what `node` provides; answers the contexts whose value changed. */
function provideAt(node: ContextNode, values: Map<ContextToken<any>, any>): ContextToken<any>[] {
  const previous = node.values;
  const changed: ContextToken<any>[] = [];
  previous?.forEach((_, context) => {
    if (!values.has(context)) changed.push(context);
  });
  values.forEach((value, context) => {
    if (previous === null || !previous.has(context) || !Object.is(previous.get(context), value)) {
      changed.push(context);
    }
  });
  node.values = values.size > 0 ? new Map(values) : null;
  return changed;
}

/** The components below `node` that read one of `contexts`. */
function consumersBelow(node: ContextNode, contexts: Iterable<ContextToken<any>>): Set<TreeNode> {
  const impacted = new Set<TreeNode>();
  for (const context of contexts) {
    consumersOf.get(context)?.forEach((consumer) => {
      if (consumer !== node && consumer.consumer !== null && consumer.isUnder(node)) {
        impacted.add(consumer.consumer);
      }
    });
  }
  return impacted;
}

/** `node` reads `contexts` now, and no other. */
function readsNow(node: ContextNode, contexts: Set<ContextToken<any>>): void {
  node.consumed?.forEach((context) => {
    if (!contexts.has(context)) consumersOf.get(context)?.delete(node);
  });
  contexts.forEach((context) => {
    if (node.consumed?.has(context)) return;
    let consumers = consumersOf.get(context);
    if (consumers === undefined) consumersOf.set(context, (consumers = new Set()));
    consumers.add(node);
  });
  node.consumed = contexts.size > 0 ? contexts : null;
}

/** `node` is gone: it provides and reads nothing; answers who read what it provided. */
export function forgetContext(node: ContextNode): Set<TreeNode> | null {
  const impacted = node.values ? consumersBelow(node, node.values.keys()) : null;
  node.values = null;
  node.consumed?.forEach((context) => consumersOf.get(context)?.delete(node));
  node.consumed = null;
  return impacted;
}

export class ContextManager {
  private pendingProvidedContexts = new Map<ContextToken<any>, any>();
  private pendingContextTokens = new Set<ContextToken<any>>();
  private activeProviders = new Set<ContextNode>();
  private refreshPending = false;
  private warnedContextOutsideRender = false;

  constructor(
    private readonly componentId: string,
    private readonly node: ContextNode,
    private readonly isCurrentInstance: () => boolean,
    private readonly isRendering: () => boolean,
    private readonly forceUpdate: () => void,
  ) {}

  prepareRender(): void {
    this.pendingProvidedContexts = new Map();
    this.pendingContextTokens = new Set();
  }

  consume<T>(context: ContextToken<T>): T {
    if (!this.isRendering() && !this.warnedContextOutsideRender) {
      this.warnedContextOutsideRender = true;
      console.warn(
        `[PP-WARN] pp.context(...) should be called while ${whereIs(this.componentId)} is rendering. Move context reads to the component script body and pass values to event handlers through closure state.`,
        failureDetail(this.componentId),
      );
    }

    this.pendingContextTokens.add(context);
    return resolveContext(this.node.parent, context);
  }

  provide<T>(context: ContextToken<T>, value: T): void {
    this.pendingProvidedContexts.set(context, value);
  }

  commitRenderContexts(): Set<TreeNode> | null {
    const changed = provideAt(this.node, this.pendingProvidedContexts);
    readsNow(this.node, this.pendingContextTokens);
    return changed.length > 0 ? consumersBelow(this.node, changed) : null;
  }

  /** A provider written in this component's markup, under `parent`, provides `value`. */
  syncProvider(
    provider: ContextNode,
    parent: ContextNode,
    context: ContextToken<any>,
    value: any,
  ): Set<TreeNode> {
    provider.parent = parent;
    const changed = provideAt(provider, new Map([[context, value]]));
    return changed.length > 0 ? consumersBelow(provider, changed) : new Set();
  }

  /** The providers this render entered are the ones there are; the rest go. */
  replaceActiveProviders(next: Set<ContextNode>): Set<TreeNode> {
    const impacted = new Set<TreeNode>();
    this.activeProviders.forEach((provider) => {
      if (next.has(provider)) return;
      forgetContext(provider)?.forEach((consumer) => impacted.add(consumer));
    });
    this.activeProviders = next;
    return impacted;
  }

  requestRefresh(): void {
    if (this.refreshPending) return;

    this.refreshPending = true;
    queueMicrotask(() => {
      this.refreshPending = false;

      if (!this.isCurrentInstance()) {
        return;
      }

      if (this.isRendering()) {
        this.requestRefresh();
        return;
      }

      this.forceUpdate();
    });
  }

  destroy(): Set<TreeNode> | null {
    this.activeProviders.forEach((provider) => forgetContext(provider));
    this.activeProviders.clear();
    return forgetContext(this.node);
  }
}
