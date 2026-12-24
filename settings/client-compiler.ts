import { createHash } from "node:crypto";

import { AstParser } from "../ts/AstParser";
import { installSourceCompiler } from "../ts/ClientCode";
import { observesOnlyProps } from "../ts/ComponentScript";
import { EVENT_PRELUDE, evalSourceCompiler } from "../ts/dev/eval-source-compiler";

/**
 * The dev server's ahead-of-time client compiler. It reads the code an author wrote in the
 * `.html` files under `src/` — every `{binding}`, inline handler and component
 * `<script>` — and writes it as functions in one served file, so the page
 * compiles nothing and runs under a Content-Security-Policy without
 * `'unsafe-eval'`. Code that is in no file is in no registry: the runtime
 * leaves it as text.
 *
 * The functions are the ones `ts/dev/eval-source-compiler.ts` builds in the
 * browser, written out instead of constructed: an expression reads its scope
 * through `with`, which is why the file is a classic script (a module is
 * strict, and has no `with`). It assigns `globalThis.__pp_client`, which
 * `ts/dev/install-compiled.ts` hands to the runtime before it mounts.
 *
 * A server with a JavaScript parser rewrites free identifiers to scope reads
 * instead; the registry's shape is the same.
 */
export interface CompiledClient {
  expressions: Map<string, string>;
  handlers: Map<string, string>;
  scripts: Map<string, string>;
  /** Keys of scripts proven to read only `pp.props`. */
  propsOnly: Set<string>;
}

export const newClient = (): CompiledClient => ({
  expressions: new Map(),
  handlers: new Map(),
  scripts: new Map(),
  propsOnly: new Set(),
});

/** `{{ params.x }}` / `{{ params.x | json }}`, the router's server interpolation. */
const PARAM_TOKEN = /\{\{\s*params(?:\.([A-Za-z_$][\w$]*))?\s*(?:\|\s*json\s*)?\}\}/g;

const parses = (body: string, ...args: string[]): boolean => {
  try {
    // Node checks the syntax here, on the server. Nothing is run.
    new Function(...args, body);
    return true;
  } catch {
    return false;
  }
};

function addExpression(client: CompiledClient, source: string): void {
  const key = source.trim();
  if (!key || client.expressions.has(key)) return;
  if (!parses(`"use strict"; return (${key}\n);`)) return;
  client.expressions.set(
    key,
    `function (__pp_scope) { with (__pp_scope) { return (() => { "use strict"; return (${key}\n); })(); } }`,
  );
}

function addHandler(client: CompiledClient, source: string): void {
  const key = source.trim();
  if (!key || client.handlers.has(key)) return;
  // An expression when it parses as one, a statement body otherwise.
  for (const body of [`return (${key}\n);`, key]) {
    const strict = `"use strict"; const event = __pp_event; ${EVENT_PRELUDE} ${body}`;
    if (!parses(strict, "__pp_scope", "__pp_event")) continue;
    client.handlers.set(
      key,
      `function (__pp_scope, __pp_event) { with (__pp_scope) { return (function () { ${strict}\n}).call(this); } }`,
    );
    return;
  }
}

/** The registry key of a component script, and its function. */
function addScript(client: CompiledClient, source: string): string {
  const key = "s_" + createHash("sha1").update(source).digest("hex").slice(0, 12);
  if (!client.scripts.has(key)) {
    // The names the script declares are what its markup reads; the runtime's
    // own parser finds them, and it asks the source compiler whether the
    // script parses at all.
    installSourceCompiler(evalSourceCompiler);
    const bindings = AstParser.extractStateBindings(source).filter((name) => name !== "pp");
    if (observesOnlyProps(source)) client.propsOnly.add(key);
    client.scripts.set(
      key,
      `function (pp, __pp_server) { "use strict"; ${source}\nreturn { ${["pp", ...bindings].join(", ")} }; }`,
    );
  }
  return key;
}

/** The end of the quoted string or template literal opening at `start`. */
function skipQuoted(text: string, start: number): number {
  const quote = text[start];
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === "\\") index++;
    else if (text[index] === quote) return index;
  }
  return text.length;
}

/** Every outermost `{…}` in `text`, without its braces. */
function braces(text: string): string[] {
  const found: string[] = [];
  for (let index = 0; index < text.length; index++) {
    if (text[index] !== "{") continue;
    let depth = 0;
    let end = index;
    for (; end < text.length; end++) {
      const char = text[end];
      if (char === "'" || char === '"' || char === "`") end = skipQuoted(text, end);
      else if (char === "{") depth++;
      else if (char === "}" && --depth === 0) break;
    }
    if (end >= text.length) break;
    found.push(text.slice(index + 1, end));
    index = end;
  }
  return found;
}

function addBindings(client: CompiledClient, text: string): void {
  for (const inner of braces(text)) {
    addExpression(client, inner);
    // `{...rest}`, a spread: the runtime reads what is spread.
    const spread = /^\s*\.\.\.([\s\S]+)$/.exec(inner);
    if (spread) addExpression(client, spread[1]);
  }
}

function addAttribute(client: CompiledClient, name: string, value: string): void {
  addBindings(client, value);
  const trimmed = value.trim();

  if (/^(?:pp-)?on[a-z]/.test(name)) {
    addHandler(client, trimmed);
    const inner = /^\{([\s\S]*)\}$/.exec(trimmed);
    if (inner) addHandler(client, inner[1]);
  }
  if (name === "pp-for") {
    // `row in rows`, `(row, i) in rows`: the list is the code.
    const list = /^[\s\S]*?\s(?:in|of)\s([\s\S]+)$/.exec(trimmed);
    if (list) addExpression(client, list[1]);
  }
}

const decodeAttr = (value: string) =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

const escapeAttr = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * Compile the code in one file's markup into `client` and return the markup a
 * page is served: each component script becomes the empty
 * `<script pp-script="key" pp-data="[…]">` naming its registry entry, and
 * each native handler attribute its inert `pp-on…` name.
 *
 * A `{{ params.x }}` inside a script is a server value, read as
 * `__pp_server[i]`; `param` gives its value for the request being served,
 * and `pp-data` carries them. Without `param` (compiling the registry) the
 * data is left empty.
 */
export function compileTemplate(
  template: string,
  client: CompiledClient,
  param?: (name: string | undefined) => unknown,
): string {
  const edits: Array<{ start: number; end: number; text: string }> = [];
  let pos = 0;
  // Where the text being read began: a `<` that starts no tag is text, so a
  // binding around it (`{n < 1 ? "a" : "b"}`) is read whole.
  let text = 0;

  while (pos < template.length) {
    const open = template.indexOf("<", pos);
    if (open === -1) break;

    if (template.startsWith("<!--", open)) {
      addBindings(client, decodeAttr(template.slice(text, open)));
      const end = template.indexOf("-->", open + 4);
      pos = text = end === -1 ? template.length : end + 3;
      continue;
    }
    const tag = /^<\/?([A-Za-z][\w:-]*)/.exec(template.slice(open, open + 80));
    if (!tag) {
      pos = open + 1;
      continue;
    }
    addBindings(client, decodeAttr(template.slice(text, open)));

    // Attributes, to the tag's own `>`.
    const name = tag[1].toLowerCase();
    const attrs = new Map<string, string>();
    // A native handler is served under an inert name (`pp-onclick`), so the
    // browser is never asked to compile it; the runtime binds it from there.
    // On a component's tag it is a prop, and stays as written.
    const inert = tag[0][1] !== "/" && name !== "script" && !name.startsWith("x-");
    let index = open + tag[0].length;
    while (index < template.length && template[index] !== ">") {
      const attr = /^\s*([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/.exec(template.slice(index));
      if (!attr || attr[0].length === 0) {
        index++;
        continue;
      }
      attrs.set(attr[1].toLowerCase(), decodeAttr(attr[2] ?? attr[3] ?? attr[4] ?? ""));
      // `<x-card {...rest}>`: the spread is written as the attribute itself.
      if (attr[1].startsWith("{")) addBindings(client, attr[1]);
      if (inert && /^on[a-z]+$/i.test(attr[1])) {
        const at = index + attr[0].indexOf(attr[1]);
        edits.push({ start: at, end: at, text: "pp-" });
      }
      index += attr[0].length;
    }
    const tagEnd = Math.min(index + 1, template.length);
    pos = text = tagEnd;
    if (tag[0][1] === "/") continue;

    if (name !== "script") {
      for (const [attrName, value] of attrs) addAttribute(client, attrName, value);
      continue;
    }

    const close = template.toLowerCase().indexOf("</script", tagEnd);
    const bodyEnd = close === -1 ? template.length : close;
    const closeEnd = close === -1 ? template.length : template.indexOf(">", close) + 1;
    pos = text = closeEnd;

    const body = template.slice(tagEnd, bodyEnd);
    if (attrs.has("type") || attrs.has("pp-script") || attrs.has("src") || body.trim() === "") continue;

    const data: unknown[] = [];
    const source = body.replace(PARAM_TOKEN, (_token, paramName?: string) => {
      data.push(param ? param(paramName) : null);
      return `__pp_server[${data.length - 1}]`;
    });
    const key = addScript(client, source);
    edits.push({
      start: open,
      end: closeEnd,
      text: `<script pp-script="${key}" pp-data="${escapeAttr(JSON.stringify(param ? data : []))}"></script>`,
    });
  }

  if (text < template.length) addBindings(client, decodeAttr(template.slice(text)));

  let out = "";
  let last = 0;
  for (const edit of edits) {
    out += template.slice(last, edit.start) + edit.text;
    last = edit.end;
  }
  return out + template.slice(last);
}

/** The served registry: a classic script assigning `globalThis.__pp_client`. */
export function clientScript(client: CompiledClient): string {
  const table = (entries: Map<string, string>) =>
    [...entries]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, js]) => `    ${JSON.stringify(key)}: ${js},\n`)
      .join("");

  return (
    "// Generated by the PulsePoint dev server: the code written in src/, compiled ahead of time.\n" +
    "// A classic script on purpose: an expression reads its scope through `with`.\n" +
    "globalThis.__pp_client = {\n" +
    `  expressions: {\n${table(client.expressions)}  },\n` +
    `  handlers: {\n${table(client.handlers)}  },\n` +
    `  scripts: {\n${table(client.scripts)}  },\n` +
    `  propsOnly: ${JSON.stringify([...client.propsOnly])},\n` +
    "};\n"
  );
}
