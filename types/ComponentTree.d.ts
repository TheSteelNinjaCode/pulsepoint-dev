/**
 * The tree of mounted components, by reference: each knows the one above
 * it. What a node or a definition records as its writer is looked up here,
 * by walking up from where it is rendered, never in a table of ids.
 */
export interface TreeNode {
    readonly id: string;
    readonly parent: TreeNode | null;
    readonly el: Element;
    readonly destroyed: boolean;
    readonly latestScope: Record<string, any> | undefined;
    destroy(): void;
}
/** The component `el` is, if it has mounted. */
export declare function nodeOf(el: Element): TreeNode | undefined;
/** `el` is the component `node` from now on. */
export declare function setNodeOf(el: Element, node: TreeNode): void;
/** `el` is no longer the component it was. */
export declare function forgetNodeOf(el: Element, node?: TreeNode): void;
/** `node` has mounted: a message may name it by its id. */
export declare function nameForMessages(node: TreeNode): void;
/** `node` is gone. */
export declare function forgetName(node: TreeNode): void;
/** The mounted component a message names by `id`. */
export declare function namedNode(id: string): TreeNode | undefined;
/**
 * Tears down every mounted component, for a teardown of the whole page. A
 * cleanup that throws is said and the rest still run.
 */
export declare function destroyMounted(): void;
/** Forgets every name, for a fresh page. */
export declare function forgetNames(): void;
/**
 * The component `owner` names, seen from `from`: `from` itself or the
 * nearest one above it whose id, or the site its tag was written at, is
 * `owner`. Markup reads the scope of the file it is written in, and that
 * file's component is always at or above where it renders.
 */
export declare function ownerFrom(from: TreeNode | null | undefined, owner: TreeNode | string | null): TreeNode | null;
/** The scope of the component `owner` names, seen from `from`; see `ownerFrom`. */
export declare function ownerScope(from: TreeNode | null | undefined, owner: TreeNode | string | null): Record<string, any> | undefined;
