import { trustedHTML } from "./TrustedTypes.js";
import { copyTree } from "./TagMarks.js";
import type { FormControlProperty } from "./FormControlPolicy.js";
import { readsRow, recordOfMark, siteOf } from "./ComponentBoundary.js";
import { markOf, placeOf, standsAsRow, writtenNameOf } from "./TagMarks.js";
import { AstParser } from "./AstParser.js";
import {
  BOOL_ATTRS,
  HYDRATE_ATTR,
  ELEMENT_SPREAD_ATTR,
  TAG_RECORD,
  JS_RESERVED,
} from "./constants.js";
import {
  containsEscapedBraceEntity,
  decodeBraceEntities,
  decodeHtmlEntities,
  findBalancedClosingBrace,
  isNativeEventAttributeName,
  parseBracedExpressionBinding,
  splitRefBindings,
  findServerTemplateBlockEnd,
  isServerTemplateBlockStart,
} from "./utils.js";

type ParsedLoopDirective = {
  iterator: string;
  collection: string;
  indexVar: string | null;
};

/**
 * One dynamic surface of a compiled loop-row plan (see `compileLoopRowPlan`).
 *
 * `p` is the element path from the row root as child-element indices. A
 * full `{expr}` binding on a boolean attribute, on any other attribute, and
 * a text or mixed attribute value written segment by segment are each a
 * kind of slot; so are a form control's property, a spread, a component's
 * tag and the children a `<slot>` places.
 */
export type RowPlanSlot =
  | { kind: "attr"; p: number[]; name: string; bool: boolean; v: number }
  | { kind: "attrParts"; p: number[]; name: string; parts: (string | number)[] }
  | { kind: "text"; p: number[]; parts: (string | number)[] }
  /**
   * A bound attribute on a nested component boundary, serialized with the
   * boundary-binding semantics (booleans toggle presence, nullish removes,
   * primitives keep their string value). A change here also refreshes the
   * boundary's component.
   */
  /**
   * A form control's property in a planned body (`value`, `checked`),
   * written whenever it differs from the value; see `writeFormControl`.
   */
  | { kind: "control"; p: number[]; name: FormControlProperty; v: number }
  /**
   * One bound run of text among an element's other children in a planned
   * body: `n` is its index in the element's child nodes as written, `w` the
   * text as written there (what it is checked against before it is held).
   * Written as its own Text node's `data`; see `writeTextRun`.
   */
  | { kind: "run"; p: number[]; n: number; w: string; parts: (string | number)[] }
  /**
   * A spread on an element in a planned body, `<span {...rest}>`: one
   * attribute per entry of the object, the ones a render no longer has
   * removed. `own` names the attributes written beside it, which win; see
   * `writeSpread`.
   */
  | { kind: "spread"; p: number[]; v: number; own: string[] }
  /** The values written on another library's custom element, handed to it as a renderer does. */
  | { kind: "web"; p: number[]; v: number };

/** The data of the comment standing where a `<slot>` places children, in a component's own markup. */
const CHILDREN_PLACE_DATA = "__PP_OWNED_";
/** A place of children, as its comment's data: `__PP_OWNED_<instance>_<n>__`. */
const CHILDREN_PLACE = /^__PP_OWNED_[^>]*__$/;
/** A bare `pp-ref`: a variable, or a path of one (`refs.field`). */
const REF_PATH = /^[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*$/;
/** The SVG elements a component's body may start with, when its element is SVG's `<g>`. */
const SVG_BODY_ROOT =
  /^(?:circle|rect|path|line|polyline|polygon|ellipse|g|text|tspan|use|defs|image|symbol|lineargradient|radialgradient|stop|clippath|mask|pattern|marker|foreignobject)$/;

/** The record a component's tag, or a `<slot>` that hands values, carries: its site, then its record. */
const SITED_RECORD = /^[^"{\s]+ /;
/** The values another library's custom element is handed, as `foreignElement` in `ts/ComponentTemplates.ts` marks them. */
const FOREIGN_RECORD = /^\{__pp_props\(.*\)\}$/s;
/** What the runtime's own glue is named: no author writes it in markup. */
const RUNTIME_NAME = /__pp_/i;
/** A context provider as written: `<ThemeContext.Provider value="{theme}">`. */
const PROVIDER_NAME = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.provider$/i;
const isProvider = (element: Element): boolean => element.localName.endsWith(".provider");

/** Each provider's place in the file it is written in, numbered in the order they are written. */
const providerSites = new WeakMap<Element, number>();

/** Numbers the providers under `root` in the order they are written, template contents included. */
function numberProviders(root: ParentNode, next = { n: 0 }): void {
  for (let element = root.firstElementChild; element !== null; element = element.nextElementSibling) {
    if (isProvider(element)) providerSites.set(element, next.n++);
    numberProviders(element instanceof HTMLTemplateElement ? element.content : element, next);
  }
}

/** Gives each provider of `copy` the place of the one it was copied from in `from`. */
function copyProviderSites(from: Element, copy: Element): void {
  const site = providerSites.get(from);
  if (site !== undefined) providerSites.set(copy, site);
  let source = from.firstElementChild;
  let target = copy.firstElementChild;
  while (source !== null && target !== null) {
    copyProviderSites(source, target);
    source = source.nextElementSibling;
    target = target.nextElementSibling;
  }
}

/**
 * What a provider captures, as code in the scope it is written in: the
 * context its name says, and its `value`. `null` for a name that is no
 * path of a context.
 */
function providerCode(element: Element): { token: string; value: string } | null {
  const path = PROVIDER_NAME.exec(writtenNameOf(element) ?? element.localName)?.[1];
  if (path === undefined) return null;
  const literal = `'${path.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  const raw = element.getAttribute("value");
  let value = "undefined";
  if (raw !== null) {
    const binding = parseBracedExpressionBinding(raw.trim());
    value = binding ? binding.expression : JSON.stringify(raw);
  }
  return {
    token: `__pp_context_token(__pp_context_lookup(${literal}))`,
    value: decodeHtmlEntities(`__pp_context_value((${value}))`),
  };
}

/**
 * Whether `content` holds what a plan cannot write, before the walk plans it
 * element by element: a script that runs, a `<slot>` or `pp-` attribute the
 * plan does not know, a `<frame>`, a comment that is no place of children
 * (`places` says whether one may be), the runtime's own names, or an inert
 * `<template>` with a binding in it, which the walk never reads into. Only
 * markup counts: text that reads `pp-…`, `.provider` or `__PP_` is the
 * author's. Template contents are read too.
 */
/**
 * Why the plan cannot write `content`, said as what to write instead, or
 * `null` when it can.
 */
function refusedContent(content: ParentNode, places: boolean): string | null {
  for (let node = content.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === Node.COMMENT_NODE) {
      if (!places || !CHILDREN_PLACE.test(placeOf(node) ?? "")) return "a comment the renderer placed where children cannot go";
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const element = node as Element;
    const name = element.localName;
    if (name === "script") {
      // A data block is kept as written by the walk; code is the file's own.
      if (!DATA_SCRIPT_TYPE.test(element.getAttribute("type") ?? "")) {
        return "a <script> that is not the file's own: a file has one <script>, inside its root, and a loop row or children read it";
      }
      continue;
    }
    if (name === "frame") return "a <frame>: write an <iframe>";
    if (RUNTIME_NAME.test(name)) return `<${name}>, a name the runtime keeps for itself: rename it`;
    // A provider is read by the walk from its name and its `value`, which
    // is all it says: its children are the walk's.
    if (isProvider(element)) {
      const inProvider = refusedContent(element, places);
      if (inProvider !== null) return inProvider;
      continue;
    }
    // A component's tag, a `<slot>` that hands values, another library's
    // custom element: their marks are read by the walk.
    const mark = markOf(element);
    if (mark !== null && !SITED_RECORD.test(mark) && (name === "slot" || !FOREIGN_RECORD.test(mark))) {
      return `<${name}> with a record of props the renderer cannot read: write its props as attributes, name="{value}"`;
    }
    let loop = false;
    for (const attribute of Array.from(element.attributes)) {
      const attr = attribute.name;
      // A loop's tag, read by the walk, when it says nothing else.
      if (attr === "pp-for" && name === "template" && element.attributes.length === (element.hasAttribute("key") ? 2 : 1)) {
        loop = true;
        continue;
      }
      // A ref is read by the walk, in the body, its loop rows and children.
      if (attr === "pp-ref") continue;
      // A handler under its inert name (`pp-onclick`), which a server
      // compiling the page writes for every handler: planned as `onclick`.
      if (attr.startsWith("pp-") && !/^pp-on[a-z]/.test(attr)) {
        return `${attr} on <${name}>, which the renderer does not know: the attributes it reads are pp-for (on a <template>) and pp-ref`;
      }
      if (RUNTIME_NAME.test(attr) || RUNTIME_NAME.test(attribute.value)) {
        return `${attr} on <${name}>, a name the runtime keeps for itself: rename it`;
      }
    }
    if (name === "slot" && mark === null && !standsAsRow(element)) return "a <slot> where nothing places children: a <slot /> goes in a component's own markup";
    if (element instanceof HTMLTemplateElement) {
      // A `<template>` other than a loop's is inert content, kept as written
      // when nothing in it is a binding: the walk never reads into it.
      if (!loop && holdsBrace(element.content)) {
        return "a binding in a <template> that is no loop: a <template> is inert, so write &#123; for a literal brace, or pp-for to repeat it";
      }
      const inTemplate = refusedContent(element.content, places);
      if (inTemplate !== null) return inTemplate;
      continue;
    }
    const inside = refusedContent(element, places);
    if (inside !== null) return inside;
  }
  return null;
}

/** Whether a brace stands anywhere in `root`: in its text, or in an attribute. */
function holdsBrace(root: ParentNode): boolean {
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === Node.TEXT_NODE) {
      if ((node as Text).data.includes("{")) return true;
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      for (const attribute of Array.from(element.attributes)) if (attribute.value.includes("{")) return true;
      if (holdsBrace(element instanceof HTMLTemplateElement ? element.content : element)) return true;
    }
  }
  return false;
}

/** Whether a place of children stands anywhere in `root`, template contents included. */
function holdsPlace(root: ParentNode): boolean {
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === Node.COMMENT_NODE) {
      if (placeOf(node)?.startsWith(CHILDREN_PLACE_DATA)) return true;
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      if (holdsPlace(element instanceof HTMLTemplateElement ? element.content : element)) return true;
    }
  }
  return false;
}

/** Whether an element of `root` is a context provider as written, template contents included. */
function holdsProvider(root: ParentNode): boolean {
  for (let node = root.firstElementChild; node !== null; node = node.nextElementSibling) {
    if (node.localName.endsWith(".provider")) return true;
    if (holdsProvider(node instanceof HTMLTemplateElement ? node.content : node)) return true;
  }
  return false;
}

/**
 * Compile-time description of a component body whose dynamic surfaces are all
 * plain attribute/text bindings. See `TemplateCompiler.compileComponentBodyPlan`.
 *
 * A body that is one element has `rootTag`, that element's `tagName`
 * (uppercase for HTML), and slot paths that start at it. Any other body has
 * `bodyRoots`, the `tagName` of each of its top-level elements in order, and
 * slot paths that start at the component's own element. Either is compared
 * against the live body before any write.
 */
export type ComponentBodyPlan = {
  rootTag: string;
  bodyRoots?: string[];
  /** Set when an element in the body carries a native event handler. */
  events?: 1;
  /** Set when the body holds components' elements, which the plan leaves to them. */
  boundaries?: 1;
  /** Set when a slot is a run of text among other children, written into its own Text node. */
  runs?: 1;
  /** The loops written in the body, each rendered as nodes; see BodyLoopPlan. */
  loops?: BodyLoopPlan[];
  /** The refs written in the body; see PlannedRef. */
  refs?: PlannedRef[];
  /** The context providers written in the body, in document order; see PlannedProvider. */
  providers?: PlannedProvider[];
  slots: RowPlanSlot[];
  size: number;
};

/**
 * A `<Ctx.Provider value="{v}">` in a planned body. It is no node of the
 * body: its children stand where it is written and hold what it says
 * (`ProviderRecord`). `t` and `v` are the values capturing its context and
 * its value at each render; `parent` is the provider it is written in, by
 * index, or -1.
 */
export type PlannedProvider = { t: number; v: number; site: string; parent: number };

/**
 * A `pp-ref` in a planned body: the element it is written on, and each ref
 * it names as written (`box`, `refs.field`, or the code inside `{…}`). The
 * element is handed to them by reference; the live element does not carry
 * the attribute. `tag`: written on a component's tag, so it reaches the
 * root that component renders.
 */
export type PlannedRef = { p: number[]; names: string[]; tag?: 1 };

/** A component's tag in a planned row: where it stands, and the code of its record. */
/** `row`: the tag's children read the row it is written in. */
export type PlannedTag = { p: number[]; code: string | null; row?: 1 };

/**
 * One `<template pp-for>` of a planned body. `p` is the path of the template
 * itself, where its rows stand. A row is one element; its expressions read
 * the component's scope with the row's variables over it, and its slots are
 * paths from the row's element.
 */
export type BodyLoopPlan = {
  p: number[];
  iterator: string;
  index: string | null;
  collection: string;
  /** The code of the row's key, or `null` for rows told apart by position. */
  key: string | null;
  /**
   * A key written as text around bindings (`key="row-{id}"`): its text and,
   * by index into `exprs`, the values it reads. `key` is then `null`.
   */
  keyParts?: (string | number)[];
  exprs: string[];
  slots: RowPlanSlot[];
  tags: PlannedTag[];
  events?: 1;
  /**
   * A row of several elements (`<dt>…</dt><dd>…</dd>`): the first step of
   * each path is the element of the row, and its key is written on the first.
   */
  several?: 1;
  /** The loops written inside the row, by paths from the row: each row renders its own. */
  loops?: BodyLoopPlan[];
  /** A `<slot>` in the row places the component's children: each row holds its own copy. */
  places?: 1;
  /** The context providers inside the row, which each row holds its own of; see PlannedProvider. */
  providers?: PlannedProvider[];
  /** The refs written in the row, by paths from the row: each row hands them its own elements. */
  refs?: PlannedRef[];
  /**
   * A row that is nothing but another loop (`<x-dynamic>`, a loop of zero or
   * one, written as the whole row): the plan is that inner loop's, and each
   * item of the outer collection gives the rows of `pick`, its collection
   * read in the outer row's scope. Its rows are keyed by the outer row's
   * key, which is the one written on the tag (`<x-dynamic key="{row.id}">`),
   * or else its position, and by their own key.
   */
  pick?: { iterator: string; index: string | null; collection: string; key?: string };
};

/** The properties a planned body writes on each form control, by the attribute an author writes. */
const CONTROL_PROPERTIES = new Map<string, Map<string, FormControlProperty>>([
  ["input", new Map([["value", "value"], ["checked", "checked"]])],
  ["textarea", new Map([["value", "value"]])],
  ["select", new Map([["value", "value"]])],
]);

const defaultAdviceSaid = new Set<string>();

/** Forgets which attribute names were said; for test isolation. */
export function resetDefaultAdvice(): void {
  defaultAdviceSaid.clear();
}

/**
 * A control's default is HTML's own: a plain `value="text"` or
 * `checked` is HTML's own default, and a bound one is the control's property.
 * The body that writes one is not rendered, and its component says why.
 */
function sayDefaultAdvice(name: string): void {
  defaultAdviceSaid.add(name);
  const instead = name === "defaultchecked" ? 'checked (HTML\'s own default) or checked="{x}"' : 'value="…" (HTML\'s own default) or value="{x}"';
  // Said by the component whose body it is, with its tag and file.
  TemplateCompiler.refusal ??= `a ${name} attribute: write ${instead}`;
}

/**
 * A `<script>` whose type is no script type: a data block
 * (`application/json`, `importmap`, `text/plain`…), which the browser never
 * runs. Its text stays as written.
 */
const DATA_SCRIPT_TYPE = /^(?!\s*(?:module|(?:text|application)\/(?:x-)?(?:java|ecma)script)\s*$)\s*\S/i;

/** What a brace inside escaped markup stands as while a text node is split (`sampleText`). */
const SAMPLE_OPEN = "\uE000";
const SAMPLE_CLOSE = "\uE001";

export class TemplateCompiler {
  // LRU: a hit re-inserts its entry so iteration order tracks recency, and the
  // ceiling must exceed the number of concurrently hot templates on one page.
  // A component-kit page renders one owned-content template per slot-bearing
  // wrapper (dialogs, fields, buttons), so a dense form page keeps 400-800
  // templates hot at once; at 200 the cache thrashed end-to-end and every
  // render recompiled every template it touched.
  private static cache = new Map<string, Function>();
  private static readonly INTERNAL_LOOP_NAMES = new Set([
    "__pp_loop_capture",
    "__pp_loop_read",
    "__pp_loop_rows",
    "__pp_render_value",
    "__pp_raw_html",
    "__pp_escape_html",
    "__pp_attr",
    "__pp_bool_attr",
    "__pp_to_loop_items",
  ]);

  static clearCache(): void {
    this.cache.clear();
  }

  private static isWithinLiteralTextContainer(node: Node): boolean {
    let current: Node | null = node.parentNode;

    while (current) {
      if (current.nodeType === Node.ELEMENT_NODE) {
        const tagName = (current as Element).tagName.toLowerCase();

        if (
          tagName === "script" ||
          tagName === "style"
        ) {
          return true;
        }
      }

      current = current.parentNode;
    }

    return false;
  }

  private static splitLiteralHtmlTextSegments(
    text: string,
  ): Array<{ text: string; literalHtml: boolean }> | null {
    if (!text.includes("<") || !text.includes(">")) {
      return null;
    }

    const probe = document.createElement("template");
    probe.innerHTML = trustedHTML(text);

    const segments = Array.from(probe.content.childNodes).map((node) => ({
      text:
        node.nodeType === Node.TEXT_NODE
          ? node.textContent ?? ""
          : this.serializeNodeHtml(node),
      literalHtml: node.nodeType !== Node.TEXT_NODE,
    }));

    return segments.some((segment) => segment.literalHtml) ? segments : null;
  }

  /** A node of an author's sample, as its text reads: it holds no mark of the runtime's. */
  private static serializeNodeHtml(node: Node): string {
    const template = document.createElement("template");
    template.content.appendChild(node.cloneNode(true));
    return template.innerHTML;
  }

  /**
   * What is wrong with a `pp-for` an author wrote, as the message that says
   * so, or `null` when it is a loop the renderer reads. Its loop is then
   * left out of the component's definition (`ComponentTemplates`).
   */
  static loopDirectiveProblem(expression: string): string | null {
    const parsed = this.parseLoopDirective(expression);
    if (parsed === null) return `Invalid pp-for directive skipped: "${expression}"`;
    if (
      !this.isIdentifier(parsed.iterator) ||
      (parsed.indexVar !== null && (!this.isIdentifier(parsed.indexVar) || parsed.indexVar === parsed.iterator))
    ) {
      return `pp-for currently expects identifier loop variables: "${expression}"`;
    }
    if (!AstParser.isValidExpression(parsed.collection)) {
      return `Invalid pp-for collection expression skipped: "${parsed.collection}"`;
    }
    return null;
  }

  private static isIdentifier(value: string): boolean {
    return (
      /^[A-Za-z_$][\w$]*$/.test(value) &&
      !JS_RESERVED.has(value) &&
      !this.INTERNAL_LOOP_NAMES.has(value)
    );
  }

  private static stripBalancedParens(value: string): string | null {
    const trimmed = value.trim();

    if (!trimmed.startsWith("(")) {
      return null;
    }

    const closing = this.findMatchingToken(trimmed, 0, "(", ")");
    if (closing !== trimmed.length - 1) {
      return null;
    }

    return trimmed.slice(1, -1).trim();
  }

  private static parseLoopDirective(expression: string): ParsedLoopDirective | null {
    const separator = this.findTopLevelInSeparator(expression);
    if (separator === -1) {
      return null;
    }

    const left = expression.slice(0, separator).trim();
    const collection = expression.slice(separator + 2).trim();

    if (!left || !collection) {
      return null;
    }

    const tupleContent = this.stripBalancedParens(left);
    if (tupleContent !== null) {
      const comma = this.findTopLevelToken(tupleContent, ",");
      if (comma === -1) {
        return null;
      }

      const iterator = tupleContent.slice(0, comma).trim();
      const indexVar = tupleContent.slice(comma + 1).trim();

      if (!iterator || !indexVar) {
        return null;
      }

      return { iterator, indexVar, collection };
    }

    return {
      iterator: left,
      indexVar: null,
      collection,
    };
  }

  private static findTopLevelInSeparator(expression: string): number {
    const state = {
      parenDepth: 0,
      bracketDepth: 0,
      braceDepth: 0,
      quote: null as string | null,
    };

    for (let index = 0; index < expression.length; index++) {
      const char = expression[index];

      if (this.advanceScannerState(state, expression, index)) {
        continue;
      }

      if (
        state.parenDepth === 0 &&
        state.bracketDepth === 0 &&
        state.braceDepth === 0 &&
        char === "i" &&
        expression[index + 1] === "n" &&
        /\s/.test(expression[index - 1] ?? "") &&
        /\s/.test(expression[index + 2] ?? "")
      ) {
        return index;
      }
    }

    return -1;
  }

  private static findTopLevelToken(expression: string, token: string): number {
    const state = {
      parenDepth: 0,
      bracketDepth: 0,
      braceDepth: 0,
      quote: null as string | null,
    };

    for (let index = 0; index < expression.length; index++) {
      if (this.advanceScannerState(state, expression, index)) {
        continue;
      }

      if (
        state.parenDepth === 0 &&
        state.bracketDepth === 0 &&
        state.braceDepth === 0 &&
        expression[index] === token
      ) {
        return index;
      }
    }

    return -1;
  }

  private static findMatchingToken(
    expression: string,
    start: number,
    open: string,
    close: string,
  ): number {
    let depth = 0;
    let quote: string | null = null;

    for (let index = start; index < expression.length; index++) {
      const char = expression[index];
      const escaped = this.isEscaped(expression, index);

      if (quote) {
        if (char === quote && !escaped) {
          quote = null;
        }
        continue;
      }

      if (!escaped && (char === '"' || char === "'" || char === "`")) {
        quote = char;
        continue;
      }

      if (char === open && !escaped) {
        depth++;
      } else if (char === close && !escaped) {
        depth--;
        if (depth === 0) {
          return index;
        }
      }
    }

    return -1;
  }

  private static advanceScannerState(
    state: {
      parenDepth: number;
      bracketDepth: number;
      braceDepth: number;
      quote: string | null;
    },
    expression: string,
    index: number,
  ): boolean {
    const char = expression[index];
    const escaped = this.isEscaped(expression, index);

    if (state.quote) {
      if (char === state.quote && !escaped) {
        state.quote = null;
      }
      return true;
    }

    if (!escaped && (char === '"' || char === "'" || char === "`")) {
      state.quote = char;
      return true;
    }

    if (escaped) {
      return false;
    }

    if (char === "(") state.parenDepth++;
    else if (char === ")") state.parenDepth--;
    else if (char === "[") state.bracketDepth++;
    else if (char === "]") state.bracketDepth--;
    else if (char === "{") state.braceDepth++;
    else if (char === "}") state.braceDepth--;

    return false;
  }

  private static isEscaped(value: string, index: number): boolean {
    let count = 0;
    let cursor = index - 1;

    while (cursor >= 0 && value[cursor] === "\\") {
      count++;
      cursor--;
    }

    return count % 2 !== 0;
  }

  /**
   * A loop of a planned body: one element or several per row, whose own
   * surfaces are plain bindings, native handlers and components' tags.
   * A loop inside the row is the row's own. Anything else (a key that is
   * not one binding, text between a row's elements) leaves no plan.
   */
  private static planBodyLoop(template: Element, path: number[]): BodyLoopPlan | null {
    // `key` beside it is the key written on an `<x-dynamic>`, which this loop of zero or one is.
    if (template.getAttributeNames().length !== (template.hasAttribute("key") ? 2 : 1)) return null;
    const parsed = this.parseLoopDirective(template.getAttribute("pp-for") ?? "");
    if (
      parsed === null ||
      !this.isIdentifier(parsed.iterator) ||
      (parsed.indexVar !== null && (!this.isIdentifier(parsed.indexVar) || parsed.indexVar === parsed.iterator)) ||
      !AstParser.isValidExpression(parsed.collection)
    ) {
      return null;
    }

    const written: Element[] = [];
    const rows = template instanceof HTMLTemplateElement ? template.content : template;
    for (let node = rows.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        written.push(node as Element);
      } else if (node.nodeType !== Node.TEXT_NODE || (node as Text).data.trim() !== "") {
        return null;
      }
    }
    if (written.length === 0) return null;

    // A row that is a loop is that loop's rows, for each item of this one.
    if (written.length === 1 && written[0].localName === "template" && written[0].hasAttribute("pp-for")) {
      const inner = this.planBodyLoop(written[0], path);
      if (inner === null || inner.pick !== undefined) return null;
      const pick: NonNullable<BodyLoopPlan["pick"]> = { iterator: inner.iterator, index: inner.index, collection: inner.collection };
      const keyed = parseBracedExpressionBinding(written[0].getAttribute("key") ?? "");
      if (keyed !== null) {
        pick.key = decodeHtmlEntities(keyed.expression);
        if (!AstParser.isValidExpression(pick.key)) return null;
      }
      return {
        ...inner,
        iterator: parsed.iterator,
        index: parsed.indexVar,
        collection: parsed.collection,
        pick,
      };
    }

    let elements = written.map((element) => copyTree(element));
    elements.forEach((element, index) => copyProviderSites(written[index], element));
    // A provider in the row is taken apart as one in the body is. One the
    // row is leaves what it holds: those are the row's elements, which each
    // row takes apart the same way (`NodeLoop.createRow`).
    let providers: Array<{ token: string; value: string; site: string; parent: number }> | null = null;
    if (written.some((element) => isProvider(element) || holdsProvider(element))) {
      const holder = template.ownerDocument.createDocumentFragment();
      holder.append(...elements);
      providers = this.planProviders(holder);
      if (providers === null) return null;
      if (written.some(isProvider)) {
        elements = [];
        for (let node = holder.firstChild; node; node = node.nextSibling) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            elements.push(node as Element);
          } else if (node.nodeType !== Node.TEXT_NODE || (node as Text).data.trim() !== "") {
            TemplateCompiler.refusal = "a provider at the top of a loop row that holds text beside its elements: put the text in an element";
            return null;
          }
        }
        if (elements.length === 0) return null;
      }
    }
    let key: string | null = null;
    let keyParts: Array<string | { code: string }> | null = null;
    const keyText = elements[0].getAttribute("key");
    if (keyText !== null) {
      const binding = parseBracedExpressionBinding(keyText);
      if (binding !== null) {
        key = decodeHtmlEntities(binding.expression);
        if (!AstParser.isValidExpression(key)) return null;
      } else {
        // Text around bindings: the key is that text, with each value in it.
        keyParts = this.splitKeyParts(keyText);
        if (keyParts === null) return null;
      }
      elements[0].removeAttribute("key");
    }
    // A row's key is one, written on its first element.
    if (elements.some((element) => element.hasAttribute("key"))) {
      TemplateCompiler.refusal =
        "a loop row whose key is written on an element after its first: a row has one key, written on its first element";
      return null;
    }

    // Several elements are planned as the children of one that holds them
    // here only: the first step of a path is the row's element.
    let row = elements[0];
    if (elements.length > 1) {
      row = template.ownerDocument.createElement("div");
      row.append(...elements);
    }

    const tags: PlannedTag[] = [];
    const inner: BodyLoopPlan[] = [];
    // A ref in the row is each row's, read in the row's scope.
    const refs: PlannedRef[] = [];
    const built = this.buildElementPlan(row, inner, tags, refs);
    if (built !== null && elements.length > 1 && built.slots.some((slot) => slot.p.length === 0)) return null;
    // A loop stands inside one of the row's elements, never as one: the row
    // is what its rows stand beside.
    if (inner.some((loop) => loop.p.length < (elements.length > 1 ? 2 : 1))) return null;
    if (built === null) return null;

    const loop: BodyLoopPlan = {
      p: path,
      iterator: parsed.iterator,
      index: parsed.indexVar,
      collection: parsed.collection,
      key,
      exprs: built.exprs,
      slots: built.slots,
      tags,
    };
    if (built.hasEvents) loop.events = 1;
    if (refs.length > 0) loop.refs = refs;
    if (elements.length > 1) loop.several = 1;
    if (inner.length > 0) loop.loops = inner;
    // Children placed in the row are placed in each row, as a copy of their own.
    if (holdsPlace(template instanceof HTMLTemplateElement ? template.content : template)) loop.places = 1;
    if (providers !== null && providers.length > 0) {
      loop.providers = providers.map(({ token, value, site, parent }) => ({
        t: loop.exprs.push(token) - 1,
        v: loop.exprs.push(value) - 1,
        site,
        parent,
      }));
    }
    if (keyParts !== null) {
      // The key's values are the row's, after those its slots read.
      loop.keyParts = keyParts.map((part) => {
        if (typeof part === "string") return part;
        loop.exprs.push(part.code);
        return loop.exprs.length - 1;
      });
    }
    return loop;
  }

  /**
   * A key written as text around `{bindings}`, as its text and its code, or
   * `null` when a binding in it is not code. A server block in it is text.
   */
  private static splitKeyParts(value: string): Array<string | { code: string }> | null {
    const parts: Array<string | { code: string }> = [];
    let cursor = 0;
    let literalStart = 0;
    while (cursor < value.length) {
      if (value[cursor] !== "{" || (cursor > 0 && value[cursor - 1] === "$")) {
        cursor++;
        continue;
      }
      if (isServerTemplateBlockStart(value, cursor)) {
        const end = findServerTemplateBlockEnd(value, cursor);
        if (end === -1) break;
        cursor = end;
        continue;
      }
      const closing = findBalancedClosingBrace(value, cursor);
      if (closing === -1) {
        cursor++;
        continue;
      }
      const code = decodeHtmlEntities(value.slice(cursor + 1, closing));
      if (!AstParser.isValidExpression(code)) return null;
      if (cursor > literalStart) parts.push(value.slice(literalStart, cursor));
      parts.push({ code });
      cursor = closing + 1;
      literalStart = cursor;
    }
    if (literalStart < value.length) parts.push(value.slice(literalStart));
    return parts;
  }

  /**
   * Shared walker behind a loop's row and a component's body: turn one
   * element subtree into the expressions it reads and the slots each value
   * is written to. `null` when it holds something the renderer does not
   * write.
   */
  private static buildElementPlan(
    root: Element,
    loops: BodyLoopPlan[] | null = null,
    tags: PlannedTag[] | null = null,
    refs: PlannedRef[] | null = null,
  ): {
    exprs: string[];
    slots: RowPlanSlot[];
    hasBoundary: boolean;
    hasEvents: boolean;
    hasRuns: boolean;
  } | null {
    const exprs: string[] = [];
    const slots: RowPlanSlot[] = [];
    let hasEvents = false;
    let hasRuns = false;

    /** The refs one `pp-ref` names, or null when one is no name or code this plan can read. */
    const refNames = (value: string): string[] | null => {
      const trimmed = decodeHtmlEntities(value.trim());
      if (trimmed === "") return null;
      // A bare ref is a variable or a path of one, read from the scope and
      // never compiled; braced, it is code.
      if (!trimmed.startsWith("{")) return REF_PATH.test(trimmed) ? [trimmed] : null;
      const names = splitRefBindings(trimmed);
      for (const name of names) {
        if (name === "" || name.startsWith("{") || !AstParser.isValidExpression(name)) return null;
      }
      return names;
    };

    const addExpr = (expression: string): number | null => {
      if (!AstParser.isValidExpression(expression)) return null;
      exprs.push(expression);
      return exprs.length - 1;
    };

    /**
     * Split a raw text/attribute value into static and `{expr}` segments with
     * the same accept/reject decisions `transformInterpolations` makes: `${`
     * stays literal, a server block is text, and an invalid
     * expression stays literal text.
     */
    /**
     * A text node as the plan splits it: the braces inside escaped markup it
     * holds (`&lt;b title="{x}"&gt;`, a sample) are the author's text, so
     * they are written as stand-ins `splitParts` takes for text and gives
     * back as braces. `null` when the braces cannot be told apart.
     */
    const sampleText = (node: Text): string | null => {
      const content = node.data;
      if (!content.includes("<") || (!content.includes("{") && !content.includes("}"))) return content;
      if (TemplateCompiler.isWithinLiteralTextContainer(node)) return content;
      const segments = TemplateCompiler.splitLiteralHtmlTextSegments(content);
      if (segments === null) return content;
      const literal: boolean[] = [];
      let order = "";
      for (const segment of segments) {
        for (const char of segment.text) {
          if (char === "{" || char === "}") {
            literal.push(segment.literalHtml);
            order += char;
          }
        }
      }
      if (order !== content.replace(/[^{}]/g, "")) return null;
      let brace = 0;
      let out = "";
      for (const char of content) {
        out += (char === "{" || char === "}") && literal[brace++] ? (char === "{" ? SAMPLE_OPEN : SAMPLE_CLOSE) : char;
      }
      return out;
    };
    const unsample = (value: string): string =>
      value.includes(SAMPLE_OPEN) || value.includes(SAMPLE_CLOSE)
        ? value.split(SAMPLE_OPEN).join("{").split(SAMPLE_CLOSE).join("}")
        : value;
    const splitParts = (value: string): (string | number)[] | null => {
      const parts: (string | number)[] = [];
      let cursor = 0;
      let literalStart = 0;

      while (cursor < value.length) {
        if (value[cursor] !== "{") {
          cursor++;
          continue;
        }
        if (cursor > 0 && value[cursor - 1] === "$") {
          cursor++;
          continue;
        }
        // A server's template block (`{{ … }}`, `{% … %}`, `{# … #}`) is
        // text: the page was sent with it.
        if (isServerTemplateBlockStart(value, cursor)) {
          const end = findServerTemplateBlockEnd(value, cursor);
          if (end === -1) break;
          cursor = end;
          continue;
        }

        const closing = findBalancedClosingBrace(value, cursor);
        if (closing === -1) {
          cursor++;
          continue;
        }

        const expression = decodeHtmlEntities(value.slice(cursor + 1, closing));
        const index = addExpr(expression);
        if (index === null) {
          // Invalid expression: it stays literal text.
          cursor = closing + 1;
          continue;
        }

        if (cursor > literalStart) parts.push(unsample(decodeBraceEntities(value.slice(literalStart, cursor))));
        parts.push(index);
        cursor = closing + 1;
        literalStart = cursor;
      }

      if (literalStart < value.length) parts.push(unsample(decodeBraceEntities(value.slice(literalStart))));
      return parts;
    };
    // A literal brace is written as a reference (`&#123;`), which reaches the
    // plan still escaped: text or an attribute holding one is written once,
    // with the brace.
    const writes = (parts: (string | number)[], written: string): boolean =>
      parts.some((part) => typeof part === "number") || containsEscapedBraceEntity(written);
    const bound = (value: string): boolean => value.includes("{") || containsEscapedBraceEntity(value);

    let hasBoundary = false;

    const walk = (element: Element, path: number[]): boolean => {
      const tag = element.tagName.toLowerCase();
      if ((siteOf(element) !== null)) {
        // A component's tag in a component's own body: its element is that
        // component's to fill, and its record is read from this scope when
        // the tag's writer has rendered. The plan writes nothing on it, so
        // it carries nothing but the record, and holds nothing.
        hasBoundary = true;
        // `<x-dynamic>` is one too: the row of a loop of zero or one, keyed
        // by the name of the component it is, so another name is another row.
        if (element.firstChild !== null) return false;
        // A ref on the tag is the caller's, and reaches the root the
        // component renders. What its writer wrote is in the record; a plain
        // attribute beside it is the component's own root markup, where the
        // parser placed that root itself (`<tr class="row">`), and the plan
        // writes nothing there.
        // The mark is one.
        let carried = 1 + element.getAttributeNames().filter(
          (name) => name === "pp-ref" || name === "key" || (element.getAttribute(name) ?? "").includes("{"),
        ).length;
        if (element.hasAttribute("pp-ref")) {
          const names = refs === null ? null : refNames(element.getAttribute("pp-ref")!);
          if (names === null) return false;
          refs!.push({ p: path, names, tag: 1 });
          carried--;
        }
        // A tag carries its record and nothing else. One whose children read
        // the row stands in a row, which hands its element the variables.
        const row = readsRow(element);
        if (carried !== 1 || (row && tags === null)) {
          if (element.hasAttribute("key")) {
            TemplateCompiler.refusal ??= `a key on <${tag}> inside a loop row: a key goes on the row's root element, never on a tag inside it`;
          }
          return false;
        }
        if (tags !== null) {
          // In a row the record reads the row's variables, so the row
          // evaluates it and hands it to the tag's element.
          const written = recordOfMark(markOf(element) ?? "");
          const record = written === "" ? null : parseBracedExpressionBinding(written);
          if (written !== "" && record === null) return false;
          const planned: PlannedTag = { p: path, code: record === null ? null : decodeHtmlEntities(record.expression) };
          if (row) planned.row = 1;
          tags.push(planned);
        }
        return true;
      }
      if (loops !== null && tag === "template" && element.hasAttribute("pp-for")) {
        // Inside `<svg>` a template is SVG's element: its rows are its own
        // children (`loopRows`).
        const loop = TemplateCompiler.planBodyLoop(element, path);
        if (loop === null) return false;
        loops.push(loop);
        return true;
      }
      // A data block (`<script type="application/json">`) is text the page
      // reads, never code and never bindings: it stays as written.
      if (tag === "script" && DATA_SCRIPT_TYPE.test(element.getAttribute("type") ?? "")) {
        return element.getAttributeNames().every((name) => !bound(element.getAttribute(name) ?? ""));
      }
      // A stylesheet's text is CSS, never bindings: it stays as written.
      if (tag === "style") {
        return element.getAttributeNames().every((name) => !bound(element.getAttribute(name) ?? ""));
      }
      // So is an inert `<template>`'s content, whose braces the prefilter
      // refused: its attributes are the template element's own.
      if (tag === "template" && !element.hasAttribute("pp-for") && !(element instanceof SVGElement)) {
        return element.getAttributeNames().every((name) => !bound(element.getAttribute(name) ?? ""));
      }
      if (
        tag === "template" ||
        tag === "script" ||
        // A `<slot>` that is a loop's row is that row's element.
        (tag === "slot" && !standsAsRow(element)) ||
        tag.includes(".")
      ) {
        return false;
      }

      const names = element.getAttributeNames();
      if (markOf(element) !== null) names.push(TAG_RECORD);
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        const lower = name.toLowerCase();
        // A ref is handed the element by reference.
        if (lower === "pp-ref") {
          const written = refs === null ? null : refNames(element.getAttribute(name) ?? "");
          if (written === null) return false;
          refs!.push({ p: path, names: written });
          continue;
        }
        // A form control's value and checkedness are its properties, which
        // are what the browser shows: a binding there is a property write.
        const property = CONTROL_PROPERTIES.get(tag)?.get(lower);
        if (property !== undefined) {
          const value = element.getAttribute(name) ?? "";
          if (!value.includes("{")) {
            // A static value or checkedness is the parser's to apply. One
            // holding a literal brace arrives with it still a reference, so
            // the attribute is written once, with the brace: it is HTML's own
            // default, and the user's typing is left alone.
            if (property === "value" && containsEscapedBraceEntity(value)) {
              const parts = splitParts(value);
              if (parts === null) return false;
              slots.push({ kind: "attrParts", p: path, name, parts });
            }
            continue;
          }
          const binding = parseBracedExpressionBinding(value);
          if (binding === null) return false;
          // A select's options a loop, the children or components write are
          // there after the slots are written: its value is written again
          // then (`rewritePlannedSelects`).
          const index = addExpr(decodeHtmlEntities(binding.expression));
          if (index === null) return false;
          slots.push({ kind: "control", p: path, name: property, v: index });
          continue;
        }
        // A native handler in a component's own body is constant markup: the
        // interpolation pass copies it through untouched, and nothing in it is
        // per-row the way a loop's captures are. The component binds it once
        // after the mount.
        if (isNativeEventAttributeName(name, element)) {
          hasEvents = true;
          continue;
        }

        // Another library's custom element is handed what its author wrote
        // on it as one record, as `WebComponentBindings` does.
        if (lower === TAG_RECORD) {
          const binding = parseBracedExpressionBinding(markOf(element) ?? "");
          const code = binding === null ? "" : decodeHtmlEntities(binding.expression).trim();
          if (!code.startsWith("__pp_props(")) return false;
          const index = addExpr(code);
          if (index === null) return false;
          slots.push({ kind: "web", p: path, v: index });
          continue;
        }

        // A spread writes one attribute per entry; those written beside it win.
        if (lower === ELEMENT_SPREAD_ATTR) {
          const binding = parseBracedExpressionBinding(element.getAttribute(name) ?? "");
          const spread = binding?.expression.trim() ?? "";
          if (!spread.startsWith("...")) return false;
          const index = addExpr(decodeHtmlEntities(spread.slice(3).trim()));
          if (index === null) return false;
          const own = names.filter((other) => other !== name).map((other) => other.toLowerCase());
          slots.push({ kind: "spread", p: path, v: index, own });
          continue;
        }

        // Any other event surface, directive, or runtime attribute is one
        // the renderer does not write.
        if (
          lower.startsWith("on") ||
          lower.startsWith("pp-") ||
          lower === ELEMENT_SPREAD_ATTR ||
          (lower.startsWith("data-pp-") && lower !== HYDRATE_ATTR)
        ) {
          TemplateCompiler.refusal ??= `an unsupported attribute ${name} on <${tag}>: use a native event handler or a non-reserved data attribute`;
          return false;
        }
        if (lower === "defaultvalue" || lower === "defaultchecked") {
          sayDefaultAdvice(lower);
          return false;
        }

        const value = element.getAttribute(name) ?? "";
        if (value.includes("__PP_")) return false;
        if (!bound(value)) continue;

        const binding = parseBracedExpressionBinding(value);
        const isRootKey = path.length === 0 && lower === "key";

        if (binding) {
          const index = addExpr(decodeHtmlEntities(binding.expression));
          if (index === null) continue; // literal, stays static
          if (isRootKey) return false;
          // The attribute's ORIGINAL name is written back (HTML names are
          // already lowercase; SVG camelCase names such as viewBox must not
          // be lowercased by a direct write).
          slots.push({
            kind: "attr",
            p: path,
            name,
            bool: BOOL_ATTRS.has(lower),
            v: index,
          });
          continue;
        }

        // A mixed key value, or a mixed value on a boolean attribute, has no
        // direct-write equivalent.
        if (isRootKey || BOOL_ATTRS.has(lower)) return false;

        const parts = splitParts(value);
        if (parts === null) return false;
        if (!writes(parts, value)) continue;
        slots.push({ kind: "attrParts", p: path, name, parts });
      }

      // Text handling: a dynamic text segment is only representable when the
      // element's children are all character data (single text sequence).
      let hasElementChild = false;
      let textValue = "";
      let hasText = false;
      let placesChildren = false;
      for (let child = element.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          hasElementChild = true;
          continue;
        }
        if (child.nodeType === Node.COMMENT_NODE) {
          // Where a `<slot>` places children: the component renders them
          // there itself, and the plan writes nothing at that place.
          if (!placeOf(child)?.startsWith(CHILDREN_PLACE_DATA)) return false;
          placesChildren = true;
          continue;
        }
        if (child.nodeType === Node.TEXT_NODE) {
          const sampled = sampleText(child as Text);
          if (sampled === null) return false;
          textValue += sampled;
          hasText = true;
        }
      }

      if (hasText && textValue.includes("__PP_")) return false;
      // A textarea's text is its default value, and the value it shows
      // while its user has not changed it: one binding there controls it, as
      // `value="{…}"` does. The text is written as text, and the value as
      // a control's.
      if (tag === "textarea" && textValue.includes("{")) {
        const binding = parseBracedExpressionBinding(textValue.trim());
        if (hasElementChild || placesChildren || binding === null || element.hasAttribute("value")) {
          const start = textValue.indexOf("{");
          const end = findBalancedClosingBrace(textValue, start);
          const source = end < 0 ? undefined : decodeHtmlEntities(textValue.slice(start + 1, end)).trim();
          TemplateCompiler.refusedExpression = source;
          TemplateCompiler.refusal = `a <textarea> with ${source ? `{${source}}` : "a text binding"} and ${element.hasAttribute("value") ? "a value attribute" : "other content"}: use one value binding on an empty <textarea>`;
          return false;
        }
        const index = addExpr(decodeHtmlEntities(binding.expression));
        if (index === null) return false;
        slots.push({ kind: "text", p: path, parts: [index] });
        slots.push({ kind: "control", p: path, name: "value", v: index });
        return true;
      }

      if (hasText && bound(textValue) && (hasElementChild || placesChildren)) {
        // Text beside other children: each bound run is its own Text node,
        // written by itself, so the children beside it are left alone.
        let index = 0;
        for (let child = element.firstChild; child; child = child.nextSibling, index++) {
          if (child.nodeType !== Node.TEXT_NODE) continue;
          const written = (child as Text).data;
          const sampled = sampleText(child as Text);
          if (sampled === null) return false;
          if (!bound(sampled)) continue;
          const parts = splitParts(sampled);
          if (parts === null) return false;
          if (!writes(parts, written)) continue;
          slots.push({ kind: "run", p: path, n: index, w: written, parts });
          hasRuns = true;
        }
      } else if (hasText && bound(textValue)) {
        // A text binding is written as the element's whole text, which would
        // take the children placed beside it.
        if (placesChildren) return false;
        if (hasElementChild) {
          // Mixed element + dynamic text children: paths into merged text
          // nodes are not stable enough to patch safely.
          const parts = splitParts(textValue);
          if (parts && writes(parts, textValue)) {
            return false;
          }
        } else {
          const parts = splitParts(textValue);
          if (parts === null) return false;
          if (writes(parts, textValue)) {
            slots.push({ kind: "text", p: path, parts });
          }
        }
      }

      if (hasElementChild) {
        let childIndex = 0;
        for (
          let child = element.firstElementChild;
          child;
          child = child.nextElementSibling
        ) {
          if (!walk(child, [...path, childIndex])) {
            TemplateCompiler.refusal ??= `an unsupported <${child.localName}> inside <${tag}>: check its attributes and bindings`;
            return false;
          }
          childIndex++;
        }
      }

      return true;
    };

    let ok: boolean;
    try {
      ok = walk(root, []);
    } catch {
      return null;
    }

    if (!ok) return null;

    return { exprs, slots, hasBoundary, hasEvents, hasRuns };
  }

  /**
   * The plan a component's body renders by: the expressions it reads and the
   * nodes each value is written to. A render evaluates them and writes only
   * the slots whose values changed; at mount, every slot is written into the
   * nodes copied from the definition. See `Component.tryBodyPlanCommit`.
   *
   * The body may be one element or several. A component file's root element
   * is the component's own element, so its body is that root's children:
   * usually several elements, and usually one of them a button.
   *
   * Compiled from `content`, which it takes: the tree the body is, a copy
   * of what its element holds or of a definition. Before the walk plans it
   * element by element, `refusedContent` refuses what no plan writes. `null`
   * is a body the renderer cannot write, which is reported and left empty.
   */
  /** Why the last body plan was not made, said as what to write instead. */
  static refusal: string | null = null;
  static refusedExpression: string | undefined;

  static compileComponentBodyPlan(
    content: DocumentFragment,
    children = false,
    tags: PlannedTag[] | null = null,
    /** Children that pass other children on: those stand at places of children in them. */
    passes = false,
  ): {
    exprs: string[];
    descriptor: ComponentBodyPlan;
  } | null {
    TemplateCompiler.refusal = null;
    TemplateCompiler.refusedExpression = undefined;
    // An empty body is planned too: it writes nothing.
    const template = document.createElement("template");
    template.content.append(content);
    // A context provider is an element as written, read by the walk.
    const providing = holdsProvider(template.content);
    // Children a tag passes place none, unless they pass children on.
    const refused = refusedContent(template.content, !children || passes);
    if (refused !== null) {
      TemplateCompiler.refusal = refused;
      return null;
    }
    // A body of SVG shapes, the body of a component whose element is SVG's
    // `<g>`, is built in SVG's namespace where it is mounted (`fillBoundary`):
    // one built outside it is no tree this plan writes.
    const first = template.content.firstElementChild;
    if (first !== null && SVG_BODY_ROOT.test(first.localName) && !(first instanceof SVGElement)) return null;

    let written: Array<{ token: string; value: string; site: string; parent: number }> | null = null;
    if (providing) {
      numberProviders(template.content);
      written = this.planProviders(template.content);
      if (written === null) return null;
    }

    let root: Element | null = null;
    let singleRoot = true;
    for (let node = template.content.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (root !== null) singleRoot = false;
        root = node as Element;
        continue;
      }
      if (
        node.nodeType === Node.TEXT_NODE &&
        (node as Text).data.trim() === ""
      ) {
        continue;
      }
      singleRoot = false;
    }
    // Children a tag passes are planned from a stand-in for the element that
    // holds them, whatever they are: text alone, one element or several. So
    // is a body that is nothing but the place of its children, or text: the
    // body of a component whose root the parser places (`<option>Apple</option>`).
    if (root === null || children) singleRoot = false;

    let bodyRoots: string[] | undefined;
    if (!singleRoot) {
      // Planned from a stand-in for the component's own element, so every
      // slot path starts with the index of a top-level element. Made in the
      // template's inert document: an `<img>` adopted into the page's starts
      // fetching its `src`, connected or not, and here that is the binding.
      root = template.content.ownerDocument.createElement("div");
      root.append(...Array.from(template.content.childNodes));
      bodyRoots = [];
      for (
        let child = root.firstElementChild;
        child;
        child = child.nextElementSibling
      ) {
        // A bound `key` on a top-level element is the element's identity,
        // which the plan does not write.
        if ((child.getAttribute("key") ?? "").includes("{")) return null;
        bodyRoots.push(child.tagName);
      }
    }

    const loops: BodyLoopPlan[] = [];
    const refs: PlannedRef[] = [];
    let built: ReturnType<typeof TemplateCompiler.buildElementPlan>;
    try {
      built = this.buildElementPlan(root!, loops, tags, refs);
    } catch {
      return null;
    }

    // Slot counts beyond the changed-slot bitmask width keep the normal path.
    if (built === null) return null;

    const descriptor: ComponentBodyPlan = {
      rootTag: singleRoot ? root!.tagName : "",
      slots: built.slots,
      size: built.exprs.length,
    };
    if (bodyRoots !== undefined) descriptor.bodyRoots = bodyRoots;
    if (built.hasEvents) descriptor.events = 1;
    if (built.hasBoundary) descriptor.boundaries = 1;
    if (loops.length > 0) descriptor.loops = loops;
    if (refs.length > 0) descriptor.refs = refs;
    if (built.hasRuns) descriptor.runs = 1;
    if (written !== null && written.length > 0) {
      // Evaluated after the slots' values: what each provider captures.
      descriptor.providers = written.map(({ token, value, site, parent }) => ({
        t: built!.exprs.push(token) - 1,
        v: built!.exprs.push(value) - 1,
        site,
        parent,
      }));
      descriptor.size = built.exprs.length;
    }
    return { exprs: built.exprs, descriptor };
  }

  /**
   * Takes each provider written in `content` apart into its children, as `prepareNativeTree` does with a render, and
   * says what each one captures. `null` when one stands where the plan
   * cannot follow it: among a tag's children. One in a loop's row is the
   * row's (`planBodyLoop`); a loop at the top of one holds it in its rows.
   */
  private static planProviders(
    content: DocumentFragment,
  ): Array<{ token: string; value: string; site: string; parent: number }> | null {
    const found: Array<{ token: string; value: string; site: string; parent: number }> = [];
    const holder = new Map<Node, number>();
    // In document order, so a provider inside another is taken apart after
    // it, and finds it on the nodes around it.
    const providers = Array.from(content.querySelectorAll("*")).filter(isProvider);
    for (const element of providers) {
      let parent = -1;
      for (let at: Node | null = element; at !== null && at !== content; at = at.parentNode) {
        if (at !== element && at instanceof Element && (at.localName === "template" || at.localName.includes("-"))) {
          return null;
        }
        if (parent === -1) parent = holder.get(at) ?? -1;
      }
      const code = providerCode(element);
      const site = providerSites.get(element);
      if (code === null || site === undefined) return null;
      const index = found.length;
      found.push({ token: code.token, value: code.value, site: String(site), parent });
      const children = Array.from(element.childNodes);
      for (const child of children) holder.set(child, index);
      element.replaceWith(...children);
    }
    return found;
  }

}

