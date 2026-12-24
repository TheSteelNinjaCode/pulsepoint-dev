import { fileOfSite } from "./ComponentTemplates.js";
/**
 * The component boundary: what marks a run of DOM as one component.
 *
 * A component is its element. A live element's identity is private state;
 * between a render and the tree it becomes, the element names the tag site
 * it was written at in the mark its props record travels under (`siteOf`),
 * until prepareNativeTree moves both into the identity map.
 * Mount discovery, event ownership, scope resolution and traversal stops
 * read identity through this module.
 *
 * A component's tag is its element, where it is written, also where the
 * HTML parser would move it (a table): markup is built from its tokens. See
 * `markHost` and `setBoundaryMarkup`.
 *
 * The `ComponentBoundary` interface is the instance-side half: the handle a
 * `Component` holds on its own boundary, implemented by `ElementBoundary`.
 */

import { buildTree, MarkupError } from "./MarkupTree.js";
import { isNativeEventAttributeName, type ScopeBundle } from "./utils.js";
import { TAG_RECORD } from "./constants.js";
import { clearMark, marksIn, markOf, setMark } from "./TagMarks.js";
import type { TreeNode } from "./ComponentTree.js";
import type { ContextNode } from "./ContextManager.js";

/**
 * What a component's element says between a render and the tree it becomes:
 * the tag site it was written at, then the record of what the tag wrote
 * (`<site> <record>`, the record absent for a tag that wrote nothing). It is
 * the value of TAG_RECORD, the one mark such an element carries. Another
 * library's custom element carries only a record, which never starts so.
 */
export function siteOfMark(value: string | null): string | null {
  if (!value || value.charCodeAt(0) === 123 /* { */) return null;
  const end = value.indexOf(" ");
  return end > 0 ? value.slice(0, end) : null;
}
/** The record a component's mark carries, or `""`. */
export const recordOfMark = (value: string): string => value.slice(value.indexOf(" ") + 1);
/** The tag site `element` was written at, while it still says so itself. */
export const siteOf = (element: Element): string | null => siteOfMark(markOf(element));

/** The tag sites whose children read the row of the loop the tag is written in. */
const rowReadingSites = new Set<string>();
/** Says that the children of the tag written at `site` read its loop row. */
export const siteReadsRow = (site: string): void => {
  rowReadingSites.add(site);
};
/** Whether the children of the tag `element` stands for read its loop row. */
export const readsRow = (element: Element): boolean => {
  const site = siteOf(element);
  return site !== null && rowReadingSites.has(site);
};

/**
 * Who wrote a node, where that is not the component rendering it: the
 * component whose script its handlers run in, whose refs it names, and (for
 * a component's tag) whose scope evaluates the props the tag carries. Held
 * here, on the node, and never written in markup.
 *
 * Children are markup of the file they are written in. A component that is
 * passed children renders them where its `<slot />` is, and records their
 * writer on their nodes as it makes them (`claimChildren`).
 */
/**
 * Who wrote a node: the component itself, or, where it has not mounted yet
 * (the handlers a definition writes on a component's own root), the site its
 * tag was written at, which names it among the components above.
 */
export type Writer = TreeNode | string;
type Writers = { handlers?: Writer; refs?: Writer; props?: Writer };
/** How a message names a writer: its component's id, or the site. */
export const writerId = (writer: Writer | null): string | null =>
  writer === null || typeof writer === "string" ? writer : writer.id;
const writers = new WeakMap<Element, Writers>();
const written = (element: Element): Writers => {
  let entry = writers.get(element);
  if (!entry) writers.set(element, (entry = {}));
  return entry;
};
/** The component whose scope runs the handlers written on `element`, if not the one rendering it. */
export const handlerOwnerOf = (element: Element): Writer | null => writers.get(element)?.handlers ?? null;
/** The component whose refs `element` names, if not the one rendering it. */
export const refOwnerOf = (element: Element): Writer | null => writers.get(element)?.refs ?? null;
/**
 * The component that wrote the tag `element` became, when another component
 * renders it: its props are evaluated in that writer's scope, and children
 * the writer hands it are the writer's fresh copy.
 */
export const propsOwnerOf = (element: Element): Writer | null => writers.get(element)?.props ?? null;

/**
 * Records `writer` on the nodes under `root`: children it wrote, which
 * another component is about to place. Called while a component's tag among
 * them still names its site, so before `prepareNativeTree`.
 */
export function claimChildren(root: ParentNode, writer: Writer): void {
  const walker = ((root as Node).ownerDocument ?? document).createTreeWalker(root as Node, 1 /* SHOW_ELEMENT */);
  let node = walker.nextNode();
  while (node) {
    if (recordWriter(node as Element, writer)) {
      // What a component among them holds is its own.
      let next = walker.nextSibling();
      while (!next && walker.parentNode()) next = walker.nextSibling();
      node = next;
      continue;
    }
    node = walker.nextNode();
  }
}

/** Records `writer` on one node of its children; answers whether the node is a component. */
function recordWriter(element: Element, writer: Writer): boolean {
  const isBoundary = siteOf(element) !== null;
  const ref = element.getAttribute("pp-ref");
  // A component's own root names its own ref bare; one its caller forwards
  // onto it is braced.
  if (ref !== null && !(isBoundary && !isCallerRef(ref))) {
    written(element).refs = writer;
  }
  if (isBoundary) {
    written(element).props = writer;
    return true;
  }
  for (const name of element.getAttributeNames()) {
    if (isNativeEventAttributeName(name, element)) {
      written(element).handlers = writer;
      break;
    }
  }
  return false;
}

/** Whether a `pp-ref` on a component's element is its caller's: `{ref}`, not the root's own bare name. */
export const isCallerRef = (ref: string | null): boolean => ref !== null && ref.trimStart().startsWith("{");

/**
 * The variables of the loop row an element is written in, for the elements
 * that read them: one carrying a handler, and a component's tag.
 */
const rowVariables = new WeakMap<Element, Record<string, any>>();
export const rowVariablesOf = (element: Element): Record<string, any> | undefined => rowVariables.get(element);
export function setRowVariables(element: Element, variables: Record<string, any> | null): void {
  if (variables === null) rowVariables.delete(element);
  else rowVariables.set(element, variables);
}

/**
 * The props a script handed a component's element (`element.props = {…}`),
 * as a tag hands them in markup. Values keep their JavaScript types.
 */
const handed = new WeakMap<Element, Record<string, unknown>>();
export const handedProps = (element: Element): Record<string, unknown> | undefined => handed.get(element);
export function handProps(element: Element, record: unknown): void {
  if (record !== null && typeof record === "object") handed.set(element, { ...(record as Record<string, unknown>) });
  else handed.delete(element);
}

/** Components' elements in a tree built from what a render wrote; a live element is not found this way. */
export const componentsMarkedIn = (root: ParentNode): Element[] => marksIn(root).filter((element) => siteOf(element) !== null);

/**
 * What the renderer keeps about an element for itself, beside the maps
 * above: private state, never a property of the element (K4).
 */
export type ElementState = {
  /** The id the server or the identity mint first gave this boundary. */
  baseId?: string;
  /** The id the mint settled on, when it differs from the base. */
  runtimeId?: string;
  /**
   * The place in the context tree a component is created under: handed with
   * its scope, read when it mounts.
   */
  contextParent?: ContextNode;
  /**
   * The scope its parent's render hands a nested element: its tag's props
   * are evaluated in it. The element mounts once it holds this and is
   * connected, whichever comes second (`mountElement` in `ts/Component.ts`).
   */
  handed?: {
    bundle?: ScopeBundle;
    parent?: object;
    /** The render putting its body in the page mounts it: `connectedCallback` leaves it. */
    awaited?: boolean;
  };
  /** The tag's bindings, by name, as its writer wrote them. */
  rawBindings?: Record<string, string>;
  /** Values a server wrote whose braces are data, never expressions. */
  literalAttrs?: Set<string>;
  /** Each native event's handler, the code it runs and the file that wrote it. */
  events?: Map<string, { code: string; owner: string; handler: (event: Event) => void }>;
  /** The render an edit of this control causes leaves its text and caret alone. */
  preserveSelection?: boolean;
  /** Flushes deferred input renders when the control is left. */
  deferredInputBlurFlush?: () => void;
  /** A focused date input's value, written when it is left. */
  deferredValue?: unknown;
  deferredBlurHandler?: () => void;
  capturedRefBindingId?: string;
  plainRefBindingId?: string;
};
const elementStates = new WeakMap<Element, ElementState>();
/** The renderer's private state of `element`, made on first use. */
export function stateOf(element: Element): ElementState {
  let state = elementStates.get(element);
  if (state === undefined) elementStates.set(element, (state = {}));
  return state;
}

const nativeIds = new WeakMap<Element, string>();
let nativeSequence = 0;

// Template bodies stay detached until their own scope has rendered them.
// The element carries identity, never its serialized compiler record.
const plans = new WeakMap<Element, Element>();
export function takeNativePlan(element: Element): Element | undefined {
  const plan = plans.get(element);
  plans.delete(element);
  return plan;
}

// Props, projection and row scope belong to a render, not to HTML. Move
// them off parsed nodes before insertion and transfer them on a keyed match.
const bindings = new WeakMap<Element, Map<string, string>>();
export function bindingNames(element: Element): string[] {
  const names = element.getAttributeNames();
  const hidden = bindings.get(element);
  if (hidden) names.push(...hidden.keys());
  if (markOf(element) !== null) names.push(TAG_RECORD);
  if (keys.has(element) && !valueKeys.has(element)) names.push("key");
  return names;
}
/**
 * Whether `element` carries nothing a prop is read from: no attribute, no
 * binding held for it and no record's mark. Its props are then the record
 * it was handed and nothing else.
 */
export function carriesNoBinding(element: Element): boolean {
  if (element.hasAttributes() || markOf(element) !== null) return false;
  const hidden = bindings.get(element);
  return hidden === undefined || hidden.size === 0;
}
export function bindingValue(element: Element, name: string): string | null {
  if (name === "key") return keyOf(element);
  if (name === TAG_RECORD) return markOf(element);
  return bindings.get(element)?.get(name) ?? element.getAttribute(name);
}
/**
 * What a `<Ctx.Provider>` said, held by the nodes it wraps: the captures of
 * its context and value in the render that wrote it, its place in the file,
 * and the provider it is written inside. A provider is no node of the page:
 * the nodes it wrapped stand where it stood, and each one at the top of it
 * holds this. `node` is its place in the context tree, kept across renders
 * by the live nodes that hold it.
 */
export type ProviderRecord = {
  token: string;
  value: string;
  site: string;
  parent: ProviderRecord | null;
  node?: ContextNode;
};
const providers = new WeakMap<Node, ProviderRecord>();

/** The provider `node` stands at the top of, or `null`. */
export const providerOf = (node: Node): ProviderRecord | null => providers.get(node) ?? null;
/** Gives `node` the provider it stands at the top of: a planned body's, which no render wrote. */
export const holdProvider = (node: Node, record: ProviderRecord): void => {
  providers.set(node, record);
};

/**
 * A row's `key` names it to the renderer, as it does in React, and is no
 * attribute of the element: a render writes it in markup, and it is kept
 * here once that markup is a tree about to be shown.
 */
const keys = new WeakMap<Element, string>();
/** The key `element` was rendered with, or `null`. */
export function keyOf(element: Element): string | null {
  return keys.get(element) ?? element.getAttribute("key");
}
export function setKeyOf(element: Element, key: string): void {
  keys.set(element, key);
  valueKeys.delete(element);
  element.removeAttribute("key");
}
/**
 * The key of a row made as nodes: a value its loop evaluated, so braces in
 * it are data. A key written on a tag is an expression until it is evaluated.
 */
const valueKeys = new WeakSet<Element>();
export function setRowKey(element: Element, key: string): void {
  setKeyOf(element, key);
  valueKeys.add(element);
}
export function setBinding(element: Element, name: string, value: string): void {
  if (name === TAG_RECORD) {
    setMark(element, value);
    return;
  }
  let hidden = bindings.get(element);
  if (!hidden) bindings.set(element, hidden = new Map());
  hidden.set(name, value);
}
export function removeBinding(element: Element, name: string): void {
  if (name === "key") keys.delete(element);
  if (name === TAG_RECORD) clearMark(element);
  else if (!bindings.get(element)?.delete(name)) element.removeAttribute(name);
}

/**
 * Takes what a render wrote for the runtime off its elements: each component
 * element keeps its id and its body as private state, and carried bindings
 * leave the attributes.
 * `renderer` is the component whose render this is: it wrote every node
 * that is not among children it was passed.
 */
export function prepareNativeTree(root: ParentNode, renderer: Writer): void {
  for (const element of componentsMarkedIn(root)) {
    const mark = markOf(element)!;
    const id = siteOfMark(mark);
    if (id === null) continue;
    // Inside `<svg>` a loop's `<template>` is SVG's element, which holds its
    // rows as children: they are what each row is copied from, and a row's
    // copy is prepared when the loop makes it.
    if (inRowTemplate(element, root)) continue;
    // Handlers on a component's own root are its own: a tag carries none,
    // since what a tag carries is props. A ref its caller wrote on the tag
    // names a variable of whoever wrote the tag.
    for (const name of element.getAttributeNames()) {
      if (isNativeEventAttributeName(name, element)) {
        written(element).handlers = id;
        break;
      }
    }
    if (
      isCallerRef(element.getAttribute("pp-ref")) &&
      refOwnerOf(element) === null
    ) {
      written(element).refs = renderer;
    }
    nativeIds.set(element, id);
    // The record stays under the mark, held on the element.
    const record = recordOfMark(mark);
    if (record === "") clearMark(element);
    else setMark(element, record);
    const plan = element.ownerDocument.createElement("div");
    nativeIds.set(plan, id);
    while (element.firstChild) plan.appendChild(element.firstChild);
    plans.set(element, plan);
  }
  // A custom element of another library keeps the mark of its values as
  // far as the live element, where they are given to it and the mark is
  // taken off.
  for (const element of root.querySelectorAll("*")) {
    const key = element.getAttribute("key");
    if (key !== null) setKeyOf(element, key);
  }
}

/** Whether `element` stands in a loop's `<template>` under `root`: one that is no HTML template, whose rows are its children. */
function inRowTemplate(element: Element, root: ParentNode): boolean {
  for (let at = element.parentNode; at !== null && at !== root; at = at.parentNode) {
    if ((at as Element).localName === "template") return true;
  }
  return false;
}

/**
 * An empty holder for the body of the component `id`, as the one its
 * element mounted from: what `fillBoundary` fills when the body is mounted
 * again (`Component.remountBody`).
 */
export function freshNativePlan(id: string): Element {
  const plan = document.createElement("div");
  nativeIds.set(plan, id);
  return plan;
}

export function attachNativeBoundary(host: HTMLElement): string {
  const id = `native_${++nativeSequence}`;
  nativeIds.set(host, id);
  const plan = document.createElement("div");
  nativeIds.set(plan, id);
  plans.set(host, plan);
  return id;
}

/**
 * `host` is no component any more: nothing of the identity it had stays,
 * so one that mounts there again is a new one, at a site of its own.
 */
export function detachNativeBoundary(host: HTMLElement): void {
  nativeIds.delete(host);
  const state = elementStates.get(host);
  if (state === undefined) return;
  delete state.baseId;
  delete state.runtimeId;
  delete state.contextParent;
  delete state.handed;
}

export function isNativeBoundary(element: Element): boolean {
  return nativeIds.has(element);
}

export type BoundaryElement = HTMLElement | SVGElement;

/** Is this node an element boundary root? */
export function isBoundaryElement(node: Node | null): node is BoundaryElement {
  return (
    (node instanceof HTMLElement || node instanceof SVGElement) &&
    (nativeIds.has(node) || siteOf(node) !== null)
  );
}

/** The boundary id an element carries, or `null` when it is not a boundary. */
export function boundaryIdOf(element: Element): string | null {
  return nativeIds.get(element) ?? siteOf(element);
}

export function setBoundaryIdOf(element: Element, id: string): void {
  if (nativeIds.has(element)) nativeIds.set(element, id);
  else setMark(element, `${id} ${recordOfMark(markOf(element) ?? "")}`);
}

/**
 * The nearest boundary at or above `element` — the boundary that owns it,
 * counting the element itself when it is one.
 */
export function closestBoundary(element: Element): BoundaryElement | null {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (isBoundaryElement(node)) return node;
  }
  return null;
}

/**
 * The id of the component a handler on `element` is written in. The walk
 * goes up from `element` (from its parent when `element` is itself a
 * boundary root, whose attributes its parent writes) and stops at the first
 * boundary.
 */
export function logicalOwnerId(element: Element): string | null {
  let node: Element | null = element;
  if (isBoundaryElement(element)) node = element.parentElement;
  for (; node; node = node.parentElement) {
    if (isBoundaryElement(node)) return boundaryIdOf(node);
  }
  return null;
}

/**
 * Where a component's tag stands. A component's tag is its element,
 * everywhere: markup is built from its tokens (`ts/MarkupTree.ts`), which
 * makes each element where it is written, also inside a table, where the
 * HTML parser would move it out. Some tags stand where an element of ours
 * needs a word more (`markHost`): a component of rows, cells or shapes, an
 * `<x-dynamic>`, and a `<slot>` that hands its children values. Once the
 * markup is built (`settleHosts`), such a tag under a table lays out as its
 * rows and cells (`display: contents`, from a stylesheet), and inside `<svg>`,
 * where no HTML element renders, it is SVG's own grouping element, `<g>`.
 */

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/** The sites whose tag stands where an element of ours needs a word more. */
const hostSites = new Set<string>();
/** Says that the tag written at `site` is such a tag. */
export const markHost = (site: string): void => {
  hostSites.add(site);
};

/**
 * Parents under which no element of ours can live. A `<select>` lists only
 * the `<option>`s that are its children or an `<optgroup>`'s, and a
 * `<colgroup>` only its own `<col>`s, so an element there would take the
 * options or columns out of the control. A component that needs one cannot
 * stand there: one whose markup is a single `<option>` or `<col>` with no
 * binding of its own is that element, and can.
 */
const UNHOSTABLE_PARENTS = new Set(["select", "optgroup", "colgroup"]);
const SVG_TEXT = new Set(["text", "tspan", "textPath"]);

/** Every host tag under `root`, in document order, through templates, with the parent it stands in. */
function collectHosts(root: ParentNode, hostParent: Element | null, out: Array<[Element, Element | null, string]>): void {
  for (const element of marksIn(root)) {
    const site = siteOf(element);
    // A tag's own element is none of SVG's: inside an `<svg>` every tag is settled.
    if (site !== null && (hostSites.has(site) || (element.namespaceURI === SVG_NAMESPACE && element.localName.includes("-")))) {
      out.push([element, element.parentElement ?? hostParent, site]);
    }
  }
  for (const template of Array.from(root.querySelectorAll("template"))) {
    // A template's contents sit in the content model of the template's own parent.
    if (template instanceof HTMLTemplateElement) collectHosts(template.content, template.parentElement ?? hostParent, out);
  }
}

/** Settle each host tag under `root` where it stands; see `markHost`. */
export function settleHosts(root: ParentNode): void {
  const hosts: Array<[Element, Element | null, string]> = [];
  collectHosts(root, null, hosts);
  for (const [host, parent, site] of hosts) {
    if (parent !== null && parent.namespaceURI !== SVG_NAMESPACE && UNHOSTABLE_PARENTS.has(parent.localName)) {
      const where = `<${parent.localName}>`;
      console.error(
        `[PP-ERROR] Component <${host.localName}>${fileOfSite(site) ? ` (${fileOfSite(site)})` : ""} was not mounted: ${where} takes no element but its own, so a component of several nodes, or one with a binding on its root, cannot stand there. Write the component as a single root element with no binding on it, or move its state into the component that renders the ${where}.`,
        { component: site },
      );
      host.remove();
      continue;
    }
    if (host.namespaceURI === SVG_NAMESPACE) {
      // Inside SVG's text the element that groups is `<tspan>`.
      const grouping = parent !== null && SVG_TEXT.has(parent.localName) ? "tspan" : "g";
      const group = (host.ownerDocument ?? document).createElementNS(SVG_NAMESPACE, grouping);
      for (const name of host.getAttributeNames()) group.setAttribute(name, host.getAttribute(name)!);
      const mark = markOf(host);
      if (mark !== null) setMark(group, mark);
      group.append(...Array.from(host.childNodes));
      host.replaceWith(group);
      continue;
    }
    layOutAsChildren(host.localName);
  }
}

const TABLE_PARENTS = new Set(["table", "thead", "tbody", "tfoot", "tr"]);

/**
 * An element a script made and put in the page stands where the script put
 * it. Under a table it lays out as its rows and cells, as a tag written
 * there does; under an element that takes none but its own it cannot mount,
 * which is said. False for one that cannot.
 */
export function standsWhereMade(element: Element, file: string): boolean {
  const parent = element.parentElement;
  if (parent === null || parent.namespaceURI === SVG_NAMESPACE) return true;
  if (UNHOSTABLE_PARENTS.has(parent.localName)) {
    const where = `<${parent.localName}>`;
    console.error(
      `[PP-ERROR] Component <${element.localName}> (${file}) was not mounted: ${where} takes no element but its own, so a component's element cannot stand there. Render what the ${where} holds in the component that renders it, or write the tag in that component's markup.`,
    );
    return false;
  }
  if (TABLE_PARENTS.has(parent.localName)) layOutAsChildren(element.localName);
  return true;
}

/**
 * The rules that give such a tag no box of its own, so its rows and cells
 * lay out as its parent's: `:where(x-table-rows) { display: contents }`. A
 * rule and not an inline style: the element carries nothing its author did
 * not write, and with no specificity any rule of the author's wins.
 */
const laidOut = new Set<string>();
/**
 * One sheet per document that holds a component: a constructed sheet can be
 * adopted only by the document it was made for, so a component moved to
 * another document (`adoptedCallback`) gets that document's own.
 */
const hostRules = new WeakMap<Document, CSSStyleSheet>();

const hostRule = (tag: string): string => `:where(${tag.replace(/[^a-z0-9-]/g, "\\$&")}) { display: contents }`;

function layOutAsChildren(tag: string): void {
  // A `<slot>` generates no box of its own in any browser.
  if (tag === "slot" || laidOut.has(tag)) return;
  laidOut.add(tag);
  const sheet = hostRules.get(document);
  if (sheet) sheet.insertRule(hostRule(tag));
  else adoptHostRules(document);
}

/**
 * Gives `doc` the rules of every tag laid out as its children so far, once:
 * for the page's own document, and for one a component was moved to.
 */
export function adoptHostRules(doc: Document): void {
  if (laidOut.size === 0 || hostRules.has(doc)) return;
  const Sheet = doc.defaultView?.CSSStyleSheet ?? CSSStyleSheet;
  let sheet: CSSStyleSheet;
  try {
    sheet = new Sheet();
    for (const tag of laidOut) sheet.insertRule(hostRule(tag));
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
  } catch {
    // A document with no window of its own may refuse a sheet made by
    // another's constructor; its components then lay out with a box.
    return;
  }
  hostRules.set(doc, sheet);
}

const refused = new Set<string>();

/**
 * Build `html` into `template`: the one way the runtime turns markup into a
 * tree. Every element stands where it is written (`buildTree`). Markup that
 * only the parser's repairs make into a tree is reported once and builds
 * nothing.
 */
export function setBoundaryMarkup(
  template: HTMLTemplateElement,
  html: string,
): void {
  let fragment: DocumentFragment | null = null;
  try {
    fragment = buildTree(html).fragment;
  } catch (error) {
    if (!(error instanceof MarkupError)) throw error;
    if (!refused.has(html)) {
      refused.add(html);
      console.error(`[PP-ERROR] Markup was not built: ${error.message}. Write it as the tree it is meant to be.`, {
        markup: html.length > 200 ? `${html.slice(0, 200)}…` : html,
      });
    }
  }
  template.content.replaceChildren(...(fragment === null ? [] : Array.from(fragment.childNodes)));
}

/**
 * The handle a `Component` holds on its own boundary.
 *
 * Identity and the enclosing boundary go through here, so
 * what a boundary is stays defined in this module.
 */
export interface ComponentBoundary {
  /** The boundary's root element: the component's tag, or its own root where no tag can stand. */
  readonly host: BoundaryElement;

  getId(): string | null;
  setId(id: string): void;

  /** The boundary that encloses this one, by DOM position. */
  parentBoundaryElement(): BoundaryElement | null;
}

/** The element-anchored boundary: the component's own element. */
export class ElementBoundary implements ComponentBoundary {
  constructor(readonly host: BoundaryElement) {}

  getId(): string | null {
    return boundaryIdOf(this.host);
  }

  setId(id: string): void {
    setBoundaryIdOf(this.host, id);
  }

  parentBoundaryElement(): BoundaryElement | null {
    return this.host.parentElement
      ? closestBoundary(this.host.parentElement)
      : null;
  }
}
