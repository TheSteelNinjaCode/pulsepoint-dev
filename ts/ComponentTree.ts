import { boundaryIdOf, stateOf } from "./ComponentBoundary.js";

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

const nodes = new WeakMap<Element, TreeNode>();

/** The component `el` is, if it has mounted. */
export function nodeOf(el: Element): TreeNode | undefined {
  return nodes.get(el);
}

/** `el` is the component `node` from now on. */
export function setNodeOf(el: Element, node: TreeNode): void {
  nodes.set(el, node);
}

/** `el` is no longer the component it was. */
export function forgetNodeOf(el: Element, node?: TreeNode): void {
  if (node === undefined || nodes.get(el) === node) nodes.delete(el);
}

/**
 * Each mounted component by the id a message says it with: how a report
 * names its tag and file (`whereIs`), and nothing else. A component is
 * reached from its element (`nodeOf`) or along the tree.
 */
const named = new Map<string, TreeNode>();

/** `node` has mounted: a message may name it by its id. */
export function nameForMessages(node: TreeNode): void {
  named.set(node.id, node);
}

/** `node` is gone. */
export function forgetName(node: TreeNode): void {
  if (named.get(node.id) === node) named.delete(node.id);
}

/** The mounted component a message names by `id`. */
export function namedNode(id: string): TreeNode | undefined {
  return named.get(id);
}

/**
 * Tears down every mounted component, for a teardown of the whole page. A
 * cleanup that throws is said and the rest still run.
 */
export function destroyMounted(): void {
  for (const node of [...named.values()]) {
    if (node.destroyed) continue;
    try {
      node.destroy();
    } catch (error) {
      console.warn("[PP-WARN] A component threw while it was removed: the error below, from one of its effect cleanups. Fix the cleanup function that effect returned.", error);
    }
  }
}

/** Forgets every name, for a fresh page. */
export function forgetNames(): void {
  named.clear();
}

/** The site a component's tag was written at: what a definition names its writer by. */
function siteOfNode(node: TreeNode): string | null {
  return stateOf(node.el).baseId ?? boundaryIdOf(node.el);
}

/**
 * The component `owner` names, seen from `from`: `from` itself or the
 * nearest one above it whose id, or the site its tag was written at, is
 * `owner`. Markup reads the scope of the file it is written in, and that
 * file's component is always at or above where it renders.
 */
export function ownerFrom(from: TreeNode | null | undefined, owner: TreeNode | string | null): TreeNode | null {
  if (!owner) return null;
  // A node that recorded its writer holds the component itself.
  if (typeof owner !== "string") return owner;
  for (let at = from ?? null; at !== null; at = at.parent) {
    if (at.id === owner || siteOfNode(at) === owner) return at;
  }
  return null;
}

/** The scope of the component `owner` names, seen from `from`; see `ownerFrom`. */
export function ownerScope(from: TreeNode | null | undefined, owner: TreeNode | string | null): Record<string, any> | undefined {
  const node = ownerFrom(from, owner);
  return node === null || node.destroyed ? undefined : node.latestScope;
}
