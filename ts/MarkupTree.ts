/**
 * A markup's tree, built from its tokens rather than by the HTML parser.
 *
 * The parser moves what it does not expect: an element of ours written in a
 * `<tbody>` is put before the table, one in a `<select>` is dropped, and
 * every tag name is lowercased. The builder makes each element with
 * `createElement` where it is written, so nothing moves, and keeps the name
 * each tag was written with (`writtenNameOf`).
 *
 * Wherever the parser keeps markup in place, the builder makes the tree the
 * parser makes: implied end tags (`<p>`, `<li>`, `<dt>`/`<dd>`, `<option>`,
 * table cells and rows), the implied `<tbody>`, `<tr>` and `<colgroup>` of a
 * table, void elements, raw text, character references, `<template>`
 * contents, and SVG and MathML with SVG's case (`viewBox`, `foreignObject`).
 * Our own tags (`x-…`, `<slot>`) and the rows and cells inside them stand
 * where they are written even where the parser would move them, which
 * `displaced` says; anything else the parser would move is refused.
 *
 * Markup that relies on the parser rebuilding the tree (a formatting element
 * reopened after an element around it closed, `<b><div></b>`, `</p>` with no
 * `<p>` open, an HTML element inside `<svg>`) throws a MarkupError: it is
 * reported, never guessed at.
 *
 * Elements are made in the inert document `<template>` contents belong to,
 * as the parser's are, and a `<script>` is a copy of one the parser made, so
 * that, like a parsed one, it never runs.
 */
import { COMPONENT_TAG_PREFIX } from "./constants.js";
import { trustedAttribute, trustedHTML } from "./TrustedTypes.js";
import { copyTree, markOf, setMark, setWrittenAttrs, setWrittenName, standsAsRow, writtenAttrsOf } from "./TagMarks.js";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";
const MATH_NS = "http://www.w3.org/1998/Math/MathML";
const XLINK_NS = "http://www.w3.org/1999/xlink";
const XML_NS = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";

export class MarkupError extends Error {}

export interface BuiltTree {
  fragment: DocumentFragment;
  /** An element or text stands where the HTML parser would have moved or dropped it. */
  displaced: boolean;
}

export { writtenNameOf } from "./TagMarks.js";

const set = (names: string) => new Set(names.split(" "));

const VOID = set("area base basefont bgsound br col embed hr img input keygen link meta param source track wbr");
const RAW_TEXT = set("script style xmp iframe noembed noframes");
const ESCAPABLE_RAW_TEXT = set("textarea title");
const FORMATTING = set("a b big code em font i nobr s small strike strong tt u");
const MARKERS = set("applet caption marquee object td th template");
const SPECIAL = set(
  "address applet area article aside base basefont bgsound blockquote body br button caption center col colgroup " +
    "dd details dialog dir div dl dt embed fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 " +
    "head header hgroup hr html iframe img input keygen li link listing main marquee menu meta nav noembed noframes " +
    "noscript object ol p param plaintext pre script search section select source style summary table tbody td " +
    "template textarea tfoot th thead title tr track ul wbr xmp",
);
/** Start tags that close an open `<p>`. */
const CLOSES_P = set(
  "address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer header " +
    "hgroup main menu nav ol p search section summary ul h1 h2 h3 h4 h5 h6 pre listing form hr xmp",
);
/** End tags that close the element of their name in scope, and nothing else. */
const CLOSES_IN_SCOPE = set(
  "address article aside blockquote button center details dialog dir div dl fieldset figcaption figure footer " +
    "form header hgroup listing main menu nav ol pre search section summary ul applet marquee object",
);
/** Elements an end tag closes for themselves before it looks at what is open. */
const IMPLIED_END = set("dd dt li optgroup option p rb rp rt rtc");
/** Start tags that do not reopen formatting elements closed early. */
const NO_RECONSTRUCT = set(
  "address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer header " +
    "hgroup main menu nav ol p search section summary ul h1 h2 h3 h4 h5 h6 pre listing form li dd dt table hr " +
    "iframe noembed textarea template script style base basefont bgsound link meta title caption col colgroup " +
    "tbody td tfoot th thead tr param source track",
);
const HEADINGS = set("h1 h2 h3 h4 h5 h6");
const TABLE_PARTS = set("caption col colgroup tbody td tfoot th thead tr");
const SECTIONS = set("tbody thead tfoot");
/** HTML start tags that end SVG or MathML content. */
const BREAKOUT = set(
  "b big blockquote body br center code dd div dl dt em embed h1 h2 h3 h4 h5 h6 head hr i img li listing menu " +
    "meta nobr ol p pre ruby s small span strong strike sub sup table tt u ul var",
);
const ERRORS = set("html head body frameset frame image isindex noscript plaintext");

const SVG_TAGS = new Map(
  (
    "altGlyph altGlyphDef altGlyphItem animateColor animateMotion animateTransform clipPath feBlend feColorMatrix " +
    "feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight " +
    "feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode feMorphology " +
    "feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence foreignObject glyphRef " +
    "linearGradient radialGradient textPath"
  )
    .split(" ")
    .map((name) => [name.toLowerCase(), name]),
);
const SVG_ATTRS = new Map(
  (
    "attributeName attributeType baseFrequency baseProfile calcMode clipPathUnits diffuseConstant edgeMode " +
    "filterUnits glyphRef gradientTransform gradientUnits kernelMatrix kernelUnitLength keyPoints keySplines " +
    "keyTimes lengthAdjust limitingConeAngle markerHeight markerUnits markerWidth maskContentUnits maskUnits " +
    "numOctaves pathLength patternContentUnits patternTransform patternUnits pointsAtX pointsAtY pointsAtZ " +
    "preserveAlpha preserveAspectRatio primitiveUnits refX refY repeatCount repeatDur requiredExtensions " +
    "requiredFeatures specularConstant specularExponent spreadMethod startOffset stdDeviation stitchTiles " +
    "surfaceScale systemLanguage tableValues targetX targetY textLength viewBox viewTarget xChannelSelector " +
    "yChannelSelector zoomAndPan"
  )
    .split(" ")
    .map((name) => [name.toLowerCase(), name]),
);
const FOREIGN_ATTRS = new Map<string, [string, string]>([
  ["xlink:actuate", [XLINK_NS, "xlink:actuate"]],
  ["xlink:arcrole", [XLINK_NS, "xlink:arcrole"]],
  ["xlink:href", [XLINK_NS, "xlink:href"]],
  ["xlink:role", [XLINK_NS, "xlink:role"]],
  ["xlink:show", [XLINK_NS, "xlink:show"]],
  ["xlink:title", [XLINK_NS, "xlink:title"]],
  ["xlink:type", [XLINK_NS, "xlink:type"]],
  ["xml:lang", [XML_NS, "xml:lang"]],
  ["xml:space", [XML_NS, "xml:space"]],
  ["xmlns", [XMLNS_NS, "xmlns"]],
  ["xmlns:xlink", [XMLNS_NS, "xmlns:xlink"]],
]);

/** What a numeric reference to 0x80–0x9F means: windows-1252, as the parser reads it. */
const C1 = new Map<number, number>([
  [0x80, 0x20ac], [0x82, 0x201a], [0x83, 0x0192], [0x84, 0x201e], [0x85, 0x2026], [0x86, 0x2020],
  [0x87, 0x2021], [0x88, 0x02c6], [0x89, 0x2030], [0x8a, 0x0160], [0x8b, 0x2039], [0x8c, 0x0152],
  [0x8e, 0x017d], [0x91, 0x2018], [0x92, 0x2019], [0x93, 0x201c], [0x94, 0x201d], [0x95, 0x2022],
  [0x96, 0x2013], [0x97, 0x2014], [0x98, 0x02dc], [0x99, 0x2122], [0x9a, 0x0161], [0x9b, 0x203a],
  [0x9c, 0x0153], [0x9e, 0x017e], [0x9f, 0x0178],
]);

const named = new Map<string, { value: string; length: number } | null>();
let decoder: HTMLTextAreaElement | null = null;

/**
 * The longest named reference `candidate` starts with (`notin;`, `amp`), and
 * how many of its characters it takes. A `<textarea>` decodes it: it holds
 * text and nothing else, and `candidate` is letters, digits and `;`.
 */
function namedReference(candidate: string): { value: string; length: number } | null {
  let found = named.get(candidate);
  if (found !== undefined) return found;
  decoder ??= document.createElement("textarea");
  decoder.innerHTML = trustedHTML(`&${candidate}`);
  const value = decoder.value;
  found = null;
  if (value !== `&${candidate}`) {
    for (let length = candidate.length; length > 0; length--) {
      const rest = candidate.slice(length);
      const head = value.slice(0, value.length - rest.length);
      if (value.endsWith(rest) && head !== "" && !/[A-Za-z0-9]/.test(head)) {
        found = { value: head, length };
        break;
      }
    }
  }
  named.set(candidate, found);
  return found;
}

/** `text` with its character references decoded, as the parser reads text or an attribute value. */
function decode(text: string, attribute: boolean): string {
  if (!text.includes("&")) return text;
  let out = "";
  let pos = 0;
  for (let amp = text.indexOf("&"); amp !== -1; amp = text.indexOf("&", pos)) {
    out += text.slice(pos, amp);
    pos = amp + 1;
    const numeric = /^#(?:[xX]([0-9a-fA-F]+)|([0-9]+));?/.exec(text.slice(pos, pos + 16));
    if (numeric) {
      const digits = numeric[1] ?? numeric[2];
      let code = digits.length > 8 ? 0x110000 : parseInt(digits, numeric[1] ? 16 : 10);
      if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) code = 0xfffd;
      out += String.fromCodePoint(C1.get(code) ?? code);
      pos += numeric[0].length;
      continue;
    }
    const name = /^[A-Za-z0-9]+;?/.exec(text.slice(pos, pos + 40));
    const reference = name ? namedReference(name[0]) : null;
    if (reference === null) {
      out += "&";
      continue;
    }
    const taken = name![0].slice(0, reference.length);
    const next = text[pos + reference.length] ?? "";
    // In a value, `&copy=1` is text: a name with no `;` followed by `=` or
    // a letter or digit is read as written.
    if (attribute && !taken.endsWith(";") && /[=A-Za-z0-9]/.test(next)) {
      out += "&";
      continue;
    }
    out += reference.value;
    pos += reference.length;
  }
  return out + text.slice(pos);
}

interface WrittenAttr {
  name: string;
  value: string;
  /** The name as written, case kept. */
  written: string;
  /** Written with no value (`<x-card open>`). */
  bare: boolean;
}

interface Tag {
  name: string;
  written: string;
  attrs: WrittenAttr[];
  selfClosing: boolean;
}

interface Open {
  node: Element;
  /** The local name, lowercased for the HTML namespace. */
  name: string;
  ns: string;
  /** For a `<template>`: how its contents are read, which its first tag decides. */
  mode?: Mode;
}

type Mode = "body" | "table" | "tbody" | "tr" | "colgroup";

/** A formatting element closed before its end tag, which the parser would open again around what follows. */
interface Stale {
  name: string;
  marker: Element | null;
}

const isWhitespace = (text: string) => /^[\t\n\f\r ]*$/.test(text);

// Character classes of the tokenizer, by code: a regular expression per
// character is most of what a build costs.
const isSpace = (c: number) => c === 32 || c === 10 || c === 9 || c === 12;
const isLetter = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90);
/** A tag name ends at white space, `/` or `>`. */
const endsName = (c: number) => isSpace(c) || c === 47 || c === 62;
/** An attribute name ends there too, and at `=`. */
const endsAttrName = (c: number) => endsName(c) || c === 61;
/** An unquoted value ends at white space or `>`. */
const endsUnquoted = (c: number) => isSpace(c) || c === 62;

const SINK_NAMES = set("src srcdoc data codebase href xlink:href");
const mayBeSink = (name: string) => SINK_NAMES.has(name) || (name.length > 2 && name.charCodeAt(0) === 111 && name.charCodeAt(1) === 110);

const MATH_TEXT = set("mi mo mn ms mtext");
const MATH_SPECIAL = set("mi mo mn ms mtext annotation-xml");
const SVG_INTEGRATION = set("foreignObject desc title");
const SCOPE_BOUNDARY = set("applet caption html table td th marquee object template");
const TABLE_SECTIONS_FIRST = set("caption colgroup tbody tfoot thead");
const IN_SELECT_REFUSED = set("select input keygen textarea");
const LIST_STOPS = set("address div p");

/** A tag of ours: a component's (`x-…`, `x-dynamic`) or a `<slot>`. */
const isOurs = (name: string) => name.startsWith(COMPONENT_TAG_PREFIX) || name === "slot";

let builds: ((markup: string) => void) | null = null;
/** Calls `observer` with the markup of every build from now on; `null` stops. For tests and tooling. */
export function observeBuilds(observer: ((markup: string) => void) | null): void {
  builds = observer;
}

/** The tree `markup` makes, built where it is written. */
export function buildTree(markup: string, doc: Document = document): BuiltTree {
  builds?.(markup);
  return new Builder(markup.replace(/\r\n?/g, "\n"), doc).build();
}

class Builder {
  private readonly holder: HTMLTemplateElement;
  private readonly inert: Document;
  private readonly quirks: boolean;
  private readonly stack: Open[] = [];
  private stale: Stale[] = [];
  private rootMode: Mode | undefined;
  private displaced = false;
  private pos = 0;
  /** The markup lowercased, for finding the end of raw text; made the first time it is needed. */
  private lower: string | undefined;
  /** Open `<select>` elements: while there are none, nothing is read as in a select. */
  private selects = 0;
  /** Drop a newline that comes right after the tag just read (`<pre>`, `<textarea>`). */
  private dropNewline = false;

  constructor(
    private readonly src: string,
    doc: Document,
  ) {
    this.holder = doc.createElement("template");
    this.inert = this.holder.content.ownerDocument;
    this.quirks = doc.compatMode === "BackCompat";
  }

  build(): BuiltTree {
    if (this.src.includes("\0")) throw new MarkupError("The markup holds a NUL character");
    const src = this.src;
    let text = "";
    while (this.pos < src.length) {
      const lt = src.indexOf("<", this.pos);
      if (lt === -1) {
        text += src.slice(this.pos);
        this.pos = src.length;
        break;
      }
      text += src.slice(this.pos, lt);
      this.pos = lt;
      const next = src.charCodeAt(lt + 1);
      if (isLetter(next) || next === 47 || next === 33 || next === 63) {
        this.flushText(text);
        text = "";
        this.readMarkup();
      } else {
        text += "<";
        this.pos = lt + 1;
      }
    }
    this.flushText(text);
    return { fragment: this.holder.content, displaced: this.displaced };
  }

  // ---- tokens ----

  private readMarkup(): void {
    const src = this.src;
    const lt = this.pos;
    if (src.startsWith("<!--", lt)) {
      if (src.startsWith("<!-->", lt)) return this.comment("", lt + 5);
      if (src.startsWith("<!--->", lt)) return this.comment("", lt + 6);
      const ends = [src.indexOf("-->", lt + 4), src.indexOf("--!>", lt + 4)].filter((at) => at !== -1);
      if (ends.length === 0) return this.comment(src.slice(lt + 4), src.length);
      const end = Math.min(...ends);
      return this.comment(src.slice(lt + 4, end), end + (src.startsWith("-->", end) ? 3 : 4));
    }
    if (src[lt + 1] === "!") {
      if (src.startsWith("<![CDATA[", lt) && this.foreignCurrent()) {
        const end = src.indexOf("]]>", lt + 9);
        this.pos = end === -1 ? src.length : end + 3;
        this.insertText(src.slice(lt + 9, end === -1 ? src.length : end));
        return;
      }
      if (/^<!doctype/i.test(src.slice(lt, lt + 9))) throw new MarkupError("A <!DOCTYPE> stands in a fragment");
      return this.bogusComment(lt + 2);
    }
    if (src[lt + 1] === "?") return this.bogusComment(lt + 1);
    if (src[lt + 1] === "/") {
      const after = src[lt + 2] ?? "";
      if (after === ">") {
        this.pos = lt + 3;
        return;
      }
      if (after === "") {
        this.insertText("</");
        this.pos = src.length;
        return;
      }
      if (!/[A-Za-z]/.test(after)) return this.bogusComment(lt + 2);
      const tag = this.readTag(lt + 2);
      this.endTag(tag.name);
      return;
    }
    const tag = this.readTag(lt + 1);
    this.startTag(tag);
  }

  private bogusComment(from: number): void {
    const end = this.src.indexOf(">", from);
    this.comment(this.src.slice(from, end === -1 ? this.src.length : end), end === -1 ? this.src.length : end + 1);
  }

  /** A tag from its name on: its name, attributes and whether it ends `/>`. */
  private readTag(from: number): Tag {
    const src = this.src;
    let i = from;
    while (i < src.length && !endsName(src.charCodeAt(i))) i++;
    const written = src.slice(from, i);
    const attrs: WrittenAttr[] = [];
    const seen = new Set<string>();
    let selfClosing = false;
    for (;;) {
      while (i < src.length && isSpace(src.charCodeAt(i))) i++;
      if (i >= src.length) throw new MarkupError(`<${written}> is not closed`);
      const ch = src[i];
      if (ch === ">") {
        i++;
        break;
      }
      if (ch === "/") {
        if (src[i + 1] === ">") {
          selfClosing = true;
          i += 2;
          break;
        }
        i++;
        continue;
      }
      const start = i++;
      while (i < src.length && !endsAttrName(src.charCodeAt(i))) i++;
      const writtenName = src.slice(start, i);
      const name = writtenName.toLowerCase();
      while (i < src.length && isSpace(src.charCodeAt(i))) i++;
      let value = "";
      const bare = src[i] !== "=";
      if (!bare) {
        i++;
        while (i < src.length && isSpace(src.charCodeAt(i))) i++;
        const quote = src[i];
        if (quote === '"' || quote === "'") {
          const close = src.indexOf(quote, i + 1);
          if (close === -1) throw new MarkupError(`An attribute of <${written}> is not closed`);
          value = decode(src.slice(i + 1, close), true);
          i = close + 1;
        } else {
          const begin = i;
          while (i < src.length && !endsUnquoted(src.charCodeAt(i))) i++;
          value = decode(src.slice(begin, i), true);
        }
      }
      if (!seen.has(name)) {
        seen.add(name);
        attrs.push({ name, value, written: writtenName, bare });
      }
    }
    this.pos = i;
    return { name: written.toLowerCase(), written, attrs, selfClosing };
  }

  /** The text of a raw text element, up to its end tag, which is consumed. */
  private readRawText(name: string): string {
    const src = this.src;
    const lower = (this.lower ??= src.toLowerCase());
    const close = `</${name}`;
    let end = lower.indexOf(close, this.pos);
    while (end !== -1 && end + close.length < src.length && !endsName(src.charCodeAt(end + close.length))) {
      end = lower.indexOf(close, end + 1);
    }
    const found = end !== -1;
    if (!found) end = src.length;
    const text = src.slice(this.pos, end);
    if (!found) {
      this.pos = src.length;
    } else {
      this.pos = end + 2;
      this.readTag(this.pos);
    }
    return text;
  }

  // ---- the tree ----

  private get current(): Open | undefined {
    return this.stack[this.stack.length - 1];
  }

  private targetOf(open: Open | undefined): ParentNode {
    if (open === undefined) return this.holder.content;
    return open.node instanceof HTMLTemplateElement && open.ns === HTML_NS ? open.node.content : open.node;
  }

  private insert(node: Node): void {
    this.targetOf(this.current).appendChild(node);
  }

  private comment(data: string, end: number): void {
    this.pos = end;
    this.insert(this.inert.createComment(data));
  }

  private flushText(text: string): void {
    if (text === "") return;
    this.insertText(decode(text, false));
  }

  private insertText(text: string): void {
    if (this.dropNewline) {
      this.dropNewline = false;
      if (text.startsWith("\n")) text = text.slice(1);
    }
    if (text === "") return;
    if (!this.foreignCurrent() && !this.inSelect()) {
      const kind = this.kind();
      const real = this.current !== undefined && !(this.current.node instanceof HTMLTemplateElement);
      if (kind === "table" || kind === "tbody" || kind === "tr" || kind === "colgroup") {
        if (!isWhitespace(text)) {
          if (kind === "colgroup") {
            if (!real) throw new MarkupError("Text stands among a template's columns");
            // The column group ends, and the text is read in the table.
            this.popTo(this.stack.length - 1);
            this.insertText(text);
            return;
          }
          if (real) throw new MarkupError("Text stands directly in a table, which the parser would move before it");
          this.checkStale();
        }
      } else {
        this.checkStale();
      }
    }
    const target = this.targetOf(this.current);
    const last = target.lastChild;
    if (last !== null && last.nodeType === 3) (last as Text).appendData(text);
    else target.appendChild(this.inert.createTextNode(text));
  }

  /** How the current node's children are read: by the element, or by a template's first tag. */
  private kind(): Mode | "foreign" | undefined {
    const current = this.current;
    if (current === undefined) return this.rootMode;
    if (current.ns !== HTML_NS) return "foreign";
    if (current.name === "template") return current.mode;
    if (current.name === "table") return "table";
    if (SECTIONS.has(current.name)) return "tbody";
    if (current.name === "tr") return "tr";
    if (current.name === "colgroup") return "colgroup";
    return "body";
  }

  private setMode(mode: Mode): void {
    const current = this.current;
    if (current === undefined) this.rootMode = mode;
    else current.mode = mode;
  }

  private inSelect(): boolean {
    if (this.selects === 0) return false;
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const open = this.stack[i];
      if (open.ns !== HTML_NS) return false;
      if (open.name === "template") return false;
      if (open.name === "select") return true;
    }
    return false;
  }

  /** Whether the current node reads its children as SVG or MathML, for `start` (or text). */
  private foreignCurrent(start?: Tag): boolean {
    const current = this.current;
    if (current === undefined || current.ns === HTML_NS) return false;
    if (current.ns === MATH_NS) {
      if (MATH_TEXT.has(current.name) && (start === undefined || (start.name !== "mglyph" && start.name !== "malignmark"))) {
        return false;
      }
      if (current.name === "annotation-xml") {
        if (start?.name === "svg") return false;
        const encoding = (current.node.getAttribute("encoding") ?? "").toLowerCase();
        if (encoding === "text/html" || encoding === "application/xhtml+xml") return false;
      }
      return true;
    }
    return !(current.ns === SVG_NS && SVG_INTEGRATION.has(current.name));
  }

  /**
   * Keep where it is written what the parser would move or drop: a tag of
   * ours, which the DOM takes there, and a row or cell inside one. Anything
   * else is refused, never placed otherwise than HTML places it.
   */
  private displace(name: string, refusal: string): void {
    if (!isOurs(name)) throw new MarkupError(refusal);
    this.displaced = true;
  }

  private isSpecial(open: Open): boolean {
    if (open.ns === HTML_NS) return SPECIAL.has(open.name);
    if (open.ns === SVG_NS) return SVG_INTEGRATION.has(open.name);
    return MATH_SPECIAL.has(open.name);
  }

  private nearestMarker(): Element | null {
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const open = this.stack[i];
      if (open.ns === HTML_NS && MARKERS.has(open.name)) return open.node;
    }
    return null;
  }

  private checkStale(): void {
    if (this.stale.length === 0) return;
    const marker = this.nearestMarker();
    const stale = this.stale.find((entry) => entry.marker === marker);
    if (stale !== undefined) {
      throw new MarkupError(`<${stale.name}> is closed by an element around it, and the parser would open it again`);
    }
  }

  /** The index of the topmost open HTML element named `name` in a scope of `kind`, or -1. */
  private inScope(name: string | Set<string>, kind: "default" | "button" | "list" | "table" | "select" = "default"): number {
    const matches = (open: Open) => open.ns === HTML_NS && (typeof name === "string" ? open.name === name : name.has(open.name));
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const open = this.stack[i];
      if (matches(open)) return i;
      if (kind === "select") {
        if (!(open.ns === HTML_NS && (open.name === "optgroup" || open.name === "option"))) return -1;
        continue;
      }
      if (kind === "table") {
        if (open.ns === HTML_NS && (open.name === "table" || open.name === "template" || open.name === "html")) return -1;
        continue;
      }
      if (open.ns === HTML_NS) {
        if (SCOPE_BOUNDARY.has(open.name)) return -1;
        if (kind === "button" && open.name === "button") return -1;
        if (kind === "list" && (open.name === "ol" || open.name === "ul")) return -1;
      } else if (this.isSpecial(open)) {
        return -1;
      }
    }
    return -1;
  }

  /** Close every element from the top down to `index`, which `closed` says was closed by its own end tag. */
  private popTo(index: number, closed = false): void {
    const popped = this.stack.splice(index);
    let formatting = false;
    for (const open of popped) {
      if (open.ns !== HTML_NS) continue;
      if (open.name === "select") this.selects--;
      if (FORMATTING.has(open.name)) formatting = true;
      if (this.stale.length > 0 && MARKERS.has(open.name)) {
        this.stale = this.stale.filter((entry) => entry.marker !== open.node);
      }
    }
    // Only a formatting element closed early is remembered.
    if (!formatting || (closed && popped.length === 1)) return;
    const marker = this.nearestMarker();
    popped.forEach((open, at) => {
      if (at === 0 && closed) return;
      if (open.ns !== HTML_NS || !FORMATTING.has(open.name)) return;
      const cleared = popped.slice(0, at).some((below) => below.ns === HTML_NS && MARKERS.has(below.name));
      if (!cleared) this.stale.push({ name: open.name, marker });
    });
  }

  private closeP(): void {
    const at = this.inScope("p", "button");
    if (at !== -1) this.popTo(at);
  }

  private create(tag: Tag, ns: string): Element {
    let element: Element;
    if (ns === HTML_NS && tag.name === "script") {
      element = scriptCopy();
    } else {
      const name = ns === SVG_NS ? (SVG_TAGS.get(tag.name) ?? tag.name) : tag.name;
      try {
        element = ns === HTML_NS ? this.inert.createElement(name) : this.inert.createElementNS(ns, name);
      } catch {
        throw new MarkupError(`<${tag.written}> is no element name the DOM can make`);
      }
    }
    setWrittenName(element, tag.written);
    // A component's tag and a `<slot>` hand what they write as props, named
    // as written: kept beside the attributes the DOM lowercases.
    if (isOurs(tag.name)) {
      setWrittenAttrs(
        element,
        tag.attrs.map((attr) => ({ name: attr.written, value: attr.bare ? null : attr.value })),
      );
    }
    for (const attr of tag.attrs) this.setAttribute(element, attr, ns);
    return element;
  }

  private setAttribute(element: Element, attr: WrittenAttr, ns: string): void {
    let name = attr.name;
    if (ns !== HTML_NS) {
      const foreign = FOREIGN_ATTRS.get(name);
      if (foreign !== undefined) {
        element.setAttributeNS(foreign[0], foreign[1], attr.value);
        return;
      }
      if (ns === SVG_NS) name = SVG_ATTRS.get(name) ?? name;
      else if (name === "definitionurl") name = "definitionURL";
    }
    // Only these names can be a Trusted Types sink (a handler, a script's
    // URL, an iframe's document); asking the browser for every attribute is
    // most of a build's time. A sink left out would be refused, never let through.
    const value = mayBeSink(name) ? trustedAttribute(element, name, attr.value) : attr.value;
    try {
      element.setAttribute(name, value);
    } catch {
      const node = attributeNamed(name, this.inert);
      node.value = value;
      element.setAttributeNode(node);
    }
  }

  /** Make `tag`'s element in `ns`, put it at the current node and open it unless it is void. */
  private open(tag: Tag, ns = HTML_NS, leaf = false): Element {
    const element = this.create(tag, ns);
    this.insert(element);
    if (!leaf) {
      this.stack.push({ node: element, name: ns === SVG_NS ? (SVG_TAGS.get(tag.name) ?? tag.name) : tag.name, ns });
      if (ns === HTML_NS && tag.name === "select") this.selects++;
    }
    return element;
  }

  private implied(name: string): void {
    this.open({ name, written: name, attrs: [], selfClosing: false });
  }

  // ---- start tags ----

  private startTag(tag: Tag): void {
    const name = tag.name;
    if (this.foreignCurrent(tag)) {
      if (BREAKOUT.has(name) || (name === "font" && tag.attrs.some((attr) => /^(?:color|face|size)$/.test(attr.name)))) {
        throw new MarkupError(`<${tag.written}> stands inside <${this.current!.name}>, which the parser would leave`);
      }
      this.open(tag, this.current!.ns, tag.selfClosing);
      return;
    }
    if (ERRORS.has(name)) throw new MarkupError(`<${tag.written}> stands in a fragment`);

    if (this.inSelect()) return this.startInSelect(tag);

    let kind = this.kind();
    if (kind === undefined) {
      kind = TABLE_SECTIONS_FIRST.has(name)
        ? "table"
        : name === "col"
          ? "colgroup"
          : name === "tr"
            ? "tbody"
            : name === "td" || name === "th"
              ? "tr"
              : "body";
      this.setMode(kind);
    }
    const real = this.current !== undefined && !(this.current.node instanceof HTMLTemplateElement);
    if (kind === "table" || kind === "tbody" || kind === "tr" || kind === "colgroup") {
      if (this.startInTable(tag, kind, real)) return;
    }
    this.startInBody(tag);
  }

  /** A start tag in a table, section, row or column group; false when it is read as in a body. */
  private startInTable(tag: Tag, kind: Mode, real: boolean): boolean {
    const name = tag.name;
    if (name === "template" || name === "script" || name === "style") return false;
    if (name === "table" || name === "form") throw new MarkupError(`<${tag.written}> stands directly in a table`);
    if (name === "input" && tag.attrs.some((attr) => attr.name === "type" && attr.value.toLowerCase() === "hidden")) {
      this.open(tag, HTML_NS, true);
      return true;
    }
    const strayAtRoot = (what: string) => {
      throw new MarkupError(`<${tag.written}> stands where a template's ${what} would drop it`);
    };
    if (kind === "colgroup") {
      if (name === "col") {
        this.open(tag, HTML_NS, true);
        return true;
      }
      // A component's tag stays where it is written, as in a `<select>`: the
      // DOM takes it there, and the component, which cannot stand among
      // columns, is refused when the tag is settled.
      if (real && isOurs(name)) {
        this.displace(name, `<${tag.written}> stands in a <colgroup>`);
        return false;
      }
      if (!real) strayAtRoot("columns");
      // The column group ends, and the tag is read in the table.
      this.popTo(this.stack.length - 1);
      this.startTag(tag);
      return true;
    }
    if (kind === "tr") {
      if (name === "td" || name === "th") {
        this.open(tag);
        return true;
      }
      if (TABLE_PARTS.has(name)) {
        const at = this.inScope("tr", "table");
        if (at === -1) strayAtRoot("row");
        this.popTo(at);
        this.startTag(tag);
        return true;
      }
    } else if (kind === "tbody") {
      if (name === "tr") {
        this.open(tag);
        return true;
      }
      if (name === "td" || name === "th") {
        this.implied("tr");
        this.open(tag);
        return true;
      }
      if (TABLE_PARTS.has(name)) {
        const at = this.inScope(SECTIONS, "table");
        if (at === -1) strayAtRoot("rows");
        this.popTo(at);
        this.startTag(tag);
        return true;
      }
    } else {
      if (name === "caption" || name === "colgroup" || SECTIONS.has(name)) {
        this.open(tag);
        return true;
      }
      if (name === "col") {
        this.implied("colgroup");
        this.open(tag, HTML_NS, true);
        return true;
      }
      if (name === "tr" || name === "td" || name === "th") {
        this.implied("tbody");
        this.startTag(tag);
        return true;
      }
    }
    // Anything else: the parser puts it before the table; in a template's
    // own rows there is no table, and it stays where it is written.
    if (real) this.displace(name, `<${tag.written}> stands directly in a table, which the parser would move before it`);
    return false;
  }

  private startInSelect(tag: Tag): void {
    const name = tag.name;
    const current = this.current!;
    if (name === "option") {
      if (current.name === "option") this.popTo(this.stack.length - 1);
      this.open(tag);
      return;
    }
    if (name === "optgroup" || name === "hr") {
      if (this.current!.name === "option") this.popTo(this.stack.length - 1);
      if (this.current!.name === "optgroup") this.popTo(this.stack.length - 1);
      this.open(tag, HTML_NS, name === "hr");
      return;
    }
    if (name === "script" || name === "style" || name === "template") return this.startInBody(tag);
    if (IN_SELECT_REFUSED.has(name)) throw new MarkupError(`<${tag.written}> stands in a <select>`);
    // The parser drops the tag and keeps what is in it.
    this.displace(name, `<${tag.written}> stands in a <select>, which the parser would drop`);
    this.startInBody(tag);
  }

  private startInBody(tag: Tag): void {
    const name = tag.name;
    if (name === "svg" || name === "math") {
      this.checkStale();
      this.open(tag, name === "svg" ? SVG_NS : MATH_NS, tag.selfClosing);
      return;
    }
    if (TABLE_PARTS.has(name)) {
      const cell = this.inScope(set("td th"), "table");
      if (cell !== -1) {
        this.popTo(cell);
        this.startTag(tag);
        return;
      }
      const caption = this.inScope("caption", "table");
      if (caption !== -1 && name !== "td" && name !== "th") {
        this.popTo(caption);
        this.startTag(tag);
        return;
      }
      // The parser ignores it here; inside one of our tags it is a row or
      // a cell of the table around that tag.
      this.displace(this.current?.ns === HTML_NS ? this.current.name : "", `<${tag.written}> stands outside a table, where the parser would drop it`);
    }
    if (name === "li" || name === "dd" || name === "dt") {
      const names = name === "li" ? set("li") : set("dd dt");
      for (let i = this.stack.length - 1; i >= 0; i--) {
        const open = this.stack[i];
        if (open.ns === HTML_NS && names.has(open.name)) {
          this.popTo(i);
          break;
        }
        if (this.isSpecial(open) && !(open.ns === HTML_NS && LIST_STOPS.has(open.name))) break;
      }
    }
    if (CLOSES_P.has(name) || name === "li" || name === "dd" || name === "dt" || (name === "table" && !this.quirks)) {
      this.closeP();
    }
    if (HEADINGS.has(name) && this.current !== undefined && this.current.ns === HTML_NS && HEADINGS.has(this.current.name)) {
      throw new MarkupError(`<${tag.written}> stands inside a heading`);
    }
    if (name === "button" && this.inScope("button") !== -1) throw new MarkupError("A <button> stands inside a <button>");
    if (name === "nobr" && this.inScope("nobr") !== -1) throw new MarkupError("A <nobr> stands inside a <nobr>");
    if (name === "a") {
      const marker = this.nearestMarker();
      const open = this.stack.some((entry) => entry.ns === HTML_NS && entry.name === "a");
      if (open || this.stale.some((entry) => entry.name === "a" && entry.marker === marker)) {
        throw new MarkupError("An <a> stands inside an <a>");
      }
    }
    if (name === "form" && this.stack.some((entry) => entry.ns === HTML_NS && entry.name === "form")) {
      throw new MarkupError("A <form> stands inside a <form>");
    }
    if ((name === "option" || name === "optgroup") && this.current?.ns === HTML_NS && this.current.name === "option") {
      this.popTo(this.stack.length - 1);
    }
    if (!NO_RECONSTRUCT.has(name)) this.checkStale();

    const leaf = VOID.has(name);
    const element = this.open(tag, HTML_NS, leaf);
    if (RAW_TEXT.has(name) || ESCAPABLE_RAW_TEXT.has(name)) {
      let text = this.readRawText(name);
      if (name === "textarea" && text.startsWith("\n")) text = text.slice(1);
      if (ESCAPABLE_RAW_TEXT.has(name)) text = decode(text, false);
      if (text !== "") element.appendChild(this.inert.createTextNode(text));
      this.popTo(this.stack.length - 1, true);
      return;
    }
    if (name === "pre" || name === "listing") this.dropNewline = true;
  }

  // ---- end tags ----

  private endTag(name: string): void {
    this.dropNewline = false;
    const current = this.current;
    if (current === undefined) {
      if (name === "p" || name === "br") throw new MarkupError(`</${name}> closes nothing, which the parser would fill`);
      if (FORMATTING.has(name)) this.endFormatting(name);
      return;
    }
    // In SVG or MathML: the element of that name, case aside.
    if (current.ns !== HTML_NS) {
      for (let i = this.stack.length - 1; i >= 0; i--) {
        const open = this.stack[i];
        if (open.ns === HTML_NS) break;
        if (open.name.toLowerCase() === name) {
          this.popTo(i, true);
          return;
        }
      }
    }
    if (current.ns === HTML_NS && current.name === name) {
      this.popTo(this.stack.length - 1, true);
      return;
    }
    if (name === "br" || name === "body" || name === "html") throw new MarkupError(`</${name}> stands in a fragment`);
    if (name === "template") {
      for (let i = this.stack.length - 1; i >= 0; i--) {
        if (this.stack[i].ns === HTML_NS && this.stack[i].name === "template") return this.popTo(i, true);
      }
      return;
    }
    if (name === "p") {
      const at = this.inScope("p", "button");
      if (at === -1) throw new MarkupError("</p> closes nothing, which the parser would fill");
      return this.popTo(at, true);
    }
    if (TABLE_PARTS.has(name) || name === "table") {
      const at = this.inScope(name, "table");
      if (at !== -1) this.popTo(at, true);
      return;
    }
    if (name === "select") {
      const at = this.inScope("select", "select");
      if (at !== -1) this.popTo(at, true);
      return;
    }
    if (this.inSelect() && (name === "option" || name === "optgroup")) {
      if (name === "optgroup") {
        const top = this.stack.length - 1;
        if (this.stack[top].name === "option" && this.stack[top - 1]?.name === "optgroup") this.popTo(top - 1, true);
      }
      return;
    }
    if (name === "li") {
      const at = this.inScope("li", "list");
      if (at !== -1) this.popTo(at, true);
      return;
    }
    if (name === "dd" || name === "dt") {
      const at = this.inScope(name);
      if (at !== -1) this.popTo(at, true);
      return;
    }
    if (HEADINGS.has(name)) {
      const at = this.inScope(HEADINGS);
      if (at !== -1) this.popTo(at, true);
      return;
    }
    if (FORMATTING.has(name)) return this.endFormatting(name);
    if (name === "form" && !this.stack.some((entry) => entry.ns === HTML_NS && entry.name === "template")) {
      // `</form>` takes the form alone off the open elements: what its markup
      // left open inside it (`<form><slot /><button>…</button></form>`, where
      // no parser closes `<slot />`) stays open, as the parser leaves it.
      const at = this.inScope("form");
      if (at === -1) return;
      while (this.stack.length - 1 > at && IMPLIED_END.has(this.current!.name) && this.current!.ns === HTML_NS) {
        this.popTo(this.stack.length - 1);
      }
      if (at === this.stack.length - 1) this.popTo(at, true);
      else this.stack.splice(at, 1);
      return;
    }
    if (CLOSES_IN_SCOPE.has(name)) {
      const at = this.inScope(name);
      if (at !== -1) this.popTo(at, true);
      return;
    }
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const open = this.stack[i];
      if (open.ns === HTML_NS && open.name === name) return this.popTo(i, true);
      if (this.isSpecial(open)) return;
    }
  }

  /** The end tag of a formatting element: the adoption the parser runs, where it changes nothing. */
  private endFormatting(name: string): void {
    const marker = this.nearestMarker();
    let at = -1;
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const open = this.stack[i];
      if (open.ns === HTML_NS && open.name === name) {
        at = i;
        break;
      }
      if (open.ns === HTML_NS && MARKERS.has(open.name)) break;
    }
    if (at === -1) {
      const stale = this.stale.findIndex((entry) => entry.name === name && entry.marker === marker);
      if (stale !== -1) this.stale.splice(stale, 1);
      return;
    }
    if (this.inScope(name) !== at) return;
    if (this.stack.slice(at + 1).some((open) => this.isSpecial(open))) {
      throw new MarkupError(`</${name}> closes <${name}> around an element it does not hold whole`);
    }
    this.popTo(at, true);
  }
}

let scriptTemplate: HTMLScriptElement | null = null;
/** A `<script>` the parser made, which never runs, and so neither does a copy. */
function scriptCopy(): Element {
  if (scriptTemplate === null) {
    const holder = document.createElement("template");
    // An open tag alone: the parser ends the script where the markup ends.
    holder.innerHTML = trustedHTML("<script>");
    scriptTemplate = holder.content.firstChild as HTMLScriptElement;
  }
  return scriptTemplate.cloneNode(false) as Element;
}

const attributes = new Map<string, Attr>();
/**
 * An attribute of a name `setAttribute` refuses but the parser takes
 * (`{...rest}`): read from a tag holding only it, which a name with no
 * space, `/`, `>` or `=` cannot make into anything else.
 */
function attributeNamed(name: string, doc: Document): Attr {
  let found = attributes.get(name);
  if (found === undefined) {
    const holder = doc.createElement("template");
    holder.innerHTML = trustedHTML(`<i ${name}></i>`);
    const attr = (holder.content.firstChild as Element | null)?.attributes[0];
    if (attr === undefined || attr.name !== name) throw new MarkupError(`"${name}" is no attribute name`);
    found = attr;
    attributes.set(name, attr);
  }
  return found.cloneNode() as Attr;
}

/**
 * `root`'s nodes as the builder makes them inside an `<svg>`: each HTML
 * element is SVG's element of its name, in SVG's case (`foreignObject`,
 * `viewBox`), its mark with it; a loop's `<template>` holds its rows as
 * children, as SVG's does; what a `<foreignObject>`, `<desc>` or `<title>`
 * holds is HTML and stays as built. For children written where HTML is
 * (`<x-chart><circle r="3"></circle></x-chart>`) that their holder places
 * among its shapes (`<svg><slot /></svg>`).
 */
export function builtAsShapes(root: ParentNode): DocumentFragment {
  const doc = (root as Node).ownerDocument ?? document;
  const out = doc.createDocumentFragment();
  for (let node = root.firstChild; node !== null; node = node.nextSibling) out.appendChild(asShape(node, doc));
  return out;
}

function asShape(node: Node, doc: Document): Node {
  if (node.nodeType !== 1 || (node as Element).namespaceURI !== HTML_NS) return copyTree(node);
  const from = node as Element;
  // A `<slot>` that is a loop's row is SVG's `<g>` among shapes.
  const name = standsAsRow(from) ? "g" : (SVG_TAGS.get(from.localName) ?? from.localName);
  const to = doc.createElementNS(SVG_NS, name);
  for (const attr of Array.from(from.attributes)) {
    const written = SVG_ATTRS.get(attr.name) ?? attr.name;
    try {
      to.setAttribute(written, mayBeSink(written) ? trustedAttribute(to, written, attr.value) : attr.value);
    } catch {
      to.setAttributeNode(attr.cloneNode() as Attr);
    }
  }
  const mark = markOf(from);
  if (mark !== null) setMark(to, mark);
  const attrs = writtenAttrsOf(from);
  if (attrs !== undefined) setWrittenAttrs(to, attrs);
  const holds = from instanceof HTMLTemplateElement ? from.content : from;
  const html = SVG_INTEGRATION.has(name);
  for (let child = holds.firstChild; child !== null; child = child.nextSibling) {
    to.appendChild(html ? copyTree(child) : asShape(child, doc));
  }
  return to;
}
