import { trustedHTML } from "./TrustedTypes.js";
import { JS_RESERVED } from "./constants.js";
import { setBoundedMapEntry } from "./cache-utils.js";

export function kebabToCamelCase(str: string): string {
  if (!str.includes("-")) return str;
  return str.replace(/-([a-z])/g, (g) => g[1].toUpperCase());
}

/**
 * Events a browser may dispatch without an `on…` property on the element:
 * `focusin` and `focusout` never have one, and the touch events have one
 * only where the device has touch input. A handler for them is bound with
 * `addEventListener` like any other.
 */
const PROPERTYLESS_EVENT_ATTRIBUTES = new Set([
  "onfocusin",
  "onfocusout",
  "ontouchstart",
  "ontouchmove",
  "ontouchend",
  "ontouchcancel",
]);

/**
 * HTML-first event naming contract:
 * - native event attributes are lowercase and non-hyphenated (`onclick`)
 * - kebab-case `on-*` attributes are custom component props (`on-click`)
 *
 * A handler a server compiled is served under its inert name
 * (`pp-onclick`), and that name alone says it is a handler: the server
 * compiled it as one, whatever the element it is on supports. A name as
 * written (`onclick`) is a handler when the element has that property or the
 * event is one that has none.
 */
export function isNativeEventAttributeName(
  name: string,
  element: Element,
): boolean {
  // Hot path: this runs for every attribute of every element touched by a
  // render. The overwhelming majority of attribute names (`class`, `key`,
  // `id`, `data-*`) fail on the first character, so reject them with two
  // charCode reads instead of allocating a lowercased copy of every name.
  // Server-compiled handlers are carried as inert attributes so parsing them
  // never asks the browser to compile an inline event handler under CSP.
  const inert = name.startsWith("pp-on");
  if (inert) name = name.slice(3);
  if (name.length < 3) return false;
  const first = name.charCodeAt(0);
  if (first !== 111 /* o */ && first !== 79 /* O */) return false;
  const second = name.charCodeAt(1);
  if (second !== 110 /* n */ && second !== 78 /* N */) return false;

  const normalizedName = name.toLowerCase();
  if (normalizedName.includes("-")) return inert && /^on[a-z][\w-]*$/.test(normalizedName);
  return (
    inert ||
    normalizedName in element ||
    PROPERTYLESS_EVENT_ATTRIBUTES.has(normalizedName)
  );
}

export type ScopeDescriptor = {
  keys: string[];
  keySig: string;
};

const scopeDescriptorCache = new WeakMap<Record<string, any>, ScopeDescriptor>();
const JS_IDENTIFIER_PATTERN = /^[A-Za-z_$][\w$]*$/;

export function isCompilableScopeKey(key: string): boolean {
  return JS_IDENTIFIER_PATTERN.test(key) && !JS_RESERVED.has(key);
}

export function getScopeDescriptor(scope: Record<string, any>): ScopeDescriptor {
  const cached = scopeDescriptorCache.get(scope);
  if (cached) {
    return cached;
  }

  const keys = Object.keys(scope).filter(isCompilableScopeKey);
  const descriptor = {
    keys,
    keySig: keys.join("\0"),
  };

  scopeDescriptorCache.set(scope, descriptor);
  return descriptor;
}

/**
 * A scope together with everything the expression compiler needs to evaluate
 * against it: the compilable key list, its signature (the function-cache key),
 * and the matching argument values.
 *
 * Deriving these is not free -- it filters and joins every key and allocates
 * two arrays -- and the boundary bootstrap pass needs them once per child. One
 * bundle per distinct parent scope is built and shared across that pass instead.
 */
export type ScopeBundle = {
  scope: Record<string, any>;
  keys: string[];
  keySig: string;
  values: any[];
};

export function createScopeBundle(scope: Record<string, any>): ScopeBundle {
  const descriptor = getScopeDescriptor(scope);

  return {
    scope,
    keys: descriptor.keys,
    keySig: descriptor.keySig,
    values: getScopeValues(scope, descriptor.keys),
  };
}

export function getScopeValues(
  scope: Record<string, any>,
  keys: readonly string[],
): any[] {
  const values = new Array(keys.length);

  for (let index = 0; index < keys.length; index++) {
    values[index] = scope[keys[index]];
  }

  return values;
}

/**
 * Decodes HTML entities using the browser's native parser.
 * Handles named entities (&copy;), hex codes (&#x3E;), and recursive encoding.
 * e.g., "count &gt;= 2" -> "count >= 2"
 */
const entityDecodeCache = new Map<string, string>();
const MAX_ENTITY_CACHE_SIZE = 500;
let _reusableTextarea: HTMLTextAreaElement | null = null;
export function decodeHtmlEntities(html: string): string {
  if (!html.includes("&")) return html;

  if (entityDecodeCache.has(html)) {
    return entityDecodeCache.get(html)!;
  }

  if (!_reusableTextarea) {
    _reusableTextarea = document.createElement("textarea");
  }
  const txt = _reusableTextarea;

  txt.innerHTML = trustedHTML(html);
  let out = txt.value;

  let safety = 0;
  while (out.includes("&") && safety++ < 10) {
    txt.innerHTML = trustedHTML(out);
    const next = txt.value;
    if (next === out) break;
    out = next;
  }

  setBoundedMapEntry(entityDecodeCache, html, out, MAX_ENTITY_CACHE_SIZE);

  return out;
}

/**
 * A brace reference as the compiler reads it, one layer up from what its
 * author wrote: markup is parsed before it is compiled, and the parse would
 * resolve `&#123;` to the very brace it stands for, so `ComponentTemplates`
 * raises each reference one `amp;` before the parse (`&#123;` ->
 * `&amp;#123;`, `&amp;#123;` -> `&amp;amp;#123;`). Resolving that layer is the
 * compiler's job: `&#123;` is a brace, never scanned as an expression, and
 * each `amp;` above it is one written `&`, so every string reads as written.
 *
 * Non-global on purpose: `.test` on a `/g` regex is stateful across calls.
 */
const ESCAPED_BRACE_ENTITY_TEST_PATTERN =
  /&(?:amp;)*(?:lbrace|rbrace|#123|#125|#x7b|#x7d);/i;

/**
 * Does this text or attribute value still carry an unresolved brace reference?
 *
 * Anything that answers true has to reach `TemplateCompiler`, which is the only
 * thing that resolves it. Skipping compilation leaves the reference on screen
 * verbatim (`&#123;` instead of `{`).
 */
export function containsEscapedBraceEntity(value: string): boolean {
  return value.includes("&") && ESCAPED_BRACE_ENTITY_TEST_PATTERN.test(value);
}

const ESCAPED_BRACE_ENTITY_PATTERN =
  /&((?:amp;)*)(lbrace|rbrace|#123|#125|#x7b|#x7d);/gi;

/**
 * `value` with the one layer its brace references were raised by resolved and
 * nothing else decoded: `&#123;` is `{`, `&amp;#123;` the text `&#123;`. For a
 * value that is data and that no compiler will read.
 */
export function decodeBraceEntities(value: string): string {
  return value.replace(ESCAPED_BRACE_ENTITY_PATTERN, (_, amps: string, body: string) => {
    if (amps !== "") return `&${amps.slice(4)}${body};`;
    const name = body.toLowerCase();
    return name === "lbrace" || name === "#123" || name === "#x7b" ? "{" : "}";
  });
}

function isEscapedAt(value: string, index: number): boolean {
  let backslashCount = 0;
  let cursor = index - 1;

  while (cursor >= 0 && value[cursor] === "\\") {
    backslashCount++;
    cursor--;
  }

  return backslashCount % 2 !== 0;
}

export function findBalancedClosingBrace(value: string, start: number): number {
  if (value[start] !== "{") {
    return -1;
  }

  let depth = 0;
  let quote: string | null = null;

  for (let index = start; index < value.length; index++) {
    const char = value[index];
    const escaped = isEscapedAt(value, index);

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

    if (char === "{" && !escaped) {
      depth++;
    } else if (char === "}" && !escaped) {
      depth--;
      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
}

export function isServerTemplateBlockStart(value: string, start: number): boolean {
  return (
    value.startsWith("{{", start) ||
    value.startsWith("{%", start) ||
    value.startsWith("{#", start)
  );
}

export function findServerTemplateBlockEnd(
  value: string,
  start: number,
): number {
  const closeToken = value.startsWith("{{", start)
    ? "}}"
    : value.startsWith("{%", start)
      ? "%}"
      : value.startsWith("{#", start)
        ? "#}"
        : "";

  if (!closeToken) return -1;

  const closeIndex = value.indexOf(closeToken, start + 2);
  return closeIndex === -1 ? -1 : closeIndex + closeToken.length;
}

export type BracedExpressionBinding = {
  expression: string;
  start: number;
  end: number;
};

export function parseBracedExpressionBinding(
  value: string,
): BracedExpressionBinding | null {
  let start = 0;
  while (start < value.length && /\s/.test(value[start])) {
    start++;
  }

  if (value[start] !== "{") {
    return null;
  }

  if (isServerTemplateBlockStart(value, start)) {
    return null;
  }

  const end = findBalancedClosingBrace(value, start);
  if (end === -1) {
    return null;
  }

  let cursor = end + 1;
  while (cursor < value.length && /\s/.test(value[cursor])) {
    cursor++;
  }

  if (cursor !== value.length) {
    return null;
  }

  return {
    expression: value.slice(start + 1, end).trim(),
    start,
    end,
  };
}

/**
 * The refs one `pp-ref` names. An element has one ref, `{view}`, or a bare
 * name. A component's root can have two, written one after the other: its
 * own and the one its caller forwarded onto it, `{own}{callerRef}`.
 */
export function splitRefBindings(value: string): string[] {
  const names: string[] = [];
  let cursor = 0;

  while (cursor < value.length) {
    if (/\s/.test(value[cursor])) {
      cursor++;
      continue;
    }
    const end =
      value[cursor] === "{" ? findBalancedClosingBrace(value, cursor) : -1;
    if (end === -1) return [value.trim()];
    names.push(value.slice(cursor + 1, end).trim());
    cursor = end + 1;
  }

  return names;
}

export function replaceBracedExpressions(
  value: string,
  replacer: (expression: string, rawExpression: string) => string,
): string {
  let result = "";
  let cursor = 0;

  while (cursor < value.length) {
    if (value[cursor] !== "{") {
      result += value[cursor];
      cursor++;
      continue;
    }

    if (isServerTemplateBlockStart(value, cursor)) {
      const end = findServerTemplateBlockEnd(value, cursor);
      if (end === -1) {
        result += value.slice(cursor);
        break;
      }

      result += value.slice(cursor, end);
      cursor = end;
      continue;
    }

    const end = findBalancedClosingBrace(value, cursor);
    if (end === -1) {
      result += value.slice(cursor);
      break;
    }

    const rawExpression = value.slice(cursor + 1, end);
    result += replacer(rawExpression.trim(), rawExpression);
    cursor = end + 1;
  }

  return result;
}

/**
 * Shallow comparison of two objects
 */
export function shallowEqual(obj1: any, obj2: any): boolean {
  if (obj1 === obj2) return true;
  if (!obj1 || !obj2) return false;
  if (typeof obj1 !== "object" || typeof obj2 !== "object") return false;

  const keys1 = Object.keys(obj1);
  const len = keys1.length;

  // Count obj2 keys inline instead of allocating a second array
  let obj2KeyCount = 0;
  for (const _ in obj2) {
    if (Object.prototype.hasOwnProperty.call(obj2, _)) {
      obj2KeyCount++;
      // Early exit: obj2 already has more keys than obj1
      if (obj2KeyCount > len) return false;
    }
  }
  if (obj2KeyCount !== len) return false;

  for (let i = 0; i < len; i++) {
    const key = keys1[i];
    if (obj1[key] !== obj2[key]) return false;
  }
  return true;
}
