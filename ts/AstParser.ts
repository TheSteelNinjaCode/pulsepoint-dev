import { pruneMapToSize } from "./cache-utils.js";
import { assertScriptSource, isExpressionSource } from "./ClientCode.js";

/**
 * Lightweight JavaScript token scanner backing the three structural analyses
 * the runtime needs (top-level binding names, loop-variable usage sites, used
 * variables). Expression VALIDATION is delegated to the engine's own parser
 * through the `Function` constructor, which the runtime already depends on for
 * every compiled template.
 *
 * The scanner deliberately mirrors the previous acorn-walk behavior, which did
 * no scope analysis: every identifier occurrence that is not a member-access
 * property or a non-shorthand object key counts. It understands strings,
 * template literals (recursing into `${...}`), comments, regex-vs-division,
 * and object-literal-vs-block braces, which is the entire lexical context
 * those analyses depend on.
 */

type JsToken = {
  /** i = identifier/keyword, p = punctuator, l = literal (string/number/regex/template text) */
  kind: "i" | "p" | "l";
  value: string;
  start: number;
  end: number;
  /** Combined ()[]{}-nesting depth at which this token sits. */
  depth: number;
};

const IDENT_START = /[A-Za-z_$]/;
const IDENT_PART = /[A-Za-z0-9_$]/;

/** Punctuators after which a `/` starts a regex rather than a division. */
function allowsRegexAfter(token: JsToken | null, objectEnd: boolean): boolean {
  if (token === null) return true;
  if (token.kind === "l") return false;
  if (token.kind === "i") {
    // After a value-like identifier `/` is division; after an operator-like
    // keyword (`return item / 2` vs `return /x/`) it starts a regex.
    return REGEX_PRECEDING_KEYWORDS.has(token.value);
  }
  if (token.value === ")" || token.value === "]") return false;
  if (token.value === "}") return !objectEnd;
  return true;
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  "return",
  "typeof",
  "instanceof",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "case",
  "do",
  "else",
  "yield",
  "await",
]);

/** Tokens before `{` that make it an object literal rather than a block. */
function isObjectBraceContext(previous: JsToken | null): boolean {
  if (previous === null) return false;
  if (previous.kind === "l") return false;
  if (previous.kind === "i") {
    return OBJECT_PRECEDING_KEYWORDS.has(previous.value);
  }
  const value = previous.value;
  if (value === ")" || value === "]" || value === "}") return false;
  if (value === "=>") return false;
  return true;
}

const OBJECT_PRECEDING_KEYWORDS = new Set([
  "return",
  "typeof",
  "in",
  "of",
  "case",
  "do",
  "yield",
  "await",
  "throw",
  "new",
  "delete",
  "void",
]);

type ScanResult = {
  tokens: JsToken[];
  /** Indices (into `tokens`) of `{` tokens that opened object literals. */
  objectBraces: Set<number>;
};

function scanJs(source: string): ScanResult {
  const tokens: JsToken[] = [];
  const objectBraces = new Set<number>();
  /** Stack of open-bracket token indices. */
  const openStack: number[] = [];
  /** Brace depths at which a template literal's `${` opened. */
  const templateStack: number[] = [];
  let depth = 0;
  let index = 0;
  const length = source.length;
  let previous: JsToken | null = null;
  /** Whether the token that just closed a brace closed an object literal. */
  let lastCloseWasObject = false;

  const push = (kind: JsToken["kind"], start: number, end: number): JsToken => {
    const token: JsToken = {
      kind,
      value: source.slice(start, end),
      start,
      end,
      depth,
    };
    tokens.push(token);
    previous = token;
    return token;
  };

  const skipString = (quote: string): void => {
    index++;
    while (index < length) {
      const char = source[index];
      if (char === "\\") {
        index += 2;
        continue;
      }
      if (char === quote) {
        index++;
        return;
      }
      index++;
    }
  };

  const skipTemplateText = (): "end" | "interp" => {
    // Called with `index` after the opening backtick or after a `}` that
    // resumed template text.
    while (index < length) {
      const char = source[index];
      if (char === "\\") {
        index += 2;
        continue;
      }
      if (char === "`") {
        index++;
        return "end";
      }
      if (char === "$" && source[index + 1] === "{") {
        index += 2;
        return "interp";
      }
      index++;
    }
    return "end";
  };

  while (index < length) {
    const char = source[index];

    // Whitespace
    if (char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f" || char === "\v") {
      index++;
      continue;
    }

    // Comments
    if (char === "/" && source[index + 1] === "/") {
      const nl = source.indexOf("\n", index);
      index = nl === -1 ? length : nl + 1;
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const close = source.indexOf("*/", index + 2);
      index = close === -1 ? length : close + 2;
      continue;
    }

    // Strings
    if (char === '"' || char === "'") {
      const start = index;
      skipString(char);
      push("l", start, index);
      lastCloseWasObject = false;
      continue;
    }

    // Template literal
    if (char === "`") {
      const start = index;
      index++;
      const outcome = skipTemplateText();
      push("l", start, index);
      lastCloseWasObject = false;
      if (outcome === "interp") {
        templateStack.push(depth);
        depth++;
        // The interpolation contents scan as ordinary code; the matching `}`
        // is recognised below via templateStack.
      }
      continue;
    }

    // Identifiers / keywords
    if (IDENT_START.test(char)) {
      const start = index;
      index++;
      while (index < length && IDENT_PART.test(source[index])) index++;
      push("i", start, index);
      lastCloseWasObject = false;
      continue;
    }

    // Numbers (enough to skip through exponents, hex, separators, bigint)
    if (
      (char >= "0" && char <= "9") ||
      (char === "." && source[index + 1] >= "0" && source[index + 1] <= "9")
    ) {
      const start = index;
      index++;
      while (index < length && /[0-9a-fA-FoOxXbB._ne+-]/.test(source[index])) {
        // Stop `+`/`-` unless directly after an exponent marker.
        if (
          (source[index] === "+" || source[index] === "-") &&
          !(source[index - 1] === "e" || source[index - 1] === "E")
        ) {
          break;
        }
        index++;
      }
      push("l", start, index);
      lastCloseWasObject = false;
      continue;
    }

    // Regex or division
    if (char === "/") {
      if (allowsRegexAfter(previous, lastCloseWasObject)) {
        const start = index;
        index++;
        let inClass = false;
        while (index < length) {
          const c = source[index];
          if (c === "\\") {
            index += 2;
            continue;
          }
          if (c === "[") inClass = true;
          else if (c === "]") inClass = false;
          else if (c === "/" && !inClass) {
            index++;
            break;
          } else if (c === "\n") break;
          index++;
        }
        while (index < length && IDENT_PART.test(source[index])) index++; // flags
        push("l", start, index);
        lastCloseWasObject = false;
        continue;
      }
    }

    // Punctuators
    const start = index;
    let value: string;
    const three = source.slice(index, index + 3);
    const two = source.slice(index, index + 2);
    if (three === "..." || three === "===" || three === "!==" || three === "**=" || three === "<<=" || three === ">>=" || three === "&&=" || three === "||=" || three === "??=") {
      value = three;
    } else if (
      two === "=>" || two === "==" || two === "!=" || two === "<=" || two === ">=" ||
      two === "&&" || two === "||" || two === "??" || two === "?." ||
      two === "++" || two === "--" || two === "+=" || two === "-=" || two === "*=" ||
      two === "/=" || two === "%=" || two === "&=" || two === "|=" || two === "^=" ||
      two === "**" || two === "<<" || two === ">>"
    ) {
      value = two;
    } else {
      value = char;
    }
    index += value.length;

    if (value === "(" || value === "[" || value === "{") {
      if (value === "{" && isObjectBraceContext(previous)) {
        objectBraces.add(tokens.length);
      }
      openStack.push(tokens.length);
      push("p", start, index);
      depth++;
      lastCloseWasObject = false;
      continue;
    }

    if (value === ")" || value === "]" || value === "}") {
      if (
        value === "}" &&
        templateStack.length > 0 &&
        templateStack[templateStack.length - 1] === depth - 1 &&
        (openStack.length === 0 ||
          tokens[openStack[openStack.length - 1]]?.depth < templateStack[templateStack.length - 1])
      ) {
        // Closes a template interpolation: resume template text.
        templateStack.pop();
        depth--;
        const textStart = index;
        const outcome = skipTemplateText();
        push("l", textStart - 1, index); // includes the closing `}` context text
        lastCloseWasObject = false;
        if (outcome === "interp") {
          templateStack.push(depth);
          depth++;
        }
        continue;
      }

      depth = Math.max(0, depth - 1);
      const openerIndex = openStack.pop();
      push("p", start, index);
      lastCloseWasObject =
        value === "}" && openerIndex !== undefined && objectBraces.has(openerIndex);
      continue;
    }

    push("p", start, index);
    lastCloseWasObject = false;
  }

  return { tokens, objectBraces };
}

const STATEMENT_KEYWORDS = new Set([
  "const",
  "let",
  "var",
  "function",
  "class",
  "if",
  "for",
  "while",
  "do",
  "switch",
  "try",
  "return",
  "break",
  "continue",
  "throw",
  "async",
  "import",
  "export",
]);

export class AstParser {
  // Caches for performance
  private static bindingsCache = new Map<string, string[]>();

  // Cache size limits to prevent memory leaks
  private static readonly MAX_CACHE_SIZE = 1000;

  static clearCaches(): void {
    this.bindingsCache.clear();
  }

  static extractStateBindings(scriptContent: string): string[] {
    if (this.bindingsCache.has(scriptContent)) {
      return [...this.bindingsCache.get(scriptContent)!];
    }

    const bindings: Set<string> = new Set();

    try {
      // Let the engine confirm the script parses at all, so a malformed
      // script reports one clear error here instead of failing obscurely at
      // render time.
      assertScriptSource(scriptContent);

      const { tokens } = scanJs(scriptContent);
      this.collectTopLevelBindings(tokens, bindings);
    } catch (e) {
      console.error("[PP-ERROR] A component script could not be read, so none of its names reach the markup: the error below. Fix the script's syntax.", e);
    }

    const result = Array.from(bindings);
    pruneMapToSize(this.bindingsCache, this.MAX_CACHE_SIZE);
    this.bindingsCache.set(scriptContent, result);

    return result;
  }

  private static collectTopLevelBindings(
    tokens: JsToken[],
    bindings: Set<string>,
  ): void {
    const count = tokens.length;

    /** Collect every bound name of a destructuring pattern or identifier. */
    const parsePattern = (index: number): number => {
      const token = tokens[index];
      if (!token) return index;

      if (token.kind === "i") {
        bindings.add(token.value);
        return index + 1;
      }

      if (token.kind === "p" && (token.value === "{" || token.value === "[")) {
        const patternDepth = token.depth;
        let cursor = index + 1;

        while (cursor < count) {
          const current = tokens[cursor];
          if (current.depth === patternDepth && current.kind === "p") {
            // The pattern's own closer.
            if (current.value === "}" || current.value === "]") {
              return cursor + 1;
            }
          }
          if (current.depth !== patternDepth + 1) {
            cursor++;
            continue;
          }

          if (current.kind === "p" && current.value === ",") {
            cursor++;
            continue;
          }

          if (current.kind === "p" && current.value === "...") {
            cursor = parsePattern(cursor + 1);
            cursor = this.skipDefault(tokens, cursor, patternDepth + 1);
            continue;
          }

          if (token.value === "[") {
            // Array element: a nested pattern directly.
            cursor = parsePattern(cursor);
            cursor = this.skipDefault(tokens, cursor, patternDepth + 1);
            continue;
          }

          // Object property: key [: value] [= default]
          if (current.kind === "i" || current.kind === "l") {
            const next = tokens[cursor + 1];
            if (next && next.kind === "p" && next.value === ":") {
              cursor = parsePattern(cursor + 2);
            } else {
              if (current.kind === "i") bindings.add(current.value);
              cursor++;
            }
            cursor = this.skipDefault(tokens, cursor, patternDepth + 1);
            continue;
          }

          if (current.kind === "p" && current.value === "[") {
            // Computed key: skip the bracketed expression, then the value.
            let probe = cursor + 1;
            while (probe < count && tokens[probe].depth > patternDepth + 1) probe++;
            probe++; // past the closing ]
            const next = tokens[probe];
            if (next && next.kind === "p" && next.value === ":") {
              cursor = parsePattern(probe + 1);
            } else {
              cursor = probe;
            }
            cursor = this.skipDefault(tokens, cursor, patternDepth + 1);
            continue;
          }

          cursor++;
        }

        return cursor;
      }

      return index + 1;
    };

    for (let index = 0; index < count; index++) {
      const token = tokens[index];
      if (token.depth !== 0 || token.kind !== "i") continue;

      if (token.value === "const" || token.value === "let" || token.value === "var") {
        // A `for (const x of ...)` keyword sits at depth 1; depth 0 keywords
        // are top-level declarations.
        let cursor: number = index + 1;
        while (cursor < count) {
          cursor = parsePattern(cursor);
          const afterPattern = tokens[cursor];
          if (
            afterPattern &&
            afterPattern.kind === "p" &&
            afterPattern.value === "="
          ) {
            cursor = this.skipInitializer(tokens, cursor + 1);
          }
          const separator = tokens[cursor];
          if (separator && separator.kind === "p" && separator.value === ",") {
            cursor++;
            continue;
          }
          break;
        }
        index = cursor - 1;
        continue;
      }

      if (token.value === "function" || token.value === "class") {
        const name = tokens[index + 1];
        if (name && name.kind === "i" && name.depth === 0) {
          bindings.add(name.value);
        }
        continue;
      }

      if (token.value === "async") {
        const next = tokens[index + 1];
        const name = tokens[index + 2];
        if (
          next &&
          next.kind === "i" &&
          next.value === "function" &&
          name &&
          name.kind === "i"
        ) {
          bindings.add(name.value);
        }
      }
    }
  }

  /** Skip a `= default` following a pattern element, if present. */
  private static skipDefault(
    tokens: JsToken[],
    index: number,
    elementDepth: number,
  ): number {
    const token = tokens[index];
    if (!token || token.kind !== "p" || token.value !== "=") return index;

    let cursor = index + 1;
    while (cursor < tokens.length) {
      const current = tokens[cursor];
      // The enclosing pattern's closer sits below the element depth; a comma
      // at the element depth separates elements. Either ends the default.
      if (current.depth < elementDepth) return cursor;
      if (
        current.depth === elementDepth &&
        current.kind === "p" &&
        current.value === ","
      ) {
        return cursor;
      }
      cursor++;
    }
    return cursor;
  }

  /**
   * Skip a declarator initializer: consume until a top-level `,` (the next
   * declarator), a `;`, or a newline followed by a statement keyword —
   * the pragmatic automatic-semicolon boundary for authored component code.
   */
  private static skipInitializer(tokens: JsToken[], index: number): number {
    let cursor = index;
    let previousEnd = tokens[index - 1]?.end ?? 0;

    while (cursor < tokens.length) {
      const current = tokens[cursor];
      if (current.depth === 0 && current.kind === "p") {
        if (current.value === "," || current.value === ";") return cursor;
      }
      if (
        current.depth === 0 &&
        current.kind === "i" &&
        STATEMENT_KEYWORDS.has(current.value) &&
        cursor > index
      ) {
        // Only a newline can legally separate the initializer from a new
        // statement without a semicolon.
        const gap = current.start > previousEnd;
        if (gap) return cursor;
      }
      previousEnd = current.end;
      cursor++;
    }
    return cursor;
  }

  /** Whether `{code}` is code this page can run, rather than literal text. */
  static isValidExpression(code: string): boolean {
    return isExpressionSource(code);
  }
}
