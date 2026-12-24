/**
 * A `<template pp-for>` rendered as nodes. Each row is a copy of the row's
 * element, kept by its key: a render writes the values that changed into the
 * rows it has, makes the ones it lacks, removes the ones that are gone and
 * puts them in order. Nothing is built as a string or parsed, and what a row
 * holds for the runtime (its variables, the record of a component's tag) is
 * handed to its elements by reference, never written on them.
 */
import type { TreeNode } from "./ComponentTree.js";
import { whereIs } from "./FailureDetail.js";
import { guardedValue, renderLocation, reportOncePerBinding, resolveExpression, type ExpressionFunction } from "./ClientCode.js";
import { copyTree, placeOf, stampTree } from "./TagMarks.js";
import {
  claimChildren,
  holdProvider,
  prepareNativeTree,
  providerOf,
  removeBinding,
  setRowKey,
  setRowVariables,
  type ProviderRecord,
} from "./ComponentBoundary.js";
import { INERT_URL_ATTR_PREFIX } from "./InertUrlAttributes.js";
import {
  applyRowValuePatch,
  planWrites,
  reportUnrendered,
  slotBit,
  valueModesOf,
  writeTextRun,
  VALUE_CHILD,
  type PreparedRowPlan,
} from "./ValueWriters.js";
import { handTagRecord } from "./TagEvaluation.js";
import type { BodyLoopPlan, PlannedProvider, PlannedRef, RowPlanSlot } from "./TemplateCompiler.js";
import { TAG_RECORD } from "./constants.js";
import { shallowEqual } from "./utils.js";

export type PreparedLoop = {
  path: number[];
  iterator: string;
  index: string | null;
  collection: ExpressionFunction;
  key: ExpressionFunction | null;
  /** A key written as text around bindings: its text, and its values by index into `values`. */
  keyParts: (string | number)[] | null;
  values: ExpressionFunction[];
  /** The source of each value, which a report about it names. */
  sources: string[];
  rowPlan: PreparedRowPlan;
  fullMask: number;
  /** `row`: the tag's children read the row, so its element is handed the row's variables. */
  tags: Array<{ p: number[]; record: ExpressionFunction | null; row: boolean }>;
  hasEvents: boolean;
  /** The loops inside each row, which every row renders for itself. */
  loops: PreparedLoop[];
  /** A `<slot>` in the row places the component's children: each row holds its own copy. */
  places: boolean;
  /** The context providers inside the row; see PlannedProvider. */
  providers: PlannedProvider[] | null;
  /** The refs written in the row; see PlannedRef. */
  refs: PlannedRef[];
  /** A row that is a loop: each outer item gives the rows of this one; see BodyLoopPlan. */
  pick: { iterator: string; index: string | null; collection: ExpressionFunction; key: ExpressionFunction | null } | null;
};

/**
 * A ref written in a row or in children a tag passes, held by the element it
 * is written on: what each name it says is in the scope it was read in, and
 * the instance whose code that is. `tag`: written on a component's tag, so
 * it reaches the root that component renders. The component whose element
 * holds them binds them.
 */
export type NodeRef = {
  el: Element;
  tag: boolean;
  names: string[];
  values: unknown[];
  owner: string;
  scope: Record<string, any>;
};

const REF_PATH = /^\s*[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*\s*$/;

/** What a ref names in `scope`: a variable or a path of one is read, other code evaluated. */
export function refValue(name: string, scope: Record<string, any>): unknown {
  if (REF_PATH.test(name)) {
    let value: any = scope;
    for (const part of name.split(".")) {
      if (value === null || value === undefined) return undefined;
      value = value[part.trim()];
    }
    return value;
  }
  const fn = resolveExpression(name);
  if (fn === null) return undefined;
  try {
    return fn(scope);
  } catch {
    return undefined;
  }
}

/**
 * The elements `planned` names under `root`, each taken off the `pp-ref`
 * that named it: `null` when one is missing. Read while the paths count
 * what the plan counted.
 */
export function takeRefs(root: RowRoot, planned: readonly PlannedRef[], owner: string): NodeRef[] | null {
  const found: NodeRef[] = [];
  for (const ref of planned) {
    const el = elementAt(root, ref.p);
    if (el === null) return null;
    found.push({ el, tag: ref.tag === 1, names: ref.names, values: [], owner, scope: {} });
  }
  for (const ref of found) ref.el.removeAttribute("pp-ref");
  return found;
}

/** Reads each ref in `scope`, the render's. */
export function readRefs(refs: readonly NodeRef[], scope: Record<string, any>): void {
  for (const ref of refs) {
    ref.scope = scope;
    ref.values = ref.names.map((name) => refValue(name, scope));
  }
}

/** Whether a row of one of `loops`, or of a loop inside one, holds a ref. */
export function loopsHoldRefs(loops: readonly PreparedLoop[]): boolean {
  return loops.some((loop) => loop.refs.length > 0 || loopsHoldRefs(loop.loops));
}

/**
 * Takes apart each provider written inside `roots` (as its author wrote it:
 * an element named `….provider`) into its children, which hold one record
 * of what it says, and returns the records. `null`, with nothing changed,
 * when what is written is not what the plan says.
 */
export function takeWrittenProviders(
  roots: Iterable<Element>,
  planned: readonly PlannedProvider[],
  values: readonly unknown[],
  /** The provider they are written in, outside what the plan says. */
  outer: ProviderRecord | null = null,
): ProviderRecord[] | null {
  const written: Element[] = [];
  for (const root of roots) {
    // A root that is a provider is taken apart too, in a parent it stands in.
    if (root.parentNode !== null && isWrittenProvider(root)) written.push(root);
    for (const element of Array.from(root.getElementsByTagName("*"))) {
      if (isWrittenProvider(element)) written.push(element);
    }
  }
  if (written.length !== planned.length) return null;
  const records: ProviderRecord[] = [];
  for (let index = 0; index < planned.length; index++) {
    const { site, parent } = planned[index];
    const record: ProviderRecord = { token: "", value: "", site, parent: records[parent] ?? outer };
    records.push(record);
    const element = written[index];
    const children = Array.from(element.childNodes);
    for (const child of children) holdProvider(child, record);
    element.replaceWith(...children);
  }
  writeProviders(records, planned, values);
  return records;
}

/** Gives `provider` to each of `nodes` that is not at the top of one of its own. */
export function holdProviderAtTop(nodes: Iterable<Node>, provider: ProviderRecord): void {
  for (const node of nodes) if (providerOf(node) === null) holdProvider(node, provider);
}

/** What each provider captures in this render. */
export function writeProviders(
  records: readonly ProviderRecord[],
  planned: readonly PlannedProvider[],
  values: readonly unknown[],
): void {
  for (let index = 0; index < planned.length; index++) {
    records[index].token = values[planned[index].t] as string;
    records[index].value = values[planned[index].v] as string;
  }
}

/** A plan over `slots`, each value mapped to the slots that read it. */
export function planOf(slots: RowPlanSlot[], size: number): { plan: PreparedRowPlan; fullMask: number } {
  const slotBitsByValue: number[] = new Array(size).fill(0);
  let fullMask = 0;
  let controlMask = 0;
  slots.forEach((slot, index) => {
    const bit = slotBit(index);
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
    plan: { key: 0, slots, size, slotBitsByValue, boundarySlotMask: 0, boundaryValueIndices: [], controlMask, modes: valueModesOf(slots, size) },
    fullMask,
  };
}

/** The loop with its code resolved, or `null` when some of it is not code this page can run. */
export function prepareLoop(loop: BodyLoopPlan): PreparedLoop | null {
  const collection = resolveExpression(loop.collection);
  const key = loop.key === null ? null : resolveExpression(loop.key);
  if (collection === null || (loop.key !== null && key === null)) return null;
  let pick: PreparedLoop["pick"] = null;
  if (loop.pick !== undefined) {
    const picked = resolveExpression(loop.pick.collection);
    const keyed = loop.pick.key === undefined ? null : resolveExpression(loop.pick.key);
    if (picked === null || (loop.pick.key !== undefined && keyed === null)) return null;
    pick = { iterator: loop.pick.iterator, index: loop.pick.index, collection: picked, key: keyed };
  }

  const values: ExpressionFunction[] = [];
  for (const source of loop.exprs) {
    const fn = resolveExpression(guardedValue(source));
    if (fn === null) return null;
    values.push(fn);
  }
  const tags: PreparedLoop["tags"] = [];
  for (const tag of loop.tags) {
    const record = tag.code === null ? null : resolveExpression(tag.code);
    if (tag.code !== null && record === null) return null;
    tags.push({ p: tag.p, record, row: tag.row === 1 });
  }

  const loops: PreparedLoop[] = [];
  for (const inner of loop.loops ?? []) {
    const prepared = prepareLoop(inner);
    if (prepared === null) return null;
    loops.push(prepared);
  }

  const { plan, fullMask } = planOf(loop.slots, values.length);
  return {
    path: loop.p,
    iterator: loop.iterator,
    index: loop.index,
    collection,
    key,
    keyParts: loop.keyParts ?? null,
    values,
    sources: loop.exprs,
    rowPlan: plan,
    fullMask,
    tags,
    hasEvents: loop.events === 1,
    loops,
    places: loop.places === 1,
    providers: loop.providers ?? null,
    refs: loop.refs ?? [],
    pick,
  };
}

/**
 * A row as every row starts: its elements as their author wrote them, less
 * what only a render reads, and the white space written around and between
 * them, which is part of every row as it is in the markup. `nodes` is the
 * row in order: an element by its index in `els`, white space as its text.
 */
export type RowPrototype = {
  els: Element[];
  nodes: Array<number | string>;
  prepare: boolean;
  /** A provider is one of the row's elements: each row is what it holds, taken apart. */
  unwraps?: true;
  /** The rows of each loop inside the row, once a loop has read them; see `innerPrototypes`. */
  inner?: RowPrototype[];
};

const isWrittenProvider = (element: Element): boolean => element.localName.endsWith(".provider");

/**
 * The rows a loop's `<template>` holds as written: an HTML template's
 * content, or, inside `<svg>`, where the template is SVG's element and has
 * none, its own children.
 */
export function loopRows(template: Element): ParentNode {
  return template instanceof HTMLTemplateElement ? template.content : template;
}

/** Whether `node` is a loop's `<template>`, an HTML one or SVG's. */
/**
 * The rows a loop's `<template>` holds, through a row that is nothing but
 * another loop (`BodyLoopPlan.pick`): what each of its rows is made from.
 */
export function flatRows(template: Element): ParentNode {
  const rows = loopRows(template);
  let only: Element | null = null;
  for (let node = rows.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (only !== null) return rows;
      only = node as Element;
    } else if (node.nodeType !== Node.TEXT_NODE || (node as Text).data.trim() !== "") {
      return rows;
    }
  }
  return only !== null && only.localName === "template" && only.hasAttribute("pp-for") ? loopRows(only) : rows;
}

export function isLoopTemplate(node: Node | null): node is Element {
  return node !== null && node.nodeType === Node.ELEMENT_NODE && (node as Element).localName === "template";
}

/**
 * The prototype of the rows `loop` makes from `content`. It holds nothing of
 * the attributes the plan writes: a row is a copy made in the page's
 * document, where the browser parses `cx="{p.x}"` or a number field's
 * `value="{n}"` as soon as an element has it, and logs an error. So the copy
 * is made in an inert document, the bindings are taken off there, and what
 * is left moves to the page's.
 */
export function rowPrototype(content: ParentNode, loop: PreparedLoop): RowPrototype | null {
  const page = content.firstChild?.ownerDocument ?? document;
  const inert = document.createElement("template").content.ownerDocument;
  const els: Element[] = [];
  const nodes: Array<number | string> = [];
  for (let node = content.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      nodes.push(els.length);
      els.push(copyTree(node as Element, inert));
    } else if (node.nodeType === Node.TEXT_NODE) {
      const last = nodes.length - 1;
      if (typeof nodes[last] === "string") nodes[last] += (node as Text).data;
      else nodes.push((node as Text).data);
    }
  }
  if (els.length === 0) return null;
  els[0].removeAttribute("key");
  for (const slot of loop.rowPlan.slots) {
    if (slot.kind === "attr" || slot.kind === "attrParts" || slot.kind === "control") {
      writtenAt(els, slot.p)?.removeAttribute(slot.name);
    }
  }
  const unwraps = els.some(isWrittenProvider);
  let prepare = loop.tags.length > 0;
  for (const el of els) {
    for (const element of [el, ...el.querySelectorAll("*")]) {
      for (const name of element.getAttributeNames()) {
        if (name.startsWith(INERT_URL_ATTR_PREFIX)) element.removeAttribute(name);
      }
    }
    // A key written inside the row is the renderer's, as a tag's record is.
    if (el.querySelector("[key]") !== null) prepare = true;
  }
  for (const el of els) page.adoptNode(el);
  const prototype: RowPrototype = { els, nodes: nodes.filter((node) => node !== ""), prepare };
  if (unwraps) prototype.unwraps = true;
  return prototype;
}

/**
 * The prototypes of the loops inside a row, read from their templates once
 * for every row there will be. The templates then only say where the loops
 * stand, so a copy of the row no longer copies what they hold.
 */
function innerPrototypes(prototype: RowPrototype, loops: readonly PreparedLoop[]): RowPrototype[] {
  if (prototype.inner !== undefined) return prototype.inner;
  const templates = loops.map((loop) => writtenAt(prototype.els, loop.path)!);
  prototype.inner = templates.map((template, index) => rowPrototype(flatRows(template), loops[index])!);
  for (const template of templates) loopRows(template).replaceChildren();
  return prototype.inner;
}

/**
 * What a row's paths start from: its element, or for a row of several
 * elements the list of them, which the first step of each path indexes.
 */
export type RowRoot = Element | readonly Element[];

/**
 * The Text node a run of text is written in, found in the body as written:
 * `null` when what stands there is not that text.
 */
export function heldRun(element: Element, slot: { n: number; w: string }): Text | null {
  const node = element.childNodes[slot.n];
  return node !== undefined && node.nodeType === Node.TEXT_NODE && (node as Text).data === slot.w ? (node as Text) : null;
}

/** The element `path` leads to from `root`, by child-element indices. */
export function elementAt(root: RowRoot, path: readonly number[]): Element | null {
  let element: Element | null;
  let index = 0;
  if (Array.isArray(root)) {
    element = (root as readonly Element[])[path[0]] ?? null;
    index = 1;
  } else {
    element = root as Element;
  }
  // Counted along the siblings: `children[n]` reads a live collection,
  // which costs more than the few steps a path takes.
  for (; index < path.length && element !== null; index++) {
    const at = path[index];
    let child: Element | null = at >= 0 ? element.firstElementChild : null;
    for (let n = at; n > 0 && child !== null; n--) child = child.nextElementSibling;
    element = child;
  }
  return element;
}

/**
 * The element `path` leads to in a row as written, `els`. A plan counts what
 * a provider holds in the provider's place, since a row takes its providers
 * apart; here they still stand.
 */
function writtenAt(els: readonly Element[], path: readonly number[]): Element | null {
  const counted = (written: Iterable<Element>): Element[] => {
    const out: Element[] = [];
    for (const element of written) {
      if (isWrittenProvider(element)) out.push(...counted(element.children));
      else out.push(element);
    }
    return out;
  };
  let among = counted(els);
  // The path of a row that is one element starts inside it.
  let element: Element | null = among.length === 1 ? among[0] : null;
  for (const at of path) {
    if (element !== null) among = counted(element.children);
    element = among[at] ?? null;
    if (element === null) return null;
  }
  return element;
}

/** A key written as text around bindings: the text, with each value in it. */
function keyText(parts: readonly (string | number)[], values: readonly unknown[]): string {
  let text = "";
  for (const part of parts) {
    if (typeof part === "string") text += part;
    else if (values[part] != null) text += String(values[part]);
  }
  return text;
}

function loopItems(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  try {
    if (typeof (value as Iterable<unknown>)[Symbol.iterator] === "function") {
      return Array.from(value as Iterable<unknown>);
    }
  } catch (error) {
    const at = renderLocation(error, undefined);
    console.error(`[PP-ERROR] pp-for iterable could not be consumed in ${whereIs(at.component)}: loop over an array, or give it Array.from(…) of what you have.`, value, error, at);
    return [];
  }
  const at = renderLocation(undefined, undefined);
  console.error(
    `[PP-ERROR] pp-for collection is not an array or iterable: ${String(value)}, in ${whereIs(at.component)}. Loop over an array: pp-for="item in items" with items a list (Object.values(obj) for an object's values).`,
    value,
    at,
  );
  return [];
}

/** What the component that wrote the loop does for its rows. */
export interface LoopHost {
  readonly id: string;
  /** The component whose render writes the rows. */
  readonly node: TreeNode;
  /** The id of the component that wrote the loop, when it stands among children another component holds. */
  readonly writer?: string;
  /** That component. */
  readonly writerNode?: TreeNode;
  /** The scope of the render under way. */
  readonly scope: Record<string, any>;
  /** Variables the loop itself stands in, which its rows' handlers read beside their own. */
  readonly rowBase?: Record<string, any> | null;
  /** Says that two rows of one loop were given the same key. */
  duplicateKey(key: string): void;
  /** The elements of `row` that carry a native handler, queued to be bound. */
  handlerElements(row: Element): Iterable<Element>;
  /** Tells the component mounted at `tag` that its record changed; `false` when none is mounted there yet. */
  refreshTag(tag: Element): boolean;
  /**
   * Hears of the nodes of each row this render made, and of a kept row's
   * tag no component is mounted at yet: what the pass after the render has
   * to mount. Not told of rows inside a row it was told of.
   */
  madeRow?(nodes: readonly Node[]): void;
  /**
   * The children the `<slot>` whose place is `mark` puts in one row, made
   * for it under `parent`; `null` when they cannot be written as nodes.
   */
  placedChildren?(mark: string, parent: Node): RowChildren | null;
}

/** One row's copy of the children a `<slot>` in the row places; see `LoopHost.placedChildren`. */
export interface RowChildren {
  /** The nodes, until they stand in the row. */
  readonly nodes: DocumentFragment;
  readonly hasEvents: boolean;
  /** Renders them: `first` once they stand in the row, after that again. `false` when that cannot be written as nodes. */
  render(host: LoopHost, first: boolean): boolean;
  readonly structural: boolean;
  readonly rowsChanged: boolean;
  release(): void;
  /** Adds their refs, in the order they stand, to `out`. */
  collectRefs(out: NodeRef[]): void;
}

/** Where a `<slot>` placed children in a row: the comments standing there, by what they say. */
function placesIn(els: readonly Element[]): Comment[] {
  const found: Comment[] = [];
  for (const el of els) {
    const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_COMMENT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (placeOf(node)?.startsWith("__PP_OWNED_")) found.push(node as Comment);
    }
  }
  return found;
}

type Callback = { value: Function; forward: (...args: unknown[]) => unknown };
export type Tag = { el: Element; record: Record<string, any> | null; callbacks: Map<string, Callback> | null };
type Row = {
  key: string;
  /** Where the last render put the row among its rows; -1 for one this render made. */
  at: number;
  /** The row's element, or its elements: what its paths start from. */
  root: RowRoot;
  /** The row's nodes in order: its elements, with the white space written around them. */
  nodes: Node[];
  values: any[];
  vars: Record<string, any>;
  /** The elements that read the row's variables: those carrying a handler, and the tags whose children read the row. */
  scoped: Element[];
  /** Whether a tag is among them: its component follows the row. */
  followed: boolean;
  tags: Tag[];
  /** The loops inside the row, rendered in its scope. */
  loops: NodeLoop[];
  /** The children placed in the row, its own copy of them. */
  children: RowChildren[];
  /**
   * Where each slot writes, held from when the row was made: in a row with
   * loops inside, their rows move what its paths counted.
   */
  targets: Node[] | null;
  /** The row's own providers, kept as long as the row is. */
  providers: ProviderRecord[] | null;
  /** The refs written in the row, on its own elements. */
  refs: NodeRef[];
};

const CALLBACK_PROP = /^on[A-Za-z]/;
export const NO_RECORD: Record<string, any> = Object.freeze({});

/**
 * Hands `tag` its record. A callback in it is one function per name that
 * calls the newest, and a record that says what the last one said is the
 * last one, so a row is told only when one of its props changed.
 */
export function handRecord(tag: Tag, record: Record<string, any>): boolean {
  for (const name in record) {
    const value = record[name];
    if (typeof value !== "function" || !CALLBACK_PROP.test(name)) continue;
    let callback = tag.callbacks?.get(name);
    if (callback === undefined) {
      const created: Callback = { value, forward: null as unknown as Callback["forward"] };
      created.forward = function (this: unknown, ...args: unknown[]) {
        return created.value.apply(this, args);
      };
      (tag.callbacks ??= new Map()).set(name, (callback = created));
    } else {
      callback.value = value;
    }
    record[name] = callback.forward;
  }
  if (tag.record !== null && shallowEqual(tag.record, record)) return false;
  tag.record = record;
  handTagRecord(tag.el, record);
  return true;
}

type MovingParent = Node & { moveBefore?: (node: Node, child: Node | null) => void };

/**
 * Puts `node` before `following` in `parent`. A node already in the page is
 * moved where it is, with `moveBefore` where the browser has it: it is not
 * taken out of the document, so it keeps its focus, selection and running
 * animations, a frame or video in it keeps playing, and a component's
 * element is told `connectedMoveCallback` instead of a disconnect and a
 * connect. A new row, a row from another document, or a browser with no
 * `moveBefore` (or one that refuses the move) gets `insertBefore`.
 */
function placeBefore(parent: Node, node: Node, following: Node | null): void {
  const move = (parent as MovingParent).moveBefore;
  if (
    typeof move === "function" &&
    node.isConnected &&
    parent.isConnected &&
    node.ownerDocument === parent.ownerDocument
  ) {
    try {
      move.call(parent, node, following);
      return;
    } catch {
      // A move the browser refuses (HierarchyRequestError) is an insert.
    }
  }
  parent.insertBefore(node, following);
}

/**
 * Which of `rows` keep their place: the longest run of rows from the last
 * render whose order did not change (a longest increasing subsequence of
 * where they stood). A row this render made keeps none.
 */
function keptInOrder(rows: readonly Row[], pinned = -1): Uint8Array {
  const count = rows.length;
  const kept = new Uint8Array(count);
  // tails[k]: the row ending the best run of length k + 1 found so far.
  const tails: number[] = [];
  const before = new Int32Array(count);
  const pin = pinned < 0 ? -1 : rows[pinned].at;
  for (let index = 0; index < count; index++) {
    const at = rows[index].at;
    if (at < 0) continue;
    // Only rows that keep their side of the pinned one can stay with it.
    if (pin >= 0 && index !== pinned && index < pinned !== at < pin) continue;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (rows[tails[middle]].at < at) low = middle + 1;
      else high = middle;
    }
    before[index] = low > 0 ? tails[low - 1] : -1;
    tails[low] = index;
  }
  for (let index = tails.length > 0 ? tails[tails.length - 1] : -1; index >= 0; index = before[index]) {
    kept[index] = 1;
  }
  return kept;
}

/** The row among `rows` the focused element stands in, or -1. */
function focusedRow(rows: readonly Row[], parent: Node): number {
  const active = parent.ownerDocument?.activeElement;
  if (!active || active === parent.ownerDocument!.body || !parent.contains(active)) return -1;
  for (let index = 0; index < rows.length; index++) {
    for (const node of rows[index].nodes) {
      if (node.contains(active)) return index;
    }
  }
  return -1;
}

/**
 * Moves the rows that changed places, leaving the most rows that kept their order where they stand: a swap of
 * two rows moves two, where placing every row by its neighbour moved each
 * row between them.
 */
function placeMovedRows(rows: readonly Row[], parent: Node, anchor: Node | null): void {
  let kept = keptInOrder(rows);
  // Where the browser has no `moveBefore`, a moved row leaves the document
  // for a moment: its field loses the focus, and a modal `<dialog>` in it
  // its place on top. The row holding the focus stays then, and the longest
  // run of rows that kept their order around it.
  const held = typeof (parent as MovingParent).moveBefore === "function" ? -1 : focusedRow(rows, parent);
  if (held >= 0 && kept[held] === 0 && rows[held].at >= 0) kept = keptInOrder(rows, held);
  let following: Node | null = anchor;
  for (let index = rows.length - 1; index >= 0; index--) {
    const nodes = rows[index].nodes;
    // A row this render made is put in by the pass that follows.
    if (nodes.length === 0 || rows[index].at === -1) continue;
    // A row another script took out of the loop's place is put back like a moved one.
    if (kept[index] === 1 && nodes[0].parentNode === parent) {
      following = nodes[0];
      continue;
    }
    for (let n = nodes.length - 1; n >= 0; n--) {
      placeBefore(parent, nodes[n], following);
      following = nodes[n];
    }
  }
}

export class NodeLoop {
  private rows = new Map<string, Row>();
  /** The rows in the order the last render put them. */
  private order: Row[] = [];
  /** How a row starts each of the loops inside it. */
  private readonly inner: RowPrototype[];
  /** For a row with loops inside, each slot alone, written at its held target. */
  private readonly slotPlans: PreparedRowPlan[] | null;
  /** Set by a render that made or removed a row. */
  structural = false;
  /** Set by a render in which a row holding a component's tag got new variables. */
  rowsChanged = false;

  constructor(
    private readonly plan: PreparedLoop,
    /**
     * Where the rows stand, and the node they stand before, if any. A loop
     * at the top of a body is given where that body is, which is apart from
     * the page while it mounts and the component's element after.
     */
    private readonly where: Node | (() => Node),
    private readonly anchor: Node | null,
    private readonly prototype: RowPrototype,
    /** The provider the loop is written at the top of: its rows stand in it. */
    private readonly provider: ProviderRecord | null = null,
  ) {
    this.inner = innerPrototypes(prototype, plan.loops);
    this.slotPlans =
      plan.loops.length === 0 && !plan.places
        ? null
        : plan.rowPlan.slots.map((slot) => planOf([{ ...slot, p: [] }], plan.values.length).plan);
  }

  /**
   * Renders the rows. `false` when this render cannot be written as nodes (a
   * value that is no primitive, the loop's place gone from the document):
   * the caller then renders the body another way.
   */
  render(host: LoopHost): boolean {
    return reportOncePerBinding(() => this.renderRows(host));
  }

  private get parent(): Node {
    return typeof this.where === "function" ? this.where() : this.where;
  }

  /** Whether the loop still stands where it was made, in what `inBody` says is the body. */
  standsIn(inBody: (node: Node) => boolean): boolean {
    return (this.anchor === null || this.anchor.parentNode === this.parent) && inBody(this.parent);
  }

  private renderRows(host: LoopHost): boolean {
    const { plan, anchor, parent } = this;
    if (anchor !== null && anchor.parentNode !== parent) return false;

    this.structural = false;
    this.rowsChanged = false;
    const base = host.scope;
    const outer = loopItems(plan.collection(base));
    // A row that is a loop: each outer item gives that loop's rows, read in
    // the outer row's scope, and those are the rows rendered here.
    let items = outer;
    let picks: Array<{ at: number; item: any; index: number; key: string | null }> | null = null;
    if (plan.pick !== null) {
      const pick = plan.pick;
      picks = [];
      items = [];
      for (let at = 0; at < outer.length; at++) {
        const scope: Record<string, any> = Object.create(base);
        scope[plan.iterator] = outer[at];
        if (plan.index !== null) scope[plan.index] = at;
        const inner = loopItems(pick.collection(scope));
        const written = inner.length > 0 && pick.key !== null ? pick.key(scope) : null;
        const outerKey = written != null && written !== "" ? String(written) : null;
        for (let index = 0; index < inner.length; index++) {
          picks.push({ at, item: inner[index], index, key: outerKey });
          items.push(outer[at]);
        }
      }
    }
    const count = items.length;
    const size = plan.values.length;
    const next: Row[] = new Array(count);
    const seen = new Set<string>();
    let changedTags: Element[] | null = null;
    /** For each of `changedTags`, whether its row is one this render made. */
    let changedInMade: boolean[] | null = null;
    // Whether a row kept from the last render now stands before one it stood after.
    let moved = false;
    let lastAt = -1;

    for (let index = 0; index < count; index++) {
      const scope: Record<string, any> = Object.create(base);
      const picked = picks === null ? null : picks[index];
      scope[plan.iterator] = items[index];
      if (plan.index !== null) scope[plan.index] = picked === null ? index : picked.at;
      if (picked !== null) {
        scope[plan.pick!.iterator] = picked.item;
        if (plan.pick!.index !== null) scope[plan.pick!.index] = picked.index;
      }

      const values = new Array(size);
      for (let v = 0; v < size; v++) {
        const value = plan.values[v](scope);
        const mode = plan.rowPlan.modes?.[v];
        if (mode === VALUE_CHILD) reportUnrendered(value, host.writer ?? host.id, plan.sources[v]);
        if (!planWrites(value, mode)) {
          return false;
        }
        values[v] = value;
      }

      const written =
        plan.key !== null
          ? plan.key(scope)
          : plan.keyParts !== null
            ? keyText(plan.keyParts, values)
            : null;
      const named = written != null && written !== "";
      let key = named ? String(written) : `\u0000${index}`;
      // The outer row's rows are told apart by its key, which is the one
      // written on the tag it is, or else its position, and by theirs inside it.
      if (picked !== null) {
        key = `${picked.key !== null ? `\u0002${picked.key}` : `\u0000${picked.at}`}\u0001${named ? key : picked.index}`;
      }
      if (seen.has(key)) {
        host.duplicateKey(key);
        key = `${key}\u0000${index}`;
      }
      seen.add(key);

      const vars: Record<string, any> = host.rowBase ? { ...host.rowBase } : {};
      vars[plan.iterator] = items[index];
      if (plan.index !== null) vars[plan.index] = picked === null ? index : picked.at;
      if (picked !== null) {
        vars[plan.pick!.iterator] = picked.item;
        if (plan.pick!.index !== null) vars[plan.pick!.index] = picked.index;
      }

      let row = this.rows.get(key);
      const made = row === undefined;
      if (row === undefined) {
        const made = this.createRow(host, key, named ? String(written) : null, values, vars);
        if (made === null) return false;
        row = made;
        this.rows.set(key, row);
        this.structural = true;
      } else {
        let changed = plan.rowPlan.controlMask ?? 0;
        const bits = plan.rowPlan.slotBitsByValue;
        const before = row.values;
        for (let v = 0; v < size; v++) {
          if (!Object.is(values[v], before[v])) changed |= bits[v];
        }
        if (changed !== 0 && !this.write(row, values, changed)) return false;
        row.values = values;
        if (row.providers !== null) writeProviders(row.providers, plan.providers!, values);
        if (row.scoped.length > 0 && !shallowEqual(row.vars, vars)) {
          row.vars = vars;
          for (const element of row.scoped) setRowVariables(element, vars);
          if (row.followed) this.rowsChanged = true;
        }
        if (row.at < lastAt) moved = true;
        else lastAt = row.at;
      }

      if (made) host.madeRow?.(row.nodes);
      if (row.refs.length > 0) readRefs(row.refs, scope);
      for (let t = 0; t < row.tags.length; t++) {
        const record = plan.tags[t].record;
        if (handRecord(row.tags[t], record === null ? NO_RECORD : record(scope))) {
          (changedTags ??= []).push(row.tags[t].el);
          (changedInMade ??= []).push(made);
        }
      }
      for (const children of row.children) {
        if (!children.render(host, made)) return false;
        this.structural ||= children.structural;
        this.rowsChanged ||= children.rowsChanged;
      }
      if (row.loops.length > 0) {
        // A row's loops read its scope, and their rows' handlers its variables.
        // What a new row holds is new with it: its own rows are not told of.
        const inside: LoopHost = Object.create(host, {
          scope: { value: scope },
          rowBase: { value: vars },
          madeRow: { value: made ? undefined : host.madeRow },
        });
        for (const loop of row.loops) {
          if (!loop.render(inside)) return false;
          this.structural ||= loop.structural;
          this.rowsChanged ||= loop.rowsChanged;
        }
      }
      next[index] = row;
    }

    if (this.rows.size !== count) {
      for (const [key, row] of this.rows) {
        if (seen.has(key)) continue;
        for (const children of row.children) children.release();
        for (const node of row.nodes) parent.removeChild(node);
        this.rows.delete(key);
        this.structural = true;
      }
    }

    // Rows that changed places: the most rows that kept their order stay,
    // and only the others move. The pass after it then finds them in place.
    if (moved) placeMovedRows(next, parent, anchor);

    // Every row stands where this render put it, also when another script
    // moved the rows: what is not where it belongs is put there.
    // Rows made by this render go in together and first to last, as the
    // parser adds them: a `<select>` shows the first option it is given.
    let following: Node | null = anchor;
    for (let index = count - 1; index >= 0; index--) {
      const row = next[index];
      if (row.at === -1) {
        let first = index;
        while (first > 0 && next[first - 1].at === -1) first--;
        let start = following;
        for (let at = index; at >= first; at--) start = next[at].nodes[0] ?? start;
        for (let at = first; at <= index; at++) {
          next[at].at = at;
          for (const node of next[at].nodes) parent.insertBefore(node, following);
        }
        following = start;
        index = first;
        continue;
      }
      row.at = index;
      const nodes = row.nodes;
      for (let n = nodes.length - 1; n >= 0; n--) {
        const node = nodes[n];
        if (node.nextSibling !== following || node.parentNode !== parent) placeBefore(parent, node, following);
        following = node;
      }
    }

    this.order = next;
    if (changedTags !== null) {
      for (let index = 0; index < changedTags.length; index++) {
        const tag = changedTags[index];
        // A tag no component is mounted at yet is mounted by the pass that
        // follows a render which made rows.
        if (!host.refreshTag(tag)) {
          this.structural = true;
          if (!changedInMade![index]) host.madeRow?.([tag]);
        }
      }
    }
    return true;
  }

  /** Writes the slots `changed` names into a row it has. */
  private write(row: Row, values: any[], changed: number): boolean {
    if (row.targets === null) return applyRowValuePatch(row.root, this.plan.rowPlan, values, changed);
    const slots = this.plan.rowPlan.slots;
    for (let index = 0; index < slots.length; index++) {
      if ((changed & slotBit(index)) === 0) continue;
      const slot = slots[index];
      const target = row.targets[index];
      if (slot.kind === "run") writeTextRun(target as Text, slot.parts, values);
      else if (!applyRowValuePatch(target as Element, this.slotPlans![index], values, 1)) return false;
    }
    return true;
  }

  /** Adds the refs of its rows, and of what stands in them, in order, to `out`. */
  collectRefs(out: NodeRef[]): void {
    for (const row of this.order) {
      for (const ref of row.refs) out.push(ref);
      for (const children of row.children) children.collectRefs(out);
      for (const loop of row.loops) loop.collectRefs(out);
    }
  }

  /** Lets go of the rows: what stands in the page is another renderer's from here on. */
  release(): void {
    for (const row of this.rows.values()) {
      for (const element of row.scoped) setRowVariables(element, null);
      for (const loop of row.loops) loop.release();
      for (const children of row.children) children.release();
    }
    this.rows.clear();
    this.order = [];
  }

  private createRow(
    host: LoopHost,
    key: string,
    named: string | null,
    values: any[],
    vars: Record<string, any>,
  ): Row | null {
    const { plan, prototype } = this;
    let els = prototype.els.map((el) => stampTree(el));
    // Its providers first: the row's paths were counted without them.
    let providers: ProviderRecord[] | null = null;
    let unwrapped: Node[] | null = null;
    if (plan.providers !== null) {
      // A provider that is one of the row's elements leaves what it holds
      // as the row's elements, as the plan counted them.
      const apart = prototype.unwraps ? els[0].ownerDocument.createDocumentFragment() : null;
      if (apart !== null) apart.append(...els);
      providers = takeWrittenProviders(els, plan.providers, values);
      if (providers === null) return null;
      if (apart !== null) {
        unwrapped = Array.from(apart.childNodes);
        els = unwrapped.filter((node): node is Element => node.nodeType === Node.ELEMENT_NODE);
        if (els.length === 0) return null;
        els[0].removeAttribute("key");
      }
    }
    const root: RowRoot = els.length === 1 ? els[0] : els;
    if (!applyRowValuePatch(root, plan.rowPlan, values, plan.fullMask)) return null;

    const tags: Tag[] = [];
    if (prototype.prepare || host.writerNode !== undefined) {
      const holder = els[0].ownerDocument.createDocumentFragment();
      holder.append(...els);
      if (host.writerNode !== undefined) claimChildren(holder, host.writerNode);
      if (prototype.prepare) prepareNativeTree(holder, host.node);
      for (const tag of plan.tags) {
        const at = elementAt(root, tag.p);
        if (at === null) return null;
        // The row evaluates the record; the element carries no code for it.
        removeBinding(at, TAG_RECORD);
        tags.push({ el: at, record: null, callbacks: null });
      }
    }

    const refs = plan.refs.length === 0 ? [] : takeRefs(root, plan.refs, host.writer ?? host.id);
    if (refs === null) return null;

    // Each loop inside the row stands where its template was written: its
    // rows go before what follows it, or an empty text node in its place.
    // Paths are read while every template stands; the rows take their place.
    let targets: Node[] | null = null;
    if (this.slotPlans !== null) {
      targets = [];
      for (const slot of plan.rowPlan.slots) {
        const element = elementAt(root, slot.p);
        const target = element === null ? null : slot.kind === "run" ? element.childNodes[slot.n] : element;
        if (target == null) return null;
        targets.push(target);
      }
    }
    const templates: Element[] = [];
    for (const loop of plan.loops) {
      const template = elementAt(root, loop.path);
      if (!isLoopTemplate(template) || template.parentNode === null) return null;
      templates.push(template);
    }
    const loops: NodeLoop[] = templates.map((template, index) => {
      let anchor: Node | null = template.nextSibling;
      if (anchor === null || isLoopTemplate(anchor) || anchor instanceof Comment) {
        anchor = template.ownerDocument.createTextNode("");
        template.after(anchor);
      }
      return new NodeLoop(plan.loops[index], template.parentNode!, anchor, this.inner[index], providerOf(template));
    });
    for (const template of templates) template.remove();

    // The children a `<slot>` places here: this row's own copy, in their
    // writer's scope. Their handlers are their writer's, not the row's.
    const children: RowChildren[] = [];
    if (plan.places) {
      for (const place of placesIn(els)) {
        const made = host.placedChildren?.(placeOf(place)!, place.parentNode!) ?? null;
        if (made === null) {
          for (const done of children) done.release();
          return null;
        }
        if (made.hasEvents) {
          for (const node of made.nodes.children) host.handlerElements(node);
        }
        // A provider of the row that held the place holds what is placed
        // there: the children read the row's value, as written.
        const provider = providerOf(place);
        if (provider !== null) holdProviderAtTop(Array.from(made.nodes.childNodes), provider);
        place.replaceWith(made.nodes);
        children.push(made);
      }
    }
    if (named !== null) setRowKey(els[0], named);

    const scoped: Element[] = [];
    for (let index = 0; index < tags.length; index++) {
      if (plan.tags[index].row) scoped.push(tags[index].el);
    }
    const followed = scoped.length > 0;
    if (plan.hasEvents) {
      for (const el of els) {
        for (const element of host.handlerElements(el)) scoped.push(element);
      }
    }
    for (const element of scoped) setRowVariables(element, vars);
    const document = els[0].ownerDocument;
    const nodes: Node[] =
      unwrapped ??
      prototype.nodes.map((node) => (typeof node === "number" ? els[node] : document.createTextNode(node)));
    if (this.provider !== null) holdProviderAtTop(nodes, this.provider);
    return { key, at: -1, root, nodes, values, vars, scoped, followed, tags, loops, targets, children, providers, refs };
  }
}
