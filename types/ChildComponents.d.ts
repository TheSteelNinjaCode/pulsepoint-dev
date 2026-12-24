import { type TreeNode } from "./ComponentTree.js";
import { ContextNode, type ContextManager } from "./ContextManager.js";
import { type ScopeBundle } from "./utils.js";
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
    applyBoundaryBindings: (element: HTMLElement, rawBindings: Record<string, string>, bundle: ScopeBundle, shouldSkipAttr?: (name: string) => boolean) => void;
    /** Hands a new child's element its scope; it mounts from it. */
    handScope: (element: HTMLElement, parentBundle?: ScopeBundle) => void;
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
export declare class ChildComponents {
    private readonly options;
    private parentScopesByBoundaryId;
    constructor(options: ChildComponentsOptions);
    /**
     * Walks `root` (the component's element, or a body a mount holds apart
     * from the page), then calls `inserted`, which puts a held body in the
     * page, before it retires what left.
     */
    sync(root?: Element, inserted?: () => void): void;
    /**
     * Mounts the components in `rows`, the nodes of rows a loop has just
     * made, and retires those whose elements left the page: what `sync` does
     * for a body where nothing but rows came and went, without walking the
     * components that stayed. `false`, having done nothing, when one of the
     * rows stands at a provider's top, which only `sync` places.
     */
    mountRows(rows: readonly (readonly Node[])[]): boolean;
    /**
     * The id of the component `element` is: minted once, from the site its
     * tag was written at and a counter, and said only in messages and by
     * `pp.id()`. The component itself is reached from its element.
     */
    private ensureBoundaryIdentity;
    private bootstrapComponentBoundary;
    /**
     * The merged ancestor scope for one boundary parent, built at most once per
     * bootstrap pass.
     *
     * Reusing the same object across children matters twice over: it skips the
     * repeated `Object.assign` merge of the ancestor chain, and it keeps the
     * scope-descriptor WeakMap warm, so the key filter, signature join and value
     * array are built once instead of once per child.
     */
    private getParentScopeBundle;
    private collectRawBindings;
    private destroyDisconnectedDescendants;
    /**
     * Gives a provider its place in the context tree, under `parent`, and the
     * value it provides there. `null` when what it names is no context.
     */
    private syncContextProvider;
}
