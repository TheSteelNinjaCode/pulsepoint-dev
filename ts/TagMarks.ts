/**
 * What the runtime marks a node with between its own stages, held on the
 * node and never written in it: a component's tag says the site it was
 * written at and the record of its props (`<site> <record>`), another
 * library's custom element the values it is handed, and a comment the place
 * where children go (`placeOf`). Each is set on the node by the stage that
 * makes it, and no markup carries one: the builder (`ts/MarkupTree.ts`)
 * takes none from the text it builds. A copy of a tree made with `copyTree`
 * keeps the marks of its nodes, which `cloneNode` and `importNode` would not.
 */

const marks = new WeakMap<Element, string>();
const places = new WeakMap<Comment, string>();
const writtenNames = new WeakMap<Element, string>();

/** The tag name `element` was written with, case kept (`ThemeContext.Provider`). */
export const writtenNameOf = (element: Element): string | undefined => writtenNames.get(element);

/** An attribute as its author wrote it: the name's case kept, `null` for one written bare. */
export type WrittenAttribute = { name: string; value: string | null };
const writtenAttrs = new WeakMap<Element, WrittenAttribute[]>();

/** The attributes a component's tag or a `<slot>` was written with, as written; see `WrittenAttribute`. */
export const writtenAttrsOf = (element: Element): WrittenAttribute[] | undefined => writtenAttrs.get(element);

/** Notes the attributes `element` was written with; set by the builder, or cleared. */
export const setWrittenAttrs = (element: Element, attrs: WrittenAttribute[] | null): void => {
  if (attrs === null) writtenAttrs.delete(element);
  else writtenAttrs.set(element, attrs);
};

/** Notes the name `element` was written with; set by the builder as it makes it. */
export const setWrittenName = (element: Element, name: string): void => {
  writtenNames.set(element, name);
};

/**
 * Where a definition's `<slot>` places the children an element was given.
 * The other places are named for what stands there: the run a component
 * holds (`__PP_OWNED_<instance>_<n>__`), a writer's own `<slot>` among
 * children it passes on (`__PP_PASS_TPL_<n>__`, `__PP_OWNED_PASS_<n>__`), and
 * a definition's `<slot>` until an element's shape fills it (`__PP_SLOT_<n>__`).
 */
export const PLACE = "given";

/** The place `comment` stands for, or `null` for an author's comment. */
export const placeOf = (comment: Node): string | null =>
  comment.nodeType === 8 ? (places.get(comment as Comment) ?? null) : null;

/** Makes `comment` stand for the place `name`; it says nothing itself. */
export const setPlace = (comment: Comment, name: string): void => {
  places.set(comment, name);
  comment.data = "";
};

/** A comment standing for the place `name`. */
export function placeComment(name: string, doc: Document = document): Comment {
  const comment = doc.createComment("");
  places.set(comment, name);
  return comment;
}

const rowSlots = new WeakSet<Element>();

/**
 * Whether `element` is a `<slot>` that is a loop's row itself
 * (`<template pp-for="…"><slot /></template>`): the element of that row,
 * holding the children placed there.
 */
export const standsAsRow = (element: Element): boolean => rowSlots.has(element);

/** Notes that `element` is such a `<slot>`. */
export const setStandsAsRow = (element: Element): void => {
  rowSlots.add(element);
};

/** The mark `element` carries, or `null`. */
export const markOf = (element: Element): string | null => marks.get(element) ?? null;

/** Marks `element` with `value`. */
export const setMark = (element: Element, value: string): void => {
  marks.set(element, value);
};

/** Takes the mark off `element`. */
export const clearMark = (element: Element): void => {
  marks.delete(element);
};

/** The elements of `root` that carry a mark, template contents not read. */
export function marksIn(root: ParentNode): Element[] {
  const found: Element[] = [];
  for (const element of root.querySelectorAll("*")) if (marks.has(element)) found.push(element);
  return found;
}

/**
 * A deep copy of `node`, its elements' marks with it. Into `doc` when given
 * (as `importNode`), else into the document `node` belongs to.
 */
export function copyTree<T extends Node>(node: T, doc?: Document): T {
  const copy = (doc === undefined ? node.cloneNode(true) : doc.importNode(node, true)) as T;
  copyMarks(node, copy);
  return copy;
}

/** A node of a stamped tree that a copy is handed something of, and the steps to it from the root. */
type Carrier = { from: Node; path: number[] };
const carriers = new WeakMap<Node, Carrier[]>();

/** Whether a copy of `node` is handed anything of it; see `copyNodeMarks`. */
function carries(node: Node): boolean {
  if (node.nodeType === 8) return places.has(node as Comment);
  if (node.nodeType !== 1) return false;
  const element = node as Element;
  const written = writtenNames.get(element);
  return (
    marks.has(element) ||
    (written !== undefined && written !== element.localName) ||
    writtenAttrs.has(element) ||
    rowSlots.has(element) ||
    element instanceof HTMLTemplateElement
  );
}

function findCarriers(node: Node, path: number[], found: Carrier[]): void {
  if (carries(node)) found.push({ from: node, path: path.slice() });
  let index = 0;
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    path.push(index++);
    findCarriers(child, path, found);
    path.pop();
  }
}

/**
 * A deep copy of `node` as `copyTree` makes it, for a tree that is copied
 * many times and never written again (a definition's nodes, a loop's row):
 * the nodes that carry a mark are found once, and each copy visits only them.
 */
export function stampTree<T extends Node>(node: T): T {
  let found = carriers.get(node);
  if (found === undefined) {
    found = [];
    findCarriers(node, [], found);
    carriers.set(node, found);
  }
  const copy = node.cloneNode(true) as T;
  for (let index = 0; index < found.length; index++) {
    const { from, path } = found[index];
    let to: Node = copy;
    for (let step = 0; step < path.length; step++) {
      to = to.firstChild!;
      for (let n = path[step]; n > 0; n--) to = to.nextSibling!;
    }
    copyNodeMarks(from, to);
  }
  return copy;
}

/** Hands the marks of `from`'s elements to the same elements of `to`, a copy of it. */
function copyMarks(from: Node, to: Node): void {
  copyNodeMarks(from, to);
  let source = from.firstChild;
  let target = to.firstChild;
  while (source !== null && target !== null) {
    copyMarks(source, target);
    source = source.nextSibling;
    target = target.nextSibling;
  }
}

/** A server element being adopted gets metadata only from its trusted definition. */
export function copyNodeMarks(from: Node, to: Node): void {
  if (from.nodeType === 8) {
    const place = places.get(from as Comment);
    if (place !== undefined) places.set(to as Comment, place);
    return;
  }
  if (from.nodeType === 1) {
    const mark = marks.get(from as Element);
    if (mark !== undefined) marks.set(to as Element, mark);
    // A name the DOM keeps as written needs no copy.
    const written = writtenNames.get(from as Element);
    if (written !== undefined && written !== (from as Element).localName) writtenNames.set(to as Element, written);
    const attrs = writtenAttrs.get(from as Element);
    if (attrs !== undefined) writtenAttrs.set(to as Element, attrs);
    if (rowSlots.has(from as Element)) rowSlots.add(to as Element);
    if (from instanceof HTMLTemplateElement) copyMarks(from.content, (to as HTMLTemplateElement).content);
  }
}
