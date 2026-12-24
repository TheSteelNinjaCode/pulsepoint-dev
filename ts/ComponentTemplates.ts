/**
 * Component definitions for browser-registered hosts.
 *
 * A server registers each component once — its template, and the tags that
 * template may use — and writes a component where it is used as a plain tag
 * with its props and children, as JSX does:
 *
 *   <x-card title="{name}"><b>{count}</b></x-card>
 *
 * The element is the component. The markup of the component that writes the
 * tag holds the tag, its props and the children it passes, and nothing of
 * what the tag's component renders: the element fills itself from its
 * definition when it mounts (`fillBoundary`). A definition is prepared once
 * per place its tag is written and parsed once per shape of children; each
 * element mounts from a copy of those nodes, the children it was given moved
 * in as the nodes they already are.
 *
 * Props are evaluated in the writer's scope. Between its own stages the
 * runtime still names a boundary and the owner of a run of children in the
 * markup it compiles; `prepareNativeTree` moves those into private state
 * before an element enters the document.
 *
 * A component whose root the HTML parser places itself — a row, a cell, an
 * option, an SVG shape — takes no `<x-…>` around it. When its markup is one
 * such element with no binding on it, that element is the component's and
 * mounts from what it holds; otherwise the component mounts on a wrapper that
 * stays out of layout. Either way it fills from its definition as any other.
 *
 * What a tag may carry besides props:
 *   - `key`      the instance's identity among its siblings;
 *   - `pp-ref`   a ref to the instance's root element;
 *   - children   placed at the template's `<slot />`. A child with
 *                `slot="name"` goes to `<slot name="name" />`, and a
 *                `<slot>` with content of its own renders that content when
 *                it is given none. `pp.props.children` is `true` when the
 *                tag has children.
 *
 * A render prop: a `<slot>` hands values to the children it places, and the
 * children name the ones they take. The rest of what they read stays their
 * writer's.
 *
 *   List:  <template pp-for="row in pp.props.rows">
 *            <li key="{row.id}"><slot row="{row}" /></li>
 *          </template>
 *   Page:  <x-list rows="{rows}"><template let="row">{row.name} of {total}</template></x-list>
 *
 * A component chosen by a value: `<x-dynamic is="{kind}" … />` renders the
 * component whose name `kind` is (`Card`, `card` or `x-card`), with the tag's
 * other props and its children, and nothing for any other value. A different
 * value mounts a different component, fresh. The name is looked up among the
 * tags imported where `<x-dynamic>` is written, then among every component
 * the page was sent — so a component can be handed down as a prop:
 * `<x-box as="Link">` and, in Box, `<x-dynamic is="{pp.props.as}">`.
 *
 * Spread is written as JSX writes it. On a component's tag, `<x-card
 * {...rest}>` makes every key of the object a prop, and a prop written by
 * name wins over the same key. On an element, `<span {...rest}>` writes one
 * attribute per key. Style is the `style` attribute: `style="{expr}"`.
 *
 * What a tag writes reaches its component as one record, built in the
 * writer's scope when the writer renders (`TagProps.ts`): the tag's element
 * names the record and carries no prop of its own.
 *
 * A named slot a tag fills is also a prop that says so: `pp.props.header` is
 * `true` when the tag has a `slot="header"` child, as `header &&` reads a
 * `header={<h1/>}` prop in JSX.
 */
import { resolveRegistry } from "./ClientCode.js";
import { adoptMarkup, withServerNodes } from "./Hydration.js";
import { scopeStyle } from "./ComponentStyles.js";
import { neutralizeComponentScripts } from "./ComponentScript.js";
import {
  copyTree,
  markOf,
  PLACE,
  placeComment,
  placeOf,
  setMark,
  setPlace,
  setWrittenAttrs,
  writtenAttrsOf,
  setStandsAsRow,
  stampTree,
} from "./TagMarks.js";
import { parkInertUrlAttributes } from "./InertUrlAttributes.js";
import { builtAsShapes } from "./MarkupTree.js";
import { keyOf, markHost, setBoundaryMarkup, settleHosts, siteOfMark, siteReadsRow } from "./ComponentBoundary.js";
import { ownerFrom, type TreeNode } from "./ComponentTree.js";
import { decodeBraceEntities, decodeHtmlEntities, kebabToCamelCase, replaceBracedExpressions } from "./utils.js";
import { AstParser } from "./AstParser.js";
import { TemplateCompiler } from "./TemplateCompiler.js";
import { SPREAD } from "./TagProps.js";
import { BOOL_ATTRS, COMPONENT_TAG_PREFIX, ELEMENT_SPREAD_ATTR } from "./constants.js";

/** The children a tag passes, as the component that places them holds them. */
export type OwnedChild = {
  ownerId: string;
  /** The children as nodes; each element that holds them renders a copy. */
  nodes: DocumentFragment;
  contextTag: string | null;
  /**
   * Names the children read from the component that places them, beside
   * their writer's scope: a render prop's parameters. Each is a prop of the
   * boundary hosting the template (`<slot row="{row}">` + `<template let="row">`).
   */
  lets?: string[];
  /** The variables they read from the row of the loop their tag is written in; see RowRead. */
  row?: RowRead;
  /**
   * Children of another writer standing among these, by the comment that
   * marks each: what a component above was given and passes on
   * (`<x-inner><h3>{title}</h3><slot /></x-inner>`). Each is rendered in its
   * own writer's scope.
   */
  passThrough?: Map<string, OwnedChild>;
};

/**
 * Names children of a tag written in a loop read from the row, which the
 * tag's element holds: `site` is the tag's. What the tag passes is then the
 * same for every row, and only the row differs.
 */
export type RowRead = { site: string; names: string[] };

export interface ComponentDefinition {
  plan?: [string, ...number[]];
  values?: string[];
  /** The component's markup, as its author wrote it. */
  template: string;
  /** Tag name → definition key, for the tags this template may use. */
  imports?: Record<string, string>;
}

export interface AppDescription {
  registry?: string;
  params?: Record<string, string | string[]>;
  components: Record<string, ComponentDefinition>;
  /** The route on screen, outermost layout first and the page last. */
  route: Array<{ component: string }>;
  /** The app's `loading.html` files, each with the path of its folder (`/users/[id]`). */
  loading?: Array<{ path: string; markup: string }>;
}

/** Marks the inert `<script type="application/json">` holding an app. */
export const APP_SCRIPT_ATTR = "pp-app";
/** The tag that renders the component its `is` prop names. */
export const DYNAMIC_TAG = "x-dynamic";
/** The loop variable a dynamic tag's chosen component is keyed by. */
const DYNAMIC_VARIABLE = "ppIs";

/**
 * Stands in a run of children where a `<slot>` of their writer was written:
 * what the writer holds for that slot goes there (`PASS_MARK` in NodeChildren).
 */
const PASS_PREFIX = "__PP_PASS_TPL_";

const definitions = new Map<string, ComponentDefinition>();

/**
 * What a boundary is filled from when it mounts, by the id its tag was given
 * where it is written. A component's markup is never written into the markup
 * of the component using it: the tag is, with the children it passes, and the
 * element takes its definition's markup when it mounts.
 */
type Site =
  /**
   * A component's tag. `standalone`: an element the page created itself.
   * `inner`: the element is the definition's own root (a row, a cell, an
   * option), so it mounts from what that root holds.
   */
  | ({ kind: "component"; key: string; standalone?: boolean; inner?: boolean } & Passed)
  /** `<x-dynamic>`: the component its value names, looked up from `scope`. */
  | ({ kind: "dynamic"; scope: Scope } & Passed)
  /** Children a `<slot>` hands values to: those `name`d, as the instance written at `owner` holds them. */
  | { kind: "slot"; name: string; owner: string };
const sites = new Map<string, Site>();

/**
 * The children a tag passes: a record the site keeps, never markup. They are
 * the same for every element the tag becomes, and the markup around the tag
 * has none of them. Absent for an element the page created itself.
 */
interface Passed {
  /** One run of children per slot the tag fills. */
  runs?: Run[];
  /** The slots the tag fills with whatever its writer was given. */
  passes?: Pass[];
}

/** A run of children for one slot, as the component that wrote the tag wrote them. */
interface Run {
  slot: string;
  /** The id their writer is written with: they read its scope. */
  ownerId: string;
  /** Names the children take from the `<slot>` that places them. */
  lets: string[];
  /** The variables they read from their tag's loop row. */
  row?: RowRead;
  /** Their nodes, taken from their writer's definition tree; a `<slot>` of the writer's own is a place numbering `refs`. */
  nodes: DocumentFragment;
  refs: Reference[];
  /** Their hosts settled and their references located, once, when the first element mounts from them; see `parsedRun`. */
  settled?: true;
  /** What every element holds, when no reference makes it the instance's own. */
  held?: Given;
}

/**
 * The writer's own `<slot>` among children it passes to a tag
 * (`<x-panel><h2>…</h2><slot /></x-panel>`): what the writer holds for
 * `name` goes there, read from its instance when the tag's element mounts,
 * so the writer's markup says the same for every instance of it.
 */
interface Reference {
  name: string;
  /** What the `<slot>` holds itself, for a writer that was given nothing. */
  fallbackNodes: DocumentFragment;
  /** The element the `<slot>` stands in, when it is one of the run's own. */
  context?: string;
  /**
   * The values the `<slot>` hands its children (`<slot row="{row}" />`), and
   * the site of the element that hosts them when the writer was given
   * children that take values: as a `<slot>` of the writer's own markup is.
   */
  handed?: Prop[];
  site?: string;
}

/**
 * The children every tag written by the component at `base` passes. Their
 * elements compile them in that component's scope, so what the scope must
 * hold for them is asked of these trees as it is of the component's own body.
 */
export const childrenWrittenBy = (base: string): readonly DocumentFragment[] => writtenBy.get(base) ?? NO_TREES;
const writtenBy = new Map<string, DocumentFragment[]>();
const NO_TREES: readonly DocumentFragment[] = [];

function pass(site: Passed, writer: Scope, given: Passed): void {
  const runs = given.runs ?? [];
  const passes = given.passes ?? [];
  if (runs.length + passes.length === 0) return;
  if (runs.length > 0) site.runs = runs;
  if (passes.length > 0) site.passes = passes;
  let trees = writtenBy.get(writer.id);
  if (trees === undefined) writtenBy.set(writer.id, (trees = []));
  for (const run of [...runs, ...passes.flatMap((entry) => entry.fallback ?? [])]) {
    trees.push(run.nodes, ...run.refs.map((ref) => ref.fallbackNodes));
  }
}

/** Children an element holds for one slot. */
export interface Given {
  ownerId: string;
  nodes: DocumentFragment;
  /** Names the children take from the `<slot>` that places them. */
  lets: string[];
  /** The variables they read from their tag's loop row. */
  row?: RowRead;
  /** What stands at each place in `nodes`: children of the writer's, passed on. */
  passed?: Map<string, { given: Given; context: string | undefined }>;
  /** The record a component renders them from, by the element they stand in. */
  owned?: Map<string | null, OwnedChild>;
  /** The same children built as SVG's elements, for a holder that places them among its shapes; see `amongShapes`. */
  shapes?: Given;
}

/** A run of children placed in an element, and the comment standing where they go. */
export interface Placed {
  at: Comment;
  child: OwnedChild;
}

/**
 * A definition's markup with its own tags resolved, for the instances written
 * at one site. Every instance there mounts from the same text, so the
 * template compiled for the first serves the rest.
 */
interface Prepared {
  /** The definition's tree, its tags resolved, a place standing for each `<slot>` that places children (`SLOT_PLACE`). */
  tree: DocumentFragment;
  /**
   * What names the tree as built: the same for every site whose tree holds
   * no site of its own (no tag, `<x-dynamic>` or handing `<slot>`), which
   * then share one identity (`definitionOf`); `null` when it is this site's.
   */
  shared: string | null;
  /** The definition it was built from, which names the identity it shares. */
  definition: ComponentDefinition;
  /** The `<slot>`s that place children, in order. */
  slots: PlacedSlot[];
  /**
   * The markup parsed, by which of its `<slot>`s are filled and how. An
   * element mounts from a copy, with the children it was given moved in.
   */
  parsed: Map<string, Parsed>;
  /** Ids of the sites this markup wrote. */
  minted: string[];
  /** Ids of the boundaries its `<slot>`s hand values through, in order. */
  slotIds: string[];
}
const prepared = new Map<string, Map<string, Prepared>>();

/** A definition's markup as nodes, kept apart from the page. */
interface Parsed {
  holder: HTMLTemplateElement;
  /** Where plain children go: the way down to each place, and the slot it is. */
  places: Array<{ path: number[]; name: string }>;
  /** Shared by every definition that builds the same tree; see `definitionOf`. */
  identity: object;
}

/** A `<slot>` of a definition's markup that places children. */
interface PlacedSlot {
  name: string;
  /** What it holds itself, placed when no children were given. */
  fallback: DocumentFragment;
  /** The values it hands to the children, as props. */
  handed: Prop[];
}

/** A `<slot>` among a tag's children: the slot it fills, and whose children it passes on. */
interface Pass {
  slot: string;
  /** The id the component that wrote the tag is written with. */
  owner: string;
  /** Which of that component's slots. */
  name: string;
  /** What the `<slot>` holds itself, for when that component was given nothing. */
  fallback: Run | undefined;
}

/** What a mounted element was filled from, and the children it holds. */
interface Mounted {
  base: string;
  key: string;
  given: Map<string, Given>;
  /** The slots its tag fills with what the tag's writer was given, when the writer was given nothing. */
  unfilled?: string[];
}
const mounted = new WeakMap<Element, Mounted>();

/**
 * The props that say a slot is filled (`pp.props.title`, `pp.props.children`)
 * and are not true for `host`: its tag passes on what its writer was given
 * for them (`<x-base><slot name="title" slot="title" /></x-base>`), and this
 * writer was given nothing. `undefined` for none.
 */
export function unfilledSlotProps(host: Element): readonly string[] | undefined {
  return mounted.get(host)?.unfilled;
}
let instanceCounter = 0;
/** The ids the preparation in progress has written. */
let minted: string[] | null = null;

/** A site is gone: so is the markup prepared for it, and the sites that wrote. */
function dropSite(id: string): void {
  sites.delete(id);
  writtenBy.delete(id);
  const byKey = prepared.get(id);
  if (byKey === undefined) return;
  prepared.delete(id);
  for (const entry of byKey.values()) entry.minted.forEach(dropSite);
}

/**
 * A boundary this module filled is gone. What was prepared for an element the
 * page created itself goes with it; a site written in a template serves every
 * instance mounted there, and stays until the page does.
 */
export function releaseBoundary(element: Element): void {
  const held = mounted.get(element);
  if (held === undefined) return;
  mounted.delete(element);
  const site = sites.get(held.base);
  if (site?.kind === "component" && site.standalone) dropSite(held.base);
}

/** Sites waiting to be mounted from; for tests. */
export const siteCount = () => sites.size;

/** The tags each component is imported under, from every file of the page. */
const tagsOfKey = new Map<string, readonly string[]>();

/** Notes the tags each definition is imported under: what its scoped styles reach. */
export function setComponentTags(tags: ReadonlyMap<string, readonly string[]>): void {
  tagsOfKey.clear();
  for (const [key, names] of tags) tagsOfKey.set(key, names);
}

/**
 * The page's definitions. Each in `kept`, those of the layouts a navigation
 * keeps mounted, stays the one they were mounted from.
 */
export function registerComponents(
  components: Record<string, ComponentDefinition>,
  kept: ReadonlySet<string> = NO_KEYS,
): void {
  const known = kept.size > 0 ? new Map(definitions) : null;
  // Dynamic lookup by file name must only see the active route's imports.
  definitions.clear();
  for (const [key, definition] of Object.entries(components)) {
    definitions.set(key, (kept.has(key) && known?.get(key)) || definition);
  }
}
const NO_KEYS: ReadonlySet<string> = new Set();

/** Whether two definitions are the same markup with the same imports. */
export function sameDefinition(a: ComponentDefinition, b: ComponentDefinition): boolean {
  if (a.template !== b.template) return false;
  const imports = Object.entries(a.imports ?? {});
  const other = b.imports ?? {};
  return imports.length === Object.keys(other).length && imports.every(([tag, key]) => other[tag] === key);
}

/** The file a route element's definition is (`@route/pulse-route-1` → the file at depth 1). */
const routeFileOf = new Map<string, string>();
export function noteRouteFile(key: string, file: string): void {
  routeFileOf.set(key, file);
}

/** The file of the component a tag site mounts, for a message: `src/components/Card.html`. */
export function fileOfSite(id: string): string | null {
  const site = sites.get(id);
  if (site?.kind !== "component") return null;
  return routeFileOf.get(site.key) ?? site.key;
}

/** An element the page created is a component: it mounts from `key`. */
export function registerStandaloneSite(id: string, key: string): void {
  sites.set(id, { kind: "component", key, standalone: true });
}

class TemplateError extends Error {}

function mintId(alias: string): string {
  const id = `${alias}_${(++instanceCounter).toString(36).padStart(4, "0")}`;
  minted?.push(id);
  return id;
}

// ---------------------------------------------------------------------------
// Markup scanning. A template is read as text, never through the HTML parser:
// a parser moves a component tag out of a table and does not close `<x-a />`.
// ---------------------------------------------------------------------------

interface Attr {
  name: string;
  value: string | null;
}

interface TagToken {
  kind: "open" | "close";
  name: string;
  start: number;
  end: number;
  attrs: Attr[];
  selfClosing: boolean;
}

interface CommentToken {
  kind: "comment";
  start: number;
  end: number;
}

type Token = TagToken | CommentToken;

const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);
const VOID = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta",
  "source", "track", "wbr",
]);

function nextToken(html: string, from: number): Token | null {
  let pos = from;
  while (pos < html.length) {
    const lt = html.indexOf("<", pos);
    if (lt === -1) return null;

    if (html.startsWith("<!--", lt)) {
      const close = html.indexOf("-->", lt + 4);
      return { kind: "comment", start: lt, end: close === -1 ? html.length : close + 3 };
    }

    const match = /^<(\/?)([A-Za-z][A-Za-z0-9:_.-]*)/.exec(html.slice(lt, lt + 256));
    if (!match) {
      pos = lt + 1;
      continue;
    }

    const isClose = match[1] === "/";
    const end = findTagEnd(html, lt + match[0].length);
    const inner = html.slice(lt + match[0].length, end - 1);
    return {
      kind: isClose ? "close" : "open",
      name: match[2].toLowerCase(),
      start: lt,
      end,
      attrs: isClose ? [] : parseAttrs(inner.replace(/\/\s*$/, "")),
      selfClosing: /\/\s*$/.test(inner),
    };
  }
  return null;
}

function findTagEnd(html: string, from: number): number {
  let quote: string | null = null;
  for (let i = from; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i + 1;
    }
  }
  return html.length;
}

function parseAttrs(source: string): Attr[] {
  const attrs: Attr[] = [];
  const re = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    attrs.push({ name: m[1], value: m[2] ?? m[3] ?? m[4] ?? null });
  }
  return attrs;
}

function afterOpenTag(html: string, token: TagToken): number {
  if (token.selfClosing || !RAW_TEXT.has(token.name)) return token.end;
  const close = html.toLowerCase().indexOf(`</${token.name}`, token.end);
  return close === -1 ? html.length : close;
}

function findMatchingClose(
  html: string,
  open: TagToken,
): { start: number; end: number } | null {
  let depth = 1;
  let pos = afterOpenTag(html, open);
  for (let token = nextToken(html, pos); token; token = nextToken(html, pos)) {
    if (token.kind === "comment") {
      pos = token.end;
      continue;
    }
    if (token.name === open.name) {
      if (token.kind === "close") {
        if (--depth === 0) return { start: token.start, end: token.end };
      } else if (!token.selfClosing) {
        depth++;
      }
    }
    pos = token.kind === "open" ? afterOpenTag(html, token) : token.end;
  }
  return null;
}

interface TopNode {
  kind: "element" | "text" | "comment";
  start: number;
  end: number;
  open?: TagToken;
}

function topLevelNodes(html: string): TopNode[] {
  const nodes: TopNode[] = [];
  let pos = 0;
  const pushText = (start: number, end: number) => {
    if (end > start) nodes.push({ kind: "text", start, end });
  };

  while (pos < html.length) {
    const token = nextToken(html, pos);
    if (!token) break;
    pushText(pos, token.start);

    if (token.kind === "comment") {
      nodes.push({ kind: "comment", start: token.start, end: token.end });
      pos = token.end;
    } else if (token.kind === "close") {
      pushText(token.start, token.end);
      pos = token.end;
    } else if (token.selfClosing || VOID.has(token.name)) {
      nodes.push({ kind: "element", start: token.start, end: token.end, open: token });
      pos = token.end;
    } else {
      const end = findMatchingClose(html, token)?.end ?? html.length;
      nodes.push({ kind: "element", start: token.start, end, open: token });
      pos = end;
    }
  }
  pushText(pos, html.length);
  return nodes;
}

const significantNodes = (html: string) =>
  topLevelNodes(html).filter(
    (node) =>
      node.kind === "element" ||
      (node.kind === "text" && html.slice(node.start, node.end).trim() !== ""),
  );

const getAttr = (attrs: Attr[], name: string) =>
  attrs.find((attr) => attr.name.toLowerCase() === name);



const openTag = (name: string, attrs: Attr[], selfClosing = false) =>
  `<${name}${attrs
    .map((attr) =>
      attr.value === null
        ? ` ${attr.name}`
        : ` ${attr.name}="${attr.value.replace(/"/g, "&quot;")}"`,
    )
    .join("")}${selfClosing ? " /" : ""}>`;

/** A `{…}` the runtime would evaluate; a JSON value stays data. */
function isBinding(value: string | null): boolean {
  if (!value || !value.includes("{")) return false;
  try {
    JSON.parse(value);
    return false;
  } catch {
    return true;
  }
}

/** A native handler attribute, as written (`onclick`) or as a server compiling the page serves it (`pp-onclick`). */
const isNativeEventName = (name: string) => /^(?:pp-on[a-z][\w-]*|on[a-z]+)$/i.test(name);

// ---------------------------------------------------------------------------
// Instantiation
// ---------------------------------------------------------------------------

interface Scope {
  /** Boundary id that owns what is written here. */
  id: string;
  /** Definition key, for error messages. */
  key: string;
  imports: Record<string, string>;
}

/** The variables a `pp-for` names: `row in rows`, `(row, index) in rows`. */
function loopVariables(expression: string): string[] {
  const match = /^\s*(?:\(\s*([\w$]+)\s*,\s*([\w$]+)\s*\)|([\w$]+))\s+in\s/.exec(expression);
  if (!match) return [];
  return match[3] ? [match[3]] : [match[1], match[2]];
}

/** The loop variables `root`'s nodes read, among those in reach. */
function rowReads(root: ParentNode, loops: readonly string[]): string[] {
  const names = [...new Set(loops)];
  if (names.length === 0) return names;
  const said = sayings(root);
  return names.filter((name) => new RegExp(`(?<![\\w$.])${name.replace(/\$/g, "\\$")}(?![\\w$])`).test(said));
}

/** What `root`'s nodes say, for the names they read: their text, their attributes as written, the marks of tags. */
function sayings(root: ParentNode): string {
  let said = "";
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === 3) {
      said += `${(node as Text).data} `;
    } else if (node.nodeType === 1) {
      const element = node as Element;
      for (const attr of attrsOf(element)) said += `${attr.name} ${attr.value ?? ""} `;
      const mark = markOf(element);
      if (mark !== null) said += `${mark} `;
      said += sayings(contentOf(element));
    }
  }
  return said;
}

/**
 * Instantiate every component tag in `html`, resolving tags from `scope`.
 * `loops` are the variables of the loops `html` stands in.
 */
function expand(root: ParentNode, scope: Scope, loops: readonly string[] = []): void {
  for (let node = root.firstChild; node !== null; ) {
    const next = node.nextSibling;
    if (node.nodeType === 1) {
      const element = node as Element;
      const name = element.localName;
      // An x-* tag this file did not import is another library's element.
      if (
        name.startsWith(COMPONENT_TAG_PREFIX) &&
        siteOfMark(markOf(element)) === null &&
        (name === DYNAMIC_TAG || scope.imports[name] !== undefined)
      ) {
        element.replaceWith(instantiate(element, scope, loops));
      } else {
        if (isForeignElement(name, scope)) foreignElement(element);
        const loop = name === "template" ? element.getAttribute("pp-for") : null;
        expand(contentOf(element), scope, loop === null ? loops : [...loops, ...loopVariables(loop)]);
      }
    }
    node = next;
  }
}

/** What an element holds: a `<template>`'s content, else its children. */
const contentOf = (element: Element): ParentNode => (element instanceof HTMLTemplateElement ? element.content : element);

/** Takes what `element` holds out of it, as a fragment of its own. */
function takeChildren(element: Element): DocumentFragment {
  const nodes = element.ownerDocument.createDocumentFragment();
  nodes.append(...Array.from(contentOf(element).childNodes));
  return nodes;
}

/** The one element `root` holds, when nothing else but white space and comments stands beside it. */
function onlyElement(root: ParentNode): Element | undefined {
  let only: Element | undefined;
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === 1) {
      if (only !== undefined) return undefined;
      only = node as Element;
    } else if (node.nodeType === 3 && (node as Text).data.trim() !== "") {
      return undefined;
    }
  }
  return only;
}

/** A tag's attributes as written, or else as its element holds them. */
const attrsOf = (element: Element): Attr[] =>
  writtenAttrsOf(element) ?? Array.from(element.attributes, (attr) => ({ name: attr.name, value: attr.value }));

const SVG_NS = "http://www.w3.org/2000/svg";
const HTML_NS = "http://www.w3.org/1999/xhtml";

/** A new element named `name` where an element of `like`'s namespace stands. */
const elementBeside = (like: Node, name: string, svg: boolean): Element =>
  svg ? like.ownerDocument!.createElementNS(SVG_NS, name) : like.ownerDocument!.createElement(name);

/**
 * `element` as a tag's element: it carries the record's mark, and the two
 * things a tag writes that are not props. `clear`: what the author wrote on
 * the tag is all in the record, so the element keeps none of it.
 */
function carrying(element: Element, mark: string, instanceKey: Attr | undefined, ref: string | null, clear = true): Element {
  if (clear) {
    // `slot` is a component's to read only on a child of its own tag: that
    // child stands in a fragment by now. Under any other element it is the
    // author's attribute, which another library's shadow tree places it by.
    const slot = element.parentElement === null ? null : element.getAttribute("slot");
    for (const name of element.getAttributeNames()) element.removeAttribute(name);
    setWrittenAttrs(element, null);
    if (slot !== null && !slot.includes("{")) element.setAttribute("slot", slot);
  }
  setMark(element, mark);
  if (instanceKey !== undefined) element.setAttribute("key", instanceKey.value ?? "");
  if (ref !== null) element.setAttribute("pp-ref", ref);
  return element;
}

function instantiate(tag: Element, parent: Scope, loops: readonly string[]): Element {
  if (tag.localName === DYNAMIC_TAG) return instantiateDynamic(tag, parent, loops);

  const name = tag.localName;
  const key = parent.imports[name];
  const definition = key === undefined ? undefined : definitions.get(key);
  if (!definition) {
    throw new TemplateError(`${parent.key}: <${name}> is not a component imported here`);
  }

  const children = takeChildren(tag);
  refuseChildScript(children, parent, name);
  const id = mintId(name.slice(COMPONENT_TAG_PREFIX.length).replace(/[^a-z0-9]+/g, "_"));
  // The row its children read: the element holds the row's variables, and
  // the children read them there.
  const reads = rowReads(children, loops);
  const slots = splitChildren(children);
  const hasChildren = !blankNodes(slots.get("")!.nodes);
  refuseUnplacedChildren(
    new Map([...slots].map(([slot, given]) => [slot, { blank: blankNodes(given.nodes) }])),
    slotNames(key, definition),
    parent,
    name,
  );

  const { props, ref, instanceKey } = tagProps(attrsOf(tag), name, parent);
  // `pp.props.children`: whether the tag has any. Written only for a
  // component that reads it.
  if (/\bchildren\b/.test(definition.template)) {
    props.push({ name: "children", code: hasChildren ? "true" : "false" });
  }
  slotProps(props, slots, definition.template);

  // The element is the component: it mounts from its definition, and all
  // the tag holds here is itself and the record of what it writes. A
  // component inside its own template needs nothing more than that either,
  // since how deep it goes is then the data's to say.
  const site: Site = { kind: "component", key };
  sites.set(id, site);
  if (reads.length > 0) siteReadsRow(id);
  pass(site, parent, givenChildren(slots, parent, loops, { site: id, reads }));
  const mark = recordMark(id, props);
  // A ref on a tag is its writer's: braced, which a root's own bare name
  // never is, so the two are told apart on the one element they may share.
  const owned = ref ? callerRef(ref.value) : null;

  if (!rootIsParserBound(key, new Set())) return carrying(tag, mark, instanceKey, owned);

  // A row, a cell, an option, an SVG shape: the HTML parser takes no element
  // of ours around one. When the definition is one such element and writes
  // no binding on it, that element is the component's: it stands here as
  // the definition has it and mounts from what it holds. Otherwise the tag
  // is settled once it stands where it is placed, as the element the DOM
  // takes there (`<g>` inside `<svg>`).
  const root = plainRoot(key, definition, tag.namespaceURI === SVG_NS);
  if (!root) {
    markHost(id);
    return carrying(tag, mark, instanceKey, owned);
  }
  site.inner = true;
  return carrying(root.cloneNode(false) as Element, mark, instanceKey, owned, false);
}

function callerRef(value: string | null): string {
  const name = (value ?? "").trim();
  return name.startsWith("{") ? name : `{${name}}`;
}

/**
 * Children are markup of the file they are written in and read its script,
 * as JSX children read the function around them. A `<script>` among them
 * would be a second script for that file, which nothing runs: it is refused
 * by name rather than dropped, so its author is not left with a binding
 * that reads a name "not defined".
 */
function refuseChildScript(children: ParentNode, parent: Scope, tagName: string): void {
  for (let element = children.firstElementChild; element !== null; element = element.nextElementSibling) {
    if (element.localName === "script") {
      const type = (element.getAttribute("type") ?? "").toLowerCase();
      if (type === "" || type === "module" || type.includes("javascript")) {
        throw new TemplateError(
          `${parent.key}: <${tagName}> has a <script> among its children. Children read the script of the file they are written in: write it beside the tag, or make the children a component with a script of its own`,
        );
      }
    }
    refuseChildScript(contentOf(element), parent, tagName);
  }
}

/** A definition's markup when it is one element with no binding of its own on it: that element's tag. */
function plainRoot(key: string, definition: ComponentDefinition, svg: boolean): Element | undefined {
  const root = onlyElement(authoredTree(key, definition, svg));
  if (root === undefined || root.localName.startsWith(COMPONENT_TAG_PREFIX) || markOf(root) !== null) return undefined;
  return root.getAttributeNames().some((name) => !isNativeEventName(name) && isBinding(root.getAttribute(name)))
    ? undefined
    : root;
}

const authoredTrees = new WeakMap<ComponentDefinition, Map<boolean, DocumentFragment>>();

/** A definition's markup as its author wrote it, built once in each namespace it is used in. */
function authoredTree(key: string, definition: ComponentDefinition, svg: boolean): DocumentFragment {
  let byNamespace = authoredTrees.get(definition);
  if (byNamespace === undefined) authoredTrees.set(definition, (byNamespace = new Map()));
  let tree = byNamespace.get(svg);
  if (tree === undefined) {
    byNamespace.set(svg, (tree = buildContent(templateOf(key, definition), svg)));
    if (!svg) liftStyles(key, definition, tree);
  }
  return tree;
}

/** Definitions whose `<style>` became scoped rules; see `liftStyles`. */
const styled = new WeakSet<ComponentDefinition>();
const unscopedSaid = new Set<string>();

/**
 * A component's own `<style>` is adopted once as rules scoped to its tags
 * (`scopeStyle`), and its elements carry none. Left in place where no tag
 * stands around what it renders: a definition no file imports (a page or
 * layout), one whose root the parser places itself (`<tr>`, `<option>`…),
 * a `<style>` in SVG or in a loop row, and text that does not parse.
 */
function liftStyles(key: string, definition: ComponentDefinition, tree: DocumentFragment): void {
  const tags = tagsOfKey.get(key);
  if (tags === undefined || tags.length === 0) return;
  const styles: Element[] = [];
  const collect = (root: ParentNode): void => {
    for (let element = root.firstElementChild; element !== null; element = element.nextElementSibling) {
      if (element.namespaceURI !== HTML_NS) continue;
      if (element.localName === "style") styles.push(element);
      else if (element.localName !== "template") collect(element);
    }
  };
  collect(tree);
  if (styles.length === 0) return;
  const first = firstNode(tree);
  if (first !== null && first.nodeType === 1 && PARSER_BOUND_ROOTS.has((first as Element).localName)) return;
  if (!scopeStyle(tags, styles.map((style) => style.textContent ?? "").join("\n"))) return;
  for (const style of styles) style.remove();
  styled.add(definition);
}

/** A component with scoped styles shown through `<x-dynamic>`, which its tag's scope does not name. */
function sayUnscoped(key: string, definition: ComponentDefinition): void {
  if (!styled.has(definition) || unscopedSaid.has(key)) return;
  unscopedSaid.add(key);
  console.warn(
    `[PP-WARN] ${key} is shown through <${DYNAMIC_TAG}>: its <style> is scoped to its tags (${(tagsOfKey.get(key) ?? []).join(", ")}) and does not reach it there. Show it through its own tag, or style it from the page.`,
  );
}

const unknownSaid = new WeakMap<object, Set<string>>();
/**
 * Says once per tag that the name its value gave is no component's here: a
 * page is sent the files its route reaches, and a name only a value says
 * reaches none.
 */
function sayUnknownName(site: { scope: Scope }, name: string): void {
  let said = unknownSaid.get(site);
  if (said === undefined) unknownSaid.set(site, (said = new Set()));
  if (name === "" || said.has(name)) return;
  said.add(name);
  const file = name.replace(new RegExp(`^${COMPONENT_TAG_PREFIX}`), "").replace(/(?:^|-)([a-z])/g, (_, letter: string) => letter.toUpperCase());
  console.warn(
    `[PP-WARN] <${DYNAMIC_TAG} is="${name}"> in ${routeFileOf.get(site.scope.key) ?? site.scope.key} names no component this page was sent, so it renders nothing. Import it where the tag is written: <!-- import { ${file} } from "@/components" -->.`,
  );
}

/** Roots the HTML parser places itself: no element of ours may stand around one. */
const PARSER_BOUND_ROOTS = new Set(
  "tr td th tbody thead tfoot caption colgroup col option optgroup circle path g rect line text ellipse polygon polyline".split(" "),
);

/** What a definition's markup starts with, past white space: its first node. */
function firstNode(root: ParentNode): Node | null {
  let node = root.firstChild;
  while (node !== null && node.nodeType === 3 && (node as Text).data.trim() === "") node = node.nextSibling;
  return node;
}

/** Whether the markup `key` renders starts with such a root, through the components it starts with. */
function rootIsParserBound(key: string, seen: Set<string>): boolean {
  const definition = definitions.get(key);
  if (!definition || seen.has(key)) return false;
  seen.add(key);
  const first = firstNode(authoredTree(key, definition, false));
  if (first === null || first.nodeType !== 1) return false;
  const name = (first as Element).localName.toLowerCase();
  if (PARSER_BOUND_ROOTS.has(name)) return true;
  const imported = name.startsWith(COMPONENT_TAG_PREFIX) ? definition.imports?.[name] : undefined;
  return imported !== undefined && rootIsParserBound(imported, seen);
}

const slotNamesOf = new WeakMap<ComponentDefinition, Set<string>>();

/** The slots a definition's markup places: `""` is `<slot />`. */
function slotNames(key: string, definition: ComponentDefinition): Set<string> {
  let names = slotNamesOf.get(definition);
  if (names !== undefined) return names;
  names = new Set();
  const collect = (root: ParentNode): void => {
    for (let element = root.firstElementChild; element !== null; element = element.nextElementSibling) {
      if (element.localName === "slot") names!.add(element.getAttribute("name") ?? "");
      collect(contentOf(element));
    }
  };
  collect(authoredTree(key, definition, false));
  slotNamesOf.set(definition, names);
  return names;
}

function refuseUnplacedChildren(
  slots: Map<string, { blank: boolean }>,
  placed: Set<string>,
  parent: Scope,
  tagName: string,
): void {
  for (const [name, slot] of slots) {
    if (slot.blank || placed.has(name)) continue;
    throw new TemplateError(
      `${parent.key}: <${tagName}> was given ${name ? `slot "${name}"` : "children"}, but its template has no ${
        name ? `<slot name="${name}" />` : "<slot />"
      }`,
    );
  }
}

/**
 * The children a tag passes, by slot, each run owned by the scope that wrote
 * it: its tags resolve there and its bindings stay the writer's. Children of
 * a tag in a loop read the row from the tag's element, so the run is the
 * same for every row.
 *
 * Children that are only the writer's own `<slot>` are not the writer's:
 * they pass on whatever it was given, as `<slot name="a" slot="b">` does
 * natively. The element reads what the writer holds when it mounts: a
 * reference, never a copy that could go stale.
 */
function givenChildren(
  slots: Map<string, SlotChildren>,
  parent: Scope,
  loops: readonly string[] = [],
  row: { site: string; reads: string[] } = { site: "", reads: [] },
): Passed {
  const runs: Run[] = [];
  const passes: Pass[] = [];
  for (const [name, slot] of slots) {
    if (blankNodes(slot.nodes)) continue;
    const reads = rowReads(slot.nodes, row.reads);
    const read: RowRead | undefined = reads.length > 0 ? { site: row.site, names: reads } : undefined;
    // A tag written in a render prop reads the values the `<slot>` hands as
    // it reads a row's: they are variables of where it is written.
    expand(slot.nodes, parent, slot.lets.length > 0 ? [...loops, ...slot.lets] : loops);
    if (slot.lets.length > 0) {
      // The writer's own `<slot>` in a render prop passes on what the writer
      // was given, row by row.
      const refs: Reference[] = [];
      refer(slot.nodes, refs, parent.id);
      runs.push({ slot: name, ownerId: parent.id, lets: slot.lets, row: read, nodes: slot.nodes, refs });
      continue;
    }
    const only = onlyElement(slot.nodes);
    if (only !== undefined && refersToWriter(only)) {
      const inner = takeChildren(only);
      passes.push({
        slot: name,
        owner: parent.id,
        name: only.getAttribute("name") ?? "",
        fallback: blankNodes(inner) ? undefined : runOf(parent.id, name, inner),
      });
      continue;
    }
    const run = runOf(parent.id, name, slot.nodes);
    if (read !== undefined) run.row = read;
    runs.push(run);
  }
  return { runs, passes };
}

/** A `<slot>` that only says which slot: the writer's own, standing among children it passes. */
const refersToWriter = (element: Element): boolean =>
  element.localName === "slot" && element.getAttributeNames().every((name) => name === "name");

function runOf(ownerId: string, slot: string, nodes: DocumentFragment): Run {
  const refs: Reference[] = [];
  refer(nodes, refs, ownerId);
  return { slot, ownerId, lets: [], nodes, refs };
}

/**
 * Replaces each `<slot>` of the writer's own under `root` by a place, and
 * adds what it says to `refs`. One that hands values to its children
 * (`<slot row="{row}" />`) says them too: where the writer was given children
 * that take values, an element of its own hosts them there, written by
 * `owner` as a `<slot>` of its own markup is.
 */
function refer(root: ParentNode, refs: Reference[], owner: string, row = false): void {
  for (let node = root.firstChild; node !== null; ) {
    const next = node.nextSibling;
    if (node.nodeType === 1) {
      const element = node as Element;
      if (element.localName === "slot") {
        const name = element.getAttribute("name") ?? "";
        const reference: Reference = { name, fallbackNodes: takeChildren(element) };
        if (!refersToWriter(element)) {
          reference.handed = attrsOf(element)
            .filter((attr) => attr.name.toLowerCase() !== "name")
            .map((attr) => propOf(attr, "<slot>"));
          reference.site = mintId("slot");
          sites.set(reference.site, { kind: "slot", name, owner });
          markHost(reference.site);
        }
        const place = placeComment(`${PASS_PREFIX}${refs.length}__`, element.ownerDocument);
        element.replaceWith(row && reference.site === undefined ? rowAround(element, place) : place);
        refs.push(reference);
        refer(reference.fallbackNodes, refs, owner);
      } else {
        refer(contentOf(element), refs, owner, holdsRows(element, row));
      }
    }
    node = next;
  }
}

/** Elements the tokenizer reads past whose text is an author's words, not code. */
const TEXT_ONLY = new Set(["textarea", "title"]);

/**
 * What stands between an open tag and where reading goes on: nothing, or the
 * text of an element that holds no markup. A script's and a style's is their
 * own code; a `<textarea>`'s and a `<title>`'s is text like any other.
 */
const ownText = (name: string, text: string): string => (TEXT_ONLY.has(name) ? literalBraces(text) : text);

/** What a tag writes: its props, and the two things that are not props. */
function tagProps(attrs: Attr[], tagName: string, parent: Scope): { props: Prop[]; ref: Attr | undefined; instanceKey: Attr | undefined } {
  const props: Prop[] = [];
  let ref: Attr | undefined;
  let instanceKey: Attr | undefined;
  for (const attr of attrs) {
    const name = attr.name.toLowerCase();
    if (name === "pp-ref") ref = attr;
    else if (name === "key") instanceKey = attr;
    else if (name === "slot") continue;
    else if (name.startsWith("{")) {
      // `{...rest}`, as JSX writes it.
      const object = spreadObject(attr.name);
      if (!object) throw new TemplateError(`${parent.key}: <${tagName}> has "${attr.name}"; a spread is written {...object}`);
      if (props.some((prop) => prop.name === SPREAD)) {
        throw new TemplateError(`${parent.key}: <${tagName}> spreads twice; merge the objects in the script and spread one`);
      }
      props.push({ name: SPREAD, code: `(${object})` });
    } else props.push(propOf(attr, `<${tagName}> in ${parent.key}`));
  }
  return { props, ref, instanceKey };
}

/** The object of a `{...object}` attribute, or `undefined` when it is not one. */
const spreadObject = (written: string) => /^\{\s*\.\.\.([\s\S]+)\}$/.exec(written.trim())?.[1].trim();

const authored = new WeakMap<ComponentDefinition, string>();

/**
 * A definition's template as the rest of this module reads it. What an author
 * may not write is refused here, and a spread on an element becomes the
 * attribute the template compiler spreads from.
 */
function templateOf(key: string, definition: ComponentDefinition): string {
  const known = authored.get(definition);
  if (known !== undefined) return known;

  const html = keyedElements(definition.template);
  let out = "";
  let pos = 0;
  for (let token = nextToken(html, pos); token; token = nextToken(html, pos)) {
    const next = token.kind === "open" ? afterOpenTag(html, token) : token.end;
    if (token.kind === "open" && token.name === "template" && !token.selfClosing) {
      // A loop the renderer cannot read is said once and left out: the rest
      // of the component renders.
      const loop = getAttr(token.attrs, "pp-for");
      const problem = loop ? TemplateCompiler.loopDirectiveProblem(decodeHtmlEntities(loop.value ?? "")) : null;
      const close = problem === null ? null : findMatchingClose(html, token);
      if (problem !== null && close) {
        console.error(`[PP-ERROR] ${key}: ${problem}`);
        out += literalBraces(html.slice(pos, token.start));
        pos = close.end;
        continue;
      }
    }
    if (token.kind === "open") {
      const spreads = token.name.startsWith(COMPONENT_TAG_PREFIX)
        ? []
        : token.attrs.filter((attr) => attr.name.startsWith("{"));
      if (spreads.length > 0) {
        const object = spreads.length === 1 ? spreadObject(spreads[0].name) : undefined;
        if (!object) {
          throw new TemplateError(
            `${key}: <${token.name}> has ${spreads.map((attr) => `"${attr.name}"`).join(" and ")}; an element takes one spread, written {...object}`,
          );
        }
        const attrs = token.attrs.map((attr) =>
          attr === spreads[0] ? { name: ELEMENT_SPREAD_ATTR, value: `{...${object}}` } : attr,
        );
        out += literalBraces(html.slice(pos, token.start)) + openTag(token.name, attrs.map(literalBraceAttr), token.selfClosing && !closedHere(token)) + closeOf(token) + ownText(token.name, html.slice(token.end, next));
        pos = next;
        continue;
      }
      if (token.attrs.some((attr) => literalBraceAttr(attr) !== attr)) {
        out += literalBraces(html.slice(pos, token.start)) + openTag(token.name, token.attrs.map(literalBraceAttr), token.selfClosing && !closedHere(token)) + closeOf(token) + ownText(token.name, html.slice(token.end, next));
        pos = next;
        continue;
      }
    }
    // Text ends where the token starts; what follows an open tag to `next`
    // is the tag itself, or its own text.
    const written = token.kind === "open"
      ? html.slice(token.start, token.end) + ownText(token.name, html.slice(token.end, next))
      : html.slice(token.start, next);
    out += literalBraces(html.slice(pos, token.start)) +
      (token.kind === "open" && closedHere(token) ? written.replace(/\s*\/\s*>$/, ">") + closeOf(token) : written);
    pos = next;
  }
  out = rootTagScript(out + literalBraces(html.slice(pos)));
  authored.set(definition, out);
  return out;
}

/**
 * A component's tag or a `<slot>` written self-closing (`<x-card />`,
 * `<slot />`) is closed where it is written, as JSX reads it: the HTML
 * parser, and the builder with it, would leave it open around what follows.
 */
const closedHere = (token: TagToken): boolean =>
  token.selfClosing && (token.name.startsWith(COMPONENT_TAG_PREFIX) || token.name === "slot");
const closeOf = (token: TagToken): string => (token.kind === "open" && closedHere(token) ? `</${token.name}>` : "");

const WEB_PROPS = "__pp_props"; // as Component names it

/**
 * A custom element some other library registered (`<demo-picker>`): a tag
 * with a hyphen that this file did not import. Its author writes it as HTML
 * is written, and PulsePoint does for it what a renderer does for a custom
 * element.
 */
function isForeignElement(name: string, scope: Scope): boolean {
  return (
    name.includes("-") &&
    name !== DYNAMIC_TAG &&
    !name.startsWith("pulse-") &&
    scope.imports[name] === undefined
  );
}

/** Names an element keeps as attributes whatever its class defines. */
const stayAttribute = (name: string) =>
  name === "key" || name === "class" || name === "style" || name === "slot" || name === "is" || name === "id" ||
  name.startsWith("pp-") || name.startsWith("data-") || name.startsWith("aria-") ||
  (typeof HTMLElement !== "undefined" && kebabToCamelCase(name) in HTMLElement.prototype);

/**
 * What an author writes on such an element, as the stages below read it,
 * said on the element itself:
 * - `selected-item="{item}"` is a value for the element, which takes it as
 *   its `selectedItem` property when it has one or the value is an object,
 *   and as the attribute otherwise (the rule React follows). The bindings of
 *   one element travel together, each still the author's own expression.
 * - `onitem-change="…"` is a handler for the `item-change` event: an element
 *   has no `on…` property for an event of its own, so the name says it.
 */
function foreignElement(element: Element): void {
  const attrs = Array.from(element.attributes);
  const bound: string[] = [];
  let changed = false;
  const kept: globalThis.Attr[] = [];
  for (const attr of attrs) {
    const name = attr.name.toLowerCase();
    const value = attr.value.trim();
    if (/^on[a-z]/.test(name)) {
      const handler = element.ownerDocument.createAttribute(`pp-${name}`);
      handler.value = attr.value;
      kept.push(handler);
      changed = true;
    } else if (
      /^\{[\s\S]*\}$/.test(value) &&
      !name.startsWith("{") &&
      !stayAttribute(name) &&
      singleBinding(value)
    ) {
      bound.push(`'${name}', (${value.slice(1, -1).trim()})`);
      changed = true;
    } else kept.push(attr);
  }
  if (!changed) return;
  for (const attr of attrs) element.removeAttributeNode(attr);
  for (const attr of kept) element.setAttributeNode(attr);
  if (bound.length > 0) setMark(element, `{${WEB_PROPS}(${bound.join(", ")})}`);
}

/** Whether `{…}` is one binding from its first brace to its last. */
function singleBinding(value: string): boolean {
  let depth = 0;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === "{") depth++;
    else if (char === "}" && --depth === 0 && i < value.length - 1) return false;
  }
  return depth === 0;
}

/** The variable of the loop of one row an element keyed outside a loop stands in. */
const KEYED_VARIABLE = "__pp_keyed";

/**
 * An element or a component's tag with a bound `key` written outside a loop
 * (`<div key="{id}">`, `<x-form key="{userId}">`), as React reads one
 * outside a list: another key is another element, mounted afresh. It is
 * written as the row of a loop of one, which its key keys (`__pp_one()`),
 * so both renderers replace it when the key changes. A loop's rows are left
 * as they are: their key is the loop's. The file's script, written inside
 * the root, stays the file's: it is read beside the loop.
 */
function keyedElements(markup: string): string {
  if (!markup.includes("key=")) return markup;
  let out = "";
  let pos = 0;
  for (const node of topLevelNodes(markup)) {
    const open = node.open;
    if (node.kind !== "element" || open === undefined || open.name === "template" || open.name === "slot") continue;
    const close = open.selfClosing || VOID.has(open.name) ? null : findMatchingClose(markup, open);
    if (!(getAttr(open.attrs, "key")?.value ?? "").includes("{")) {
      // Keyed elements below this one are keyed where they stand.
      if (close === null) continue;
      const inner = markup.slice(open.end, close.start);
      const keyed = keyedElements(inner);
      if (keyed === inner) continue;
      out += markup.slice(pos, open.end) + keyed;
      pos = close.start;
      continue;
    }
    let element = markup.slice(node.start, node.end);
    let scripts = "";
    if (close !== null) {
      const inner = markup.slice(open.end, close.start);
      let kept = "";
      let at = 0;
      for (const child of topLevelNodes(inner)) {
        if (child.kind !== "element" || child.open?.name !== "script") continue;
        kept += inner.slice(at, child.start);
        scripts += inner.slice(child.start, child.end);
        at = child.end;
      }
      const body = keyedElements(kept + inner.slice(at));
      element = markup.slice(node.start, open.end) + body + markup.slice(close.start, close.end);
    }
    out += markup.slice(pos, node.start) + openTag("template", [{ name: "pp-for", value: `${KEYED_VARIABLE} in __pp_one()` }]) + element + "</template>" + scripts;
    pos = node.end;
  }
  return out + markup.slice(pos);
}

/**
 * A file's script is written inside its root element. When that root is a
 * component's tag (`<x-card>…<script>…</script></x-card>`, a component that
 * returns another), what the tag holds is the children it passes, and the
 * script is still the file's: it is read beside the tag, where the file's
 * own markup is.
 */
function rootTagScript(markup: string): string {
  if (!markup.includes("<script")) return markup;
  const roots = significantNodes(markup);
  const root = roots.length === 1 ? roots[0].open : undefined;
  if (!root || !root.name.startsWith(COMPONENT_TAG_PREFIX) || root.selfClosing) return markup;
  const close = findMatchingClose(markup, root);
  if (!close) return markup;

  const inner = markup.slice(root.end, close.start);
  let kept = "";
  let scripts = "";
  let pos = 0;
  for (const node of topLevelNodes(inner)) {
    if (node.kind !== "element" || node.open?.name !== "script") continue;
    kept += inner.slice(pos, node.start);
    scripts += inner.slice(node.start, node.end);
    pos = node.end;
  }
  if (scripts === "") return markup;
  return markup.slice(0, root.end) + kept + inner.slice(pos) + markup.slice(close.start, close.end) + scripts + markup.slice(close.end);
}

/**
 * A brace an author writes as text is a character reference: `&#123;x&#125;`
 * shows `{x}` and is never a binding. The markup is parsed before it is
 * compiled, which would resolve the reference to the very brace it stands
 * for, so each is raised one layer here and reaches the compiler, which
 * shows it as the brace, still a reference. A reference written escaped
 * (`&amp;#123;`, the text `&#123;`) is raised the same one layer, so the
 * compiler resolves exactly what its author wrote (`decodeBraceEntities`).
 */
const BRACE_REFERENCE = /&((?:amp;)*(?:lbrace|rbrace|#123|#125|#x7b|#x7d));/gi;

function literalBraces(text: string): string {
  return text.includes("&") ? text.replace(BRACE_REFERENCE, "&amp;$1;") : text;
}

/**
 * The same for an attribute's value. A handler's text is the key its code is
 * registered under, and a script's `pp-data` the JSON of its server values,
 * read as written and never compiled: both stay as written.
 */
function literalBraceAttr(attr: Attr): Attr {
  if (attr.value == null || !attr.value.includes("&") || attr.name === "pp-data" || isNativeEventName(attr.name)) return attr;
  const value = literalBraces(attr.value);
  return value === attr.value ? attr : { ...attr, value };
}

/** One prop of a tag: its name as written, and the code of its value. */
type Prop = { name: string; code: string };

/** `pp.props.<slot>` is `true` for a named slot the tag fills, when the component reads that name. */
function slotProps(props: Prop[], slots: Map<string, SlotChildren>, template: string | null): void {
  for (const [slot, given] of slots) {
    if (slot === "" || blankNodes(given.nodes)) continue;
    if (props.some((prop) => prop.name === slot)) continue;
    const camel = slot.replace(/-([a-z])/g, (_all, letter: string) => letter.toUpperCase());
    if (template !== null && !template.includes(camel)) continue;
    props.push({ name: slot, code: "true" });
  }
}

/**
 * The record a tag hands its component, as the mark its element carries
 * for it (`<site> <record>`): each prop still the author's own expression,
 * evaluated in the writer's scope when the writer renders.
 */
function recordMark(site: string, props: Prop[]): string {
  if (props.length === 0) return `${site} `;
  return `${site} {__pp_tag(${props.map((prop) => `'${prop.name}', ${prop.code}`).join(", ")})}`;
}

/** Text as a value in a record's code: no character of it can be read as markup, a binding or a quote. */
const textCode = (text: string) =>
  JSON.stringify(text).replace(
    /[&<>'{}\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/** Attribute text as its author wrote it, as the builder holds it: a brace written as a reference is a brace. */
function writtenText(value: string): string {
  return value.includes("&") ? decodeBraceEntities(value) : value;
}

const warnedDoubleBraces = new Set<string>();

/**
 * What a tag writes becomes a prop. A bare attribute is `true`, as in JSX. A
 * native handler name keeps what `on…` means on any tag — code to run when it
 * happens — and arrives as the function that runs it, in the writer's scope.
 * `{expr}` is the value of the expression; text around bindings is the text.
 */
function propOf(attr: Attr, where: string): Prop {
  const name = attr.name.replace(/^pp-(?=on[a-z]+$)/i, "");
  const raw = attr.value;
  if (raw === null) return { name, code: "true" };

  if (isNativeEventName(attr.name)) {
    const source = raw.trim();
    const code = /^\{[\s\S]*\}$/.test(source) ? source.slice(1, -1).trim() : source;
    // Glue around the author's own text, which stays the registry's key for
    // the handler: nothing here is code a server would have to compile.
    return { name, code: `__pp_handler('${code.replace(/['\\]/g, "\\$&")}')` };
  }

  const trimmed = raw.trim();
  // `prop="{{ a: 1 }}"` is the JSX habit for an object literal, and here it
  // is a server template block: nothing evaluates it, and the component
  // receives the text. Said once per prop as written.
  if (trimmed.startsWith("{{") && trimmed.endsWith("}}")) {
    const seen = `${name}=${trimmed}`;
    if (!warnedDoubleBraces.has(seen)) {
      if (warnedDoubleBraces.size >= 500) warnedDoubleBraces.clear();
      warnedDoubleBraces.add(seen);
      console.warn(
        `[PP-WARN] Prop "${name}" on ${where} is written ${trimmed}. ` +
          "Double braces are a server template block, which the browser never " +
          "evaluates, so the component receives that text. For an object " +
          `literal write ${name}="{({ ... })}".`,
      );
    }
    return { name, code: textCode(writtenText(raw)) };
  }

  if (raw === "") return { name, code: BOOL_ATTRS.has(name.toLowerCase()) ? "true" : '""' };
  if (!isBinding(raw)) return { name, code: textCode(writtenText(raw)) };

  const valid = (expression: string) => AstParser.isValidExpression(expression);
  if (/^\{[\s\S]*\}$/.test(trimmed) && singleBinding(trimmed)) {
    const expression = trimmed.slice(1, -1).trim();
    return { name, code: valid(expression) ? `(${expression})` : textCode(writtenText(raw)) };
  }

  const expressions: string[] = [];
  const marked = replaceBracedExpressions(raw, (expression, rawExpression) => {
    if (!valid(expression)) return `{${rawExpression}}`;
    expressions.push(expression.trim());
    return `\uE002${expressions.length - 1}\uE003`;
  });
  if (expressions.length === 0) return { name, code: textCode(writtenText(raw)) };
  const parts = marked
    .split(/\uE002(\d+)\uE003/)
    .map((part, index) => (index % 2 === 1 ? `(${expressions[Number(part)]})` : part === "" ? "" : textCode(writtenText(part))))
    .filter((part) => part !== "");
  return { name, code: `__pp_text(${parts.join(", ")})` };
}

/**
 * `<x-dynamic is="{expr}">`: a zero-or-one list keyed by the name `expr`
 * gives, holding a boundary that takes the named component's markup when it
 * mounts, and the tag's children as any tag passes them. Another name is another key, so the component before it unmounts
 * and the next one mounts fresh.
 */
function instantiateDynamic(tag: Element, parent: Scope, loops: readonly string[]): Element {
  const attrs = attrsOf(tag);
  const is = attrs.find((attr) => attr.name.toLowerCase() === "is");
  const source = (is?.value ?? "").trim();
  if (!/^\{[\s\S]*\}$/.test(source)) {
    throw new TemplateError(`${parent.key}: <${DYNAMIC_TAG}> needs is="{…}", the name of a component`);
  }
  const expression = source.slice(1, -1).trim();
  const keyed = attrs.find((attr) => attr.name.toLowerCase() === "key");
  const rest = attrs.filter((attr) => attr !== is && attr !== keyed);

  const children = takeChildren(tag);
  const id = mintId("dynamic");
  const reads = rowReads(children, loops);
  const slots = splitChildren(children);
  const { props, ref } = tagProps(rest, DYNAMIC_TAG, parent);
  const site: Site = { kind: "dynamic", scope: parent };
  sites.set(id, site);
  // Which component it will be is not known here, so it is told about its
  // children and slots whether or not it reads them.
  props.push({ name: "children", code: blankNodes(slots.get("")!.nodes) ? "false" : "true" });
  slotProps(props, slots, null);
  if (reads.length > 0) siteReadsRow(id);
  pass(site, parent, givenChildren(slots, parent, loops, { site: id, reads }));

  const svg = tag.namespaceURI === SVG_NS;
  const loop = elementBeside(tag, "template", svg);
  loop.setAttribute("pp-for", `${DYNAMIC_VARIABLE} in __pp_pick((${expression}))`);
  const host = elementBeside(tag, DYNAMIC_TAG, svg);
  host.setAttribute("key", `{${DYNAMIC_VARIABLE}}`);
  // The key its author wrote keys the row the tag is: the loop of zero or
  // one says it, for the loop the tag is a row of (`BodyLoopPlan.pick`).
  if (keyed?.value != null && keyed.value.includes("{")) loop.setAttribute("key", keyed.value);
  if (ref) host.setAttribute("pp-ref", callerRef(ref.value));
  setMark(host, recordMark(id, props));
  markHost(id);
  contentOf(loop).appendChild(host);
  return loop;
}

/** The definition `name` names: a tag imported in `scope`, or else a component of that file name. */
function resolveComponentName(name: string, scope: Scope): string | undefined {
  const kebab = name
    .replace(new RegExp(`^${COMPONENT_TAG_PREFIX}`), "")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();
  const imported = scope.imports[`${COMPONENT_TAG_PREFIX}${kebab}`];
  if (imported !== undefined) return imported;

  let found: string | undefined;
  for (const key of definitions.keys()) {
    const file = key.slice(key.lastIndexOf("/") + 1).replace(/\.[a-z]+$/i, "");
    const fileKebab = file.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
    if (fileKebab !== kebab) continue;
    // Two files of one name: only an import says which is meant.
    if (found !== undefined) return undefined;
    found = key;
  }
  return found;
}

interface SlotChildren {
  nodes: DocumentFragment;
  /** Names the children take from the `<slot>` that places them. */
  lets: string[];
}

/**
 * The slot every row of a loop names (`<template pp-for="…"><button
 * slot="actions">`), the rows then naming none: `null` when they name none,
 * or not all the same one.
 */
function rowsSlot(loop: Element): string | null {
  const rows: Element[] = [];
  let named: string | null = null;
  for (let node = contentOf(loop).firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === 3 && (node as Text).data.trim() !== "") return null;
    if (node.nodeType !== 1) continue;
    const slot = (node as Element).getAttribute("slot");
    if (!slot || slot.includes("{") || (named !== null && slot !== named)) return null;
    named = slot;
    rows.push(node as Element);
  }
  for (const row of rows) row.removeAttribute("slot");
  return named;
}

/** Children by the slot they are for; `""` is the unnamed slot. */
function splitChildren(children: DocumentFragment): Map<string, SlotChildren> {
  const doc = children.ownerDocument;
  const slots = new Map<string, SlotChildren>([["", { nodes: doc.createDocumentFragment(), lets: [] }]]);
  const add = (name: string, nodes: Node[], lets: string[] = []) => {
    let slot = slots.get(name);
    if (slot === undefined) slots.set(name, (slot = { nodes: doc.createDocumentFragment(), lets: [] }));
    slot.nodes.append(...nodes);
    slot.lets.push(...lets);
  };

  for (const node of Array.from(children.childNodes)) {
    const element = node.nodeType === 1 ? (node as Element) : null;
    const slot = element?.getAttribute("slot") ?? null;
    const lets = element?.localName === "template" ? element.getAttribute("let") : null;
    if (element?.localName === "template" && element.hasAttribute("pp-for")) {
      // A loop fills the slot it names, or the one every row of it names
      // (`actions={items.map((item) => <button key={item} />)}`), and stays a loop.
      const named = slot || rowsSlot(element);
      element.removeAttribute("slot");
      add(named ?? "", [element]);
      continue;
    }
    if (element === null || (!slot && lets === null)) {
      add("", [node]);
      continue;
    }
    if (element.localName === "template") {
      add(
        slot ?? "",
        Array.from(contentOf(element).childNodes),
        (lets ?? "").split(",").map((name) => name.trim()).filter(Boolean),
      );
      continue;
    }
    element.removeAttribute("slot");
    add(slot!, [element]);
  }
  return slots;
}

/** Stands for the `<slot>` numbered `i` of a definition, until an element's shape fills it. */
const SLOT_PLACE = (i: number) => `__PP_SLOT_${i}__`;
const SLOT_INDEX = /^__PP_SLOT_(\d+)__$/;

/** `markup` built as its element holds it: inside `<svg>` its elements are SVG's. */
function buildContent(markup: string, svg: boolean): DocumentFragment {
  const holder = document.createElement("template");
  if (markup === "") return holder.content;
  setBoundaryMarkup(holder, svg ? `<svg>${markup}</svg>` : markup);
  if (svg) {
    const outer = holder.content.firstChild!;
    holder.content.append(...Array.from(outer.childNodes));
    outer.remove();
  }
  return holder.content;
}

/** Every place of a `<slot>` under `root`, in order, template contents included. */
function slotPlacesIn(root: Node, out: Comment[] = []): Comment[] {
  for (const child of Array.from(childrenOf(root))) {
    if (SLOT_INDEX.test(placeOf(child) ?? "")) out.push(child as Comment);
    else if (child instanceof Element) slotPlacesIn(child, out);
  }
  return out;
}

/** Joins the text a filled `<slot>` left beside other text, as one text, as the parser would. */
function joinTexts(root: Node): void {
  (root as ParentNode & Node).normalize();
  for (const child of Array.from(childrenOf(root))) {
    if (child instanceof Element) joinTexts(child instanceof HTMLTemplateElement ? child.content : child);
  }
}

/**
 * Put the children an element holds where its definition's markup places
 * them: a copy of the definition's tree, with what each `<slot>` stands for
 * in its place.
 *
 * A `<slot>` that names the slot it fills (`slot="…"`) stands among the
 * children of a tag inside this markup and stays as written: that tag's
 * element reads what it passes on from this instance (`readGiven`).
 */
function placeGiven(entry: Prepared, given: Map<string, Given>, base: string, svg: boolean): DocumentFragment {
  const content = copyTree(entry.tree);
  let scoped = 0;
  for (const at of slotPlacesIn(content)) {
    const i = +SLOT_INDEX.exec(placeOf(at)!)![1];
    const slot = entry.slots[i];
    const held = given.get(slot.name);
    if (held === undefined) {
      // What a `<slot>` holds itself is this component's own markup.
      at.replaceWith(copyTree(slot.fallback));
    } else if (held.lets.length === 0) {
      setPlace(at, PLACE);
    } else {
      // The values the slot hands over are props of a boundary of their own,
      // evaluated where the slot is written, row by row. The children are
      // hosted there and read them by name. One id per `<slot>` of the
      // markup, whichever instance places it: the children are looked up
      // from the instance when the boundary mounts.
      let id = entry.slotIds[scoped];
      if (id === undefined) {
        id = entry.slotIds[scoped] = mintId("slot");
        entry.minted.push(id);
        sites.set(id, { kind: "slot", name: slot.name, owner: base });
      }
      scoped++;
      // Among an `<svg>`'s shapes the element is SVG's, which is settled as `<g>`.
      const around = at.parentNode as Element | null;
      const host = elementBeside(at, "slot", svg || (around?.namespaceURI === SVG_NS && around.localName !== "foreignObject"));
      setMark(host, recordMark(id, slot.handed));
      markHost(id);
      at.replaceWith(host);
    }
  }
  joinTexts(content);
  return content;
}

/**
 * Read a definition's prepared tree once: each `<slot>` that places
 * children is taken out for a place (`SLOT_PLACE`), and what it says kept.
 */
function readSlots(root: ParentNode, slots: PlacedSlot[] = [], row = false): PlacedSlot[] {
  for (let node = root.firstChild; node !== null; ) {
    const next = node.nextSibling;
    if (node.nodeType === 1) {
      const element = node as Element;
      if (element.localName !== "slot") {
        readSlots(contentOf(element), slots, holdsRows(element, row));
      } else if (!element.hasAttribute("slot")) {
        // A `<slot>` that names the slot it fills is a reference, and stays.
        slots.push({
          name: element.getAttribute("name") ?? "",
          fallback: takeChildren(element),
          handed: attrsOf(element).filter((attr) => attr.name.toLowerCase() !== "name").map((attr) => propOf(attr, "<slot>")),
        });
        const place = placeComment(SLOT_PLACE(slots.length - 1), element.ownerDocument);
        element.replaceWith(row ? rowAround(element, place) : place);
      }
    }
    node = next;
  }
  return slots;
}

/** Whether what `element` holds stands at the top of a loop's row: a loop's `<template>`, or a provider at the top of one. */
const holdsRows = (element: Element, row: boolean): boolean =>
  element.localName === "template" ? element.hasAttribute("pp-for") : row && element.localName.endsWith(".provider");

/**
 * A `<slot>` that is a loop's row itself (`{open && children}`, written
 * `<template pp-for="…"><slot /></template>`) stays an element, since a row
 * is its elements: the `<slot>` the author wrote, holding the children at
 * `place` and laid out as them (`display: contents` is a `<slot>`'s own);
 * among an `<svg>`'s shapes, SVG's `<g>`.
 */
function rowAround(slot: Element, place: Comment): Element {
  const svg = slot.namespaceURI === SVG_NS;
  const held = elementBeside(slot, svg ? "g" : "slot", svg);
  if (!svg) setStandsAsRow(held);
  held.append(place);
  return held;
}

/** The element of the instance written at `ownerBase`, at or above `from`. */
function instanceElement(ownerBase: string | null, from: TreeNode | null): Element | undefined {
  return ownerFrom(from, ownerBase)?.el;
}

/**
 * `run` with its hosts settled, and the element each of the writer's own
 * `<slot>`s stands in noted. Done once, when the first element mounts from it.
 */
function parsedRun(run: Run): Run {
  if (run.settled) return run;
  run.settled = true;
  for (const nodes of [run.nodes, ...run.refs.map((ref) => ref.fallbackNodes)]) {
    settleHosts(nodes);
    if (run.refs.length > 0) locate(nodes, run.refs);
  }
  return run;
}

/** Whether `nodes` are white space alone, or nothing. */
const blankNodes = (nodes: ParentNode): boolean =>
  Array.from(nodes.childNodes).every((node) => node.nodeType === 3 && (node as Text).data.trim() === "");

/** The number of the writer's own `<slot>` a place among children stands for, or `null`. */
const passIndex = (node: Node): number | null => {
  const index = new RegExp(`^${PASS_PREFIX}(\\d+)__$`).exec(placeOf(node) ?? "")?.[1];
  return index === undefined ? null : +index;
};

/** Every place of the writer's own `<slot>`s under `root`, template contents included. */
function passesIn(root: Node, out: Comment[] = []): Comment[] {
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    if (passIndex(node) !== null) out.push(node as Comment);
    else if (node.nodeType === 1) passesIn(node instanceof HTMLTemplateElement ? node.content : node, out);
  }
  return out;
}

/** Note the element each reference's place stands in: what goes there is parsed as its child. */
function locate(root: Node, refs: Reference[]): void {
  for (const child of childrenOf(root)) {
    if (child instanceof Element) {
      locate(child, refs);
    } else if (root instanceof Element && !(root instanceof HTMLTemplateElement)) {
      const index = passIndex(child);
      if (index !== null && refs[index]) refs[index].context = root.tagName.toLowerCase();
    }
  }
}

/**
 * The children an element mounting below the instance `parentId` holds for
 * `run`. Where the writer's own `<slot>` stood among them, what the writer's
 * instance holds for that slot is passed on by reference, or else what the
 * `<slot>` held itself is put in its place.
 */
function heldFrom(run: Run, parentId: TreeNode | null): Given {
  parsedRun(run);
  if (run.refs.length === 0) {
    return (run.held ??= { ownerId: run.ownerId, nodes: run.nodes, lets: run.lets, row: run.row });
  }
  const writer = instanceElement(run.ownerId, parentId);
  const from = writer === undefined ? undefined : mounted.get(writer);
  const passed: NonNullable<Given["passed"]> = new Map();
  const fill = (nodes: DocumentFragment, context: string | undefined): DocumentFragment => {
    const copy = copyTree(nodes);
    for (const at of passesIn(copy)) {
      const index = passIndex(at)!;
      const ref = run.refs[index];
      if (ref === undefined) continue;
      const where = ref.context ?? context;
      const given = from?.given.get(ref.name);
      if (given === undefined) {
        at.replaceWith(fill(ref.fallbackNodes, where));
      } else if (ref.site !== undefined && given.lets.length > 0) {
        // Children that take values: an element hosts them here and hands
        // them the values, evaluated where the `<slot>` is written.
        const host = elementBeside(at, "slot", (at.parentNode as Element | null)?.namespaceURI === SVG_NS);
        setMark(host, recordMark(ref.site, ref.handed!));
        at.replaceWith(host);
        hosted = true;
      } else {
        passed.set(`${PASS_PREFIX}${index}__`, { given, context: where });
      }
    }
    return copy;
  };
  let hosted = false;
  const nodes = fill(run.nodes, undefined);
  if (hosted) settleHosts(nodes);
  return { ownerId: run.ownerId, nodes, lets: run.lets, row: run.row, passed };
}


/**
 * `given` as `parent` holds it. Children written where HTML is
 * (`<x-chart><circle r="3"></circle></x-chart>`) and placed among the shapes
 * of an `<svg>` (`<svg><slot /></svg>`) are built again as SVG's elements,
 * once, their tags settled as tags written inside an `<svg>` are.
 */
function amongShapes(given: Given, parent: Element | null): Given {
  if (parent === null || parent.namespaceURI !== SVG_NS || parent.localName === "foreignObject") return given;
  let html = false;
  for (let child = given.nodes.firstElementChild; child !== null && !html; child = child.nextElementSibling) {
    html = child.namespaceURI === HTML_NS;
  }
  if (!html) return given;
  if (given.shapes === undefined) {
    const nodes = builtAsShapes(given.nodes);
    settleHosts(nodes);
    given.shapes = { ...given, nodes, owned: undefined, shapes: undefined };
  }
  return given.shapes;
}

/** The record a component renders `given` from, placed in a `contextTag` element. */
function ownedChild(given: Given, contextTag: string | null): OwnedChild {
  const known = given.owned?.get(contextTag);
  if (known !== undefined) return known;
  const child: OwnedChild = { ownerId: given.ownerId, nodes: given.nodes, contextTag };
  if (given.lets.length > 0) child.lets = given.lets;
  if (given.row !== undefined) child.row = given.row;
  if (given.passed !== undefined && given.passed.size > 0) {
    child.passThrough = new Map();
    for (const [mark, entry] of given.passed) {
      child.passThrough.set(mark, ownedChild(entry.given, entry.context ?? contextTag));
    }
  }
  (given.owned ??= new Map()).set(contextTag, child);
  return child;
}


/** A definition's tree for the instances written at `base`, in SVG's namespace or HTML's. */
function prepare(base: string, key: string, svg: boolean): Prepared {
  let byKey = prepared.get(base);
  if (byKey === undefined) prepared.set(base, (byKey = new Map()));
  const name = svg ? `${key}\u0000s` : key;
  let entry = byKey.get(name);
  if (entry !== undefined) return entry;

  const definition = definitions.get(key);
  if (!definition) throw new TemplateError(`${key} is not a component of this page`);

  const outer = minted;
  const own: string[] = (minted = []);
  try {
    const scope: Scope = { id: base, key, imports: definition.imports ?? {} };
    const site = sites.get(base);
    const inner = site?.kind === "component" && site.inner === true;
    let tree = copyTree(authoredTree(key, definition, svg));
    if (inner) {
      const root = onlyElement(tree);
      tree = root === undefined ? tree.ownerDocument.createDocumentFragment() : takeChildren(root);
    }
    expand(tree, scope);
    const slots = readSlots(tree);
    // A tree that holds no site of its own is the same for every site.
    const shared = holdsSite(tree) ? null : inner ? "i" : "";
    entry = { tree, shared, definition, slots, parsed: new Map(), minted: own, slotIds: [] };
  } finally {
    minted = outer;
  }
  byKey.set(name, entry);
  return entry;
}

/** Whether a tag's element, or another element naming a site, stands under `root`. */
function holdsSite(root: ParentNode): boolean {
  for (let element = root.firstElementChild; element !== null; element = element.nextElementSibling) {
    if (siteOfMark(markOf(element)) !== null || holdsSite(contentOf(element))) return true;
  }
  return false;
}

/** A definition's tree for one shape, its hosts settled where they now stand. */
function finishContent(content: DocumentFragment): HTMLTemplateElement {
  const holder = document.createElement("template");
  holder.content.append(content);
  settleHosts(holder.content);
  neutralizeComponentScripts(holder.content);
  parkInertUrlAttributes(holder.content);
  return holder;
}


/** Children of a node as the parser holds them: a `<template>`'s are its content's. */
const childrenOf = (node: Node): NodeListOf<ChildNode> =>
  (node instanceof HTMLTemplateElement ? node.content : node).childNodes;

/** A definition's markup as nodes, for the slots `given` fills. */
function parsedFor(entry: Prepared, given: Map<string, Given>, base: string, svg: boolean): Parsed {
  let shape = svg ? "s" : "";
  for (const slot of entry.slots) {
    const held = given.get(slot.name);
    shape += held === undefined ? "-" : held.lets.length === 0 ? "p" : "l";
  }
  let parsed = entry.parsed.get(shape);
  if (parsed !== undefined) return parsed;

  const holder = finishContent(placeGiven(entry, given, base, svg));
  // Tag sites whose trees hold no site of their own build the same tree:
  // one identity stands for all of them (`definitionOf`).
  let identity: object | undefined;
  if (entry.shared === null || entry.slotIds.length > 0) {
    identity = {};
  } else {
    let byShape = identities.get(entry.definition);
    if (byShape === undefined) identities.set(entry.definition, (byShape = new Map()));
    const written = `${shape}\u0000${entry.shared}`;
    identity = byShape.get(written);
    if (identity === undefined) byShape.set(written, (identity = {}));
  }
  const places: Parsed["places"] = [];
  let plain = 0;
  const names = entry.slots.filter((slot) => given.get(slot.name)?.lets.length === 0).map((slot) => slot.name);
  const find = (node: Node, path: number[]): void => {
    const children = childrenOf(node);
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (placeOf(child) === PLACE) {
        places.push({ path: [...path, i], name: names[plain++] });
      } else if (child instanceof Element) {
        find(child, [...path, i]);
      }
    }
  };
  if (names.length > 0) find(holder.content, []);
  entry.parsed.set(shape, (parsed = { holder, places, identity }));
  return parsed;
}

/** One identity per definition tree as built, by its shape; see `parsedFor`. */
const identities = new WeakMap<ComponentDefinition, Map<string, object>>();

/**
 * Mount `root` from a definition's markup: a copy of its nodes. Returns the
 * comment standing at each `<slot>` that places children, with the slot.
 */
function mountContent(
  key: string,
  host: Element,
  root: Element,
  entry: Prepared,
  given: Map<string, Given>,
  base: string,
  /** The element is SVG's: its definition is parsed inside `<svg>`. */
  svg: boolean,
): Array<{ at: Comment; name: string }> {
  const parsed = parsedFor(entry, given, base, svg);
  filledFrom.set(root, parsed.identity);
  const content = adoptMarkup(key, host, parsed.holder.content) ?? stampTree(parsed.holder.content);
  const marks = parsed.places.map(({ path, name }) => {
    let node: Node = content;
    for (const index of path) node = childrenOf(node)[index];
    return { at: node as Comment, name };
  });
  root.replaceChildren(content);
  return marks;
}

const NOTHING_PLACED: Placed[] = [];

const filledFrom = new WeakMap<Element, object>();
/**
 * The definition tree an element was last filled from by `fillBoundary`,
 * which every element filled from it holds a copy of, as an identity that
 * tag sites building the same tree share: what is derived from that copy is
 * derived once for it. `undefined` for one filled otherwise.
 */
export const definitionOf = (root: Element): object | undefined => filledFrom.get(root);

/**
 * Fill a boundary from what its site names, as it mounts: `root` leaves with
 * the definition's markup. The children the tag passes are not in it. They
 * are returned, each with the comment standing where a `<slot>` places it,
 * for the component to render there. A boundary no site was written for is
 * left as it is.
 *
 * `id` is the id the boundary's tag was written with, which every instance
 * mounted from that tag shares; `parentId` is the component around this one.
 */
export function fillBoundary(root: Element, host: Element, id: string, parentId: TreeNode | null): Placed[] {
  filledFrom.delete(root);
  const site = sites.get(id);
  if (site === undefined) return NOTHING_PLACED;

  if (site.kind === "slot") {
    // Held by the instance the `<slot>` is written in, not by the one the
    // boundary happens to stand in.
    const writer = instanceElement(site.owner, parentId);
    const held = writer === undefined ? undefined : mounted.get(writer)?.given.get(site.name);
    if (held === undefined) return NOTHING_PLACED;
    const at = placeComment(PLACE);
    root.replaceChildren(at);
    return [{ at, child: ownedChild(amongShapes(held, host), root.tagName.toLowerCase()) }];
  }

  const given = new Map<string, Given>();
  try {
    // The row's key is the name its value gave.
    const key = site.kind === "component" ? site.key : resolveComponentName(keyOf(host) ?? "", site.scope);
    if (key === undefined) {
      if (site.kind === "dynamic") sayUnknownName(site, keyOf(host) ?? "");
      root.replaceChildren();
      return NOTHING_PLACED;
    }
    mounted.set(host, { base: id, key, given });
    if (site.kind === "dynamic") {
      const definition = definitions.get(key);
      if (definition !== undefined) {
        authoredTree(key, definition, false);
        sayUnscoped(key, definition);
      }
    }
    for (const run of site.runs ?? []) given.set(run.slot, heldFrom(run, parentId));
    for (const entry of site.passes ?? []) {
      // What the instance that wrote the tag holds, or else what its `<slot>` holds itself.
      const writer = instanceElement(entry.owner, parentId);
      const passed =
        (writer === undefined ? undefined : mounted.get(writer)?.given.get(entry.name)) ??
        (entry.fallback && heldFrom(entry.fallback, parentId));
      if (passed) given.set(entry.slot, passed);
      else {
        const prop = entry.slot === "" ? "children" : entry.slot.replace(/-([a-z])/g, (_all, letter: string) => letter.toUpperCase());
        (mounted.get(host)!.unfilled ??= []).push(prop);
      }
    }
    const svg = host instanceof SVGElement;
    const prepared = prepare(id, key, svg);
    if (site.kind === "dynamic") {
      refuseUnplacedChildren(
        new Map([...given].map(([name, held]) => [name, { blank: blankNodes(held.nodes) }])),
        slotNames(key, definitions.get(key)!),
        site.scope,
        `${DYNAMIC_TAG} is="${keyOf(host) ?? ""}"`,
      );
    }
    const taken = new Set<OwnedChild>();
    return mountContent(key, host, root, prepared, given, id, svg).map(({ at, name }) => {
      // A place at the top of the body stands in the component's own element.
      const around = at.parentElement === null || at.parentElement === root ? host : at.parentElement;
      let child = ownedChild(amongShapes(given.get(name)!, around), at.parentElement?.tagName.toLowerCase() ?? null);
      // Placed once already: a second `<slot>` of the same name renders its own.
      if (taken.has(child)) child = { ...child };
      taken.add(child);
      return { at, child };
    });
  } catch (error) {
    root.replaceChildren();
    console.error(`[PP-ERROR] ${error instanceof Error ? error.message : String(error)}`);
    return NOTHING_PLACED;
  }
}

let routeFiles: readonly string[] = [];
let described: { text: string; app: AppDescription } | null = null;
let loadingFiles: NonNullable<AppDescription["loading"]> = [];
let installed: AppDescription | null = null;

/** Forgets the route on screen and the parse kept for it (tests). */
export function resetAppDescription(): void {
  routeFiles = [];
  loadingFiles = [];
  described = null;
  installed = null;
}

/** The description of the page on screen, the definitions of its route's own elements among its components. */
export function installedApp(): AppDescription | null {
  return installed;
}

function install(app: AppDescription): void {
  routeFiles = (app.route ?? []).map((entry) => entry.component);
  loadingFiles = app.loading ?? [];
  installed = app;
}

/**
 * The markup of the `loading.html` that covers `pathname`: the one of the
 * deepest folder whose path it falls under, a static segment before a
 * dynamic one; `null` where none does.
 */
export function loadingFor(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  let best: { markup: string; depth: number; statics: number } | null = null;
  for (const file of loadingFiles) {
    const pattern = file.path.split("/").filter(Boolean);
    let statics = 0;
    let covers = true;
    for (let i = 0; i < pattern.length && covers; i++) {
      const part = pattern[i];
      if (/^\[\[\.\.\..+\]\]$/.test(part)) break;
      if (/^\[\.\.\..+\]$/.test(part)) {
        covers = segments.length > i;
        break;
      }
      if (i >= segments.length) covers = false;
      else if (/^\[.+\]$/.test(part)) continue;
      else if (part === segments[i]) statics++;
      else covers = false;
    }
    if (!covers) continue;
    if (!best || pattern.length > best.depth || (pattern.length === best.depth && statics > best.statics)) {
      best = { markup: file.markup, depth: pattern.length, statics };
    }
  }
  return best?.markup ?? null;
}

/**
 * The files of the route on screen, outermost layout first and the page
 * last, as the description the server sent names them.
 */
export function activeRouteFiles(): readonly string[] {
  return routeFiles;
}

/**
 * The app description `root` holds, or `null`. A navigation reads the next
 * page's before showing it; the parse is kept for the mount that follows.
 */
export function describeApp(root: ParentNode): AppDescription | null {
  const text = root.querySelector(`script[${APP_SCRIPT_ATTR}]`)?.textContent;
  if (!text) return null;
  if (described?.text === text) return described.app;
  try {
    described = { text, app: JSON.parse(text) as AppDescription };
  } catch {
    return null;
  }
  return described.app;
}

const SSR_START_MARKER = "pp-ssr";
const SSR_END_MARKER = "/pp-ssr";

/** Whether `root` holds a server-rendered HTML range (`<!--pp-ssr-->…<!--/pp-ssr-->`). */
export function hasSsrMarkup(root: ParentNode): boolean {
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === Node.COMMENT_NODE && node.nodeValue === SSR_START_MARKER) {
      return true;
    }
  }
  return false;
}

/** Detach only a complete pair. Defining a custom element upgrades connected hosts synchronously. */
function takeServerNodes(root: ParentNode): ChildNode[] {
  let start: ChildNode | null = null;
  for (let node = root.firstChild; node; node = node.nextSibling) {
    if (node.nodeType !== Node.COMMENT_NODE) continue;
    if (!start && node.nodeValue === SSR_START_MARKER) start = node;
    else if (start && node.nodeValue === SSR_END_MARKER) {
      const nodes: ChildNode[] = [];
      while (start.nextSibling && start.nextSibling !== node) {
        nodes.push(start.nextSibling);
        start.nextSibling.remove();
      }
      start.remove();
      node.remove();
      return nodes;
    }
  }
  return [];
}

/** Install one app description. The outer element connects its entire tree. */
export function instantiateApps(
  root: ParentNode,
  prepare: (app: AppDescription) => HTMLElement,
): void {
  const script = root.querySelector(`script[${APP_SCRIPT_ATTR}]`);
  if (!script) return;
  try {
    const text = script.textContent ?? "";
    const app = described?.text === text ? described.app : (JSON.parse(text) as AppDescription);
    described = null;
    if (!resolveRegistry(app)) throw new Error("Component registry is out of date. Reload the page.");
    install(app);
    const nodes = takeServerNodes(root);
    try {
      const host = prepare(app);
      withServerNodes(nodes, () => script.replaceWith(host));
    } catch (error) {
      for (const node of nodes) script.before(node);
      throw error;
    }
  } catch (error) {
    console.error(`[PP-ERROR] ${error instanceof Error ? error.message : String(error)}`);
    script.remove();
  }
}

/**
 * Puts the page `app` describes in place of the one on screen, whose route
 * shares its first entries with it: `mount` mounts the rest where the
 * deepest shared layout places it, and is false, having changed nothing,
 * when it cannot.
 */
export function continueApp(app: AppDescription, mount: (app: AppDescription) => boolean): boolean {
  described = null;
  if (!resolveRegistry(app) || !mount(app)) return false;
  install(app);
  return true;
}
