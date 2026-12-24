import { readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { minifySync, parseSync } from "rolldown/experimental";
import type { Plugin } from "vite";

/**
 * What only the minified bundle does (`vite build --mode min`), so that it
 * ships smaller than it reads: the properties the runtime keeps to itself
 * are renamed to a letter or two (`internalNames`). A name is internal when
 * the runtime reads it as `x.name` and nothing else can say it: no test, no
 * file of `settings/`, `src/` or `public/`, no line of the `pp` declaration
 * or `AUTHORING.md`, no member of a type `DECLARED_IN` declares (an option a
 * page passes, a field it reads), no string of the runtime itself (a name it
 * may look up by its text), and no object of the platform (jsdom's and
 * Node's, plus `PLATFORM_NAMES`). `npm run test:mangled` runs the whole suite
 * on a runtime renamed this way.
 *
 * Nothing else differs: the minified bundle says every message in full, as
 * the readable one does. A message is what a person or an agent reads to
 * know what went wrong and what to write instead, wherever the page runs.
 */

/** Names of the platform no jsdom or Node object has, which the runtime may read. */
const PLATFORM_NAMES = [
  "moveBefore",
  "adoptedStyleSheets",
  "replaceSync",
  "trustedTypes",
  "createPolicy",
  "createHTML",
  "createScript",
  "createScriptURL",
  "navigation",
  "navigationType",
  "activation",
  "userActivation",
  "scheduler",
  "postTask",
  "startViewTransition",
  "showPopover",
  "hidePopover",
  "togglePopover",
  "popover",
  "checkVisibility",
  "scrollIntoViewIfNeeded",
  "requestIdleCallback",
  "cancelIdleCallback",
  "connectedMoveCallback",
  "formAssociated",
  "observedAttributes",
  "attachInternals",
  "closedBy",
  "requestClose",
  "command",
  "commandForElement",
  "duplex",
  "priority",
  "fetchPriority",
];

/**
 * The module an application's declaration (`dist/pp.d.ts`) is generated
 * from: every member of a type it declares is a name a page may write.
 */
const DECLARED_IN = "ComponentRuntime.ts";

const WORD = /[A-Za-z_$][\w$]*/g;

function wordsOf(text: string, into: Set<string>): void {
  for (const match of text.matchAll(WORD)) into.add(match[0]);
}

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) filesUnder(file, out);
    else out.push(file);
  }
  return out;
}

/** A module of the runtime: what the bundle is made of. */
export function isRuntimeModule(file: string): boolean {
  const name = file.replace(/\\/g, "/").split("?")[0];
  return /\/ts\/[^/]+\.ts$/.test(name) && !name.endsWith(".d.ts") && !name.endsWith("/test-reset.ts");
}

type AstNode = { type: string; start: number; end: number; [key: string]: unknown };

function walk(node: unknown, visit: (node: AstNode) => boolean | void): void {
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit);
    return;
  }
  if (node === null || typeof node !== "object") return;
  const typed = node as AstNode;
  if (typeof typed.type === "string" && visit(typed) === false) return;
  for (const key in typed) {
    const value = typed[key];
    if (value !== null && typeof value === "object") walk(value, visit);
  }
}

function parse(file: string, code: string): AstNode {
  const result = parseSync(file, code, {});
  if (result.errors.length > 0) throw new Error(`${file}: ${result.errors[0].message}`);
  return result.program as unknown as AstNode;
}

function platformNames(): Set<string> {
  const names = new Set<string>(PLATFORM_NAMES);
  const seen = new Set<object>();
  const collect = (object: unknown): void => {
    for (let o = object as object | null; o && !seen.has(o); o = Object.getPrototypeOf(o)) {
      seen.add(o);
      for (const name of Object.getOwnPropertyNames(o)) names.add(name);
    }
  };
  const scan = (scope: Record<string, unknown>): void => {
    collect(scope);
    for (const name of Object.getOwnPropertyNames(scope)) {
      let value: unknown;
      try {
        value = scope[name];
      } catch {
        continue;
      }
      if (value === null || (typeof value !== "function" && typeof value !== "object")) continue;
      collect(value);
      try {
        const proto = (value as { prototype?: unknown }).prototype;
        if (proto) collect(proto);
      } catch {
        // An accessor that refuses to be read names nothing.
      }
    }
  };
  scan(globalThis as unknown as Record<string, unknown>);
  const { JSDOM } = createRequire(import.meta.url)("jsdom") as {
    JSDOM: new (html: string, options: object) => { window: Window & typeof globalThis };
  };
  const { window } = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://x.test/" });
  scan(window as unknown as Record<string, unknown>);
  for (const tag of ["div", "input", "select", "textarea", "form", "dialog", "template", "option", "a", "script", "style", "button", "details", "slot", "iframe", "img", "label"]) {
    collect(window.document.createElement(tag));
  }
  collect(window.document.createElementNS("http://www.w3.org/2000/svg", "svg"));
  collect(window.document.createElement("div").style);
  collect(window.document);
  collect(window.location);
  collect(window.history);
  for (const Event of [window.Event, window.MouseEvent, window.KeyboardEvent, window.CustomEvent]) collect(new Event("x"));
  window.close();
  return names;
}

let internal: string[] | undefined;

/** The properties the minified bundle renames; see the note at the top. */
export function internalNames(root: string): string[] {
  if (internal) return internal;
  const all = filesUnder(path.join(root, "ts")).filter((file) => file.endsWith(".ts"));
  const read = new Set<string>();
  const said = new Set<string>();
  const declared = new Set<string>();
  for (const file of all.filter(isRuntimeModule)) {
    const declares = path.basename(file) === DECLARED_IN;
    walk(parse(file, readFileSync(file, "utf8")), (node) => {
      if (declares && (node.type === "TSPropertySignature" || node.type === "TSMethodSignature")) {
        const key = node.key as AstNode & { name?: string };
        if (key.type === "Identifier" && key.name) declared.add(key.name);
      } else if (node.type === "MemberExpression" && node.computed === false) {
        const property = node.property as AstNode & { name?: string };
        if (property.type === "Identifier" && property.name) read.add(property.name);
      } else if (node.type === "Literal" && typeof node.value === "string") {
        wordsOf(node.value, said);
      } else if (node.type === "TemplateElement") {
        wordsOf((node.value as { raw: string }).raw, said);
      }
    });
  }
  const outside = new Set<string>();
  const others = [
    ...all.filter((file) => !isRuntimeModule(file)),
    ...filesUnder(path.join(root, "settings")),
    ...filesUnder(path.join(root, "src")),
    ...filesUnder(path.join(root, "public")).filter((file) => /\.(?:html|js|css|json)$/.test(file)),
    ...filesUnder(path.join(root, "types/__tests__")),
    path.join(root, "types/pp-global.d.ts"),
    path.join(root, "AUTHORING.md"),
  ];
  for (const file of others) wordsOf(readFileSync(file, "utf8"), outside);
  const platform = platformNames();
  if (declared.size === 0) throw new Error(`${DECLARED_IN} declares no type member: the application's declaration moved`);
  internal = [...read]
    .filter((name) => !outside.has(name) && !declared.has(name) && !said.has(name) && !platform.has(name))
    .sort();
  return internal;
}

function including(names: readonly string[]): RegExp {
  return new RegExp(`^(?:${names.map((name) => name.replace(/\$/g, "\\$")).join("|")})$`);
}

/** `output.minify` of the minified bundle. */
export function minifyOptions(root: string): { mangleProps: { include: RegExp } } {
  return { mangleProps: { include: including(internalNames(root)) } };
}

/**
 * The suite on a renamed runtime: each runtime module's internal names
 * become `_$name$_`, which no test and no string can say by accident.
 */
export function renamedForTests(root: string): Plugin {
  const include = including(internalNames(root));
  return {
    name: "pp-renamed-for-tests",
    enforce: "post",
    transform(code, id) {
      if (!isRuntimeModule(id)) return null;
      const result = minifySync(id.split("?")[0].replace(/\.ts$/, ".js"), code, {
        compress: false,
        mangle: false,
        codegen: { removeWhitespace: false },
        module: true,
        mangleProps: { include, debug: true },
      } as never);
      if (result.errors.length > 0) throw new Error(`${id}: ${result.errors[0].message}`);
      return { code: result.code, map: null };
    },
  };
}
