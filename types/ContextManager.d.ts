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
export declare class ContextNode {
    readonly consumer: TreeNode | null;
    parent: ContextNode | null;
    values: Map<ContextToken<any>, any> | null;
    consumed: Set<ContextToken<any>> | null;
    /** `consumer`: the component this place is, `null` for a provider. */
    constructor(consumer: TreeNode | null);
    /** Whether `ancestor` is above this place. */
    isUnder(ancestor: ContextNode): boolean;
}
/** The value of `context` for `from`: the nearest place at or above it that provides it. */
export declare function resolveContext<T>(from: ContextNode | null, context: ContextToken<T>): T;
/** `node` is gone: it provides and reads nothing; answers who read what it provided. */
export declare function forgetContext(node: ContextNode): Set<TreeNode> | null;
export declare class ContextManager {
    private readonly componentId;
    private readonly node;
    private readonly isCurrentInstance;
    private readonly isRendering;
    private readonly forceUpdate;
    private pendingProvidedContexts;
    private pendingContextTokens;
    private activeProviders;
    private refreshPending;
    private warnedContextOutsideRender;
    constructor(componentId: string, node: ContextNode, isCurrentInstance: () => boolean, isRendering: () => boolean, forceUpdate: () => void);
    prepareRender(): void;
    consume<T>(context: ContextToken<T>): T;
    provide<T>(context: ContextToken<T>, value: T): void;
    commitRenderContexts(): Set<TreeNode> | null;
    /** A provider written in this component's markup, under `parent`, provides `value`. */
    syncProvider(provider: ContextNode, parent: ContextNode, context: ContextToken<any>, value: any): Set<TreeNode>;
    /** The providers this render entered are the ones there are; the rest go. */
    replaceActiveProviders(next: Set<ContextNode>): Set<TreeNode>;
    requestRefresh(): void;
    destroy(): Set<TreeNode> | null;
}
